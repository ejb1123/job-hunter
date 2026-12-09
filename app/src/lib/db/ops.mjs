// Operational records: the run registry, the headless-claude quota ledger,
// autopilot's daily ledger, digests, FACTS-NEEDED, resume variants and
// free-standing documents.
import fs from "node:fs";
import path from "node:path";
import { q, one, exec, tx, pool, repoRoot, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";

// ---------------------------------------------------------------- runs

export const runsDir = () => path.join(repoRoot(), "runs");
export const runLogPath = (id) => path.join(runsDir(), id, "log.txt");

export function newRunId(action, arg) {
  const ts = new Date().toISOString().replace(/[:.]/g, "").replace("T", "-").slice(0, 15);
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  const argPart = arg ? `-${String(arg).replace(/[^a-zA-Z0-9-]+/g, "").slice(0, 40)}` : "";
  return `${ts}-${action}${argPart}-${suffix}`;
}

export async function createRun({ id, action, arg = null, extra = [] }, db = pool()) {
  await exec(
    "INSERT INTO runs (id, action, arg, extra, status) VALUES ($1, $2, $3, $4, 'running')",
    [id, action, arg, JSON.stringify(extra)],
    db
  );
}

export async function updateRun(id, patch, db = pool()) {
  const allowed = ["status", "pid", "exit_code", "note", "error", "log", "ended_at"];
  const cols = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!cols.length) return;
  await exec(
    `UPDATE runs SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE id = $1`,
    [id, ...cols.map((c) => patch[c])],
    db
  );
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Field names the UI has always used (startedAt/endedAt/exitCode).
const shapeRun = ({ log, ...r }) => ({
  id: r.id,
  action: r.action,
  arg: r.arg,
  extra: r.extra,
  status: r.status,
  pid: r.pid,
  exitCode: r.exit_code,
  note: r.note,
  error: r.error,
  startedAt: r.started_at,
  endedAt: r.ended_at,
});

// A "running" run whose wrapper pid is gone died without recording its exit
// (reboot, kill -9). Surface it instead of showing "running" forever.
async function settle(r, db) {
  if (r.status === "running" && r.pid != null && !pidAlive(r.pid)) {
    const note = "wrapper process gone without recording exit";
    await exec("UPDATE runs SET status = 'stale', note = $2 WHERE id = $1 AND status = 'running'", [r.id, note], db);
    return { ...r, status: "stale", note };
  }
  return r;
}

const RUN_COLS = "id, action, arg, extra, status, pid, exit_code, note, error, started_at, ended_at";

export async function getRun(id, db = pool()) {
  if (!/^[a-zA-Z0-9-]+$/.test(String(id))) return null;
  const r = await one(`SELECT ${RUN_COLS} FROM runs WHERE id = $1`, [id], db);
  return r ? shapeRun(await settle(r, db)) : null;
}

export async function listRuns(limit = 100, db = pool()) {
  const rows = await q(`SELECT ${RUN_COLS} FROM runs ORDER BY started_at DESC LIMIT $1`, [limit], db);
  const out = [];
  for (const r of rows) out.push(shapeRun(await settle(r, db)));
  return out;
}

export async function runInFlight(action, db = pool()) {
  const rows = await q(`SELECT ${RUN_COLS} FROM runs WHERE action = $1 AND status = 'running'`, [action], db);
  for (const r of rows) if ((await settle(r, db)).status === "running") return r.id;
  return null;
}

/** Tail of a run's log: the live file while it exists, else the stored copy. */
export async function runLogTail(id, maxBytes = 64 * 1024, db = pool()) {
  if (!/^[a-zA-Z0-9-]+$/.test(String(id))) return "";
  const p = runLogPath(id);
  if (fs.existsSync(p)) {
    const size = fs.statSync(p).size;
    const fd = fs.openSync(p, "r");
    try {
      const start = Math.max(0, size - maxBytes);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      return (start > 0 ? `…(${start} bytes truncated)\n` : "") + buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  }
  const r = await one("SELECT right(log, $2) AS tail, length(log) AS len FROM runs WHERE id = $1", [id, maxBytes], db);
  if (!r?.tail) return "";
  return (r.len > maxBytes ? `…(${r.len - maxBytes} characters truncated)\n` : "") + r.tail;
}

// ---------------------------------------------------------------- claude quota

export async function usageToday(db = pool()) {
  return (await one("SELECT count(*) AS n FROM claude_usage WHERE day = $1", [localDay()], db)).n;
}

/** Take one headless run from today's quota; throws {code:'quota-exceeded'}. */
export async function takeClaudeRun(maxPerDay, label) {
  return tx(async (db) => {
    await db.query("LOCK TABLE claude_usage IN SHARE ROW EXCLUSIVE MODE"); // two runs must not both take the last slot
    const used = await usageToday(db);
    if (used >= maxPerDay) {
      const err = new Error(
        `claude-run quota reached: ${used}/${maxPerDay} today (cap: Settings → Automation → max AI runs per day)`
      );
      err.code = "quota-exceeded";
      throw err;
    }
    await exec("INSERT INTO claude_usage (day, label) VALUES ($1, $2)", [localDay(), label ?? "unlabeled"], db);
    return `${used + 1}/${maxPerDay}`;
  });
}

// ---------------------------------------------------------------- autopilot ledger

export async function tailoredToday(db = pool()) {
  return q("SELECT posting_uid AS uid, application_slug AS slug, at FROM autopilot_tailored WHERE day = $1 ORDER BY at", [localDay()], db);
}

export async function recordTailored(uid, slug, db = pool()) {
  await exec("INSERT INTO autopilot_tailored (day, posting_uid, application_slug) VALUES ($1, $2, $3)", [localDay(), uid, slug], db);
}

// ---------------------------------------------------------------- digests

export async function latestDigest(db = pool()) {
  const r = await one("SELECT day, body, updated_at FROM digests ORDER BY day DESC LIMIT 1", [], db);
  return r ? { date: r.day, body: r.body, updated_at: r.updated_at } : null;
}

export async function listDigests(db = pool()) {
  return q("SELECT day, length(body) AS chars, updated_at FROM digests ORDER BY day DESC", [], db);
}

export async function getDigest(day, db = pool()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return null;
  const r = await one("SELECT day, body, updated_at FROM digests WHERE day = $1", [day], db);
  return r ? { date: r.day, body: r.body, updated_at: r.updated_at } : null;
}

/** Write the day's digest; a second run the same day appends after a divider. */
export async function appendDigest(day, body, db = pool()) {
  await exec(
    `INSERT INTO digests (day, body) VALUES ($1, $2)
     ON CONFLICT (day) DO UPDATE SET body = digests.body || E'\n\n---\n\n' || EXCLUDED.body`,
    [day, body],
    db
  );
}

// ---------------------------------------------------------------- documents

export async function getDoc(key, db = pool()) {
  return one("SELECT * FROM documents WHERE key = $1", [key], db);
}

export async function listDocs(db = pool()) {
  return q("SELECT key, title, length(body) AS chars, updated_at FROM documents ORDER BY key", [], db);
}

export async function saveDoc(key, input, db = pool()) {
  const k = v.slug(key, "Document key", { pattern: /^[a-z0-9][a-z0-9-]*$/ });
  await exec(
    `INSERT INTO documents (key, title, body) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET title = $2, body = $3`,
    [k, v.str(input.title, "Title", { max: 200, required: true }), v.text(input.body, "Body", { max: 1_000_000 })],
    db
  );
  return k;
}

// ---------------------------------------------------------------- resume variants

export async function listVariants(db = pool()) {
  return q(
    `SELECT rv.id, rv.track_id, rv.title, length(rv.content) AS chars, rv.updated_at,
       (SELECT count(*) FROM regexp_matches(rv.content, '\\[NEEDED:', 'g')) AS needed
     FROM resume_variants rv ORDER BY rv.track_id NULLS LAST, rv.id`,
    [],
    db
  );
}

export async function getVariant(id, db = pool()) {
  const rv = await one("SELECT * FROM resume_variants WHERE id = $1", [id], db);
  if (!rv) return null;
  const files = await q("SELECT * FROM generated_files WHERE variant_id = $1 ORDER BY rendered_at DESC", [id], db);
  return { ...rv, files: files.map((f) => ({ ...f, exists: fs.existsSync(path.join(repoRoot(), f.path)) })) };
}

/**
 * PDFs whose source text changed after they were rendered, or that were never
 * rendered: base variants, and the tailored resume / cover
 * letter of each application. Derived, never stored, like the per-application
 * check in getApplication, so every way of editing text marks the PDF stale.
 * The caller decides which applications still matter (attention.js keeps
 * only unsent ones).
 */
export async function stalePdfs(db = pool()) {
  return q(
    `SELECT 'variant' AS kind, rv.id AS key, rv.title, NULL::text AS application_slug, 'resume_pdf' AS pdf_kind,
            rv.updated_at AS text_at, f.rendered_at
       FROM resume_variants rv
       LEFT JOIN LATERAL (SELECT max(rendered_at) AS rendered_at FROM generated_files
                          WHERE variant_id = rv.id AND kind = 'resume_pdf') f ON true
      WHERE f.rendered_at IS NULL OR f.rendered_at < rv.updated_at
     UNION ALL
     SELECT 'application', d.application_slug || ':' || d.kind, d.kind, d.application_slug,
            CASE d.kind WHEN 'resume' THEN 'resume_pdf' ELSE 'cover_letter_pdf' END,
            d.updated_at, f.rendered_at
       FROM application_documents d
       JOIN LATERAL (SELECT max(rendered_at) AS rendered_at FROM generated_files
                     WHERE application_slug = d.application_slug
                       AND kind = CASE d.kind WHEN 'resume' THEN 'resume_pdf' ELSE 'cover_letter_pdf' END) f ON true
      WHERE d.kind IN ('resume', 'cover_letter') AND f.rendered_at IS NOT NULL AND f.rendered_at < d.updated_at
      ORDER BY 6 DESC`,
    [],
    db
  );
}

/** The base variant scripts/tailor starts from for a track. */
export async function variantForTrack(track, db = pool()) {
  return one("SELECT * FROM resume_variants WHERE track_id = $1 ORDER BY id LIMIT 1", [track], db);
}

export async function saveVariant(id, input, db = pool()) {
  const content = v.text(input.content, "Resume markdown", { max: 200_000, required: true });
  if (!/^# \S/m.test(content)) throw new v.ValidationError("A resume needs a '# Name' heading line");
  const title = v.str(input.title, "Title", { max: 200, required: true });
  const track = v.slug(input.track_id, "Track", { required: false, max: 8 });
  const key = v.slug(id, "Variant id", { pattern: /^[a-z0-9][a-z0-9-]*$/ });
  try {
    await exec(
      `INSERT INTO resume_variants (id, track_id, title, content) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET track_id = $2, title = $3, content = $4`,
      [key, track, title, content],
      db
    );
  } catch (e) {
    if (e.code === "23503") throw new v.ValidationError(`Unknown track "${track}"`);
    throw e;
  }
  return key;
}

// ---------------------------------------------------------------- FACTS-NEEDED

export async function listFacts(db = pool()) {
  return q("SELECT * FROM facts_needed ORDER BY position, id", [], db);
}

function cleanFact(input) {
  return {
    section: v.str(input.section, "Section", { max: 200 }) ?? "Open",
    title: v.str(input.title, "Question title", { max: 300 }) ?? "",
    body: v.text(input.body, "Question", { max: 20_000 }),
    done: v.bool(input.done),
  };
}

/** Add a question for the user. It takes the next number (numbers are never reused). */
export async function addFact(input, db = pool()) {
  const f = cleanFact(input);
  if (!f.title && !f.body.trim()) throw new v.ValidationError("Write the question first");
  const row = await one(
    `INSERT INTO facts_needed (number, section, title, body, done, kind, source, position)
     VALUES ((SELECT coalesce(max(number), 0) + 1 FROM facts_needed), $1, $2, $3, $4, 'question', $5,
             (SELECT coalesce(max(position), 0) + 1 FROM facts_needed))
     RETURNING id, number`,
    [f.section, f.title, f.body, f.done, v.str(input.source ?? "web", "Source", { max: 200 })],
    db
  );
  return row;
}

export async function updateFact(id, input, db = pool()) {
  const f = cleanFact(input);
  const n = await exec("UPDATE facts_needed SET section = $2, title = $3, body = $4, done = $5 WHERE id = $1", [
    v.int(id, "Fact id", { required: true }), f.section, f.title, f.body, f.done,
  ], db);
  if (!n) throw new v.ValidationError("No such item");
}

export async function setFactDone(id, done, db = pool()) {
  return exec("UPDATE facts_needed SET done = $2 WHERE id = $1", [v.int(id, "Fact id", { required: true }), !!done], db);
}

/**
 * Machine-raised questions from a headless adjudication. They land HERE and
 * never in the bank: nothing a model writes may become a citable fact.
 */
export async function addUnconfirmed({ source, body }, db = pool()) {
  await exec(
    `INSERT INTO facts_needed (number, section, title, body, done, kind, source, position)
     VALUES (NULL, 'UNCONFIRMED — needs you', $1, $2, false, 'unconfirmed', $3,
             (SELECT coalesce(max(position), 0) + 1 FROM facts_needed))`,
    [`Machine-raised by ${source}`, body, source],
    db
  );
}

/** FACTS-NEEDED as markdown, for headless runs and `scripts/jh facts`. */
export async function factsMarkdown(db = pool()) {
  const pre = await getDoc("facts-needed-preamble", db);
  const items = await listFacts(db);
  const out = [pre?.body ?? "# FACTS NEEDED — Questions for the user", ""];
  let section = null;
  for (const f of items) {
    if (f.section !== section) {
      section = f.section;
      out.push("", `## ${section}`, "");
    }
    if (f.kind === "unconfirmed") out.push(`- [${f.done ? "x" : " "}] (${f.source ?? "headless"}) ${f.body}`);
    else out.push(`- [${f.done ? "x" : " "}] ${f.number}. ${f.title ? `**${f.title}** ` : ""}${f.body}`);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
