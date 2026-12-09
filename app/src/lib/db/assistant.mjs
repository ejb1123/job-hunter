// The in-app assistant's records: threads, their timeline, the usage ledger
// and the cached daily briefing (db/migrations/002_assistant.sql).
import { q, one, exec, tx, pool, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";

const threadId = (id) => v.int(id, "Thread id", { min: 1, required: true });

// ---------------------------------------------------------------- settings

export async function getAssistantSettings(db = pool()) {
  const s = await one(
    `SELECT assistant_model, max_assistant_turns_per_day, assistant_turn_budget_usd, assistant_day_budget_usd, assistant_max_steps
     FROM settings WHERE id`, [], db);
  return {
    model: s.assistant_model,
    maxTurnsPerDay: s.max_assistant_turns_per_day,
    turnBudgetUsd: Number(s.assistant_turn_budget_usd),
    dayBudgetUsd: Number(s.assistant_day_budget_usd),
    maxSteps: s.assistant_max_steps,
  };
}

const blankish = (x) => x === undefined || x === null || String(x).trim() === "";

export async function updateAssistantSettings(input, db = pool()) {
  const model = v.slug(input.assistant_model, "Assistant model", { max: 80, pattern: /^[a-z0-9][a-z0-9._\[\]-]*$/ });
  const cap = v.int(input.max_assistant_turns_per_day, "Assistant turns per day", { min: 0, max: 1000, required: true });
  const cur = await getAssistantSettings(db);
  // Budget fields are optional in the form; an absent field keeps its value.
  const turnBudget = blankish(input.assistant_turn_budget_usd) ? cur.turnBudgetUsd
    : v.num(input.assistant_turn_budget_usd, "Cost cap per reply (USD)", { min: 0.05, max: 50, required: true });
  const dayBudget = blankish(input.assistant_day_budget_usd) ? cur.dayBudgetUsd
    : v.num(input.assistant_day_budget_usd, "Cost cap per day (USD)", { min: 0, max: 500, required: true });
  const steps = blankish(input.assistant_max_steps) ? cur.maxSteps
    : v.int(input.assistant_max_steps, "Steps per reply", { min: 1, max: 60, required: true });
  await exec(
    `UPDATE settings SET assistant_model = $1, max_assistant_turns_per_day = $2,
       assistant_turn_budget_usd = $3, assistant_day_budget_usd = $4, assistant_max_steps = $5 WHERE id`,
    [model, cap, turnBudget, dayBudget, steps], db);
}

// ---------------------------------------------------------------- threads

export async function listAssistantThreads(limit = 50, db = pool()) {
  return q(
    `SELECT t.id, t.title, t.updated_at, t.created_at,
       (SELECT count(*) FROM assistant_messages m WHERE m.thread_id = t.id AND m.role = 'user') AS turns
     FROM assistant_threads t ORDER BY t.updated_at DESC LIMIT $1`,
    [limit],
    db
  );
}

export async function createAssistantThread({ title, context, model }, db = pool()) {
  return one(
    "INSERT INTO assistant_threads (title, context, model) VALUES ($1, $2, $3) RETURNING *",
    [v.str(title, "Title", { max: 120 }) ?? "New thread", JSON.stringify(context ?? {}), model ?? null],
    db
  );
}

/** A thread with its timeline: messages and tool calls in one ordered list. */
export async function getAssistantThread(id, db = pool()) {
  const t = await one("SELECT * FROM assistant_threads WHERE id = $1", [threadId(id)], db);
  if (!t) return null;
  const messages = await q(
    "SELECT id, position, role, content, status, created_at FROM assistant_messages WHERE thread_id = $1",
    [t.id],
    db
  );
  const tools = await q(
    `SELECT id, position, tool_use_id, tool, input, status, approval, summary, href, created_at
     FROM assistant_tool_calls WHERE thread_id = $1`,
    [t.id],
    db
  );
  const timeline = [
    ...messages.map((m) => ({ kind: "message", ...m })),
    ...tools.map((c) => ({ kind: "tool", ...c })),
  ].sort((a, b) => a.position - b.position);
  return { ...t, timeline };
}

export async function renameAssistantThread(id, title, db = pool()) {
  const n = await exec("UPDATE assistant_threads SET title = $2 WHERE id = $1", [
    threadId(id), v.str(title, "Title", { max: 120, required: true }),
  ], db);
  if (!n) throw new v.ValidationError("No such thread");
}

export async function deleteAssistantThread(id, db = pool()) {
  return exec("DELETE FROM assistant_threads WHERE id = $1", [threadId(id)], db);
}

export async function setAssistantSession(id, sessionId, model, db = pool()) {
  await exec("UPDATE assistant_threads SET session_id = $2, model = coalesce($3, model), updated_at = now() WHERE id = $1", [
    threadId(id), sessionId, model ?? null,
  ], db);
}

// Messages and tool calls share one position sequence per thread; the thread
// row is locked while the next number is taken.
async function nextPosition(id, db) {
  await db.query("SELECT 1 FROM assistant_threads WHERE id = $1 FOR UPDATE", [id]);
  const r = await one(
    `SELECT greatest(
       (SELECT coalesce(max(position), 0) FROM assistant_messages WHERE thread_id = $1),
       (SELECT coalesce(max(position), 0) FROM assistant_tool_calls WHERE thread_id = $1)) + 1 AS n`,
    [id],
    db
  );
  return r.n;
}

export async function addAssistantMessage(id, { role, content, context = null, status = "complete" }) {
  const body = v.text(content, "Message", { max: 400_000, required: true });
  return tx(async (db) => {
    const row = await one(
      `INSERT INTO assistant_messages (thread_id, position, role, content, context, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, position`,
      [threadId(id), await nextPosition(id, db), role, body, context == null ? null : JSON.stringify(context), status],
      db
    );
    await exec("UPDATE assistant_threads SET updated_at = now() WHERE id = $1", [id], db);
    return row;
  });
}

export async function addAssistantToolCall(id, { toolUseId, tool, input }) {
  return tx(async (db) =>
    one(
      `INSERT INTO assistant_tool_calls (thread_id, position, tool_use_id, tool, input)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, position`,
      [threadId(id), await nextPosition(id, db), toolUseId, tool, JSON.stringify(input ?? {})],
      db
    )
  );
}

export async function finishAssistantToolCall(rowId, patch, db = pool()) {
  await exec(
    `UPDATE assistant_tool_calls SET status = coalesce($2, status), approval = coalesce($3, approval),
       summary = coalesce($4, summary), href = coalesce($5, href),
       ended_at = CASE WHEN $2 IS NULL THEN ended_at ELSE now() END
     WHERE id = $1`,
    [rowId, patch.status ?? null, patch.approval ?? null, patch.summary ?? null, patch.href ?? null],
    db
  );
}

/** A turn that died with the server leaves rows "running"; close them. */
export async function settleAssistantToolCalls(id, db = pool()) {
  await exec(
    "UPDATE assistant_tool_calls SET status = 'error', summary = coalesce(summary, tool) || ' (interrupted)', ended_at = now() WHERE thread_id = $1 AND status = 'running'",
    [threadId(id)],
    db
  );
}

// ---------------------------------------------------------------- usage

export async function assistantUsageToday(db = pool()) {
  const r = await one(
    `SELECT count(*) AS turns, coalesce(sum(cost_usd), 0) AS cost,
       coalesce(sum(input_tokens), 0) AS input_tokens, coalesce(sum(output_tokens), 0) AS output_tokens
     FROM assistant_usage WHERE day = $1`,
    [localDay()],
    db
  );
  const { maxTurnsPerDay, model, turnBudgetUsd, dayBudgetUsd, maxSteps } = await getAssistantSettings(db);
  return {
    used: r.turns, cap: maxTurnsPerDay, cost: Number(r.cost), inputTokens: r.input_tokens, outputTokens: r.output_tokens, model,
    turnBudgetUsd, dayBudgetUsd, maxSteps,
  };
}

/** Take one assistant turn from today's cap; throws {code:'quota-exceeded'}. Returns the ledger row id. */
export async function takeAssistantTurn({ kind, threadId: tid = null, model = null }) {
  return tx(async (db) => {
    await db.query("LOCK TABLE assistant_usage IN SHARE ROW EXCLUSIVE MODE");
    const { maxTurnsPerDay, dayBudgetUsd } = await getAssistantSettings(db);
    const today = await one("SELECT count(*) AS n, coalesce(sum(cost_usd), 0) AS cost FROM assistant_usage WHERE day = $1", [localDay()], db);
    const used = today.n;
    if (dayBudgetUsd > 0 && Number(today.cost) >= dayBudgetUsd) {
      const err = new Error(
        `Today's assistant cost cap is reached: est. $${Number(today.cost).toFixed(2)} of $${dayBudgetUsd.toFixed(2)}. It resets at midnight; the cap is under Settings, Assistant.`
      );
      err.code = "quota-exceeded";
      throw err;
    }
    if (used >= maxTurnsPerDay) {
      const err = new Error(
        `Today's assistant budget is spent: ${used} of ${maxTurnsPerDay} turns. It resets at midnight; the cap is under Settings, Assistant.`
      );
      err.code = "quota-exceeded";
      throw err;
    }
    const row = await one(
      "INSERT INTO assistant_usage (day, thread_id, kind, model) VALUES ($1, $2, $3, $4) RETURNING id",
      [localDay(), tid, kind, model],
      db
    );
    return row.id;
  });
}

export async function recordAssistantUsage(rowId, u, db = pool()) {
  await exec(
    `UPDATE assistant_usage SET input_tokens = $2, output_tokens = $3, cost_usd = $4, duration_ms = $5, ok = $6,
       model = coalesce($7, model), cache_read_tokens = $8, api_calls = $9, stop_reason = $10 WHERE id = $1`,
    [rowId, u.inputTokens ?? null, u.outputTokens ?? null, u.costUsd ?? null, u.durationMs ?? null, u.ok ?? null, u.model ?? null,
     u.cacheReadTokens ?? null, u.apiCalls ?? null, u.stopReason ?? null],
    db
  );
}

// ---------------------------------------------------------------- briefing

/**
 * Today's stored briefing, with each item checked against the live data
 *. A briefing is written once (one model turn) and stored for
 * the day; without this it kept recommending a posting dismissed an hour
 * later. An item goes stale when the posting it links to is dismissed or has
 * since been added to the pipeline, or when the application it links to has
 * a new event or a stage change after the briefing was written. Checking
 * costs no model run; rebuilding stays on demand.
 */
export async function getBriefing(day = localDay(), db = pool()) {
  const b = await one("SELECT * FROM briefings WHERE day = $1", [day], db);
  if (!b) return null;
  const items = Array.isArray(b.items) ? b.items : [];
  const ref = (href, kind) => {
    const m = String(href ?? "").match(new RegExp(`^/${kind}/([^/?#]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  };
  const uids = [...new Set(items.map((it) => ref(it.href, "postings")).filter(Boolean))];
  const slugs = [...new Set(items.map((it) => ref(it.href, "applications")).filter(Boolean))];
  const postings = uids.length
    ? await q(
        `SELECT p.uid, p.dismissed, EXISTS (SELECT 1 FROM applications a WHERE a.posting_uid = p.uid) AS promoted
         FROM postings p WHERE p.uid = ANY($1)`, [uids], db)
    : [];
  const apps = slugs.length
    ? await q(
        `SELECT a.slug, a.status,
           (a.updated_at > $2 OR EXISTS (SELECT 1 FROM application_events e WHERE e.application_slug = a.slug AND e.created_at > $2)) AS changed
         FROM applications a WHERE a.slug = ANY($1)`, [slugs, b.generated_at], db)
    : [];
  const P = new Map(postings.map((r) => [r.uid, r]));
  const A = new Map(apps.map((r) => [r.slug, r]));
  const checked = items.map((it) => {
    const uid = ref(it.href, "postings");
    const slug = ref(it.href, "applications");
    let stale = null;
    if (uid) {
      const p = P.get(uid);
      if (!p) stale = "posting no longer exists";
      else if (p.dismissed) stale = "posting dismissed since";
      else if (p.promoted) stale = "already added to the pipeline";
    } else if (slug) {
      const a = A.get(slug);
      if (!a) stale = "application no longer exists";
      else if (a.changed) stale = `application updated since (now ${a.status})`;
    }
    return stale ? { ...it, stale } : it;
  });
  return { ...b, items: checked, stale_count: checked.filter((it) => it.stale).length };
}

export async function saveBriefing({ headline, items, model, source }, db = pool()) {
  return one(
    `INSERT INTO briefings (day, headline, items, model, source) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (day) DO UPDATE SET headline = $2, items = $3, model = $4, source = $5, generated_at = now()
     RETURNING *`,
    [localDay(), v.str(headline, "Headline", { max: 400, required: true }), JSON.stringify(items), model ?? null, source],
    db
  );
}
