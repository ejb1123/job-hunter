// A recorded-shape stand-in for Google's token endpoint and the Gmail v1 REST
// API, for tests/mail/. Responses follow the reference shapes
// (developers.google.com/workspace/gmail/api/reference/rest/v1):
//   users.getProfile   { emailAddress, messagesTotal, threadsTotal, historyId }
//   users.messages.list { messages: [{ id, threadId }], nextPageToken?, resultSizeEstimate }
//   users.messages.get  Message { id, threadId, labelIds, snippet, historyId, internalDate (string ms),
//                       payload: MessagePart { partId, mimeType, filename, headers[{name,value}],
//                       body: { size, data (base64url) }, parts[] }, sizeEstimate }
//                       format=metadata: payload headers only (metadataHeaders filter), no body data
//   users.history.list  { history: [{ id, messages, messagesAdded: [{ message }] }], historyId, nextPageToken? }
//                       404 for a startHistoryId older than the mailbox keeps
//   users.drafts.create / update / get  Draft { id, message: { id, threadId, labelIds: ["DRAFT"] } }
// The token endpoint answers like oauth2.googleapis.com/token, including
// { error: "invalid_grant" } with 400 for a dead refresh token.
//
// It never sends: there is no route for a send call, and every request is
// recorded so a test can assert exactly what the app asked for.
const b64url = (s) => Buffer.from(s, "utf8").toString("base64url");

/** One message definition -> Gmail resources in both formats. */
export function gmailMessage(def) {
  const headers = [
    { name: "Delivered-To", value: def.to ?? "alex.example@example.com" },
    { name: "Date", value: new Date(def.date).toUTCString().replace("GMT", "+0000") },
    { name: "From", value: def.from },
    { name: "To", value: def.to ?? "alex.example@example.com" },
    { name: "Subject", value: def.subject },
    { name: "Message-ID", value: `<${def.id}@mail.example>` },
    ...(def.listId ? [{ name: "List-Id", value: def.listId }] : []),
    ...(def.precedence ? [{ name: "Precedence", value: def.precedence }] : []),
    { name: "MIME-Version", value: "1.0" },
  ];
  const text = def.text ?? "";
  const html = def.html ?? `<div>${text.split("\n").map((l) => `<p>${l}</p>`).join("")}</div>`;
  const plainPart = { partId: "0", mimeType: "text/plain", filename: "", headers: [{ name: "Content-Type", value: 'text/plain; charset="UTF-8"' }], body: { size: Buffer.byteLength(text), data: b64url(text) } };
  const htmlPart = { partId: "1", mimeType: "text/html", filename: "", headers: [{ name: "Content-Type", value: 'text/html; charset="UTF-8"' }], body: { size: Buffer.byteLength(html), data: b64url(html) } };
  const payload = def.htmlOnly
    ? { partId: "", mimeType: "text/html", filename: "", headers: [...headers, { name: "Content-Type", value: "text/html; charset=UTF-8" }], body: htmlPart.body }
    : {
        partId: "",
        mimeType: "multipart/alternative",
        filename: "",
        headers: [...headers, { name: "Content-Type", value: 'multipart/alternative; boundary="000000000000abc"' }],
        body: { size: 0 },
        parts: [plainPart, htmlPart],
      };
  const base = {
    id: def.id,
    threadId: def.threadId ?? def.id,
    labelIds: def.labels ?? ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    snippet: (def.snippet ?? text).replace(/\s+/g, " ").slice(0, 200),
    historyId: String(def.historyId ?? 900000),
    internalDate: String(Date.parse(def.date)),
    sizeEstimate: 4000 + text.length,
  };
  return {
    full: { ...base, payload },
    metadata: (wanted) => ({
      ...base,
      payload: {
        partId: "",
        mimeType: payload.mimeType,
        filename: "",
        headers: wanted?.length ? payload.headers.filter((h) => wanted.some((w) => w.toLowerCase() === h.name.toLowerCase())) : payload.headers,
        body: { size: 0 },
      },
    }),
  };
}

/**
 * createFakeGmail({ email, messages, historyId, oldestHistoryId, history,
 * refresh: "ok" | "invalid_grant" }) -> { transport, calls, state }
 * `messages`: message definitions (see gmailMessage). `history`: entries
 * returned by history.list after the stored id. state.drafts: Map id -> draft.
 */
export function createFakeGmail(opts = {}) {
  const state = {
    email: opts.email ?? "alex.example@example.com",
    historyId: String(opts.historyId ?? 912345),
    oldestHistoryId: Number(opts.oldestHistoryId ?? 800000),
    refresh: opts.refresh ?? "ok",
    messages: new Map((opts.messages ?? []).map((d) => [d.id, d])),
    history: opts.history ?? [],
    drafts: new Map(),
    nextDraft: 1,
  };
  const calls = [];
  const json = (status, body) => ({ status, json: body });
  const notFound = () => json(404, { error: { code: 404, message: "Requested entity was not found.", errors: [{ message: "Requested entity was not found.", domain: "global", reason: "notFound" }], status: "NOT_FOUND" } });

  async function transport({ method, url, headers, body }) {
    const u = new URL(url);
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    if (u.host === "oauth2.googleapis.com" && u.pathname === "/token") {
      if (state.refresh === "invalid_grant") return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      return json(200, { access_token: `ya29.fake-${calls.length}`, expires_in: 3599, scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose", token_type: "Bearer" });
    }
    if (u.host === "oauth2.googleapis.com" && u.pathname === "/revoke") return json(200, {});
    if (u.host !== "gmail.googleapis.com") throw new Error(`fake gmail: unexpected host ${u.host}`);
    if (!/^Bearer ya29\./.test(headers?.authorization ?? "")) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    const p = u.pathname.replace(/^\/gmail\/v1\/users\/me/, "");
    const q = u.searchParams;

    if (method === "GET" && p === "/profile") {
      return json(200, { emailAddress: state.email, messagesTotal: 48213, threadsTotal: 30111, historyId: state.historyId });
    }
    if (method === "GET" && p === "/messages") {
      const qs = q.get("q") ?? "";
      let list = [...state.messages.values()];
      const sent = /(^|\s)in:sent\b/.test(qs);
      list = list.filter((d) => (sent ? (d.labels ?? []).includes("SENT") : !(d.labels ?? []).some((l) => ["SENT", "DRAFT", "SPAM", "TRASH"].includes(l))));
      const to = qs.match(/\bto:(\S+)/)?.[1];
      if (to) list = list.filter((d) => (d.to ?? "").toLowerCase().includes(to.toLowerCase()));
      const after = qs.match(/\bafter:(\d+)/)?.[1];
      if (after) list = list.filter((d) => Date.parse(d.date) / 1000 >= Number(after));
      const days = qs.match(/newer_than:(\d+)d/)?.[1];
      if (days) list = list.filter((d) => Date.parse(d.date) >= Date.now() - Number(days) * 86400000);
      list.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      return json(200, list.length ? { messages: list.map((d) => ({ id: d.id, threadId: d.threadId ?? d.id })), resultSizeEstimate: list.length } : { resultSizeEstimate: 0 });
    }
    let m;
    if (method === "GET" && (m = p.match(/^\/messages\/([A-Za-z0-9_-]+)$/))) {
      const d = state.messages.get(m[1]);
      if (!d) return notFound();
      const g = gmailMessage(d);
      return json(200, q.get("format") === "metadata" ? g.metadata(q.getAll("metadataHeaders")) : g.full);
    }
    if (method === "GET" && p === "/history") {
      if (Number(q.get("startHistoryId")) < state.oldestHistoryId) return notFound();
      const entries = state.history.filter((h) => Number(h.id) > Number(q.get("startHistoryId")));
      return json(200, { ...(entries.length ? { history: entries } : {}), historyId: state.historyId });
    }
    if (method === "POST" && p === "/drafts") {
      const req = JSON.parse(body);
      const id = `r${String(state.nextDraft++).padStart(18, "0")}`;
      const msg = { id: `18c${id.slice(-8)}a`, threadId: req.message.threadId ?? `18c${id.slice(-8)}a`, labelIds: ["DRAFT"] };
      state.drafts.set(id, { id, raw: req.message.raw, message: msg });
      return json(200, { id, message: msg });
    }
    if (method === "PUT" && (m = p.match(/^\/drafts\/([A-Za-z0-9_-]+)$/))) {
      const d = state.drafts.get(m[1]);
      if (!d) return notFound();
      const req = JSON.parse(body);
      // drafts.update replaces the message: new message id, same draft id
      d.message = { ...d.message, id: `${d.message.id.slice(0, -1)}${String.fromCharCode(d.message.id.charCodeAt(d.message.id.length - 1) + 1)}` };
      d.raw = req.message.raw;
      return json(200, { id: d.id, message: d.message });
    }
    if (method === "GET" && (m = p.match(/^\/drafts\/([A-Za-z0-9_-]+)$/))) {
      const d = state.drafts.get(m[1]);
      return d ? json(200, { id: d.id, message: d.message }) : notFound();
    }
    throw new Error(`fake gmail: no route for ${method} ${p}`);
  }

  /** The user sends a draft from the Gmail UI: the draft goes, a SENT message appears. */
  function sendDraftAsUser(draftId, { date = new Date().toISOString() } = {}) {
    const d = state.drafts.get(draftId);
    const raw = Buffer.from(d.raw, "base64url").toString("utf8");
    const head = Object.fromEntries(raw.split("\r\n\r\n")[0].split("\r\n").map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
    state.drafts.delete(draftId);
    const id = `19${d.message.id.slice(2)}`;
    state.messages.set(id, { id, threadId: d.message.threadId, from: `Alex Example <${state.email}>`, to: head.to, subject: head.subject, date, text: "(sent)", labels: ["SENT"] });
    return id;
  }

  return { transport, calls, state, sendDraftAsUser };
}
