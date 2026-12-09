-- The in-app assistant: conversation threads,
-- their timeline (messages and tool calls share one position sequence per
-- thread), the per-day usage ledger with its own cap, and the cached daily
-- briefing shown on Today.

ALTER TABLE settings
  ADD COLUMN assistant_model text NOT NULL DEFAULT 'claude-opus-5-5'
    CHECK (assistant_model ~ '^[a-z0-9][a-z0-9._\[\]-]{0,79}$'),
  ADD COLUMN max_assistant_turns_per_day integer NOT NULL DEFAULT 60
    CHECK (max_assistant_turns_per_day BETWEEN 0 AND 1000);

CREATE TABLE assistant_threads (
  id         bigserial PRIMARY KEY,
  title      text NOT NULL DEFAULT 'New thread',
  session_id text,                       -- Agent SDK session, for resume
  model      text,
  context    jsonb NOT NULL DEFAULT '{}', -- the page the thread was started on
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_threads_recent ON assistant_threads (updated_at DESC);

CREATE TABLE assistant_messages (
  id         bigserial PRIMARY KEY,
  thread_id  bigint NOT NULL REFERENCES assistant_threads (id) ON DELETE CASCADE,
  position   integer NOT NULL,
  role       text NOT NULL CHECK (role IN ('user', 'assistant')),
  content    text NOT NULL,
  context    jsonb,                      -- user messages: the page the user was on
  status     text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'interrupted', 'error')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, position)
);

CREATE TABLE assistant_tool_calls (
  id          bigserial PRIMARY KEY,
  thread_id   bigint NOT NULL REFERENCES assistant_threads (id) ON DELETE CASCADE,
  position    integer NOT NULL,
  tool_use_id text NOT NULL,
  tool        text NOT NULL,             -- short name, without the mcp__jh__ prefix
  input       jsonb NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'error', 'denied')),
  approval    text CHECK (approval IN ('approved', 'denied', 'expired')), -- NULL: no approval needed
  summary     text,                      -- the one line shown in the panel
  href        text,                      -- where the result lives in the app
  created_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  UNIQUE (thread_id, position)
);
CREATE INDEX assistant_tool_calls_use ON assistant_tool_calls (tool_use_id);

-- One row per model run the assistant spent. `kind = 'briefing'` rows made by
-- the autopilot are counted in claude_usage instead and never land here.
CREATE TABLE assistant_usage (
  id            bigserial PRIMARY KEY,
  day           date NOT NULL,           -- local day, like claude_usage
  thread_id     bigint REFERENCES assistant_threads (id) ON DELETE SET NULL,
  kind          text NOT NULL CHECK (kind IN ('chat', 'briefing')),
  model         text,
  input_tokens  bigint,
  output_tokens bigint,
  cost_usd      numeric(10,4),           -- the SDK's estimate, not a bill
  duration_ms   integer,
  ok            boolean,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_usage_day ON assistant_usage (day);

-- "What needs me today", one per local day; regenerating replaces it.
CREATE TABLE briefings (
  day          date PRIMARY KEY,
  headline     text NOT NULL,
  items        jsonb NOT NULL DEFAULT '[]', -- [{title, why, href, ask}]
  model        text,
  source       text NOT NULL CHECK (source IN ('manual', 'autopilot')),
  generated_at timestamptz NOT NULL DEFAULT now()
);

-- Feedback about the app and about the assistant itself, filed by the
-- assistant (submit_feedback tool) or by the user (thumbs-down, the panel's
-- Feedback form). It is the backlog a dev session starts from
-- (`scripts/jh feedback list`). A repeat of an open item bumps `occurrences`
-- instead of adding a row.
CREATE TABLE feedback (
  id           bigserial PRIMARY KEY,
  created_at   timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CHECK (source IN ('assistant', 'user')),
  kind         text NOT NULL CHECK (kind IN ('bug', 'friction', 'missing_capability', 'idea', 'assistant_behavior')),
  area         text NOT NULL DEFAULT '',     -- page/route or component, free text
  summary      text NOT NULL CHECK (summary <> ''),
  details      text NOT NULL DEFAULT '',
  evidence     jsonb NOT NULL DEFAULT '{}',  -- thread_id, message_id, tool, error, posting_uid, application_slug, quote; repeats under "more"
  occurrences  integer NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'done', 'wontfix')),
  resolution   text,
  resolved_at  timestamptz
);
CREATE INDEX feedback_status ON feedback (status, last_seen_at DESC);
CREATE TRIGGER feedback_rev AFTER UPDATE OR DELETE ON feedback FOR EACH ROW EXECUTE FUNCTION keep_revision('id');
