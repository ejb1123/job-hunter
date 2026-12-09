// Feedback about the app and the assistant (db/migrations/002_assistant.sql):
// filed by the assistant's submit_feedback tool or by the user from the panel, read
// on /feedback and with `scripts/jh feedback`. Open items are the backlog a
// dev session starts from.
import { q, one, exec, tx, pool, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";

// assistant: the in-app assistant on its own initiative (the only source the
// daily cap counts); user: the user, or the assistant filing because the user asked it to
// (never capped); dev: Claude Code dev sessions (scripts/jh feedback add).
export const FEEDBACK_SOURCES = ["assistant", "user", "dev"];
export const FEEDBACK_KINDS = ["bug", "friction", "missing_capability", "idea", "assistant_behavior"];
export const FEEDBACK_STATUSES = ["open", "accepted", "done", "wontfix"];
export const FEEDBACK_KIND_LABELS = {
  bug: "bug",
  friction: "friction",
  missing_capability: "missing",
  idea: "idea",
  assistant_behavior: "assistant",
};
export const MAX_NEW_FEEDBACK_PER_DAY = 15; // rows the assistant files on its own initiative; repeats still bump

const EVIDENCE_KEYS = ["thread_id", "message_id", "tool", "error", "posting_uid", "application_slug", "page", "quote", "excerpt"];

function cleanEvidence(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const k of EVIDENCE_KEYS) {
    const val = input[k];
    if (val == null || val === "") continue;
    if (k === "thread_id" || k === "message_id") {
      const n = Number(val);
      if (Number.isInteger(n) && n > 0) out[k] = n;
    } else out[k] = String(val).slice(0, 2000);
  }
  return out;
}

const words = (s) =>
  new Set(String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2));
/** Same thing said twice: one summary contains the other, or most words are shared. */
export function similarSummary(a, b) {
  const x = String(a).toLowerCase().trim();
  const y = String(b).toLowerCase().trim();
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const A = words(x);
  const B = words(y);
  if (!A.size || !B.size) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / (A.size + B.size - shared) >= 0.6;
}
const normArea = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim().replace(/\/+$/, "");

/**
 * File feedback. A near-duplicate of an OPEN item (same kind and area,
 * similar summary) bumps that item instead: occurrences + 1, last_seen_at,
 * the new details appended, the new evidence kept under evidence.more.
 * Assistant-filed NEW rows are capped per day; past the cap only bumps happen.
 * Returns { id, created, occurrences, capped? }.
 */
export async function submitFeedback(input) {
  const source = v.oneOf(input.source, "Source", FEEDBACK_SOURCES, { required: true });
  const kind = v.oneOf(input.kind, "Kind", FEEDBACK_KINDS, { required: true });
  const area = v.str(input.area, "Area", { max: 200 }) ?? "";
  const summary = v.str(String(input.summary ?? "").replace(/\s+/g, " "), "Summary", { max: 300, required: true });
  const details = v.text(input.details, "Details", { max: 20_000 }).trim();
  const evidence = cleanEvidence(input.evidence);
  return tx(async (db) => {
    await db.query("LOCK TABLE feedback IN SHARE ROW EXCLUSIVE MODE");
    const open = await q("SELECT * FROM feedback WHERE status IN ('open', 'accepted') AND kind = $1 ORDER BY id", [kind], db);
    const dup = open.find((f) => normArea(f.area) === normArea(area) && similarSummary(f.summary, summary));
    if (dup) {
      const stamp = `[${localDay()}, ${source}]`;
      const more = [...(dup.evidence.more ?? []), ...(Object.keys(evidence).length ? [evidence] : [])].slice(-10);
      const row = await one(
        `UPDATE feedback SET occurrences = occurrences + 1, last_seen_at = now(),
           details = CASE WHEN $2 = '' THEN details ELSE trim(details || E'\n\n' || $3 || ' ' || $2) END,
           evidence = $4
         WHERE id = $1 RETURNING id, occurrences`,
        [dup.id, details, stamp, JSON.stringify({ ...dup.evidence, ...(more.length ? { more } : {}) })],
        db
      );
      return { id: row.id, created: false, occurrences: row.occurrences };
    }
    if (source === "assistant") {
      const today = (await one(
        "SELECT count(*) AS n FROM feedback WHERE source = 'assistant' AND (created_at AT TIME ZONE current_setting('TimeZone'))::date = $1",
        [localDay()],
        db
      )).n;
      if (today >= MAX_NEW_FEEDBACK_PER_DAY) return { id: null, created: false, capped: true, occurrences: 0 };
    }
    const row = await one(
      `INSERT INTO feedback (source, kind, area, summary, details, evidence) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [source, kind, area, summary, details, JSON.stringify(evidence)],
      db
    );
    return { id: row.id, created: true, occurrences: 1 };
  });
}

/** opts: { status ('open' default | a status | 'all'), kind, source } */
export async function listFeedback(opts = {}, db = pool()) {
  const where = [];
  const params = [];
  const add = (sql, val) => {
    params.push(val);
    where.push(sql.replace("?", `$${params.length}`));
  };
  const status = opts.status ?? "open";
  if (status !== "all") add("status = ?", v.oneOf(status, "Status", FEEDBACK_STATUSES, { required: true }));
  if (opts.kind) add("kind = ?", v.oneOf(opts.kind, "Kind", FEEDBACK_KINDS));
  if (opts.source) add("source = ?", v.oneOf(opts.source, "Source", FEEDBACK_SOURCES));
  return q(
    `SELECT * FROM feedback ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY (status IN ('open', 'accepted')) DESC, last_seen_at DESC, id DESC LIMIT 500`,
    params,
    db
  );
}

export async function getFeedback(id, db = pool()) {
  return one("SELECT * FROM feedback WHERE id = $1", [v.int(id, "Feedback id", { min: 1, required: true })], db);
}

export async function feedbackCounts(db = pool()) {
  const rows = await q("SELECT status, count(*) AS n FROM feedback GROUP BY status", [], db);
  const out = Object.fromEntries(FEEDBACK_STATUSES.map((s) => [s, 0]));
  for (const r of rows) out[r.status] = r.n;
  return out;
}

/** Change status; `resolution` says what was done (the commit hash when a change fixed it). */
export async function setFeedbackStatus(id, status, resolution, db = pool()) {
  const st = v.oneOf(status, "Status", FEEDBACK_STATUSES, { required: true });
  const note = v.str(resolution, "Resolution", { max: 2000 });
  const closed = st === "done" || st === "wontfix";
  const n = await exec(
    `UPDATE feedback SET status = $2, resolution = coalesce($3, resolution),
       resolved_at = CASE WHEN $4 THEN coalesce(resolved_at, now()) END
     WHERE id = $1`,
    [v.int(id, "Feedback id", { min: 1, required: true }), st, note, closed],
    db
  );
  if (!n) throw new v.ValidationError(`No feedback item ${id}`);
}
