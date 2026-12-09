// ATS reports: storage and the "is this report still current" question.
//
// The report itself is computed by scripts/lib/ats.mjs (scripts/ats) — it
// needs pdftotext and a spellchecker, which the Next server never runs. This
// module is the part both sides share: what a report is keyed on, the hash of
// everything it depends on, and the queries pages and the assistant read.
//
// A report belongs to one of two subjects:
//   application        its tailored resume against its own posting
//   posting + variant  a base resume variant against a posting with no
//                      application yet (the tailoring hint)
import crypto from "node:crypto";
import { q, one, pool } from "./pool.mjs";

// Bump when scripts/lib/ats.mjs or the ATS vocabulary in
// scripts/lib/lexicon.mjs changes what a report would say: every stored
// report then reads as out of date and is recomputed on the next pass.
export const ATS_ENGINE = 4; // 4: on-call standing from the profile (migration 007). 3: knockouts read work authorization + clearance from the profile; headings read with their bullets; "U.S." no longer ends a sentence; "or related field" is not a degree substitute

export const ATS_WEIGHTS = { must: 3, duty: 2, nice: 1 };
export const ATS_FORMULA =
  "Rubric match = 100 × Σ(weight × points) ÷ Σ(weight), over the terms the posting names. " +
  "Weight: must-have 3, core duty 2, nice-to-have 1. " +
  "Points: the term is in an experience or project bullet 1.0, only in Skills or the summary 0.6, absent 0; " +
  "× 0.8 when the resume uses a synonym instead of the posting's own wording.";
export const ATS_MIN_ROWS = 3; // fewer extracted requirements, or fewer rubric terms, is too thin to score

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const resumeHash = (markdown) => sha(markdown ?? "");

/**
 * Everything a report depends on besides the resume text, read from the
 * database, as one hash. Used with resumeHash() to decide whether a stored
 * report is current, by the script that computes reports and by the pages
 * that show them.
 */
export async function atsContextHash({ posting_uid = null, application_slug = null }, db = pool()) {
  const posting = posting_uid
    ? await one(
        `SELECT title, company, source, url, location, remote, comp_min, comp_max, comp_interval,
                md5(coalesce(description_text, '')) AS text_md5
         FROM postings WHERE uid = $1`,
        [posting_uid],
        db
      )
    : null;
  const app = application_slug
    ? await one(
        `SELECT a.title, a.company, a.source, a.url, a.location,
                (SELECT md5(d.content) FROM application_documents d
                  WHERE d.application_slug = a.slug AND d.kind = 'posting') AS posting_doc_md5
         FROM applications a WHERE a.slug = $1`,
        [application_slug],
        db
      )
    : null;
  const rows = posting_uid
    ? await one(
        `SELECT md5(coalesce(string_agg(requirement || '|' || kind || '|' || coalesce(section, '') || '|' ||
                  coalesce(min_years::text, ''), E'\\n' ORDER BY position), '')) AS h
         FROM requirements WHERE worksheet_uid = $1`,
        [posting_uid],
        db
      )
    : null;
  const bank = await one(
    `SELECT md5(coalesce(string_agg(id || '|' || body || '|' || array_to_string(skills, ',') || '|' ||
              coalesce(strength, ''), E'\\n' ORDER BY id), '')) AS h
     FROM bank_entries WHERE NOT retired`,
    [],
    db
  );
  const who = await one(
    `SELECT p.name, p.email, p.phone, p.location, s.comp_floor,
            (SELECT md5(coalesce(string_agg(kind || ':' || term, ',' ORDER BY kind, term), ''))
               FROM filter_terms WHERE enabled AND kind IN ('metro', 'remote', 'foreign')) AS loc
     FROM profile p, settings s`,
    [],
    db
  );
  return sha(JSON.stringify([ATS_ENGINE, posting, app, rows?.h ?? null, bank.h, who]));
}

const HEAD = `id, application_slug, posting_uid, variant_id, resume_hash, input_hash, engine, rubric_match,
  rubric_state, parse_status, typo_count, knockout_flags, supported_missing_must, ai_domain, computed_at`;

/** Store (or refresh) a report for its subject and resume version. */
export async function saveAtsReport(r, db = pool()) {
  const vals = [
    r.application_slug ?? null, r.posting_uid ?? null, r.variant_id ?? null, r.resume_hash, r.input_hash,
    ATS_ENGINE, r.rubric_match ?? null, r.rubric_state, r.parse_status, r.typo_count ?? 0,
    r.knockout_flags ?? 0, r.supported_missing_must ?? 0, !!r.ai_domain, JSON.stringify(r.report),
  ];
  const conflict = r.application_slug
    ? "(application_slug, resume_hash) WHERE application_slug IS NOT NULL"
    : "(posting_uid, variant_id, resume_hash) WHERE variant_id IS NOT NULL";
  const row = await one(
    `INSERT INTO ats_reports (application_slug, posting_uid, variant_id, resume_hash, input_hash, engine,
       rubric_match, rubric_state, parse_status, typo_count, knockout_flags, supported_missing_must, ai_domain, report)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT ${conflict} DO UPDATE SET posting_uid = $2, input_hash = $5, engine = $6, rubric_match = $7,
       rubric_state = $8, parse_status = $9, typo_count = $10, knockout_flags = $11,
       supported_missing_must = $12, ai_domain = $13, report = $14, computed_at = now()
     RETURNING id`,
    vals,
    db
  );
  return row.id;
}

/** The stored report for this exact resume version, or null. */
export async function findAtsReport({ application_slug = null, posting_uid = null, variant_id = null, resume_hash }, db = pool()) {
  return application_slug
    ? one("SELECT * FROM ats_reports WHERE application_slug = $1 AND resume_hash = $2", [application_slug, resume_hash], db)
    : one("SELECT * FROM ats_reports WHERE posting_uid = $1 AND variant_id = $2 AND resume_hash = $3", [posting_uid, variant_id, resume_hash], db);
}

/**
 * An application's latest report plus whether it still describes the resume
 * and inputs as they are now. `history` is the rubric match of earlier resume
 * versions, newest first.
 */
export async function getApplicationAts(slug, db = pool()) {
  const rows = await q("SELECT * FROM ats_reports WHERE application_slug = $1 ORDER BY computed_at DESC, id DESC", [slug], db);
  if (!rows.length) return null;
  const resume = await one(
    "SELECT content FROM application_documents WHERE application_slug = $1 AND kind = 'resume'",
    [slug],
    db
  );
  const nowResume = resume ? resumeHash(resume.content) : null;
  const current = rows.find((r) => r.resume_hash === nowResume) ?? null;
  const latest = current ?? rows[0];
  let stale = null;
  if (!resume) stale = "the resume document is gone";
  else if (!current) stale = "the resume changed since this report";
  else if (current.input_hash !== sha(`${nowResume}|${await atsContextHash({ posting_uid: current.posting_uid, application_slug: slug }, db)}`)) {
    stale = "the posting, the bank or the report rules changed since this report";
  }
  return {
    ...latest,
    stale,
    history: rows
      .filter((r) => r.id !== latest.id)
      .slice(0, 6)
      .map((r) => ({ rubric_match: r.rubric_match, rubric_state: r.rubric_state, computed_at: r.computed_at })),
  };
}

/** The input hash a report for this subject would carry right now. */
export async function atsInputHash({ resume_hash, posting_uid = null, application_slug = null }, db = pool()) {
  return sha(`${resume_hash}|${await atsContextHash({ posting_uid, application_slug }, db)}`);
}

/** Latest report per base variant for one posting, best rubric match first. */
export async function listPostingAts(uid, db = pool()) {
  const rows = await q(
    `SELECT DISTINCT ON (r.variant_id) r.*, v.title AS variant_title, v.track_id,
            (encode(sha256(convert_to(v.content, 'UTF8')), 'hex') <> r.resume_hash) AS variant_changed
     FROM ats_reports r JOIN resume_variants v ON v.id = r.variant_id
     WHERE r.posting_uid = $1 AND r.variant_id IS NOT NULL
     ORDER BY r.variant_id, r.computed_at DESC, r.id DESC`,
    [uid],
    db
  );
  return rows.sort((a, b) => (b.rubric_match ?? -1) - (a.rubric_match ?? -1) || String(a.variant_id).localeCompare(b.variant_id));
}

/**
 * The one ATS line a list shows per posting: the application's report when
 * the posting has one, else the best base variant. Map of uid -> { match,
 * state, via, variant_id?, track?, slug?, parse, typos, ai }.
 */
export async function atsByPosting(db = pool()) {
  const rows = await q(
    `SELECT DISTINCT ON (coalesce(r.application_slug, r.posting_uid || '/' || r.variant_id))
            ${HEAD.split(",").map((c) => `r.${c.trim()}`).join(", ")}, v.track_id
     FROM ats_reports r LEFT JOIN resume_variants v ON v.id = r.variant_id
     WHERE r.posting_uid IS NOT NULL
     ORDER BY coalesce(r.application_slug, r.posting_uid || '/' || r.variant_id), r.computed_at DESC, r.id DESC`,
    [],
    db
  );
  const out = new Map();
  const line = (r) => ({
    match: r.rubric_match, state: r.rubric_state, parse: r.parse_status, typos: r.typo_count, ai: r.ai_domain,
    via: r.application_slug ? "application" : "variant", slug: r.application_slug, variant_id: r.variant_id,
    track: r.track_id,
  });
  for (const r of rows) {
    const cur = out.get(r.posting_uid);
    const next = line(r);
    // an application's own resume always wins over a base variant
    if (!cur || (next.via === "application" && cur.via !== "application") ||
        (next.via === cur.via && (next.match ?? -1) > (cur.match ?? -1))) {
      out.set(r.posting_uid, next);
    }
  }
  return out;
}

/** Latest report headline per application slug (Pipeline, Today). */
export async function atsByApplication(db = pool()) {
  const rows = await q(
    `SELECT DISTINCT ON (r.application_slug) ${HEAD.split(",").map((c) => `r.${c.trim()}`).join(", ")},
            r.report -> 'missing' -> 'supported' AS supported,
            r.report -> 'parse' -> 'items' AS parse_items,
            r.report -> 'typos' AS typos,
            (SELECT encode(sha256(convert_to(d.content, 'UTF8')), 'hex') FROM application_documents d
              WHERE d.application_slug = r.application_slug AND d.kind = 'resume') AS resume_now
     FROM ats_reports r WHERE r.application_slug IS NOT NULL
     ORDER BY r.application_slug, r.computed_at DESC, r.id DESC`,
    [],
    db
  );
  return new Map(rows.map((r) => [r.application_slug, { ...r, stale: r.resume_now !== r.resume_hash }]));
}
