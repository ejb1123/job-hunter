-- Assistant cost accounting and budgets.
--
-- What was wrong: the ledger stored the Agent SDK's result totals as the
-- turn's usage, but on a resumed session those totals are the SESSION's
-- running total (sdk.d.ts, total_cost_usd: "a resumed or forked session
-- continues from the total its transcript saved"). Every turn after a
-- thread's first was booked at the whole thread's cost so far, and the day
-- total summed those. This migration adds what per-turn accounting needs,
-- the cost budgets, and rewrites the rows booked so far as per-turn deltas.

ALTER TABLE settings
  ADD COLUMN assistant_turn_budget_usd numeric(6,2) NOT NULL DEFAULT 1.00
    CHECK (assistant_turn_budget_usd BETWEEN 0.05 AND 50),
  ADD COLUMN assistant_day_budget_usd numeric(7,2) NOT NULL DEFAULT 8.00
    CHECK (assistant_day_budget_usd BETWEEN 0 AND 500),
  ADD COLUMN assistant_max_steps integer NOT NULL DEFAULT 16
    CHECK (assistant_max_steps BETWEEN 1 AND 60);

-- input_tokens stays "everything sent": uncached + cache writes + cache reads.
ALTER TABLE assistant_usage
  ADD COLUMN cache_read_tokens bigint,  -- the part of input_tokens served from the prompt cache
  ADD COLUMN api_calls integer,         -- model calls in the turn (1 + tool round trips)
  ADD COLUMN stop_reason text;          -- the SDK result subtype when it was not a clean finish

-- The session's running totals as of its last result: the baseline the next
-- turn's result is subtracted from. {session_id, cost, input, cache_read, output}
ALTER TABLE assistant_threads ADD COLUMN session_totals jsonb;

-- The ledger row of the turn a user message started, so a reopened thread
-- can show what each reply cost.
ALTER TABLE assistant_messages
  ADD COLUMN usage_id bigint REFERENCES assistant_usage (id) ON DELETE SET NULL;

-- Rows booked before this migration: each chat row holds its thread's running
-- total. Keep the last one per thread as the session baseline, then turn
-- every row into the difference from the row before it.
UPDATE assistant_threads t
SET session_totals = jsonb_build_object(
  'session_id', t.session_id, 'cost', u.cost_usd, 'input', u.input_tokens, 'output', u.output_tokens)
FROM (
  SELECT DISTINCT ON (thread_id) thread_id, cost_usd, input_tokens, output_tokens
  FROM assistant_usage
  WHERE thread_id IS NOT NULL AND kind = 'chat' AND cost_usd IS NOT NULL
  ORDER BY thread_id, id DESC
) u
WHERE u.thread_id = t.id;

WITH prev AS (
  SELECT id,
    lag(cost_usd)      OVER w AS cost_usd,
    lag(input_tokens)  OVER w AS input_tokens,
    lag(output_tokens) OVER w AS output_tokens
  FROM assistant_usage
  WHERE thread_id IS NOT NULL AND kind = 'chat' AND cost_usd IS NOT NULL
  WINDOW w AS (PARTITION BY thread_id ORDER BY id)
)
UPDATE assistant_usage u
SET cost_usd      = u.cost_usd - prev.cost_usd,
    input_tokens  = u.input_tokens - prev.input_tokens,
    output_tokens = u.output_tokens - prev.output_tokens
FROM prev
WHERE prev.id = u.id AND prev.cost_usd IS NOT NULL
  AND u.cost_usd >= prev.cost_usd AND u.input_tokens >= prev.input_tokens AND u.output_tokens >= prev.output_tokens;

-- Tie each existing user message to its turn's ledger row (nth to nth: a
-- refused turn wrote neither).
WITH m AS (
  SELECT id, thread_id, row_number() OVER (PARTITION BY thread_id ORDER BY position) AS n
  FROM assistant_messages WHERE role = 'user'
), u AS (
  SELECT id, thread_id, row_number() OVER (PARTITION BY thread_id ORDER BY id) AS n
  FROM assistant_usage WHERE thread_id IS NOT NULL AND kind = 'chat'
)
UPDATE assistant_messages am SET usage_id = u.id
FROM m JOIN u ON u.thread_id = m.thread_id AND u.n = m.n
WHERE am.id = m.id;
