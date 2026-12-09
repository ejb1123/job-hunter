// Job-related mail from the user's personal Gmail (migration 009): the sync state
// and the stored messages. Only messages the classifier kept are here (matched
// to a pipeline company, ATS or job-board senders, recruiter inbound); this is
// never a mirror of the inbox. The Gmail calls themselves live in
// lib/gmail/gmail.mjs; the classifier in scripts/lib/mail-classify.mjs.
import { q, one, exec, tx, pool, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";
import { setStatus, STAGES } from "./applications.mjs";
import { markOutreachSent } from "./people.mjs";

export const MAIL_KINDS = ["offer", "rejection", "interview", "invite", "received", "update", "recruiter", "job_board", "sent"];
export const MAIL_KIND_LABELS = {
  offer: "offer",
  rejection: "rejection",
  interview: "interview scheduling",
  invite: "screen invite",
  received: "application received",
  update: "application update",
  recruiter: "recruiter inbound",
  job_board: "job board",
  sent: "you sent it",
};
// Kinds that can move a stage, when the user confirms.
export const STAGE_KINDS = ["offer", "rejection", "interview", "invite", "received"];

const ORDER = ["discovered", "applied", "screen", "interview", "offer"];
/**
 * The stage a message suggests for an application now at `status`, or null.
 * Only ever forward (a screen invite never pulls an interview back); a
 * ghosted application that writes back reads as applied; a rejection is
 * suggested unless the application is already rejected or withdrawn.
 */
export function suggestStage(kind, status) {
  const at = status === "ghosted" ? 1 : ORDER.indexOf(status);
  const forward = (to) => (ORDER.indexOf(to) > at ? to : null);
  switch (kind) {
    case "rejection":
      return status === "rejected" || status === "withdrawn" ? null : "rejected";
    case "offer":
      return at > -1 ? forward("offer") : null;
    case "interview":
      return at > -1 ? forward("interview") : null;
    case "invite":
      return at === -1 ? null : at <= 1 ? "screen" : at === 2 ? "interview" : null;
    case "received":
      return status === "discovered" ? "applied" : null;
    default:
      return null;
  }
}

// Gmail web link (see lib/gmail/mime.mjs gmailLink; duplicated here so the
// data layer needs no Gmail import).
export const mailLink = (id, email) =>
  `https://mail.google.com/mail/u/${email ? encodeURIComponent(email) : "0"}/#all/${encodeURIComponent(id)}`;

// ---------------------------------------------------------------- state

export async function getMailState(db = pool()) {
  return one("SELECT * FROM mail_state", [], db);
}

const STATE_COLS = ["email", "scopes", "history_id", "status", "status_detail", "token_mtime", "last_sync_at", "last_ok_at", "last_counts"];
export async function updateMailState(patch, db = pool()) {
  const keys = Object.keys(patch).filter((k) => STATE_COLS.includes(k));
  if (!keys.length) return;
  const vals = keys.map((k) => (k === "last_counts" ? JSON.stringify(patch[k] ?? {}) : patch[k]));
  await exec(`UPDATE mail_state SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")}`, vals, db);
}

// ---------------------------------------------------------------- messages

export async function knownMailIds(ids, db = pool()) {
  if (!ids.length) return new Set();
  const rows = await q("SELECT id FROM mail_messages WHERE id = ANY($1)", [ids], db);
  return new Set(rows.map((r) => r.id));
}

/**
 * Insert a classified message, or refresh its classification (a reclassify
 * after a rule change). The user's decision on it is never touched.
 */
export async function upsertMail(m, db = pool()) {
  const vals = [
    m.id, m.thread_id, m.from?.name ?? null, m.from?.email ?? "", m.from?.domain ?? null, m.to ?? null, m.reply_to ?? null,
    m.message_id_hdr ?? null, String(m.subject ?? "").slice(0, 1000), m.sent_at, String(m.snippet ?? "").slice(0, 1000), m.labels ?? [],
    m.kind, m.sender_class, JSON.stringify(m.reasons ?? []), m.company ?? null, m.application_slug ?? null, m.candidates ?? [],
    m.tracks ?? [], m.pay ? JSON.stringify(m.pay) : null, m.location ? JSON.stringify(m.location) : null,
    m.body == null ? null : String(m.body).slice(0, 100_000), m.classifier, m.outreach_id ?? null,
  ];
  const row = await one(
    `INSERT INTO mail_messages (id, thread_id, from_name, from_email, from_domain, to_addr, reply_to, message_id_hdr, subject,
       sent_at, snippet, labels, kind, sender_class, reasons, company, application_slug, candidates, tracks, pay, location, body, classifier, outreach_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
     ON CONFLICT (id) DO UPDATE SET kind = $13, sender_class = $14, reasons = $15, company = $16, application_slug = $17,
       candidates = $18, tracks = $19, pay = $20, location = $21, body = coalesce($22, mail_messages.body), classifier = $23,
       labels = $12, snippet = $11
     RETURNING (xmax = 0) AS inserted`,
    vals,
    db
  );
  return row.inserted ? "added" : "updated";
}

const LIST_COLS = `m.id, m.thread_id, m.from_name, m.from_email, m.from_domain, m.subject, m.sent_at, m.snippet, m.kind,
  m.sender_class, m.reasons, m.company, m.application_slug, m.candidates, m.tracks, m.pay, m.location, m.decision,
  m.decided_at, m.decision_note, m.outreach_id, (m.body IS NOT NULL) AS has_body, m.to_addr,
  a.company AS app_company, a.title AS app_title, a.status AS app_status`;

/**
 * Stored job mail, newest first. opts: { kind, application, query, days,
 * open (undecided only), limit }.
 */
export async function listMail(opts = {}, db = pool()) {
  const where = [];
  const params = [];
  const $ = (val) => `$${params.push(val)}`;
  if (opts.kind) where.push(`m.kind = ANY(${$(Array.isArray(opts.kind) ? opts.kind : [opts.kind])})`);
  if (opts.application) {
    const p = $(opts.application);
    where.push(`(m.application_slug = ${p} OR ${p} = ANY(m.candidates))`);
  }
  if (opts.days) where.push(`m.sent_at > now() - make_interval(days => ${$(Number(opts.days))})`);
  if (opts.open) where.push("m.decision IS NULL");
  if (opts.query) {
    const p = $(`%${String(opts.query).replace(/[%_\\]/g, "\\$&")}%`);
    where.push(`(${["m.subject", "m.from_name", "m.from_email", "m.snippet", "m.company", "m.body"].map((c) => `${c} ILIKE ${p}`).join(" OR ")})`);
  }
  const limit = $(Math.min(Number(opts.limit) || 100, 500));
  return q(
    `SELECT ${LIST_COLS} FROM mail_messages m LEFT JOIN applications a ON a.slug = m.application_slug
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY m.sent_at DESC LIMIT ${limit}`,
    params,
    db
  );
}

export async function getMail(id, db = pool()) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(id))) return null;
  return one(
    `SELECT m.*, a.company AS app_company, a.title AS app_title, a.status AS app_status
     FROM mail_messages m LEFT JOIN applications a ON a.slug = m.application_slug WHERE m.id = $1`,
    [id],
    db
  );
}

export async function mailCounts(db = pool()) {
  return q("SELECT kind, count(*)::int AS n, count(*) FILTER (WHERE decision IS NULL)::int AS open FROM mail_messages GROUP BY kind", [], db);
}

/**
 * What Today asks the user about: stage suggestions (a message about an
 * application that would move its stage forward) and recruiter inbound that
 * names one of their tracks. Undecided only; newest first; a message whose
 * suggestion is moot (the application already moved past it) is left out.
 */
export async function mailSuggestions(db = pool()) {
  const rows = await q(
    `SELECT ${LIST_COLS}, m.body FROM mail_messages m LEFT JOIN applications a ON a.slug = m.application_slug
     WHERE m.decision IS NULL AND m.kind = ANY($1) AND m.sent_at > now() - interval '60 days'
     ORDER BY m.sent_at DESC`,
    [[...STAGE_KINDS, "recruiter", "sent"]],
    db
  );
  const apps = await q("SELECT slug, company, title, status FROM applications", [], db);
  const bySlug = new Map(apps.map((a) => [a.slug, a]));
  const stage = [];
  const recruiter = [];
  const sent = [];
  for (const r of rows) {
    const body = r.body ? r.body.slice(0, 1500) : null;
    if (r.kind === "sent") {
      if (r.outreach_id) sent.push({ ...r, body });
      continue;
    }
    if (r.kind === "recruiter") {
      if (r.application_slug || !r.tracks?.length) continue; // about a known application, or no track named
      recruiter.push({ ...r, body });
      continue;
    }
    // One application, or two at the same company where the user picks.
    const options = (r.application_slug ? [r.application_slug] : r.candidates ?? [])
      .map((s) => bySlug.get(s))
      .filter(Boolean)
      .map((a) => ({ slug: a.slug, title: a.title, status: a.status, to: suggestStage(r.kind, a.status) }))
      .filter((o) => o.to);
    if (!options.length) continue;
    stage.push({ ...r, body, options });
  }
  return { stage, recruiter, sent };
}

const day = (iso) => localDay(new Date(iso));

/**
 * The user's answer to a suggestion.
 *   confirm: { slug, stage } moves the application (canTransition applies)
 *            and logs the stage event with a note naming the email
 *   dismiss: remembered; the message never asks again
 */
export async function decideMail(id, { decision, slug, stage, note } = {}) {
  v.oneOf(decision, "Decision", ["confirmed", "dismissed"], { required: true });
  return tx(async (db) => {
    const m = await one("SELECT * FROM mail_messages WHERE id = $1 FOR UPDATE", [id], db);
    if (!m) throw new v.ValidationError("No such message");
    if (m.decision) throw new v.ValidationError(`Already ${m.decision}`);
    let moved = null;
    if (decision === "confirmed" && m.kind === "sent") {
      // The user's own message went out from a draft this app saved
      if (!m.outreach_id) throw new v.ValidationError("That email is not linked to an outreach thread");
      const t = await markOutreachSent(m.outreach_id, { at: day(m.sent_at), via: "gmail", mail_id: m.id }, db);
      note = note ?? `outreach ${t.id} marked sent ${t.last_touch}`;
    } else if (decision === "confirmed" && stage) {
      v.oneOf(stage, "Stage", STAGES, { required: true });
      const target = slug ?? m.application_slug;
      if (!target) throw new v.ValidationError("Pick which application this email is about");
      if (target !== m.application_slug && !(m.candidates ?? []).includes(target)) throw new v.ValidationError("That application is not one this email could be about");
      const state = await getMailState(db);
      const from = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email;
      const text = `Email ${day(m.sent_at)} from ${from}: "${m.subject}" ${mailLink(m.id, state?.email)}${note ? `\n${note}` : ""}`;
      moved = await setStatus(target, stage, { at: day(m.sent_at), note: text.slice(0, 8000) }, db);
      if (target !== m.application_slug) await exec("UPDATE mail_messages SET application_slug = $2 WHERE id = $1", [id, target], db);
    }
    await exec(
      "UPDATE mail_messages SET decision = $2, decided_at = now(), decision_note = $3 WHERE id = $1",
      [id, decision, v.str(note ?? (moved ? `${moved.from} -> ${moved.to}` : null), "Note", { max: 2000 })],
      db
    );
    return moved;
  });
}

/** Messages stored about one application (the application page, the assistant). */
export async function mailForApplication(slug, db = pool()) {
  return q(
    `SELECT id, thread_id, from_name, from_email, subject, sent_at, snippet, kind, decision, message_id_hdr
     FROM mail_messages WHERE application_slug = $1 OR $1 = ANY(candidates) ORDER BY sent_at DESC LIMIT 50`,
    [slug],
    db
  );
}

