// Configuration: profile, settings, tracks, filter terms, sources, watchlist.
import { q, one, exec, pool, localDay } from "./pool.mjs";
import * as v from "./validate.mjs";

export const ATS_TYPES = ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"];
export const TERM_KINDS = ["track_title", "title_exclude", "metro", "remote", "foreign"];
export const SOURCE_KEYS = ["hn_who_is_hiring", "remotive", "themuse", "usajobs", "jobspy"];
export const LLM_BACKENDS = ["claude-headless", "ollama"];

// ---------------------------------------------------------------- settings

/** The settings shape scripts/lib/llm.mjs reads. */
export async function getSettings(db = pool()) {
  const s = await one("SELECT * FROM settings WHERE id", [], db);
  return {
    llm: {
      backend: s.llm_backend,
      max_claude_runs_per_day: s.max_claude_runs_per_day,
      run_timeout_minutes: s.run_timeout_minutes,
    },
    autopilot: {
      score_threshold: s.score_threshold,
      max_auto_tailors_per_day: s.max_auto_tailors_per_day,
      comp_floor: s.comp_floor,
      min_requirements: s.min_requirements,
    },
    schedule: { hour: s.schedule_hour, minute: s.schedule_minute },
    updated_at: s.updated_at,
  };
}

export async function updateSettings(input, db = pool()) {
  const row = {
    llm_backend: v.oneOf(input.llm_backend, "LLM backend", LLM_BACKENDS, { required: true }),
    max_claude_runs_per_day: v.int(input.max_claude_runs_per_day, "Max AI runs per day", { min: 0, max: 200, required: true }),
    run_timeout_minutes: v.int(input.run_timeout_minutes, "Run timeout (minutes)", { min: 1, max: 120, required: true }),
    score_threshold: v.num(input.score_threshold, "Score threshold", { min: 0, max: 10, required: true }),
    max_auto_tailors_per_day: v.int(input.max_auto_tailors_per_day, "Max auto-tailors per day", { min: 0, max: 50, required: true }),
    comp_floor: v.int(input.comp_floor, "Compensation floor", { min: 0, max: 10_000_000, required: true }),
    min_requirements: v.int(input.min_requirements, "Minimum requirement rows", { min: 0, max: 100, required: true }),
    schedule_hour: v.int(input.schedule_hour, "Schedule hour", { min: 0, max: 23, required: true }),
    schedule_minute: v.int(input.schedule_minute, "Schedule minute", { min: 0, max: 59, required: true }),
  };
  const cols = Object.keys(row);
  await exec(
    `UPDATE settings SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} WHERE id`,
    cols.map((c) => row[c]),
    db
  );
  return getSettings(db);
}

// ---------------------------------------------------------------- profile

export async function getProfile(db = pool()) {
  return one("SELECT * FROM profile WHERE id", [], db);
}

// Work eligibility (migration 006). Labels are what the settings form and the
// ATS knockout prep show.
export const WORK_AUTH = ["us_citizen", "permanent_resident", "needs_sponsorship"];
export const WORK_AUTH_LABEL = {
  us_citizen: "US citizen, no sponsorship needed",
  permanent_resident: "US permanent resident, no sponsorship needed",
  needs_sponsorship: "Needs visa sponsorship",
};
export const CLEARANCE = ["none", "willing", "secret", "top_secret", "ts_sci"];
export const CLEARANCE_LABEL = {
  none: "No clearance",
  willing: "No clearance; willing to obtain",
  secret: "Active Secret",
  top_secret: "Active Top Secret",
  ts_sci: "Active TS/SCI",
};

export async function updateProfile(input, db = pool()) {
  const links = [];
  for (const line of v.text(input.links, "Links", { max: 4000 }).split("\n")) {
    if (!line.trim()) continue;
    // "Label | https://…" per line
    const [label, href] = line.includes("|") ? line.split("|").map((s) => s.trim()) : [null, line.trim()];
    links.push({ label: v.str(label ?? href, "Link label", { max: 80 }), url: v.url(href, "Link URL", { required: true }) });
  }
  const row = {
    name: v.str(input.name, "Name", { max: 120, required: true }),
    email: v.email(input.email, "Email"),
    phone: v.str(input.phone, "Phone", { max: 40 }),
    location: v.str(input.location, "Location", { max: 120 }),
    links: JSON.stringify(links),
    locations_ok: JSON.stringify(v.list(input.locations_ok, "Acceptable locations", { maxItems: 30 })),
    comp_floor: v.int(input.comp_floor, "Compensation floor", { min: 0, max: 10_000_000 }),
    tracks: v.list(input.tracks, "Tracks", { maxItems: 10, maxLen: 8 }),
    work_authorization: v.oneOf(input.work_authorization, "Work authorization", WORK_AUTH),
    clearance: v.oneOf(input.clearance, "Clearance", CLEARANCE),
    clearance_note: v.str(input.clearance_note, "Clearance note", { max: 300 }),
    accepts_on_call: input.accepts_on_call === undefined || input.accepts_on_call === "" ? null : v.bool(input.accepts_on_call),
    on_call_note: v.str(input.on_call_note, "On-call note", { max: 300 }),
  };
  const known = new Set((await q("SELECT id FROM tracks", [], db)).map((r) => r.id));
  for (const t of row.tracks) if (!known.has(t)) throw new v.ValidationError(`Unknown track "${t}"`);
  await exec(
    `INSERT INTO profile (id, name, email, phone, location, links, locations_ok, comp_floor, tracks,
                          work_authorization, clearance, clearance_note, accepts_on_call, on_call_note)
     VALUES (true, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (id) DO UPDATE SET name = $1, email = $2, phone = $3, location = $4,
       links = $5, locations_ok = $6, comp_floor = $7, tracks = $8,
       work_authorization = $9, clearance = $10, clearance_note = $11, accepts_on_call = $12, on_call_note = $13`,
    [row.name, row.email, row.phone, row.location, row.links, row.locations_ok, row.comp_floor, row.tracks,
     row.work_authorization, row.clearance, row.clearance_note, row.accepts_on_call, row.on_call_note],
    db
  );
  return getProfile(db);
}

// ---------------------------------------------------------------- tracks + filter terms

export async function listTracks(db = pool()) {
  return q("SELECT * FROM tracks ORDER BY position, id", [], db);
}

export async function saveTrack(input, db = pool()) {
  const id = v.slug(input.id, "Track id", { max: 8, pattern: /^[a-z][a-z0-9]*$/ });
  const label = v.str(input.label, "Track label", { max: 200, required: true });
  await exec(
    `INSERT INTO tracks (id, label, position)
     VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM tracks))
     ON CONFLICT (id) DO UPDATE SET label = $2`,
    [id, label],
    db
  );
  return id;
}

export async function listFilterTerms(db = pool()) {
  return q("SELECT * FROM filter_terms ORDER BY kind, track_id NULLS FIRST, position, id", [], db);
}

export async function addFilterTerm(input, db = pool()) {
  const kind = v.oneOf(input.kind, "Kind", TERM_KINDS, { required: true });
  const track_id = kind === "track_title" ? v.slug(input.track_id, "Track", { max: 8 }) : null;
  const term = v.str(input.term, "Term", { max: 120, required: true }).toLowerCase();
  const note = v.str(input.note, "Note", { max: 2000 });
  try {
    const row = await one(
      `INSERT INTO filter_terms (kind, track_id, term, note, position)
       VALUES ($1, $2, $3, $4,
         (SELECT coalesce(max(position), 0) + 1 FROM filter_terms WHERE kind = $1 AND track_id IS NOT DISTINCT FROM $2))
       RETURNING id`,
      [kind, track_id, term, note],
      db
    );
    return row.id;
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError(`"${term}" is already in that list`);
    if (e.code === "23503") throw new v.ValidationError(`Unknown track "${track_id}"`);
    throw e;
  }
}

export async function updateFilterTerm(id, input, db = pool()) {
  const term = v.str(input.term, "Term", { max: 120, required: true }).toLowerCase();
  const note = v.str(input.note, "Note", { max: 2000 });
  try {
    return await exec(
      "UPDATE filter_terms SET term = $2, note = $3, enabled = $4 WHERE id = $1",
      [v.int(id, "Term id", { required: true }), term, note, v.bool(input.enabled)],
      db
    );
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError(`"${term}" is already in that list`);
    throw e;
  }
}

export async function deleteFilterTerm(id, db = pool()) {
  return exec("DELETE FROM filter_terms WHERE id = $1", [v.int(id, "Term id", { required: true })], db);
}

// ---------------------------------------------------------------- watch companies

export async function listWatchCompanies(db = pool()) {
  return q("SELECT * FROM watch_companies ORDER BY position, id", [], db);
}

function cleanWatchCompany(input) {
  const ats = v.oneOf(input.ats, "ATS", ATS_TYPES, { required: true });
  const token = { max: 120, pattern: /^[A-Za-z0-9][A-Za-z0-9._-]*$/ };
  const row = {
    name: v.str(input.name, "Company name", { max: 120, required: true }),
    ats,
    slug: null,
    tenant: null,
    host: null,
    site: null,
    section: v.str(input.section, "Section", { max: 120 }),
    note: v.str(input.note, "Note", { max: 2000 }),
    enabled: v.bool(input.enabled),
  };
  if (ats === "workday") {
    row.tenant = v.slug(input.tenant, "Workday tenant", token);
    row.host = v.slug(input.host, "Workday host", { max: 12, pattern: /^wd\d{1,3}$/ });
    row.site = v.slug(input.site, "Workday site", token);
  } else {
    row.slug = v.slug(input.slug, "Board slug", token);
  }
  return row;
}

export async function saveWatchCompany(id, input, db = pool()) {
  const r = cleanWatchCompany(input);
  const params = [r.name, r.ats, r.slug, r.tenant, r.host, r.site, r.section, r.note, r.enabled];
  try {
    if (id == null || id === "") {
      const row = await one(
        `INSERT INTO watch_companies (name, ats, slug, tenant, host, site, section, note, enabled, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, (SELECT coalesce(max(position), 0) + 1 FROM watch_companies))
         RETURNING id`,
        params,
        db
      );
      return row.id;
    }
    await exec(
      `UPDATE watch_companies SET name = $1, ats = $2, slug = $3, tenant = $4, host = $5, site = $6,
         section = $7, note = $8, enabled = $9 WHERE id = $10`,
      [...params, v.int(id, "Company id", { required: true })],
      db
    );
    return Number(id);
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError("That board is already on the list");
    throw e;
  }
}

export async function deleteWatchCompany(id, db = pool()) {
  return exec("DELETE FROM watch_companies WHERE id = $1", [v.int(id, "Company id", { required: true })], db);
}

// ---------------------------------------------------------------- query sources

export async function listScrapeSources(db = pool()) {
  return q("SELECT * FROM scrape_sources ORDER BY key", [], db);
}

/** Validate a source's knobs into the exact config shape scrape consumes. */
export function cleanSourceConfig(key, input) {
  const terms = (val, label) => v.list(val, label, { maxItems: 40, maxLen: 80 });
  switch (key) {
    case "hn_who_is_hiring":
      return {};
    case "remotive":
      return { searches: terms(input.searches, "Searches") };
    case "themuse":
      return {
        categories: terms(input.categories, "Categories"),
        pages: v.int(input.pages, "Pages", { min: 1, max: 20, required: true }),
      };
    case "usajobs":
      return {
        keywords: terms(input.keywords, "Keywords"),
        location_name: v.str(input.location_name, "Location name", { max: 120, required: true }),
        radius_miles: v.int(input.radius_miles, "Radius (miles)", { min: 1, max: 500, required: true }),
        include_remote: v.bool(input.include_remote),
      };
    case "jobspy": {
      // Caps mirror scripts/lib/jobspy.mjs (personal-use volume, decision 2026-08-12).
      const scopes = [];
      for (const line of v.text(input.scopes, "Scopes", { max: 2000 }).split("\n")) {
        if (!line.trim()) continue;
        // "United States | remote"  or  "Springfield, IL | 50"
        const [location, second] = line.split("|").map((s) => s.trim());
        const scope = { location: v.str(location, "Scope location", { max: 120, required: true }) };
        if (/^remote$/i.test(second ?? "")) scope.is_remote = true;
        else if (second) scope.distance = v.int(second, "Scope distance (miles)", { min: 1, max: 200 });
        scopes.push(scope);
      }
      return {
        sites: { linkedin: v.bool(input.site_linkedin), indeed: v.bool(input.site_indeed) },
        search_terms: terms(input.search_terms, "Search terms"),
        scopes,
        results_wanted: v.int(input.results_wanted, "Results wanted", { min: 1, max: 25, required: true }),
        hours_old: v.int(input.hours_old, "Hours old", { min: 1, max: 720, required: true }),
        sleep_seconds: v.int(input.sleep_seconds, "Sleep seconds", { min: 4, max: 120, required: true }),
        linkedin_fetch_description: v.bool(input.linkedin_fetch_description),
        company_exclude: terms(input.company_exclude, "Company excludes").map((s) => s.toLowerCase()),
      };
    }
    default:
      throw new v.ValidationError(`Unknown source "${key}"`);
  }
}

export async function saveScrapeSource(key, input, db = pool()) {
  v.oneOf(key, "Source", SOURCE_KEYS, { required: true });
  const config = cleanSourceConfig(key, input);
  const enabled = key === "jobspy" ? Object.values(config.sites).some(Boolean) : v.bool(input.enabled);
  await exec(
    `INSERT INTO scrape_sources (key, enabled, config, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (key) DO UPDATE SET enabled = $2, config = $3, note = $4`,
    [key, enabled, JSON.stringify(config), v.str(input.note, "Note", { max: 4000 })],
    db
  );
}

/** Everything scripts/scrape needs, in one object. */
export async function loadSources(db = pool()) {
  const [tracks, terms, companies, sources] = await Promise.all([
    listTracks(db),
    q("SELECT * FROM filter_terms WHERE enabled ORDER BY position, id", [], db),
    q("SELECT * FROM watch_companies WHERE enabled ORDER BY position, id", [], db),
    listScrapeSources(db),
  ]);
  const of = (kind, track = null) =>
    terms.filter((t) => t.kind === kind && (track == null || t.track_id === track)).map((t) => t.term);
  const src = Object.fromEntries(sources.map((s) => [s.key, s]));
  const querySource = (key) => ({ enabled: !!src[key]?.enabled, ...(src[key]?.config ?? {}) });
  return {
    tracks: Object.fromEntries(
      tracks.map((t) => [t.id, { label: t.label, title_keywords: of("track_title", t.id) }])
    ),
    title_exclude: of("title_exclude"),
    location: {
      metro_keywords: of("metro"),
      remote_keywords: of("remote"),
      foreign_markers: of("foreign"),
    },
    query_sources: {
      hn_who_is_hiring: querySource("hn_who_is_hiring"),
      remotive: querySource("remotive"),
      themuse: querySource("themuse"),
      usajobs: querySource("usajobs"),
    },
    watch_companies: companies.map((c) =>
      c.ats === "workday"
        ? { name: c.name, ats: c.ats, tenant: c.tenant, host: c.host, site: c.site }
        : { name: c.name, ats: c.ats, slug: c.slug }
    ),
    // sites all-false when the row is disabled, so a disabled jobspy never runs
    jobspy: src.jobspy
      ? {
          ...src.jobspy.config,
          sites: src.jobspy.enabled ? src.jobspy.config.sites ?? {} : { linkedin: false, indeed: false },
        }
      : { sites: {} },
  };
}

// ---------------------------------------------------------------- local watchlist

export async function listWatchlist(db = pool()) {
  return q("SELECT * FROM watchlist ORDER BY position, id", [], db);
}

export async function saveWatchlistCompany(id, input, db = pool()) {
  const r = {
    name: v.str(input.name, "Company name", { max: 120, required: true }),
    location: v.str(input.location, "Location", { max: 160 }),
    drive_minutes: v.int(input.drive_minutes, "Drive minutes", { min: 0, max: 600 }),
    careers_url: v.url(input.careers_url, "Careers URL"),
    ats: v.str(input.ats, "ATS", { max: 60 }),
    why: v.str(input.why, "Why watch it", { max: 2000 }),
    auto_scraped: v.bool(input.auto_scraped),
    last_checked: v.date(input.last_checked, "Last checked"),
  };
  const params = [r.name, r.location, r.drive_minutes, r.careers_url, r.ats, r.why, r.auto_scraped, r.last_checked];
  try {
    if (id == null || id === "") {
      const row = await one(
        `INSERT INTO watchlist (name, location, drive_minutes, careers_url, ats, why, auto_scraped, last_checked, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT coalesce(max(position), 0) + 1 FROM watchlist)) RETURNING id`,
        params,
        db
      );
      return row.id;
    }
    await exec(
      `UPDATE watchlist SET name = $1, location = $2, drive_minutes = $3, careers_url = $4, ats = $5,
         why = $6, auto_scraped = $7, last_checked = $8 WHERE id = $9`,
      [...params, v.int(id, "Watchlist id", { required: true })],
      db
    );
    return Number(id);
  } catch (e) {
    if (e.code === "23505") throw new v.ValidationError(`"${r.name}" is already on the watchlist`);
    throw e;
  }
}

export async function deleteWatchlistCompany(id, db = pool()) {
  return exec("DELETE FROM watchlist WHERE id = $1", [v.int(id, "Watchlist id", { required: true })], db);
}

/** Record that the user looked at a company's careers page today. */
export async function markWatchlistChecked(name, db = pool()) {
  const day = localDay();
  const n = await exec("UPDATE watchlist SET last_checked = $2 WHERE name = $1", [name, day], db);
  return n ? day : null;
}
