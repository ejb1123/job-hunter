// Reading Gmail message resources and building draft messages. Pure: no
// network, no database.
import { cleanScrapedText } from "../text.mjs";

export const header = (msg, name) => {
  const hs = msg?.payload?.headers ?? [];
  const n = name.toLowerCase();
  return hs.find((h) => String(h.name).toLowerCase() === n)?.value ?? null;
};

/** "Acme Recruiting <no-reply@us.greenhouse-mail.io>" -> { name, email, domain } */
export function parseAddress(v) {
  const s = String(v ?? "").trim();
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const email = (m ? m[2] : s).trim().toLowerCase();
  const name = m ? m[1].trim() || null : null;
  const at = email.lastIndexOf("@");
  return { name, email, domain: at > -1 ? email.slice(at + 1) : null };
}

const b64 = (data) => Buffer.from(String(data ?? "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

// Block-level tags become line breaks, everything else is dropped.
export function htmlToText(html) {
  const s = String(html ?? "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, txt) => `${txt.replace(/<[^>]+>/g, "")} (${href})`)
    .replace(/<[^>]+>/g, " ");
  return cleanScrapedText(s);
}

function walk(part, out) {
  if (!part) return;
  const type = String(part.mimeType ?? "").toLowerCase();
  if (part.filename) return; // attachments are not read
  if (type === "text/plain" && part.body?.data) out.plain.push(b64(part.body.data));
  else if (type === "text/html" && part.body?.data) out.html.push(b64(part.body.data));
  else if (type === "text/calendar" && part.body?.data) out.calendar.push(b64(part.body.data));
  for (const p of part.parts ?? []) walk(p, out);
}

/** Plain text of a format=full message: text/plain preferred, else HTML stripped. */
export function textBody(msg) {
  const out = { plain: [], html: [], calendar: [] };
  walk(msg?.payload, out);
  let text = out.plain.length ? out.plain.join("\n") : out.html.length ? htmlToText(out.html.join("\n")) : "";
  if (!text && out.calendar.length) text = out.calendar.join("\n").slice(0, 4000);
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The fields the classifier and storage need, from a metadata or full message. */
export function summarize(msg) {
  const from = parseAddress(header(msg, "From"));
  return {
    id: msg.id,
    thread_id: msg.threadId,
    labels: msg.labelIds ?? [],
    snippet: cleanScrapedText(msg.snippet ?? ""),
    sent_at: new Date(Number(msg.internalDate) || Date.parse(header(msg, "Date") ?? "") || Date.now()).toISOString(),
    from,
    to: header(msg, "To"),
    reply_to: header(msg, "Reply-To"),
    subject: header(msg, "Subject") ?? "",
    message_id_hdr: header(msg, "Message-ID") ?? header(msg, "Message-Id"),
    list_id: header(msg, "List-Id"),
    precedence: header(msg, "Precedence"),
  };
}

export const METADATA_HEADERS = ["From", "To", "Reply-To", "Subject", "Date", "Message-ID", "List-Id", "Precedence"];

// Web link to a message in the user's Gmail. Google documents no deep-link format;
// "#all/<id>" with the account's address in the path is the community form
// that survives several signed-in accounts (/u/0/ would pick whichever
// account signed in first, which on a work machine could be the wrong one).
export const gmailLink = (id, email) =>
  `https://mail.google.com/mail/u/${email ? encodeURIComponent(email) : "0"}/#all/${encodeURIComponent(id)}`;

// ---- building a draft ---------------------------------------------------------
const NO_CRLF = (v, label) => {
  if (/[\r\n]/.test(String(v ?? ""))) throw new Error(`${label} may not contain a line break`);
  return String(v ?? "");
};
// RFC 2047 encoded-word when the header is not plain ASCII.
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

/**
 * RFC 2822 message, base64url-encoded for drafts.create / drafts.update.
 * { from, to, subject, body, inReplyTo?, references? }. Plain text, UTF-8.
 */
export function buildRaw({ from, to, subject, body, inReplyTo, references }) {
  const lines = [
    ...(from ? [`From: ${NO_CRLF(from, "From")}`] : []),
    `To: ${NO_CRLF(to, "To")}`,
    `Subject: ${encodeHeader(NO_CRLF(subject, "Subject"))}`,
    ...(inReplyTo ? [`In-Reply-To: ${NO_CRLF(inReplyTo, "In-Reply-To")}`] : []),
    ...(references || inReplyTo ? [`References: ${NO_CRLF(references || inReplyTo, "References")}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(String(body ?? "").replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

/** Inverse of buildRaw for the tests and the approval card: { headers, body }. */
export function parseRaw(raw) {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [head, ...rest] = text.split("\r\n\r\n");
  const headers = Object.fromEntries(head.split("\r\n").map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  const body = Buffer.from(rest.join("\r\n\r\n").replace(/\r\n/g, ""), "base64").toString("utf8").replace(/\r\n/g, "\n");
  return { headers, body };
}
