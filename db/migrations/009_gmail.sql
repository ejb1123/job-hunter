-- Gmail integration: job-related mail
-- from the user's personal Gmail, read with their own OAuth login. The OAuth token is
-- NOT stored here: it lives in a 0600 file under .secrets/ (gitignored), so a
-- pg_dump never carries it.
--
-- Only job-related messages are stored (matched to a pipeline company, sent by
-- an ATS or job board, or recruiter inbound). Everything else the sync sees is
-- classified in memory and dropped: this table is never a mirror of the inbox.

-- One row: the connection and sync state.
CREATE TABLE mail_state (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  email         text,                     -- users.getProfile emailAddress of the connected account
  scopes        text[] NOT NULL DEFAULT '{}',
  history_id    text CHECK (history_id IS NULL OR history_id ~ '^[0-9]{1,30}$'),
  status        text NOT NULL DEFAULT 'not_connected'
                  CHECK (status IN ('not_connected', 'ok', 'needs_reconnect', 'error')),
  status_detail text,
  -- mtime of the token file when needs_reconnect was recorded: the scheduled
  -- job does not retry a dead token until the file changes (no retry loop)
  token_mtime   timestamptz,
  last_sync_at  timestamptz,              -- last attempt
  last_ok_at    timestamptz,              -- last attempt that finished
  last_counts   jsonb NOT NULL DEFAULT '{}',
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO mail_state DEFAULT VALUES;
CREATE TRIGGER mail_state_touch BEFORE UPDATE ON mail_state FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE mail_messages (
  id               text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),  -- Gmail message id
  thread_id        text NOT NULL CHECK (thread_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  from_name        text,
  from_email       text NOT NULL DEFAULT '',
  from_domain      text,
  to_addr          text,
  reply_to         text,
  message_id_hdr   text,                  -- RFC 822 Message-ID, for In-Reply-To on a reply draft
  subject          text NOT NULL DEFAULT '',
  sent_at          timestamptz NOT NULL,  -- Gmail internalDate
  snippet          text NOT NULL DEFAULT '',
  labels           text[] NOT NULL DEFAULT '{}',
  -- what the deterministic classifier (lib/gmail/classify.mjs) made of it
  kind             text NOT NULL CHECK (kind IN
                     ('offer', 'rejection', 'interview', 'invite', 'received', 'update', 'recruiter', 'job_board', 'sent')),
  -- 'self' + kind 'sent': the user's own message that went out from a Gmail draft
  -- this app saved: it suggests marking the outreach thread sent
  sender_class     text NOT NULL CHECK (sender_class IN ('company', 'ats', 'job_board', 'recruiter', 'other', 'self')),
  reasons          jsonb NOT NULL DEFAULT '[]',   -- [{ rule, why }]: every rule that fired, in words
  company          text,                          -- the employer it names, when known
  application_slug text REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE SET NULL,
  outreach_id      text REFERENCES outreach_threads(id) ON UPDATE CASCADE ON DELETE SET NULL,
  candidates       text[] NOT NULL DEFAULT '{}',  -- applications it could be about (two at one company)
  tracks           text[] NOT NULL DEFAULT '{}',  -- recruiter inbound: tracks whose titles it names
  pay              jsonb,                         -- recruiter inbound: lib/pay.mjs band, if stated
  location         jsonb,                         -- recruiter inbound: { verdict, why }
  body             text,                          -- plain text; only for matched or recruiter mail
  classifier       text NOT NULL,                 -- engine version that wrote kind/reasons
  -- The user's answer to the suggestion: nothing changes stage until they confirm
  decision         text CHECK (decision IN ('confirmed', 'dismissed')),
  decided_at       timestamptz,
  decision_note    text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((decision IS NULL) = (decided_at IS NULL))
);
CREATE INDEX mail_messages_sent ON mail_messages (sent_at DESC);
CREATE INDEX mail_messages_app ON mail_messages (application_slug);
CREATE INDEX mail_messages_open ON mail_messages (kind) WHERE decision IS NULL;
CREATE TRIGGER mail_messages_touch BEFORE UPDATE ON mail_messages FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------- feedback sources
-- Dev sessions (Claude Code in a terminal) file feedback too; they had no
-- source of their own and were booked as 'assistant', which filled the
-- in-app assistant's daily cap and then refused an item the user asked for.
ALTER TABLE feedback DROP CONSTRAINT feedback_source_check;
ALTER TABLE feedback ADD CONSTRAINT feedback_source_check CHECK (source IN ('assistant', 'user', 'dev'));
