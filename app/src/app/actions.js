"use server";
// Every write the web UI can make. Each action: localhost guard + validation
// (lib/serveraction.js, lib/db/validate.mjs), then one data-layer call.
// They return { ok, message } | { error } for ActionForm to show inline.
import { run } from "../lib/serveraction";
import { startRun } from "../lib/actions";
import * as db from "../lib/db/index.mjs";

const need = (v, what) => {
  if (v == null || String(v).trim() === "") throw new db.ValidationError(`${what} is missing`);
  return String(v).trim();
};

// ---------------------------------------------------------------- applications

export async function createApplicationAction(fd) {
  return run(fd, async (f) => {
    const jd = db.validate.text(f.posting_md, "Job description", { max: 400_000 });
    const slug = await db.createApplication(f, {
      slug: f.slug || undefined,
      by: "web",
      postingMd: jd.trim()
        ? `# ${f.title} — ${f.company}\n\n${f.url ? `Source: ${f.source || "manual"} · ${f.url}\n` : ""}${f.location ? `Location: ${f.location}\n` : ""}\n---\n\n${jd.trim()}\n`
        : null,
    });
    return `Created — open it at /applications/${slug}`;
  });
}

export async function updateApplicationAction(fd) {
  return run(fd, async (f) => {
    await db.updateApplication(need(f.slug, "Application"), f);
  });
}

export async function setStatusAction(fd) {
  return run(fd, async (f) => {
    const r = await db.setStatus(need(f.slug, "Application"), need(f.status, "Stage"), { at: f.at, note: f.note });
    return `Moved ${r.from} → ${r.to}`;
  });
}

export async function setFollowUpAction(fd) {
  return run(fd, async (f) => {
    const slug = need(f.slug, "Application");
    const r = await db.setFollowUp(slug, f.clear === "1" ? { at: null } : { at: need(f.at, "Follow-up date"), note: f.note });
    return r ? `Reminder set for ${r.at}; it shows on Today that day` : "Reminder cleared";
  });
}

export async function addEventAction(fd) {
  return run(fd, async (f) => {
    await db.addEvent(need(f.slug, "Application"), { type: "note", at: f.at, note: f.note });
    return "Note added";
  });
}

export async function updateEventAction(fd) {
  return run(fd, async (f) => {
    await db.updateEvent(f.id, f);
  });
}

export async function deleteEventAction(fd) {
  return run(fd, async (f) => {
    await db.deleteEvent(f.id);
    return "Event removed";
  });
}

export async function saveDocumentAction(fd) {
  return run(fd, async (f) => {
    const slug = need(f.slug, "Application");
    if (!(await db.applicationExists(slug))) throw new db.ValidationError(`No application "${slug}"`);
    const kind = need(f.kind, "Document kind");
    const content = db.validate.text(f.content, "Document", { max: 1_000_000 });
    if (!content.trim()) throw new db.ValidationError("The document is empty — nothing saved");
    if (f.create === "1") {
      const created = await db.saveDocument(slug, kind, content, { by: "web", ifAbsent: true });
      if (!created) throw new db.ValidationError("That document already exists — edit it below instead");
      return "Document added";
    }
    await db.saveDocument(slug, kind, content, { by: "web" });
    // The ATS report is keyed on the resume text: recompute it for the new
    // text in the background (deterministic, no AI). Best effort.
    if (kind === "resume") startRun("ats", slug);
    return kind === "resume"
      ? "Saved (the previous version is kept). The PDF is out of date until you render it again; the ATS check is rerunning."
      : "Saved (the previous version is kept)";
  });
}

export async function clearAutoMarkerAction(fd) {
  return run(fd, async (f) => {
    const cleared = await db.clearAutoMarker(need(f.slug, "Application"), need(f.kind, "Document kind"));
    return cleared ? "Marked as reviewed" : "No AUTO marker found";
  });
}

// ---------------------------------------------------------------- postings + worksheets

export async function dismissPostingAction(fd) {
  return run(fd, async (f) => {
    const dismiss = f.dismiss === "1";
    await db.setPostingDismissed(need(f.uid, "Posting"), dismiss, f.reason);
    return dismiss ? "Dismissed" : "Restored";
  });
}

export async function updateRequirementAction(fd) {
  return run(fd, async (f) => {
    const doc = await db.updateRequirementRow(need(f.uid, "Worksheet"), f.position, f);
    return `Saved — score is now ${doc.score.value}/10`;
  });
}

// ---------------------------------------------------------------- contacts + outreach

export async function saveContactAction(fd) {
  return run(fd, async (f) => {
    const id = await db.saveContact(f.id || null, f);
    return f.id ? "Saved" : `Added — /contacts/${id}`;
  });
}

export async function deleteContactAction(fd) {
  return run(fd, async (f) => {
    await db.deleteContact(need(f.id, "Contact"));
    return "Contact deleted (their threads are kept, unlinked)";
  });
}

export async function saveOutreachAction(fd) {
  return run(fd, async (f) => {
    const id = await db.saveOutreach(f.id || null, f);
    return f.id ? "Saved" : `Thread started — /outreach/${id}`;
  });
}

export async function deleteOutreachAction(fd) {
  return run(fd, async (f) => {
    await db.deleteOutreach(need(f.id, "Thread"));
    return "Thread deleted";
  });
}

// ---------------------------------------------------------------- experience bank

export async function addBankEntryAction(fd) {
  return run(fd, async (f) => {
    const id = await db.addBankEntry(need(f.section_id, "Section"), f);
    return `Added as ${id}`;
  });
}

export async function updateBankEntryAction(fd) {
  return run(fd, async (f) => {
    await db.updateBankEntry(need(f.id, "Entry"), f);
    return "Saved (the previous wording is kept)";
  });
}

export async function retireBankEntryAction(fd) {
  return run(fd, async (f) => {
    const retire = f.retire === "1";
    await db.retireBankEntry(need(f.id, "Entry"), retire);
    return retire ? "Retired" : "Restored";
  });
}

export async function addBankSectionAction(fd) {
  return run(fd, async (f) => `Section added as ${await db.addBankSection(f)}`);
}

export async function updateBankSectionAction(fd) {
  return run(fd, async (f) => {
    await db.updateBankSection(need(f.id, "Section"), f);
  });
}

// ---------------------------------------------------------------- resume variants

export async function saveVariantAction(fd) {
  return run(fd, async (f) => {
    const existing = await db.getVariant(need(f.id, "Variant id"));
    if (f.create === "1" && existing) throw new db.ValidationError(`A variant "${f.id}" already exists`);
    // The DocView editor posts only the markdown; the details form posts title/track.
    await db.saveVariant(f.id, {
      title: f.title ?? existing?.title,
      track_id: f.track_id ?? existing?.track_id,
      content: f.content ?? existing?.content,
    });
    return f.create === "1" ? `Created — /resumes/${f.id}` : "Saved (the previous version is kept) — re-render to refresh the PDF";
  });
}

// ---------------------------------------------------------------- FACTS-NEEDED

export async function addFactAction(fd) {
  return run(fd, async (f) => `Added as #${(await db.addFact({ ...f, source: "web" })).number}`);
}

export async function updateFactAction(fd) {
  return run(fd, async (f) => {
    await db.updateFact(f.id, f);
  });
}

export async function toggleFactAction(fd) {
  return run(fd, async (f) => {
    await db.setFactDone(f.id, f.done === "1");
    return f.done === "1" ? "Checked off" : "Reopened";
  });
}

// ---------------------------------------------------------------- settings

export async function updateSettingsAction(fd) {
  return run(fd, async (f) => {
    await db.updateSettings(f);
    return "Saved — applies to the next run (re-run scripts/install-autopilot after changing the schedule)";
  });
}

export async function updateAssistantSettingsAction(fd) {
  return run(fd, async (f) => {
    await db.updateAssistantSettings(f);
    return "Saved — applies to the next message";
  });
}

export async function setFeedbackStatusAction(fd) {
  return run(fd, async (f) => {
    await db.setFeedbackStatus(need(f.id, "Feedback item"), need(f.status, "Status"), f.resolution);
    return `Marked ${f.status}`;
  });
}

export async function updateProfileAction(fd) {
  return run(fd, async (f) => {
    await db.updateProfile(f);
  });
}

export async function saveTrackAction(fd) {
  return run(fd, async (f) => {
    await db.saveTrack(f);
  });
}

export async function addFilterTermAction(fd) {
  return run(fd, async (f) => {
    await db.addFilterTerm(f);
    return "Added — eyeball what it admits after the next fetch";
  });
}

export async function updateFilterTermAction(fd) {
  return run(fd, async (f) => {
    await db.updateFilterTerm(f.id, f);
  });
}

export async function deleteFilterTermAction(fd) {
  return run(fd, async (f) => {
    await db.deleteFilterTerm(f.id);
    return "Removed";
  });
}

export async function saveWatchCompanyAction(fd) {
  return run(fd, async (f) => {
    await db.saveWatchCompany(f.id || null, f);
    return f.id ? "Saved" : "Added — verify the board's identity against real payload rows before trusting it";
  });
}

export async function deleteWatchCompanyAction(fd) {
  return run(fd, async (f) => {
    await db.deleteWatchCompany(f.id);
    return "Removed";
  });
}

export async function saveScrapeSourceAction(fd) {
  return run(fd, async (f) => {
    await db.saveScrapeSource(need(f.key, "Source"), f);
    return "Saved — an enabled source is live on the next fetch";
  });
}

export async function saveWatchlistAction(fd) {
  return run(fd, async (f) => {
    await db.saveWatchlistCompany(f.id || null, f);
  });
}

export async function deleteWatchlistAction(fd) {
  return run(fd, async (f) => {
    await db.deleteWatchlistCompany(f.id);
    return "Removed";
  });
}

export async function saveDocAction(fd) {
  return run(fd, async (f) => {
    await db.saveDoc(need(f.key, "Document key"), { title: f.title, body: f.content ?? f.body });
  });
}

// ---------------------------------------------------------------- Gmail
// Suggestions from job mail (lib/db/mail.mjs): nothing changes stage until
// the user clicks; a dismissal is remembered.

export async function decideMailAction(fd) {
  return run(fd, async (f) => {
    const id = need(f.id, "Message");
    if (f.do === "dismiss") {
      await db.decideMail(id, { decision: "dismissed" });
      return "Dismissed; it will not ask again";
    }
    if (f.do === "sent") {
      await db.decideMail(id, { decision: "confirmed" });
      return "Marked the outreach thread sent";
    }
    const [slug, stage] = need(f.target, "Application and stage").split("|");
    const r = await db.decideMail(id, { decision: "confirmed", slug, stage });
    return `Moved ${r.from} → ${r.to}; the email is linked in the history`;
  });
}

const mailDay = (iso) => db.localDay(new Date(iso));

/** Recruiter inbound -> a contact (the recruiter), then the suggestion is closed. */
export async function mailToContactAction(fd) {
  return run(fd, async (f) => {
    const m = (await db.getMail(need(f.id, "Message"))) ?? (() => { throw new db.ValidationError("No such message"); })();
    const state = await db.getMailState();
    const id = await db.saveContact(null, {
      name: m.from_name || m.from_email,
      company: m.company,
      role: "Recruiter",
      channel: "email",
      email: m.from_email,
      source: `Recruiter email ${mailDay(m.sent_at)}: "${m.subject}"`.slice(0, 500),
      notes: `First contact by email: ${db.mailLink(m.id, state?.email)}`,
    });
    await db.decideMail(m.id, { decision: "confirmed", note: `contact ${id}` });
    return `Added contact ${id} — open it at /contacts/${id}`;
  });
}

/** Recruiter inbound -> a posting in triage (score it, promote it, or dismiss it there). */
export async function mailToPostingAction(fd) {
  return run(fd, async (f) => {
    const m = (await db.getMail(need(f.id, "Message"))) ?? (() => { throw new db.ValidationError("No such message"); })();
    const state = await db.getMailState();
    const uid = `mail-${m.id}`.slice(0, 80);
    const title = String(m.subject || "Role from a recruiter").replace(/^\s*(?:re|fwd?):\s*/i, "").slice(0, 300);
    const res = await db.upsertPosting({
      uid,
      source: "email",
      company: m.company || m.from_domain || "Unknown (recruiter email)",
      title,
      url: db.mailLink(m.id, state?.email),
      location: m.location?.verdict === "ok" ? m.location.why : null,
      remote: null,
      posted_at: m.sent_at,
      description_text: `From ${m.from_name ?? ""} <${m.from_email}>, ${mailDay(m.sent_at)}\n\n${m.body ?? m.snippet}`,
      track: (m.tracks ?? []).join(","),
    });
    await db.decideMail(m.id, { decision: "confirmed", note: `posting ${uid}` });
    return res === "skipped" ? "That email is already a posting" : `Added a posting — open it at /postings/${uid}`;
  });
}

/** Push an outreach thread's message into Gmail Drafts (never sends). */
export async function saveGmailDraftAction(fd) {
  return run(fd, async (f) => {
    const { saveGmailDraft } = await import("../lib/gmail/drafts.mjs");
    const r = await saveGmailDraft({
      outreachId: need(f.id, "Thread"),
      to: f.to,
      subject: f.subject,
      body: f.body,
      replyToMailId: f.reply_to || null,
    });
    return `${r.created ? (r.replacedMissing ? "The old draft was gone (sent or deleted); saved a new one" : "Saved to Gmail Drafts") : "Updated the Gmail draft"}. Review and send it from Gmail.`;
  });
}

/** Revoke the Gmail login at Google and delete the local token file. */
export async function disconnectGmailAction(fd) {
  return run(fd, async () => {
    const oauth = await import("../lib/gmail/oauth.mjs");
    const tok = oauth.loadToken();
    let revoked = false;
    if (tok?.refresh_token) revoked = await oauth.revokeToken(tok.refresh_token).catch(() => false);
    const deleted = oauth.deleteToken();
    await db.updateMailState({ status: "not_connected", status_detail: "disconnected from Settings", history_id: null, token_mtime: null });
    return deleted
      ? `Disconnected${revoked ? " and revoked at Google" : " (Google did not confirm the revoke; remove it at myaccount.google.com/permissions if it is still listed)"}. Stored job mail stays in the database.`
      : "There was no saved login";
  });
}

/** The user sent an outreach message themselves: record it (never sends). */
export async function markOutreachSentAction(fd) {
  return run(fd, async (f) => {
    const t = await db.markOutreachSent(need(f.id, "Thread"), { at: f.at || undefined, via: "by hand" });
    return `Marked sent on ${t.last_touch}; the thread is now ${t.status}`;
  });
}
