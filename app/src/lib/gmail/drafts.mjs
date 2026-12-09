// Save an outreach message into the user's Gmail Drafts, for them to review and send
// themselves. The one exception to "nothing leaves this machine": a draft the user asked to push to their
// own Gmail Drafts. Nothing is ever sent: gmail.mjs has
// no send call and refuses every write but drafts.create / drafts.update.
//
// One draft per outreach thread: its Gmail draft id is recorded on the thread
// (outreach_threads.extra.gmail_draft), so saving again edits the same draft.
// If the user already sent or deleted it, Gmail answers 404 and a new draft is made.
import { createGmail, GmailApiError } from "./gmail.mjs";
import { GmailAuthError } from "./oauth.mjs";
import { buildRaw } from "./mime.mjs";
import { outwardProblems } from "../slop.mjs";
import * as db from "../db/index.mjs";

const fail = (m) => {
  throw new db.ValidationError(m);
};

/** Validate a draft without saving it (the approval card shows the result). */
export async function checkGmailDraft({ outreachId, to, subject, body, replyToMailId }) {
  const thread = (await db.getOutreach(outreachId)) ?? fail(`No outreach thread "${outreachId}"`);
  const toAddr = db.validate.email(to, "To", { required: true });
  const subj = db.validate.str(subject, "Subject", { max: 300, required: true });
  if (/[\r\n]/.test(subject)) fail("Subject must be one line");
  const text = db.validate.text(body, "Message", { max: 20_000, required: true }).trim();
  const problems = outwardProblems(`${subj}\n${text}`);
  if (problems.length) fail(`Rewrite the draft: it ${problems.join(" and ")}.`);
  if (/\[(?:NEEDED|SLOT)\b/.test(text)) fail("The message still has a [NEEDED] or [SLOT] marker; fill it or cut it first");
  let reply = null;
  if (replyToMailId) {
    reply = (await db.getMail(replyToMailId)) ?? fail("That email is not in the stored job mail");
  }
  const state = await db.getMailState();
  if (!state?.email || state.status === "not_connected") fail("Gmail is not connected. Run scripts/gmail-auth (docs/gmail-setup.md).");
  if (state.status === "needs_reconnect") fail("Gmail needs reconnecting: run scripts/gmail-auth, then try again.");
  return { thread, to: toAddr, subject: subj, body: text, reply, from: state.email, existing: thread.extra?.gmail_draft ?? null };
}

/**
 * Create or update the thread's Gmail draft. Returns
 * { id, message_id, created, replacedMissing, link }.
 */
export async function saveGmailDraft(input, { gmail = createGmail() } = {}) {
  const c = await checkGmailDraft(input);
  const raw = buildRaw({
    from: c.from,
    to: c.to,
    subject: c.subject,
    body: c.body,
    inReplyTo: c.reply?.message_id_hdr ?? undefined,
  });
  const threadId = c.reply?.thread_id ?? undefined;
  let res;
  let created = false;
  let replacedMissing = false;
  try {
    if (c.existing?.id) {
      try {
        res = await gmail.updateDraft(c.existing.id, { raw, threadId });
      } catch (e) {
        if (!(e instanceof GmailApiError && e.status === 404)) throw e;
        replacedMissing = true; // sent or deleted in Gmail since: start a new one
        res = await gmail.createDraft({ raw, threadId });
        created = true;
      }
    } else {
      res = await gmail.createDraft({ raw, threadId });
      created = true;
    }
  } catch (e) {
    if (e instanceof GmailAuthError) {
      if (e.code === "needs_reconnect") await db.updateMailState({ status: "needs_reconnect", status_detail: e.message });
      fail(e.message);
    }
    if (e instanceof GmailApiError) fail(e.message);
    throw e;
  }
  const record = {
    id: res.id,
    message_id: res.message?.id ?? null,
    thread_id: res.message?.threadId ?? null,
    to: c.to,
    subject: c.subject,
    reply_to: c.reply?.id ?? null,
    saved_at: new Date().toISOString(),
  };
  await db.exec(
    "UPDATE outreach_threads SET extra = extra || jsonb_build_object('gmail_draft', $2::jsonb) WHERE id = $1",
    [c.thread.id, JSON.stringify(record)]
  );
  return {
    ...record,
    created,
    replacedMissing,
    // Best effort: Gmail documents no deep-link format (lib/gmail/mime.mjs).
    link: `https://mail.google.com/mail/u/${encodeURIComponent(c.from)}/#drafts`,
  };
}
