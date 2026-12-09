// THE Gmail module: the only code in this repo that calls gmail.googleapis.com
// (scripts/check-no-send enforces that, and that nothing anywhere names a
// send call).
//
// NEVER SEND MAIL. The app drafts; the user sends. The gmail.compose scope Google
// requires for drafts would also allow sending, so the limit is in code:
// every request goes through request(), which refuses any method other than
// GET unless it is one of the two entries in WRITES below. There is no
// function here that sends, and none may be added (CLAUDE.md).
//
// Shapes follow the v1 REST reference (developers.google.com/workspace/gmail/
// api/reference/rest/v1). The transport is injectable: the tests drive this
// module with recorded responses (tests/mail/), never the network.
import { accessToken, fetchTransport, GmailAuthError } from "./oauth.mjs";

export const API = "https://gmail.googleapis.com/gmail/v1";

// The complete list of writes this app can make to Gmail.
export const WRITES = Object.freeze([
  Object.freeze({ name: "drafts.create", method: "POST", path: /^\/users\/me\/drafts$/ }),
  Object.freeze({ name: "drafts.update", method: "PUT", path: /^\/users\/me\/drafts\/[A-Za-z0-9_-]{1,64}$/ }),
]);

export class GmailApiError extends Error {
  constructor(status, json, what) {
    const m = json?.error?.message ?? JSON.stringify(json ?? {}).slice(0, 200);
    super(`Gmail ${what} failed (${status}): ${m}`);
    this.name = "GmailApiError";
    this.status = status;
    this.reason = json?.error?.errors?.[0]?.reason ?? json?.error?.status ?? null;
  }
}

/** Throws unless (method, path) is a read or one of WRITES. Exported for the tests. */
export function assertAllowed(method, path) {
  const m = String(method).toUpperCase();
  if (!String(path).startsWith("/users/me/")) throw new Error(`refused: ${m} ${path} is outside /users/me`);
  if (m === "GET") return "read";
  const w = WRITES.find((x) => x.method === m && x.path.test(path));
  if (!w) throw new Error(`refused: ${m} ${path} is not drafts.create or drafts.update; this app never sends or changes mail`);
  return w.name;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * createGmail({ transport, sleepMs }) -> the read calls plus createDraft /
 * updateDraft. `transport` defaults to fetch; it serves both the token
 * endpoint (via oauth.accessToken) and the API.
 */
export function createGmail({ transport = fetchTransport, sleepMs = 1000 } = {}) {
  let calls = 0;

  async function request(method, path, { query, body, what } = {}) {
    assertAllowed(method, path);
    const qs = query
      ? "?" +
        new URLSearchParams(
          Object.entries(query).flatMap(([k, v]) => (v == null ? [] : Array.isArray(v) ? v.map((x) => [k, x]) : [[k, String(v)]]))
        ).toString()
      : "";
    let forced = false;
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken({ force: forced, transport });
      calls++;
      const res = await transport({
        method,
        url: `${API}${path}${qs}`,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status >= 200 && res.status < 300) return res.json ?? {};
      if (res.status === 401 && !forced) {
        forced = true; // access token revoked or expired early: refresh once
        continue;
      }
      if (res.status === 401) throw new GmailAuthError("needs_reconnect", "Gmail rejected a freshly refreshed token. Run scripts/gmail-auth to reconnect.");
      const reason = res.json?.error?.errors?.[0]?.reason;
      if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE/i.test(`${reason} ${res.json?.error?.status} ${res.json?.error?.message}`)) {
        throw new GmailAuthError("scope", "The saved login lacks a Gmail scope this app needs. Run scripts/gmail-auth and tick every permission.");
      }
      // Polite backoff on rate limits and server errors; give up after three tries.
      if ((res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit/i.test(reason ?? ""))) && attempt < 2) {
        await sleep(sleepMs * 2 ** attempt);
        continue;
      }
      throw new GmailApiError(res.status, res.json, what ?? `${method} ${path}`);
    }
  }

  return {
    get calls() {
      return calls;
    },
    /** users.getProfile: { emailAddress, messagesTotal, threadsTotal, historyId } */
    profile: () => request("GET", "/users/me/profile", { what: "getProfile" }),
    /** users.messages.list: { messages: [{ id, threadId }], nextPageToken, resultSizeEstimate } */
    listMessages: ({ q, maxResults = 100, pageToken, includeSpamTrash = false } = {}) =>
      request("GET", "/users/me/messages", { query: { q, maxResults, pageToken, includeSpamTrash }, what: "messages.list" }),
    /** users.messages.get, format metadata (headers only) or full (parsed body). */
    getMessage: (id, { format = "metadata", metadataHeaders } = {}) =>
      request("GET", `/users/me/messages/${encodeURIComponent(id)}`, {
        query: { format, metadataHeaders: format === "metadata" ? metadataHeaders : undefined },
        what: "messages.get",
      }),
    /** users.history.list. A 404 means startHistoryId is too old: do a bounded search instead. */
    listHistory: ({ startHistoryId, pageToken, labelId, historyTypes = ["messageAdded"], maxResults = 500 }) =>
      request("GET", "/users/me/history", { query: { startHistoryId, pageToken, labelId, historyTypes, maxResults }, what: "history.list" }),
    /** users.drafts.get (a read): 404 once the user sent or deleted the draft. */
    getDraft: (id) => request("GET", `/users/me/drafts/${encodeURIComponent(id)}`, { query: { format: "minimal" }, what: "drafts.get" }),
    /** users.drafts.create: body { message: { raw, threadId? } } -> { id, message: { id, threadId, labelIds } } */
    createDraft: ({ raw, threadId }) =>
      request("POST", "/users/me/drafts", { body: { message: { raw, ...(threadId ? { threadId } : {}) } }, what: "drafts.create" }),
    /** users.drafts.update: replaces the draft's message (its message id changes; the draft id does not). */
    updateDraft: (id, { raw, threadId }) =>
      request("PUT", `/users/me/drafts/${encodeURIComponent(id)}`, {
        body: { id, message: { raw, ...(threadId ? { threadId } : {}) } },
        what: "drafts.update",
      }),
  };
}
