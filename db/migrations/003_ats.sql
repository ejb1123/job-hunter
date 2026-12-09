-- ATS reports and pay parsed from description text.

-- Where a posting's annual band came from. 'source' = the board shipped it as
-- a structured field; 'description' = app/src/lib/pay.mjs read it out of the
-- description text and normalized it to a year. comp_text keeps the matched
-- wording so the number can always be checked against what the posting said;
-- comp_interval is the unit it was stated in (hour, day, week, month, year).
ALTER TABLE postings
  ADD COLUMN comp_source   text CHECK (comp_source IN ('source', 'description')),
  ADD COLUMN comp_interval text CHECK (comp_interval IN ('hour', 'day', 'week', 'month', 'year')),
  ADD COLUMN comp_text     text;
UPDATE postings SET comp_source = 'source', comp_interval = 'year'
 WHERE comp_min IS NOT NULL OR comp_max IS NOT NULL;

-- One deterministic ATS report per (posting, resume). The resume is either an
-- application's tailored resume or, for a posting with no application, one
-- base variant. A report is versioned by the resume's content hash: a new
-- draft adds a row and the older one stays as history; `input_hash` covers
-- everything else the report depends on (posting text, worksheet rows, bank,
-- profile, engine version), so a row is recomputed in place only when one of
-- those changed. The headline columns are copies of fields inside `report`,
-- kept as columns so lists can sort and filter without opening the JSON.
CREATE TABLE ats_reports (
  id               bigserial PRIMARY KEY,
  application_slug text REFERENCES applications(slug) ON UPDATE CASCADE ON DELETE CASCADE,
  posting_uid      text,                 -- the posting scored against (kept even if the row goes away)
  variant_id       text REFERENCES resume_variants(id) ON UPDATE CASCADE ON DELETE CASCADE,
  resume_hash      text NOT NULL,        -- sha256 of the resume markdown the PDF was rendered from
  input_hash       text NOT NULL,        -- sha256 over every input (resume included)
  engine           integer NOT NULL,     -- scripts/lib/ats.mjs ENGINE; a bump recomputes everything
  rubric_match     integer CHECK (rubric_match BETWEEN 0 AND 100),  -- null = too thin to score
  rubric_state     text NOT NULL CHECK (rubric_state IN ('scored', 'thin', 'no_posting')),
  parse_status     text NOT NULL CHECK (parse_status IN ('pass', 'warn', 'fail')),
  typo_count       integer NOT NULL DEFAULT 0,
  knockout_flags   integer NOT NULL DEFAULT 0,   -- knockout criteria the user should prepare an answer for
  supported_missing_must integer NOT NULL DEFAULT 0, -- must-haves missing from the resume that the bank backs
  ai_domain        boolean NOT NULL DEFAULT false,  -- Judge by hand
  report           jsonb NOT NULL,
  computed_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((application_slug IS NOT NULL) <> (variant_id IS NOT NULL)),
  CHECK (variant_id IS NULL OR posting_uid IS NOT NULL)
);
CREATE UNIQUE INDEX ats_reports_application ON ats_reports (application_slug, resume_hash) WHERE application_slug IS NOT NULL;
CREATE UNIQUE INDEX ats_reports_variant ON ats_reports (posting_uid, variant_id, resume_hash) WHERE variant_id IS NOT NULL;
CREATE INDEX ats_reports_posting ON ats_reports (posting_uid, computed_at DESC);
