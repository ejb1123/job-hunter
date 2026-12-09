// Contacts and outreach threads.
// Privacy: contact details never go on a resume and never
// leave this machine.
import { q, one, exec, pool, slugify, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";

export const CHANNELS = ["linkedin", "email", "phone", "text", "referral", "in-person", "other"];
export const OUTREACH_STATUSES = ["draft", "sent", "awaiting-reply", "replied", "meeting", "closed", "dead"];

export async function listContacts(db = pool()) {
  return q("SELECT * FROM contacts ORDER BY lower(name), id", [], db);
}

export async function getContact(id, db = pool()) {
  return one("SELECT * FROM contacts WHERE id = $1", [id], db);
}

function cleanContact(input) {
  return {
    name: v.str(input.name, "Name", { max: 160, required: true }),
    company: v.str(input.company, "Company", { max: 200 }),
    role: v.str(input.role, "Role", { max: 200 }),
    channel: v.oneOf(input.channel, "Channel", CHANNELS),
    email: v.email(input.email, "Email"),
    phone: v.str(input.phone, "Phone", { max: 40 }),
    linkedin: v.url(input.linkedin, "LinkedIn URL"),
    relationship: v.str(input.relationship, "Relationship", { max: 120 }),
    source: v.str(input.source, "How we know them", { max: 500 }),
    notes: v.text(input.notes, "Notes", { max: 100_000 }),
  };
}

/** Create (id derived from the name unless given) or update a contact. */
export async function saveContact(id, input, db = pool()) {
  const c = cleanContact(input);
  const params = [c.name, c.company, c.role, c.channel, c.email, c.phone, c.linkedin, c.relationship, c.source, c.notes];
  if (id) {
    const n = await exec(
      `UPDATE contacts SET name = $1, company = $2, role = $3, channel = $4, email = $5, phone = $6,
         linkedin = $7, relationship = $8, source = $9, notes = $10 WHERE id = $11`,
      [...params, id],
      db
    );
    if (!n) throw new v.ValidationError(`No contact "${id}"`);
    return id;
  }
  const newId = v.slug(input.id || slugify(c.name), "Contact id", { pattern: /^[a-z0-9][a-z0-9-]*$/ });
  try {
    await exec(
      `INSERT INTO contacts (name, company, role, channel, email, phone, linkedin, relationship, source, notes, id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [...params, newId],
      db
    );
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError(`A contact with id "${newId}" already exists`);
    throw e;
  }
  return newId;
}

/** Delete a contact; their outreach threads stay, unlinked. */
export async function deleteContact(id, db = pool()) {
  return exec("DELETE FROM contacts WHERE id = $1", [id], db);
}

export async function listOutreach(db = pool()) {
  return q(
    `SELECT o.*, c.name AS contact_name, a.company AS application_company, a.title AS application_title
     FROM outreach_threads o
     LEFT JOIN contacts c ON c.id = o.contact_id
     LEFT JOIN applications a ON a.slug = o.application_slug
     ORDER BY coalesce(o.last_touch, o.started) DESC NULLS LAST, o.id DESC`,
    [],
    db
  );
}

export async function getOutreach(id, db = pool()) {
  return one("SELECT * FROM outreach_threads WHERE id = $1", [id], db);
}

function cleanThread(input) {
  return {
    contact_id: v.slug(input.contact_id, "Contact", { required: false, pattern: /^[a-z0-9][a-z0-9-]*$/ }),
    application_slug: v.slug(input.application_slug, "Application", { required: false }),
    company: v.str(input.company, "Company", { max: 200 }),
    channel: v.oneOf(input.channel, "Channel", CHANNELS),
    status: v.oneOf(input.status, "Status", OUTREACH_STATUSES, { required: true }),
    started: v.date(input.started, "Started"),
    last_touch: v.date(input.last_touch, "Last touch"),
    body: v.text(input.body, "Thread log", { max: 400_000 }),
  };
}

export async function saveOutreach(id, input, db = pool()) {
  const t = cleanThread(input);
  const params = [t.contact_id, t.application_slug, t.company, t.channel, t.status, t.started, t.last_touch, t.body];
  try {
    if (id) {
      const n = await exec(
        `UPDATE outreach_threads SET contact_id = $1, application_slug = $2, company = $3, channel = $4,
           status = $5, started = $6, last_touch = $7, body = $8 WHERE id = $9`,
        [...params, id],
        db
      );
      if (!n) throw new v.ValidationError(`No outreach thread "${id}"`);
      return id;
    }
    const stem = t.contact_id ?? slugify(t.company ?? "") ;
    if (!stem || stem === "x") throw new v.ValidationError("Pick a contact or enter a company for the thread");
    const month = new Date().toLocaleDateString("sv").slice(0, 7);
    const newId = v.slug(input.id || `${stem}-${t.channel ?? "note"}-${month}`, "Thread id", { pattern: /^[a-z0-9][a-z0-9-]*$/ });
    await exec(
      `INSERT INTO outreach_threads (contact_id, application_slug, company, channel, status, started, last_touch, body, id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [...params, newId],
      db
    );
    return newId;
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError("A thread with that id already exists — give this one an explicit id");
    if (e.code === "23503") throw new v.ValidationError("That contact or application does not exist");
    throw e;
  }
}

export async function deleteOutreach(id, db = pool()) {
  return exec("DELETE FROM outreach_threads WHERE id = $1", [id], db);
}

/**
 * Record that the user sent an outreach message themselves. It never
 * sends anything: it is bookkeeping after the fact. A draft becomes "sent";
 * a thread already past draft keeps its status (a follow-up went out) and
 * only its dates move. opts: { at: "YYYY-MM-DD", via: "by hand" | "gmail",
 * mail_id }. The sends are kept in extra.sent_log.
 */
export async function markOutreachSent(id, opts = {}, db = pool()) {
  const at = v.date(opts.at ?? localDay(), "Sent on", { required: true });
  if (at > localDay()) throw new v.ValidationError("Sent on can't be in the future");
  const via = v.oneOf(opts.via ?? "by hand", "Via", ["by hand", "gmail", "assistant"], { required: true });
  const entry = { at, via, ...(opts.mail_id ? { mail_id: String(opts.mail_id) } : {}), recorded_at: new Date().toISOString() };
  const row = await one(
    `UPDATE outreach_threads SET
       status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
       started = coalesce(least(started, $2::date), $2::date),
       last_touch = greatest(coalesce(last_touch, $2::date), $2::date),
       extra = jsonb_set(extra, '{sent_log}', coalesce(extra->'sent_log', '[]'::jsonb) || $3::jsonb)
             ${via === "gmail" ? "- 'gmail_draft'" : ""}
     WHERE id = $1 RETURNING id, status, started, last_touch`,
    [id, at, JSON.stringify([entry])],
    db
  );
  if (!row) throw new v.ValidationError(`No outreach thread "${id}"`);
  return row;
}
