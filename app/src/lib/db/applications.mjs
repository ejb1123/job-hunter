// Applications: the pipeline record, its event history, its text artifacts
// (posting snapshot, tailored resume, cover letter, audits, notes) and the
// registry of rendered files. Were directories under data/applications/.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { q, one, exec, tx, pool, repoRoot, localDay, slugify, ID_RE } from "./pool.mjs";
import * as v from "./validate.mjs";

export const STAGES = ["discovered", "applied", "screen", "interview", "offer", "rejected", "ghosted", "withdrawn"];
export const EVENT_TYPES = [...STAGES, "note"];
// What a stage means for "does this need the user" (lib/attention.js, the board):
//   PRE_SUBMIT  not sent yet: the only stage a draft can be "ready to submit" in
//   LIVE        still in play: can go quiet, can be followed up
//   CLOSED      over: never produces a to-do on its own (an explicit dated
//               follow-up reminder is the one thing that still shows)
export const PRE_SUBMIT_STAGES = ["discovered"];
export const LIVE_STAGES = ["discovered", "applied", "screen", "interview", "offer"];
// withdrawn: the user closed it themselves (posting stale, or they chose not to pursue it), migration 008
export const CLOSED_STAGES = ["rejected", "ghosted", "withdrawn"];

// TODO: application status transition rules.
// Every status change (web UI, scripts/jh, autopilot) goes through this one
// function. The default is permissive: any stage can move to any other stage,
// so a "rejected" that turns out to be a recruiter mix-up can go back to
// "applied", and a "ghosted" can wake up as "interview". Tighten it here if
// you want the pipeline to refuse moves (e.g. nothing leaves "offer" except
// to "rejected"; "discovered" can only go to "applied" or "rejected").
// Return { ok: true } or { ok: false, reason: "why not" } — the reason is
// shown to you verbatim in the UI.
export function canTransition(from, to) {
  if (!STAGES.includes(to)) return { ok: false, reason: `"${to}" is not a pipeline stage` };
  if (from === to) return { ok: false, reason: `already "${to}"` };
  return { ok: true };
}

// kind -> the filename the artifact had on disk (and still exports as).
export const DOC_KINDS = {
  posting: "posting.md",
  resume: "resume.md",
  cover_letter: "cover-letter.md",
  audit: "tailor-audit.md",
  audit_auto: "tailor-audit-auto.md",
  notes: "notes.md",
  submission_kit: "submission-kit.md",
};
export const DOC_LABELS = {
  resume: "Tailored resume",
  cover_letter: "Cover letter",
  audit: "Claim audit",
  audit_auto: "Claim audit (AI, unreviewed)",
  posting: "Job posting (frozen copy)",
  notes: "Notes",
  submission_kit: "Submission kit",
  other: "Other document",
};
export const kindForName = (name) =>
  Object.entries(DOC_KINDS).find(([, n]) => n === name)?.[0] ?? "other";

// Headless-generated artifacts carry an AUTO marker on their first line
// (scripts/headless, code-enforced). An application with a marked resume,
// letter or hand-audit slot is badged "AUTO — needs review".
const AUTO_RE = /AUTO-(DRAFT|AUDIT)/;
export const hasAutoMarker = (content) => AUTO_RE.test(String(content ?? "").slice(0, 300));

// Tailor status is derived, never stored:
//   untailored  no resume document
//   draft       resume exists but no current audit
//   audited     the hand audit is at least as new as the resume
//               (editing the resume re-opens the audit)
function tailorStatus(resumeAt, auditAt) {
  if (!resumeAt) return "untailored";
  return auditAt && new Date(auditAt) >= new Date(resumeAt) ? "audited" : "draft";
}

function shapeApp(a, events) {
  return {
    slug: a.slug,
    posting: {
      company: a.company,
      title: a.title,
      url: a.url,
      source: a.source,
      posting_id: a.posting_uid ?? a.posting_ref,
      location: a.location,
    },
    posting_uid: a.posting_uid,
    track: a.track_id,
    status: a.status,
    fit: a.fit_score == null ? null : { score: a.fit_score },
    events,
    follow_up: a.follow_up_at ? { at: a.follow_up_at, note: a.follow_up_note ?? null } : null,
    auto: !!a.auto,
    tailorStatus: tailorStatus(a.resume_at, a.audit_at),
    created_at: a.created_at,
    updated_at: a.updated_at,
  };
}

const shapeEvent = (e) => ({
  id: e.id,
  at: e.at,
  type: e.type,
  ...(e.note != null ? { note: e.note } : {}),
  ...(e.fit_score != null ? { fit_score: e.fit_score } : {}),
  ...e.extra,
});

const APP_SELECT = `
  SELECT a.*,
    (SELECT updated_at FROM application_documents d WHERE d.application_slug = a.slug AND d.kind = 'resume') AS resume_at,
    (SELECT updated_at FROM application_documents d WHERE d.application_slug = a.slug AND d.kind = 'audit') AS audit_at,
    EXISTS (SELECT 1 FROM application_documents d
            WHERE d.application_slug = a.slug AND d.kind IN ('resume', 'cover_letter', 'audit')
              AND left(d.content, 300) ~ 'AUTO-(DRAFT|AUDIT)') AS auto
  FROM applications a`;

/** Every application with its events, newest slug first. */
export async function listApplications(db = pool()) {
  const apps = await q(`${APP_SELECT} ORDER BY a.slug DESC`, [], db);
  const events = await q("SELECT * FROM application_events ORDER BY application_slug, position", [], db);
  const bySlug = new Map();
  for (const e of events) {
    (bySlug.get(e.application_slug) ?? bySlug.set(e.application_slug, []).get(e.application_slug)).push(shapeEvent(e));
  }
  return apps.map((a) => shapeApp(a, bySlug.get(a.slug) ?? []));
}

/** One application with events, documents (by kind) and rendered files. */
export async function getApplication(slug, db = pool()) {
  if (!ID_RE.test(String(slug)) || String(slug).includes("..")) return null;
  const a = await one(`${APP_SELECT} WHERE a.slug = $1`, [slug], db);
  if (!a) return null;
  const events = await q("SELECT * FROM application_events WHERE application_slug = $1 ORDER BY position", [slug], db);
  const documents = await q(
    "SELECT * FROM application_documents WHERE application_slug = $1 ORDER BY updated_at DESC",
    [slug],
    db
  );
  const files = await q("SELECT * FROM generated_files WHERE application_slug = $1 ORDER BY rendered_at DESC", [slug], db);
  const doc = Object.fromEntries(documents.filter((d) => d.kind !== "other").map((d) => [d.kind, d]));
  // A PDF is stale when its document was edited after it was rendered: what
  // is on disk no longer says what the document says. Derived, never stored,
  // so every way of editing a document (the page, scripts/jh, the assistant)
  // marks the PDF stale without having to remember to.
  const source = { resume_pdf: doc.resume, cover_letter_pdf: doc.cover_letter };
  return {
    ...shapeApp(a, events.map(shapeEvent)),
    extra: a.extra,
    documents,
    doc,
    files: files.map((f) => ({
      ...f,
      exists: fs.existsSync(path.join(repoRoot(), f.path)),
      stale: !!source[f.kind] && new Date(source[f.kind].updated_at) > new Date(f.rendered_at),
    })),
  };
}

export async function applicationExists(slug, db = pool()) {
  return !!(await one("SELECT 1 AS x FROM applications WHERE slug = $1", [slug], db));
}

function cleanAppFields(input) {
  return {
    company: v.str(input.company, "Company", { max: 200, required: true }),
    title: v.str(input.title, "Title", { max: 300, required: true }),
    url: v.url(input.url, "Posting URL"),
    source: v.str(input.source, "Source", { max: 60 }),
    location: v.str(input.location, "Location", { max: 300 }),
    track: v.slug(input.track, "Track", { required: false, max: 8 }),
  };
}

/**
 * Create an application (scripts/promote, or by hand from the web UI).
 * opts: { slug?, posting_uid?, fit_score?, postingMd?, by? }. Logs the
 * "discovered" event. Throws ValidationError if the slug is taken.
 */
export async function createApplication(input, opts = {}) {
  const f = cleanAppFields(input);
  const today = localDay();
  const slug = v.slug(
    opts.slug ?? `${today.slice(0, 7)}-${slugify(f.company)}-${slugify(f.title).split("-").slice(0, 4).join("-")}`,
    "Slug",
    { max: 80, pattern: /^[a-z0-9][a-z0-9._-]*$/ }
  );
  const fit = v.num(opts.fit_score, "Fit score", { min: 0, max: 10 });
  return tx(async (db) => {
    if (await applicationExists(slug, db)) {
      throw new v.ValidationError(`application "${slug}" already exists — pass an explicit slug to create another`);
    }
    if (f.track && !(await one("SELECT 1 AS x FROM tracks WHERE id = $1", [f.track], db))) {
      throw new v.ValidationError(`Unknown track "${f.track}"`);
    }
    await exec(
      `INSERT INTO applications (slug, posting_uid, posting_ref, company, title, url, source, location, track_id, status, fit_score)
       VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, 'discovered', $9)`,
      [slug, opts.posting_uid ?? null, f.company, f.title, f.url, f.source, f.location, f.track, fit],
      db
    );
    await exec(
      `INSERT INTO application_events (application_slug, position, at, type, fit_score)
       VALUES ($1, 1, $2, 'discovered', $3)`,
      [slug, today, fit],
      db
    );
    if (opts.postingMd) {
      await saveDocument(slug, "posting", opts.postingMd, { by: opts.by ?? "promote" }, db);
    }
    return slug;
  });
}

export async function updateApplication(slug, input, db = pool()) {
  const f = cleanAppFields(input);
  try {
    const n = await exec(
      `UPDATE applications SET company = $2, title = $3, url = $4, source = $5, location = $6, track_id = $7
       WHERE slug = $1`,
      [slug, f.company, f.title, f.url, f.source, f.location, f.track],
      db
    );
    if (!n) throw new v.ValidationError(`No application "${slug}"`);
  } catch (e) {
    if (e.code === "23503") throw new v.ValidationError(`Unknown track "${f.track}"`);
    throw e;
  }
}

async function nextEventPosition(slug, db) {
  const r = await one(
    "SELECT coalesce(max(position), 0) + 1 AS n FROM application_events WHERE application_slug = $1",
    [slug],
    db
  );
  return r.n;
}

/** Append a note (or any event type) to the history. Does not change status. */
export async function addEvent(slug, input, db = pool()) {
  const type = v.oneOf(input.type ?? "note", "Event type", EVENT_TYPES, { required: true });
  const at = v.date(input.at ?? localDay(), "Date", { required: true });
  const note = v.str(input.note, "Note", { max: 8000 });
  if (type === "note" && !note) throw new v.ValidationError("A note needs some text");
  if (!(await applicationExists(slug, db))) throw new v.ValidationError(`No application "${slug}"`);
  const row = await one(
    `INSERT INTO application_events (application_slug, position, at, type, note)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [slug, await nextEventPosition(slug, db), at, type, note],
    db
  );
  return row.id;
}

/**
 * Move an application to another stage: checks canTransition(), updates the
 * status and logs the stage event, in one transaction.
 */
export async function setStatus(slug, to, input = {}, outer = null) {
  const at = v.date(input.at ?? localDay(), "Date", { required: true });
  const note = v.str(input.note, "Note", { max: 8000 });
  // `outer`: a transaction client to join (confirming a mail suggestion moves
  // the stage and records the decision together, lib/db/mail.mjs).
  const work = async (db) => {
    const a = await one("SELECT status FROM applications WHERE slug = $1 FOR UPDATE", [slug], db);
    if (!a) throw new v.ValidationError(`No application "${slug}"`);
    const verdict = canTransition(a.status, to);
    if (!verdict.ok) throw new v.ValidationError(`Can't move ${a.status} → ${to}: ${verdict.reason}`);
    await exec("UPDATE applications SET status = $2 WHERE slug = $1", [slug, to], db);
    await exec(
      `INSERT INTO application_events (application_slug, position, at, type, note) VALUES ($1, $2, $3, $4, $5)`,
      [slug, await nextEventPosition(slug, db), at, to, note],
      db
    );
    return { from: a.status, to };
  };
  return outer ? work(outer) : tx(work);
}

/**
 * Set, move or clear an application's dated follow-up reminder.
 * input: { at: "YYYY-MM-DD" | null | "" , note? }. An empty date clears both.
 * Returns the reminder as stored, or null when cleared.
 */
export async function setFollowUp(slug, input = {}, db = pool()) {
  const at = v.date(input.at, "Follow-up date");
  const note = at ? v.str(input.note, "Follow-up note", { max: 2000 }) : null;
  const n = await exec("UPDATE applications SET follow_up_at = $2, follow_up_note = $3 WHERE slug = $1", [slug, at, note], db);
  if (!n) throw new v.ValidationError(`No application "${slug}"`);
  return at ? { at, note } : null;
}

/** Fix the date or wording of a logged event (the old row goes to revisions). */
export async function updateEvent(id, input, db = pool()) {
  const at = v.date(input.at, "Date", { required: true });
  const note = v.str(input.note, "Note", { max: 8000 });
  const n = await exec("UPDATE application_events SET at = $2, note = $3 WHERE id = $1", [
    v.int(id, "Event id", { required: true }), at, note,
  ], db);
  if (!n) throw new v.ValidationError("No such event");
}

/** Remove an event logged by mistake. Does not change the current status. */
export async function deleteEvent(id, db = pool()) {
  return exec("DELETE FROM application_events WHERE id = $1", [v.int(id, "Event id", { required: true })], db);
}

// ---------------------------------------------------------------- documents

export async function getDocument(slug, kind, db = pool()) {
  return one("SELECT * FROM application_documents WHERE application_slug = $1 AND kind = $2", [slug, kind], db);
}

/**
 * Create or replace a document. opts: { by, name, ifAbsent }.
 * ifAbsent: refuse to replace an existing document (scripts/tailor's
 * overwrite guard). The previous content is kept in `revisions`.
 */
export async function saveDocument(slug, kind, content, opts = {}, db = pool()) {
  if (kind !== "other" && !DOC_KINDS[kind]) throw new v.ValidationError(`Unknown document kind "${kind}"`);
  const body = v.text(content, "Document", { max: 1_000_000 });
  const name = kind === "other" ? v.str(opts.name, "Document name", { max: 120, required: true }) : DOC_KINDS[kind];
  const by = v.str(opts.by ?? "web", "Author", { max: 120 });
  if (opts.ifAbsent) {
    const n = await exec(
      `INSERT INTO application_documents (application_slug, kind, name, content, updated_by)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [slug, kind, name, body, by],
      db
    );
    return n > 0;
  }
  await exec(
    `INSERT INTO application_documents (application_slug, kind, name, content, updated_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (application_slug, name) DO UPDATE SET content = $4, updated_by = $5`,
    [slug, kind, name, body, by],
    db
  );
  return true;
}

/**
 * The user reviewed an AUTO draft: drop the marker line. This is bookkeeping, not
 * an edit, so the document timestamp is kept (the audit stays current).
 */
export async function clearAutoMarker(slug, kind) {
  return tx(async (db) => {
    const d = await getDocument(slug, kind, db);
    if (!d) throw new v.ValidationError("No such document");
    const lines = d.content.split("\n");
    const idx = lines.findIndex((l, i) => i < 5 && /<!--\s*AUTO-(DRAFT|AUDIT)[^\n]*-->/.test(l));
    if (idx === -1) return false;
    lines.splice(idx, 1);
    await db.query("SET LOCAL jobhunter.keep_timestamps = 'on'");
    await exec(
      "UPDATE application_documents SET content = $2, updated_by = 'web (AUTO marker cleared)' WHERE id = $1",
      [d.id, lines.join("\n")],
      db
    );
    return true;
  });
}

// ---------------------------------------------------------------- rendered files

/**
 * Register (or refresh) a rendered file. `relPath` is repo-relative; the
 * file must exist. Size and sha256 are read from disk.
 */
export async function registerFile({ application_slug = null, variant_id = null, kind, relPath, pages = null, checks = null }, db = pool()) {
  const abs = path.join(repoRoot(), relPath);
  const buf = fs.readFileSync(abs);
  const passed = checks == null ? null : checks.every((c) => c.ok);
  const row = await one(
    `INSERT INTO generated_files (application_slug, variant_id, kind, path, bytes, sha256, pages, checks_passed, checks, rendered_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (path) DO UPDATE SET application_slug = $1, variant_id = $2, kind = $3, bytes = $5,
       sha256 = $6, pages = $7, checks_passed = $8, checks = $9, rendered_at = now()
     RETURNING id`,
    [application_slug, variant_id, kind, relPath, buf.length,
      crypto.createHash("sha256").update(buf).digest("hex"), pages, passed,
      checks == null ? null : JSON.stringify(checks)],
    db
  );
  return row.id;
}

/** A registered file, with its absolute path — only if it is inside the repo. */
export async function getFile(id, db = pool()) {
  const f = await one("SELECT * FROM generated_files WHERE id = $1", [v.int(id, "File id", { required: true })], db);
  if (!f) return null;
  const root = repoRoot();
  const abs = path.resolve(root, f.path);
  if (!abs.startsWith(root + path.sep)) return null; // a stored path may never escape the repo
  return { ...f, abs, exists: fs.existsSync(abs) };
}
