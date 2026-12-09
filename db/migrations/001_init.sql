-- 001_init.sql — job-hunter schema. Postgres is the source of truth for all
-- career/pipeline data. Applied by `scripts/migrate` (app/src/lib/db/migrate.mjs),
-- one transaction per file, recorded in schema_migrations.

-- ---------------------------------------------------------------- helpers

-- Bump updated_at on every UPDATE. A transaction that is doing bookkeeping
-- rather than editing (clearing an AUTO marker, say) opts out with
--   SET LOCAL jobhunter.keep_timestamps = 'on';
-- because tailor status compares document timestamps (audit vs resume).
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('jobhunter.keep_timestamps', true), '') <> 'on' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;

-- Git no longer versions the data, so text that humans or agents rewrite keeps
-- its history here: every UPDATE/DELETE on a tracked table stores the old row.
CREATE TABLE revisions (
  id          bigserial PRIMARY KEY,
  entity      text NOT NULL,            -- table name
  entity_key  text NOT NULL,            -- primary key of the row, as text
  op          text NOT NULL CHECK (op IN ('update', 'delete')),
  old_row     jsonb NOT NULL,
  replaced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX revisions_entity ON revisions (entity, entity_key, replaced_at DESC);

-- TG_ARGV[0] = name of the key column. Bookkeeping-only changes (timestamps,
-- display order) do not create a revision.
CREATE FUNCTION keep_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  noise text[] := ARRAY['updated_at', 'updated_by', 'position'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO revisions (entity, entity_key, op, old_row)
    VALUES (TG_TABLE_NAME, to_jsonb(OLD) ->> TG_ARGV[0], 'delete', to_jsonb(OLD));
    RETURN OLD;
  END IF;
  IF (to_jsonb(OLD) - noise) IS DISTINCT FROM (to_jsonb(NEW) - noise) THEN
    INSERT INTO revisions (entity, entity_key, op, old_row)
    VALUES (TG_TABLE_NAME, to_jsonb(OLD) ->> TG_ARGV[0], 'update', to_jsonb(OLD));
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- config

-- Canonical profile. Single row.
CREATE TABLE profile (
  id           boolean PRIMARY KEY DEFAULT true CHECK (id),
  name         text NOT NULL,
  email        text,
  phone        text,
  location     text,
  links        jsonb NOT NULL DEFAULT '[]',      -- [{label, url}]
  locations_ok jsonb NOT NULL DEFAULT '[]',      -- ["remote", "Springfield metro"]
  comp_floor   integer CHECK (comp_floor IS NULL OR comp_floor >= 0),
  tracks       text[] NOT NULL DEFAULT '{}',     -- preferences.tracks
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER profile_touch BEFORE UPDATE ON profile FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Automation + model settings. Single row; the
-- CHECKs are the server-side validation of last resort.
CREATE TABLE settings (
  id                       boolean PRIMARY KEY DEFAULT true CHECK (id),
  llm_backend              text NOT NULL DEFAULT 'claude-headless'
                             CHECK (llm_backend IN ('claude-headless', 'ollama')),
  max_claude_runs_per_day  integer NOT NULL DEFAULT 16 CHECK (max_claude_runs_per_day BETWEEN 0 AND 200),
  run_timeout_minutes      integer NOT NULL DEFAULT 20 CHECK (run_timeout_minutes BETWEEN 1 AND 120),
  score_threshold          numeric(4,2) NOT NULL DEFAULT 7.0 CHECK (score_threshold BETWEEN 0 AND 10),
  max_auto_tailors_per_day integer NOT NULL DEFAULT 3 CHECK (max_auto_tailors_per_day BETWEEN 0 AND 50),
  comp_floor               integer NOT NULL DEFAULT 150000 CHECK (comp_floor >= 0),
  min_requirements         integer NOT NULL DEFAULT 3 CHECK (min_requirements BETWEEN 0 AND 100),
  schedule_hour            integer NOT NULL DEFAULT 8 CHECK (schedule_hour BETWEEN 0 AND 23),
  schedule_minute          integer NOT NULL DEFAULT 30 CHECK (schedule_minute BETWEEN 0 AND 59),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER settings_touch BEFORE UPDATE ON settings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Target tracks.
CREATE TABLE tracks (
  id       text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9]{0,7}$'),
  label    text NOT NULL,
  position integer NOT NULL DEFAULT 0
);

-- Word-bounded filter vocabulary scripts/scrape matches postings against
--.
CREATE TABLE filter_terms (
  id       serial PRIMARY KEY,
  kind     text NOT NULL CHECK (kind IN ('track_title', 'title_exclude', 'metro', 'remote', 'foreign')),
  track_id text REFERENCES tracks(id) ON DELETE CASCADE,
  term     text NOT NULL CHECK (btrim(term) <> ''),
  note     text,                              -- why it exists (the YAML comments)
  enabled  boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0,
  CHECK ((kind = 'track_title') = (track_id IS NOT NULL))
);
CREATE UNIQUE INDEX filter_terms_unique ON filter_terms (kind, coalesce(track_id, ''), lower(term));

-- Company boards scripts/scrape polls.
CREATE TABLE watch_companies (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  ats        text NOT NULL CHECK (ats IN ('greenhouse', 'lever', 'ashby', 'workday', 'smartrecruiters')),
  slug       text,                 -- board token (all but workday)
  tenant     text,                 -- workday
  host       text,                 -- workday (wd1, wd5, ...)
  site       text,                 -- workday
  section    text,                 -- grouping label ("Springfield metro")
  note       text,                 -- why it is watched
  enabled    boolean NOT NULL DEFAULT true,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (CASE WHEN ats = 'workday'
              THEN tenant IS NOT NULL AND host IS NOT NULL AND site IS NOT NULL
              ELSE slug IS NOT NULL END)
);
CREATE UNIQUE INDEX watch_companies_board ON watch_companies (ats, coalesce(slug, tenant || '/' || site));
CREATE TRIGGER watch_companies_touch BEFORE UPDATE ON watch_companies FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Query-style sources. `config`
-- holds the per-source knobs; shape is validated in app/src/lib/db/config.mjs.
-- An enabled row here is live the moment it is saved.
CREATE TABLE scrape_sources (
  key        text PRIMARY KEY CHECK (key IN ('hn_who_is_hiring', 'remotive', 'themuse', 'usajobs', 'jobspy')),
  enabled    boolean NOT NULL DEFAULT false,
  config     jsonb NOT NULL DEFAULT '{}',
  note       text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER scrape_sources_touch BEFORE UPDATE ON scrape_sources FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER scrape_sources_rev AFTER UPDATE OR DELETE ON scrape_sources FOR EACH ROW EXECUTE FUNCTION keep_revision('key');

-- Tier-1 local employers checked by hand weekly.
CREATE TABLE watchlist (
  id            serial PRIMARY KEY,
  name          text NOT NULL UNIQUE,
  location      text,
  drive_minutes integer CHECK (drive_minutes IS NULL OR drive_minutes >= 0),
  careers_url   text,
  ats           text,
  why           text,
  auto_scraped  boolean NOT NULL DEFAULT false,
  last_checked  date,
  position      integer NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER watchlist_touch BEFORE UPDATE ON watchlist FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------- postings

CREATE TABLE postings (
  uid              text PRIMARY KEY CHECK (uid ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
  source           text NOT NULL,
  company          text NOT NULL,
  title            text NOT NULL,
  url              text NOT NULL UNIQUE,
  location         text,
  remote           boolean,
  comp_min         integer,
  comp_max         integer,
  -- Sources that publish a bare date are stored at 12:00 UTC of that date so
  -- the calendar day is the same in every US timezone.
  posted_at        timestamptz,
  first_seen       timestamptz NOT NULL DEFAULT now(),
  last_seen        timestamptz NOT NULL DEFAULT now(),
  raw              jsonb,
  description_text text,
  dedupe_key       text,                         -- normalized company|title
  tracks           text[] NOT NULL DEFAULT '{}', -- which track keywords matched
  duplicate_of     text REFERENCES postings(uid) ON DELETE SET NULL,
  dismissed        boolean NOT NULL DEFAULT false,
  dismissed_at     timestamptz,
  dismissed_reason text,
  search           tsvector GENERATED ALWAYS AS (
                     setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                     setweight(to_tsvector('english', coalesce(company, '')), 'A') ||
                     setweight(to_tsvector('english', left(coalesce(location, ''), 400)), 'C') ||
                     setweight(to_tsvector('english', left(coalesce(description_text, ''), 200000)), 'D')
                   ) STORED
);
CREATE INDEX postings_search ON postings USING gin (search);
CREATE INDEX postings_dedupe ON postings (dedupe_key);
CREATE INDEX postings_listing ON postings (dismissed, (coalesce(posted_at, first_seen)) DESC);

-- ---------------------------------------------------------------- experience bank

-- The only source of facts about the user.
CREATE TABLE bank_sections (
  id         text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  heading    text NOT NULL,
  note       text NOT NULL DEFAULT '',   -- free paragraphs under the heading
  position   integer NOT NULL DEFAULT 0,
  next_seq   integer NOT NULL DEFAULT 1, -- next entry number; numbers are never reused
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER bank_sections_touch BEFORE UPDATE ON bank_sections FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER bank_sections_rev AFTER UPDATE OR DELETE ON bank_sections FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- Entry ids ('acme-corp-12') are STABLE STORED KEYS: audits and worksheets
-- cite them, so an id never changes and is never reused. Entries are
-- retired, not deleted.
CREATE TABLE bank_entries (
  id         text PRIMARY KEY,
  section_id text NOT NULL REFERENCES bank_sections(id),
  seq        integer NOT NULL CHECK (seq >= 1),
  position   integer NOT NULL DEFAULT 0,   -- display order within the section
  subheading text,                         -- the '###' group it sits under
  body       text NOT NULL CHECK (btrim(body) <> ''),  -- markdown as written, minus the tag block
  tracks     text,                         -- tag values exactly as written
  skills     text[] NOT NULL DEFAULT '{}',
  strength   text,
  needed     text,
  extra_tags jsonb NOT NULL DEFAULT '{}',
  retired    boolean NOT NULL DEFAULT false,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (section_id, seq),
  CHECK (id = section_id || '-' || seq)
);
CREATE TRIGGER bank_entries_touch BEFORE UPDATE ON bank_entries FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER bank_entries_rev AFTER UPDATE OR DELETE ON bank_entries FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- Track resume variants.
CREATE TABLE resume_variants (
  id         text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),  -- file stem, e.g. resume-track-a-senior-network
  track_id   text REFERENCES tracks(id),
  title      text NOT NULL,
  content    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER resume_variants_touch BEFORE UPDATE ON resume_variants FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER resume_variants_rev AFTER UPDATE OR DELETE ON resume_variants FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- Open questions for the user. kind 'unconfirmed' =
-- machine-raised by a headless run; nothing in such a row is a fact.
CREATE TABLE facts_needed (
  id         serial PRIMARY KEY,
  number     integer UNIQUE,              -- the "#6" people cite; null for machine-raised blocks
  section    text NOT NULL DEFAULT 'Open',
  title      text NOT NULL DEFAULT '',
  body       text NOT NULL DEFAULT '',
  done       boolean NOT NULL DEFAULT false,
  kind       text NOT NULL DEFAULT 'question' CHECK (kind IN ('question', 'unconfirmed')),
  source     text,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER facts_needed_touch BEFORE UPDATE ON facts_needed FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER facts_needed_rev AFTER UPDATE OR DELETE ON facts_needed FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- ---------------------------------------------------------------- fit scoring

-- One worksheet per scored posting. `posting` is
-- the snapshot taken at scoring time; posting_uid goes NULL if the posting row
-- is later removed from the index.
CREATE TABLE worksheets (
  uid                text PRIMARY KEY,
  posting_uid        text REFERENCES postings(uid) ON DELETE SET NULL,
  posting            jsonb NOT NULL,
  scored_at          timestamptz NOT NULL,
  candidate_span     jsonb,
  score              numeric(5,2) NOT NULL CHECK (score BETWEEN 0 AND 10),
  must_coverage      numeric(5,2),
  nice_coverage      numeric(5,2),
  formula            text,
  points_per_row     text,
  modifiers          jsonb NOT NULL DEFAULT '[]',
  gaps               jsonb NOT NULL DEFAULT '[]',
  needs_review_count integer NOT NULL DEFAULT 0,
  extra              jsonb NOT NULL DEFAULT '{}',
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX worksheets_posting ON worksheets (posting_uid);
CREATE TRIGGER worksheets_touch BEFORE UPDATE ON worksheets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE requirements (
  id            bigserial PRIMARY KEY,
  worksheet_uid text NOT NULL REFERENCES worksheets(uid) ON DELETE CASCADE,
  position      integer NOT NULL,
  requirement   text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('must', 'nice')),
  section       text,
  min_years     numeric,
  status        text NOT NULL CHECK (status IN ('strong', 'partial', 'gap')),
  needs_review  boolean NOT NULL DEFAULT false,
  note          text,
  keywords      jsonb NOT NULL DEFAULT '[]',   -- [{keyword, status, note?}]
  extra         jsonb NOT NULL DEFAULT '{}',
  UNIQUE (worksheet_uid, position)
);

-- Which bank entries support a requirement. role/strength/text are the
-- snapshot shown at scoring time; bank_entry_id is the live reference.
CREATE TABLE evidence (
  id             bigserial PRIMARY KEY,
  requirement_id bigint NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  position       integer NOT NULL,
  bank_entry_id  text NOT NULL REFERENCES bank_entries(id),
  role           text,
  strength       text,
  text           text,
  extra          jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX evidence_requirement ON evidence (requirement_id);
CREATE INDEX evidence_entry ON evidence (bank_entry_id);

-- Append-only score history: one row each time a worksheet is (re)scored.
CREATE TABLE fit_scores (
  id            bigserial PRIMARY KEY,
  worksheet_uid text NOT NULL REFERENCES worksheets(uid) ON DELETE CASCADE,
  scored_at     timestamptz NOT NULL,
  score         numeric(5,2) NOT NULL,
  must_coverage numeric(5,2),
  nice_coverage numeric(5,2),
  modifiers     jsonb NOT NULL DEFAULT '[]',
  reason        text NOT NULL DEFAULT 'scored'
);
CREATE INDEX fit_scores_worksheet ON fit_scores (worksheet_uid, scored_at DESC);

-- ---------------------------------------------------------------- applications

CREATE TABLE applications (
  slug        text PRIMARY KEY CHECK (slug ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  posting_uid text REFERENCES postings(uid) ON DELETE SET NULL,
  posting_ref text,                      -- posting id as recorded, kept even if the posting row goes away
  company     text NOT NULL,
  title       text NOT NULL,
  url         text,
  source      text,
  location    text,
  track_id    text REFERENCES tracks(id),
  status      text NOT NULL DEFAULT 'discovered'
                CHECK (status IN ('discovered', 'applied', 'screen', 'interview', 'offer', 'rejected', 'ghosted')),
  fit_score   numeric(5,2),
  extra       jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX applications_posting ON applications (posting_uid);
CREATE TRIGGER applications_touch BEFORE UPDATE ON applications FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER applications_rev AFTER UPDATE OR DELETE ON applications FOR EACH ROW EXECUTE FUNCTION keep_revision('slug');

-- Status history + notes. A stage-typed event is the record of a status change.
CREATE TABLE application_events (
  id               bigserial PRIMARY KEY,
  application_slug text NOT NULL REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE CASCADE,
  position         integer NOT NULL,     -- order within the application
  at               date NOT NULL,
  type             text NOT NULL
                     CHECK (type IN ('discovered', 'applied', 'screen', 'interview', 'offer', 'rejected', 'ghosted', 'note')),
  note             text,
  fit_score        numeric(5,2),
  extra            jsonb NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_slug, position)
);
CREATE TRIGGER application_events_rev AFTER UPDATE OR DELETE ON application_events FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- Text artifacts of an application.
-- Automations write kind 'audit_auto', never 'audit': a headless run cannot
-- replace a hand audit.
CREATE TABLE application_documents (
  id               bigserial PRIMARY KEY,
  application_slug text NOT NULL REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE CASCADE,
  kind             text NOT NULL
                     CHECK (kind IN ('posting', 'resume', 'cover_letter', 'audit', 'audit_auto', 'notes', 'submission_kit', 'other')),
  name             text NOT NULL,        -- the filename it had / exports as
  content          text NOT NULL,
  updated_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_slug, name)
);
CREATE UNIQUE INDEX application_documents_kind ON application_documents (application_slug, kind) WHERE kind <> 'other';
CREATE TRIGGER application_documents_touch BEFORE UPDATE ON application_documents FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER application_documents_rev AFTER UPDATE OR DELETE ON application_documents FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- Rendered files stay on disk; this is the registry (path is repo-relative).
CREATE TABLE generated_files (
  id               bigserial PRIMARY KEY,
  application_slug text REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE CASCADE,
  variant_id       text REFERENCES resume_variants(id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('resume_pdf', 'cover_letter_pdf', 'typst_source', 'other')),
  path             text NOT NULL UNIQUE,
  bytes            bigint,
  sha256           text,
  pages            integer,
  checks_passed    boolean,              -- pdftotext extraction gate; null = not run by us
  checks           jsonb,                -- [{label, ok, detail}]
  rendered_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (application_slug IS NOT NULL OR variant_id IS NOT NULL)
);
CREATE INDEX generated_files_app ON generated_files (application_slug);

-- ---------------------------------------------------------------- people

CREATE TABLE contacts (
  id           text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  name         text NOT NULL,
  company      text,
  role         text,
  channel      text,
  email        text,
  phone        text,
  linkedin     text,
  relationship text,
  source       text,
  notes        text NOT NULL DEFAULT '',
  extra        jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER contacts_touch BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER contacts_rev AFTER UPDATE OR DELETE ON contacts FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

CREATE TABLE outreach_threads (
  id               text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  contact_id       text REFERENCES contacts(id) ON UPDATE CASCADE ON DELETE SET NULL,
  application_slug text REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE SET NULL,
  company          text,
  channel          text,
  status           text NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'sent', 'awaiting-reply', 'replied', 'meeting', 'closed', 'dead')),
  started          date,                 -- when the first message was actually sent
  last_touch       date,
  body             text NOT NULL DEFAULT '',   -- the thread log / drafts, markdown
  extra            jsonb NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER outreach_threads_touch BEFORE UPDATE ON outreach_threads FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER outreach_threads_rev AFTER UPDATE OR DELETE ON outreach_threads FOR EACH ROW EXECUTE FUNCTION keep_revision('id');

-- ---------------------------------------------------------------- operations

-- Autopilot digests.
CREATE TABLE digests (
  day        date PRIMARY KEY,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER digests_touch BEFORE UPDATE ON digests FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Free-standing markdown that is not a row of anything else (bank preamble,
-- FACTS-NEEDED preamble, the scored shortlist memo).
CREATE TABLE documents (
  key        text PRIMARY KEY CHECK (key ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER documents_touch BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER documents_rev AFTER UPDATE OR DELETE ON documents FOR EACH ROW EXECUTE FUNCTION keep_revision('key');

-- Run registry. The log streams to
-- runs/<id>/log.txt while the run is live and is copied into `log` when it ends.
CREATE TABLE runs (
  id         text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9-]{1,120}$'),
  action     text NOT NULL,
  arg        text,
  extra      jsonb NOT NULL DEFAULT '[]',
  status     text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'stale')),
  pid        integer,
  exit_code  integer,
  note       text,
  error      text,
  log        text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz
);
CREATE INDEX runs_started ON runs (started_at DESC);

-- Headless-claude quota ledger. `day` is the
-- LOCAL calendar day the cap applies to.
CREATE TABLE claude_usage (
  id    bigserial PRIMARY KEY,
  day   date NOT NULL,
  at    timestamptz NOT NULL DEFAULT now(),
  label text NOT NULL DEFAULT 'unlabeled'
);
CREATE INDEX claude_usage_day ON claude_usage (day);

-- Autopilot's per-day auto-tailor ledger.
CREATE TABLE autopilot_tailored (
  id               bigserial PRIMARY KEY,
  day              date NOT NULL,
  posting_uid      text NOT NULL,
  application_slug text,
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX autopilot_tailored_day ON autopilot_tailored (day);

-- Seed the singletons so readers never see zero rows.
INSERT INTO settings (id) VALUES (true);

