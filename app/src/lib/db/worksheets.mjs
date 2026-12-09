// Fit-scoring worksheets. Storage is
// normalized — worksheets / requirements / evidence / fit_scores — but
// scripts keep working with the same document shape the YAML had:
//
//   { posting, candidate_span, requirements: [{requirement, kind, section,
//     min_years?, status, needs_review, note?, keywords, matched_evidence}],
//     score: {formula, points_per_row, must_coverage, nice_coverage,
//     modifiers, value}, gaps, needs_review_count }
//
// getWorksheet() builds that document from rows; saveWorksheet() writes one
// back. The arithmetic lives here so scripts/score-posting and the web UI's
// row editor recompute identically.
import YAML from "yaml";
import { q, one, exec, tx, pool } from "./pool.mjs";
import * as v from "./validate.mjs";

export const ROW_STATUSES = ["strong", "partial", "gap"];
export const POINTS = { strong: 1, partial: 0.5, gap: 0 };
const r2 = (x) => Math.round(x * 100) / 100;

export function computeScore(rows, modifiers) {
  const of = (kind) => rows.filter((r) => r.kind === kind);
  const cov = (rs) => (rs.length ? r2(rs.reduce((s, r) => s + (POINTS[r.status] ?? 0), 0) / rs.length) : null);
  const must = cov(of("must"));
  const nice = cov(of("nice"));
  const base = nice == null ? 10 * (must ?? 0) : 10 * (0.75 * (must ?? 0) + 0.25 * nice);
  const modSum = modifiers.reduce((s, m) => s + m.value, 0);
  const value = r2(Math.min(10, Math.max(0, base + modSum)));
  return {
    formula:
      nice == null
        ? "10 * must_coverage + modifiers  (no nice-to-have section found)"
        : "10 * (0.75 * must_coverage + 0.25 * nice_coverage) + modifiers",
    points_per_row: "strong=1, partial=0.5, gap=0; coverage = mean over rows of that kind",
    must_coverage: must,
    nice_coverage: nice,
    modifiers,
    value,
  };
}

export function namedGaps(rows) {
  return rows
    .filter((r) => r.status === "gap")
    .map((r) => ({
      requirement: r.requirement.slice(0, 120),
      why:
        r.note ??
        `no bank evidence for: ${(r.keywords ?? []).map((k) => k.keyword).join(", ") || "(no keywords recognized)"}`,
    }));
}

const REQ_KEYS = new Set([
  "requirement", "kind", "section", "min_years", "status", "needs_review", "note", "keywords", "matched_evidence",
]);
const EV_KEYS = new Set(["entry", "role", "strength", "text"]);
const DOC_KEYS = new Set(["posting", "candidate_span", "requirements", "score", "gaps", "needs_review_count"]);
const rest = (obj, known) => Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => !known.has(k)));

/** Check a worksheet document is storable; throws ValidationError otherwise. */
export function validateWorksheetDoc(doc) {
  const bad = (m) => {
    throw new v.ValidationError(`worksheet: ${m}`);
  };
  if (!doc || typeof doc !== "object") bad("not a mapping");
  if (!doc.posting?.uid) bad("posting.uid is missing");
  if (!Array.isArray(doc.requirements)) bad("requirements must be a list");
  doc.requirements.forEach((r, i) => {
    const n = i + 1;
    if (typeof r?.requirement !== "string" || !r.requirement.trim()) bad(`row ${n}: requirement text is missing`);
    if (!["must", "nice"].includes(r.kind)) bad(`row ${n}: kind must be must or nice`);
    if (!ROW_STATUSES.includes(r.status)) bad(`row ${n}: status must be strong, partial or gap`);
    if (r.min_years != null && !Number.isFinite(Number(r.min_years))) bad(`row ${n}: min_years must be a number`);
    if (!Array.isArray(r.keywords ?? [])) bad(`row ${n}: keywords must be a list`);
    if (!Array.isArray(r.matched_evidence ?? [])) bad(`row ${n}: matched_evidence must be a list`);
    for (const e of r.matched_evidence ?? []) {
      if (!e?.entry || typeof e.entry !== "string") bad(`row ${n}: an evidence item has no bank entry id`);
    }
  });
  for (const m of doc.score?.modifiers ?? []) {
    if (!Number.isFinite(Number(m?.value))) bad("a score modifier has a non-numeric value");
  }
  return doc;
}

/** Worksheet as the YAML-shaped document, or null. */
export async function getWorksheet(uid, db = pool()) {
  const w = await one("SELECT * FROM worksheets WHERE uid = $1", [uid], db);
  if (!w) return null;
  const reqs = await q("SELECT * FROM requirements WHERE worksheet_uid = $1 ORDER BY position", [uid], db);
  const ev = await q(
    `SELECT e.* FROM evidence e JOIN requirements r ON r.id = e.requirement_id
     WHERE r.worksheet_uid = $1 ORDER BY e.requirement_id, e.position`,
    [uid],
    db
  );
  const byReq = new Map();
  for (const e of ev) {
    (byReq.get(e.requirement_id) ?? byReq.set(e.requirement_id, []).get(e.requirement_id)).push({
      entry: e.bank_entry_id,
      role: e.role,
      strength: e.strength,
      text: e.text,
      ...e.extra,
    });
  }
  return {
    posting: { ...w.posting, scored_at: w.scored_at },
    candidate_span: w.candidate_span,
    requirements: reqs.map((r) => ({
      requirement: r.requirement,
      kind: r.kind,
      section: r.section,
      ...(r.min_years != null ? { min_years: r.min_years } : {}),
      status: r.status,
      needs_review: r.needs_review,
      ...(r.note != null ? { note: r.note } : {}),
      ...r.extra,
      keywords: r.keywords,
      matched_evidence: byReq.get(r.id) ?? [],
    })),
    score: {
      formula: w.formula,
      points_per_row: w.points_per_row,
      must_coverage: w.must_coverage,
      nice_coverage: w.nice_coverage,
      modifiers: w.modifiers,
      value: w.score,
    },
    gaps: w.gaps,
    needs_review_count: w.needs_review_count,
    ...w.extra,
  };
}

/**
 * Store a worksheet document (replacing any previous version of it) and
 * append a fit_scores history row. Every cited bank entry id must exist —
 * the evidence FK refuses a citation of a fact that is not in the bank.
 */
export async function saveWorksheet(doc, { reason = "scored", updatedAt = null } = {}) {
  validateWorksheetDoc(doc);
  const uid = doc.posting.uid;
  const { scored_at, ...postingSnap } = doc.posting;
  const scoredAt = scored_at ?? new Date().toISOString();
  const score = doc.score ?? {};
  return tx(async (db) => {
    const p = await one("SELECT uid FROM postings WHERE uid = $1", [uid], db);
    await exec(
      `INSERT INTO worksheets (uid, posting_uid, posting, scored_at, candidate_span, score, must_coverage,
         nice_coverage, formula, points_per_row, modifiers, gaps, needs_review_count, extra, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, coalesce($15, now()))
       ON CONFLICT (uid) DO UPDATE SET posting_uid = $2, posting = $3, scored_at = $4, candidate_span = $5,
         score = $6, must_coverage = $7, nice_coverage = $8, formula = $9, points_per_row = $10,
         modifiers = $11, gaps = $12, needs_review_count = $13, extra = $14`,
      [
        uid, p?.uid ?? null, JSON.stringify(postingSnap), scoredAt,
        doc.candidate_span == null ? null : JSON.stringify(doc.candidate_span),
        score.value ?? 0, score.must_coverage ?? null, score.nice_coverage ?? null,
        score.formula ?? null, score.points_per_row ?? null,
        JSON.stringify(score.modifiers ?? []), JSON.stringify(doc.gaps ?? []),
        doc.needs_review_count ?? doc.requirements.filter((r) => r.needs_review).length,
        JSON.stringify(rest(doc, DOC_KEYS)), updatedAt,
      ],
      db
    );
    await exec("DELETE FROM requirements WHERE worksheet_uid = $1", [uid], db);
    for (const [i, r] of doc.requirements.entries()) {
      const row = await one(
        `INSERT INTO requirements (worksheet_uid, position, requirement, kind, section, min_years, status,
           needs_review, note, keywords, extra)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          uid, i + 1, r.requirement, r.kind, r.section ?? null, r.min_years ?? null, r.status,
          !!r.needs_review, r.note ?? null, JSON.stringify(r.keywords ?? []), JSON.stringify(rest(r, REQ_KEYS)),
        ],
        db
      );
      for (const [j, e] of (r.matched_evidence ?? []).entries()) {
        try {
          await exec(
            `INSERT INTO evidence (requirement_id, position, bank_entry_id, role, strength, text, extra)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [row.id, j + 1, e.entry, e.role ?? null, e.strength ?? null, e.text ?? null, JSON.stringify(rest(e, EV_KEYS))],
            db
          );
        } catch (err) {
          if (err.code === "23503") {
            throw new v.ValidationError(
              `worksheet ${uid} row ${i + 1} cites bank entry "${e.entry}", which does not exist in the bank`
            );
          }
          throw err;
        }
      }
    }
    await exec(
      `INSERT INTO fit_scores (worksheet_uid, scored_at, score, must_coverage, nice_coverage, modifiers, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [uid, scoredAt, score.value ?? 0, score.must_coverage ?? null, score.nice_coverage ?? null,
        JSON.stringify(score.modifiers ?? []), reason],
      db
    );
    return uid;
  });
}

/** Redo ONLY the arithmetic from the row statuses (scripts/score-posting --recompute). */
export async function recomputeWorksheet(uid, { reason = "recompute" } = {}) {
  const doc = await getWorksheet(uid);
  if (!doc) return null;
  doc.score = computeScore(doc.requirements, doc.score?.modifiers ?? []);
  doc.gaps = namedGaps(doc.requirements);
  doc.needs_review_count = doc.requirements.filter((r) => r.needs_review).length;
  doc.posting.scored_at = new Date().toISOString();
  await saveWorksheet(doc, { reason });
  return doc;
}

/** Hand-adjudicate one row from the web UI, then recompute. */
export async function updateRequirementRow(uid, position, input) {
  const status = v.oneOf(input.status, "Status", ROW_STATUSES, { required: true });
  const note = v.str(input.note, "Note", { max: 4000 });
  const n = await exec(
    `UPDATE requirements SET status = $3, needs_review = $4, note = $5
     WHERE worksheet_uid = $1 AND position = $2`,
    [uid, v.int(position, "Row", { min: 1, required: true }), status, v.bool(input.needs_review), note]
  );
  if (!n) throw new v.ValidationError(`worksheet ${uid} has no row ${position}`);
  return recomputeWorksheet(uid, { reason: "row-edit" });
}

const header = (uid) => `# Fit-scoring worksheet for ${uid} — exported from the database (heuristic, no LLM).
# Edit \`status:\` (strong/partial/gap), \`needs_review:\` and \`note:\` on rows; the
# score block, gaps and needs_review_count are recomputed from the statuses.
# Evidence entries reference experience-bank entries by id.
`;

/** YAML text of a worksheet document (source view, headless checkout, CLI). */
export function worksheetYaml(doc) {
  return header(doc.posting.uid) + YAML.stringify(doc, { lineWidth: 110 });
}

/** Parse + validate YAML text back into a worksheet document. */
export function parseWorksheetYaml(textIn) {
  const parsed = YAML.parseDocument(textIn);
  if (parsed.errors.length) throw new v.ValidationError(`worksheet YAML did not parse: ${parsed.errors[0].message}`);
  return validateWorksheetDoc(parsed.toJS());
}

export async function scoreHistory(uid, db = pool()) {
  return q("SELECT * FROM fit_scores WHERE worksheet_uid = $1 ORDER BY scored_at DESC, id DESC LIMIT 50", [uid], db);
}
