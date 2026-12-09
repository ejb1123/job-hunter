// Scraped job postings (was the SQLite index). Full-text search is the
// generated `search` tsvector column (title + company weighted highest).
import { q, one, exec, tx, pool } from "./pool.mjs";
import * as v from "./validate.mjs";
import { parsePay, payLabel } from "../pay.mjs";

export const dedupeKey = (company, title) =>
  `${String(company).toLowerCase().replace(/[^a-z0-9]+/g, "")}|${String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")}`;

/** Normalize a source's posted-at value to an ISO timestamp (or null). A bare
 *  date becomes 12:00 UTC of that date, so the calendar day holds in the US. */
export function normalizePostedAt(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00.000Z`;
  // A timestamp with no zone is taken as UTC (JS would read it as local).
  const iso = /^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(s) ? `${s}Z` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function ageDays(p) {
  const ref = p.posted_at ?? p.first_seen;
  if (!ref) return null;
  const ms = Date.now() - new Date(ref).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86400000)) : null;
}

// Compensation as far as we know it: comp_min/comp_max are an ANNUAL band,
// either shipped by the source as structured fields or read out of the
// description text by lib/pay.mjs (comp_source says which; that band is what
// gates autopilot's comp floor). Failing both, the raw salary text some
// sources carry — display-only.
export function compDisplay(p) {
  if (p.comp_min != null || p.comp_max != null) {
    const f = (n) => `$${Number(n).toLocaleString("en-US")}`;
    if (p.comp_max == null) return `${f(p.comp_min)}+`;
    return `${p.comp_min == null ? "?" : f(p.comp_min)}-${f(p.comp_max)}`;
  }
  const t = p.raw?.compensation ?? p.raw?.salary ?? null;
  return t == null ? null : typeof t === "string" ? t : JSON.stringify(t);
}

const LIST_COLUMNS = `
  p.uid, p.source, p.company, p.title, p.url, p.location, p.remote, p.posted_at, p.first_seen,
  p.last_seen, p.comp_min, p.comp_max, p.comp_source, p.comp_interval, p.comp_text, p.raw, p.dismissed, p.dismissed_reason, p.duplicate_of,
  NULLIF(array_to_string(p.tracks, ','), '') AS track,
  a.slug AS application_slug,
  w.score AS fit_score, w.needs_review_count AS fit_needs_review,
  jsonb_array_length(w.gaps) AS fit_gaps,
  (SELECT count(*) FROM requirements r WHERE r.worksheet_uid = w.uid) AS fit_rows`;

const LIST_JOINS = `
  FROM postings p
  LEFT JOIN worksheets w ON w.uid = p.uid
  LEFT JOIN LATERAL (
    SELECT slug FROM applications WHERE posting_uid = p.uid ORDER BY created_at, slug LIMIT 1
  ) a ON true`;

function shape(r) {
  const { fit_score, fit_needs_review, fit_gaps, fit_rows, raw, ...p } = r;
  return {
    ...p,
    age: ageDays(p),
    comp: compDisplay({ ...p, raw }),
    // How many requirement rows the score rests on: a score over too few
    // rows is not comparable to one over many.
    fit: fit_score == null ? null : { score: fit_score, needsReview: fit_needs_review ?? 0, gaps: fit_gaps ?? 0, rows: fit_rows ?? 0 },
  };
}

export const POSTING_STATES = ["open", "dismissed", "duplicates", "all"];

/**
 * Browse postings. opts: { search, track, source, state = 'open', limit }.
 * state: open (not dismissed, not a duplicate) | dismissed | duplicates | all.
 */
export async function listPostings(opts = {}, db = pool()) {
  const where = [];
  const params = [];
  const add = (sql, val) => {
    params.push(val);
    where.push(sql.replace("?", `$${params.length}`));
  };
  const state = POSTING_STATES.includes(opts.state) ? opts.state : "open";
  if (state === "open") where.push("NOT p.dismissed AND p.duplicate_of IS NULL");
  else if (state === "dismissed") where.push("p.dismissed");
  else if (state === "duplicates") where.push("p.duplicate_of IS NOT NULL");
  if (opts.track) add("? = ANY(p.tracks)", String(opts.track).toLowerCase());
  if (opts.source) add("p.source = ?", String(opts.source));
  let order = "coalesce(p.posted_at, p.first_seen) DESC, p.uid";
  const search = String(opts.search ?? "").trim().slice(0, 200);
  if (search) {
    params.push(search);
    const n = params.length;
    // Full-text first; the ILIKE arm catches partial words ("kube", "sonic").
    where.push(
      `(p.search @@ websearch_to_tsquery('english', $${n})
        OR p.title ILIKE '%' || $${n} || '%' OR p.company ILIKE '%' || $${n} || '%')`
    );
    order = `ts_rank(p.search, websearch_to_tsquery('english', $${n})) DESC, ${order}`;
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 2000, 1), 5000);
  const rows = await q(
    `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY ${order} LIMIT ${limit}`,
    params,
    db
  );
  return rows.map(shape);
}

export async function getPosting(uid, db = pool()) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(String(uid))) return null;
  const r = await one(
    `SELECT ${LIST_COLUMNS}, p.description_text, p.dedupe_key, p.dismissed_at ${LIST_JOINS} WHERE p.uid = $1`,
    [uid],
    db
  );
  return r ? { ...shape(r), raw: r.raw } : null;
}

export async function postingCounts(db = pool()) {
  return one(
    `SELECT count(*) AS total,
       count(*) FILTER (WHERE NOT dismissed AND duplicate_of IS NULL) AS open,
       count(*) FILTER (WHERE dismissed) AS dismissed,
       count(*) FILTER (WHERE duplicate_of IS NOT NULL) AS duplicates,
       count(*) FILTER (WHERE NOT dismissed AND duplicate_of IS NULL
                          AND coalesce(posted_at, first_seen) >= now() - interval '7 days') AS fresh
     FROM postings`,
    [],
    db
  );
}

export async function postingSources(db = pool()) {
  return (await q("SELECT DISTINCT source FROM postings ORDER BY source", [], db)).map((r) => r.source);
}

/**
 * The annual band to store for a posting: the source's structured fields when
 * it shipped any, else whatever lib/pay.mjs reads out of the text (the
 * description, plus the title for HN, whose header line carries the pay).
 * Returns { comp_min, comp_max, comp_source, comp_interval, comp_text }, all
 * null when neither has a band.
 */
export function compFor(p) {
  if (p.comp_min != null || p.comp_max != null) {
    return { comp_min: p.comp_min ?? null, comp_max: p.comp_max ?? null, comp_source: "source", comp_interval: "year", comp_text: null };
  }
  const raw = p.raw?.compensation ?? p.raw?.salary ?? null;
  const pay = parsePay(
    [p.source === "hn" ? p.title : null, typeof raw === "string" ? `Compensation: ${raw}` : null, p.description_text]
      .filter(Boolean)
      .join("\n")
  );
  if (!pay) return { comp_min: null, comp_max: null, comp_source: null, comp_interval: null, comp_text: null };
  return {
    comp_min: pay.annual_min,
    comp_max: pay.annual_max,
    comp_source: "description",
    comp_interval: pay.interval,
    comp_text: `${payLabel(pay)} — "${pay.text}"`.slice(0, 600),
  };
}

/**
 * Insert or refresh one scraped posting (scripts/scrape keep()). Returns
 * 'added' | 'updated' | 'skipped' (same URL already stored under another uid).
 * A band the source ships always wins; a band parsed from the description is
 * re-read on every pass (the text can change) and never replaces a source one.
 */
export async function upsertPosting(p, db = pool()) {
  const tracks = String(p.track ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const existing = await one("SELECT uid, source, raw, comp_source FROM postings WHERE uid = $1", [p.uid], db);
  const c = compFor(existing ? { ...p, source: existing.source, raw: p.raw ?? existing.raw } : p);
  if (existing) {
    const keepSource = existing.comp_source === "source" && c.comp_source !== "source";
    await exec(
      `UPDATE postings SET title = $2, location = $3, remote = $4, posted_at = $5, last_seen = now(),
         description_text = $6, tracks = $7
         ${keepSource ? "" : ", comp_min = $8, comp_max = $9, comp_source = $10, comp_interval = $11, comp_text = $12"}
       WHERE uid = $1`,
      [p.uid, p.title, p.location, !!p.remote, normalizePostedAt(p.posted_at), p.description_text ?? null, tracks,
        ...(keepSource ? [] : [c.comp_min, c.comp_max, c.comp_source, c.comp_interval, c.comp_text])],
      db
    );
    return "updated";
  }
  const n = await exec(
    `INSERT INTO postings (uid, source, company, title, url, location, remote, posted_at, raw,
       description_text, dedupe_key, tracks, comp_min, comp_max, comp_source, comp_interval, comp_text)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     ON CONFLICT (url) DO NOTHING`,
    [p.uid, p.source, p.company, p.title, p.url, p.location, !!p.remote, normalizePostedAt(p.posted_at),
      p.raw == null ? null : JSON.stringify(p.raw), p.description_text ?? null,
      dedupeKey(p.company, p.title), tracks, c.comp_min, c.comp_max, c.comp_source, c.comp_interval, c.comp_text],
    db
  );
  return n ? "added" : "skipped";
}

/**
 * Re-read pay from the stored text of every posting whose band did not come
 * from its source (the one-time backfill, and after a parser change). With
 * dryRun nothing is written. Returns the rows it parsed, for reading.
 */
export async function reparsePay({ dryRun = false } = {}, db = pool()) {
  const rows = await q(
    `SELECT uid, source, company, title, raw, description_text, comp_min, comp_max, comp_source
     FROM postings WHERE comp_source IS DISTINCT FROM 'source' ORDER BY source, uid`,
    [],
    db
  );
  const out = [];
  for (const r of rows) {
    const c = compFor({ ...r, comp_min: null, comp_max: null });
    const changed = c.comp_min !== r.comp_min || c.comp_max !== r.comp_max || c.comp_source !== r.comp_source;
    if (c.comp_source) out.push({ uid: r.uid, company: r.company, ...c, changed });
    else if (r.comp_source) out.push({ uid: r.uid, company: r.company, ...c, changed, cleared: true });
    if (changed && !dryRun) {
      await exec(
        "UPDATE postings SET comp_min = $2, comp_max = $3, comp_source = $4, comp_interval = $5, comp_text = $6 WHERE uid = $1",
        [r.uid, c.comp_min, c.comp_max, c.comp_source, c.comp_interval, c.comp_text],
        db
      );
    }
  }
  return { scanned: rows.length, parsed: out };
}

// Direct ATS boards (rank 0) beat USAJOBS (1) beat aggregators and the
// LinkedIn/Indeed sidecar (2) beat HN one-liners (3): a posting found both on
// a company board and on LinkedIn keeps the board version.
const SOURCE_RANK = {
  greenhouse: 0, lever: 0, ashby: 0, workday: 0, smartrecruiters: 0,
  usajobs: 1, remotive: 2, themuse: 2, linkedin: 2, indeed: 2, hn: 3,
};

/** Recompute duplicate_of from scratch (idempotent). Returns duplicates marked. */
export async function dedupePostings() {
  return tx(async (db) => {
    await exec("UPDATE postings SET duplicate_of = NULL WHERE duplicate_of IS NOT NULL", [], db);
    const rows = await q(
      `SELECT uid, source, first_seen, dedupe_key FROM postings
       WHERE dedupe_key IN (SELECT dedupe_key FROM postings WHERE dedupe_key IS NOT NULL
                            GROUP BY dedupe_key HAVING count(*) > 1)`,
      [],
      db
    );
    const groups = new Map();
    for (const r of rows) (groups.get(r.dedupe_key) ?? groups.set(r.dedupe_key, []).get(r.dedupe_key)).push(r);
    let dups = 0;
    for (const members of groups.values()) {
      members.sort(
        (a, b) =>
          (SOURCE_RANK[a.source] ?? 9) - (SOURCE_RANK[b.source] ?? 9) ||
          String(a.first_seen).localeCompare(String(b.first_seen)) ||
          a.uid.localeCompare(b.uid)
      );
      for (const m of members.slice(1)) {
        await exec("UPDATE postings SET duplicate_of = $1 WHERE uid = $2", [members[0].uid, m.uid], db);
        dups++;
      }
    }
    return dups;
  });
}

/** Dismiss (hide) or restore a posting. Nothing is deleted. */
export async function setPostingDismissed(uid, dismissed, reason = null, db = pool()) {
  const n = await exec(
    `UPDATE postings SET dismissed = $2,
       dismissed_at = CASE WHEN $2 THEN now() END,
       dismissed_reason = CASE WHEN $2 THEN $3::text END
     WHERE uid = $1`,
    [uid, !!dismissed, v.str(reason, "Reason", { max: 500 })],
    db
  );
  if (!n) throw new v.ValidationError(`No posting "${uid}"`);
}

/** Track-matched live postings with the fields autopilot's gates need. */
export async function listAutopilotCandidates(db = pool()) {
  return q(
    `SELECT p.uid, p.company, p.title, p.comp_min, p.comp_max, p.comp_source, p.comp_text, p.raw,
       (SELECT slug FROM applications WHERE posting_uid = p.uid ORDER BY created_at LIMIT 1) AS application_slug,
       (w.uid IS NOT NULL) AS scored
     FROM postings p LEFT JOIN worksheets w ON w.uid = p.uid
     WHERE NOT p.dismissed AND p.duplicate_of IS NULL AND cardinality(p.tracks) > 0`,
    [],
    db
  );
}

/** Re-attach applications and worksheets whose posting row (re)appeared. */
export async function relinkPostings(db = pool()) {
  const a = await exec(
    `UPDATE applications SET posting_uid = posting_ref
     WHERE posting_uid IS NULL AND posting_ref IN (SELECT uid FROM postings)`,
    [],
    db
  );
  const w = await exec(
    "UPDATE worksheets SET posting_uid = uid WHERE posting_uid IS NULL AND uid IN (SELECT uid FROM postings)",
    [],
    db
  );
  return a + w;
}
