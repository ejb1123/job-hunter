// scripts/lib/jobspy.mjs — LinkedIn/Indeed sidecar plumbing for scripts/scrape.
//
// LinkedIn via its
// public unauthenticated guest endpoint, Indeed via JobSpy's mobile-API
// adapter — personal-use volume, config-gated (the `jobspy` row in scrape_sources; Settings → Sources),
// graceful degradation on blocks, no evasion engineering. Indeed is the
// fragile one (hardcoded mobile key rotates) and must never be load-bearing:
// every failure path here degrades to "fewer postings", never a dead run.
//
// Transport: spawns scripts/lib/jobspy_driver.py under uv with a pinned
// python-jobspy. Exact invocation tested live 2026-08-12:
//
//   echo '{"searches":[{"sites":["linkedin","indeed"],"search_term":"senior network engineer",
//     "location":"Springfield, IL","distance":50,"results_wanted":3,"hours_old":72,
//     "linkedin_fetch_description":true}],"sleep_seconds":4}' \
//   | uv run --quiet --with python-jobspy==1.1.82 python scripts/lib/jobspy_driver.py
//
//   -> {"results":[{"search":0,"site":"linkedin","ok":true,"count":3,...jobs...},
//                  {"search":0,"site":"indeed","ok":true,"count":3,...}]}
//   LinkedIn rows: id "li-4425003499", location "Springfield, IL", public
//   /jobs/view/ URL, description fetched. Indeed rows: id "in-f19d7ee8bbbe0cde",
//   location "Springfield, IL, US" (country suffix — normalized below),
//   public /viewjob?jk= URL, structured comp (min/max_amount + interval).
//
// Privacy: the driver receives only search terms/locations/caps;
// JobSpy supplies its own User-Agents. Nothing user-identifying leaves.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const JOBSPY_VERSION = "1.1.82"; // pinned = tested (PyPI latest, 2026-08-12)
const DRIVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "jobspy_driver.py");
// Personal-scale hard caps (decision 2026-08-12): at most 12 (term x scope)
// searches per run, at most 25 results per search per site.
export const MAX_SEARCHES = 12;
export const MAX_RESULTS_WANTED = 25;

// Build the (term x scope) search list from the jobspy source config (loadSources().jobspy).
export function buildSearches(jcfg) {
  const sites = Object.entries(jcfg.sites ?? {})
    .filter(([, on]) => on)
    .map(([s]) => s);
  if (!sites.length) return { sites, searches: [] };
  const wanted = Math.min(Number(jcfg.results_wanted ?? 20), MAX_RESULTS_WANTED);
  let searches = [];
  for (const term of jcfg.search_terms ?? []) {
    for (const scope of jcfg.scopes ?? []) {
      searches.push({
        sites,
        search_term: String(term),
        location: String(scope.location ?? ""),
        distance: Number(scope.distance ?? 50),
        is_remote: !!scope.is_remote,
        results_wanted: wanted,
        hours_old: Number(jcfg.hours_old ?? 72),
        linkedin_fetch_description: jcfg.linkedin_fetch_description !== false,
      });
    }
  }
  if (searches.length > MAX_SEARCHES) {
    console.warn(
      `  ! jobspy: ${searches.length} term x scope searches configured; truncating to ${MAX_SEARCHES} (personal-scale cap)`
    );
    searches = searches.slice(0, MAX_SEARCHES);
  }
  return { sites, searches };
}

// Run the driver. Resolves {results, error?}; never rejects, never nonzero-exits
// the caller — a dead sidecar means zero jobspy postings, nothing else.
export function runDriver(config) {
  return new Promise((resolve) => {
    const child = spawn(
      "uv",
      ["run", "--quiet", "--with", `python-jobspy==${JOBSPY_VERSION}`, "python", DRIVER],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) =>
      String(d).split("\n").filter(Boolean).forEach((l) => console.warn(`  ${l}`))
    );
    child.on("error", (e) => resolve({ results: [], error: `spawn failed: ${e.message}` }));
    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(out);
        resolve({ results: parsed.results ?? [], error: parsed.fatal ?? null });
      } catch {
        resolve({ results: [], error: `driver exit ${code}, unparseable stdout (${out.length} bytes)` });
      }
    });
    child.stdin.write(JSON.stringify(config));
    child.stdin.end();
  });
}

// Normalize JobSpy location grammar to the shared filter's "City, ST"
// before consider() ever sees it. Indeed appends the country ("Springfield, IL,
// US"); LinkedIn already emits "City, ST". Strip
// a trailing country segment only — a bare "United States" (remote rows)
// stays, because there it genuinely means remote-US and the word-bounded
// remote keyword SHOULD match it.
export function jobspyLoc(s) {
  return String(s ?? "")
    .trim()
    .replace(/,\s*(us|usa|u\.s\.a?\.?|united states)$/i, "")
    .trim();
}

// Normalize one driver job record into the shared posting shape.
// Comp mapping: JobSpy ships min_amount/max_amount/interval (Indeed's comp
// data is a primary reason this source exists). Only clearly-annual amounts
// land in comp_min/comp_max — the comp_floor gate reads comp_max as annual
// USD, so an hourly "$65" must never be storable as a $65 band (same
// conservatism as the 2026-08-11 comp-floor decision). Everything raw stays
// in raw_json.
export function normalizeJob(job, searchTerm) {
  const site = job.site === "linkedin" ? "linkedin" : job.site === "indeed" ? "indeed" : null;
  if (!site || !job.id || !job.job_url) return null;
  // JobSpy's is_remote is NOT ground truth — read at source 2026-08-12
  // (jobspy/linkedin/util.py:88-96, jobspy/indeed/util.py:52-64): it's a
  // substring scan for "remote"/"wfh" over title+DESCRIPTION+location, so a
  // San Diego on-site req whose description merely mentions remote gets
  // flagged and would ride the shared filter's remote path (the first run
  // admitted ~15 such rows, caught by reading them). Trust only what
  // the employer put in the title/location, word-bounded, same rule as the
  // Workday adapter. Conservative by design: a genuinely remote posting
  // pinned to a city string is dropped.
  const loc = jobspyLoc(job.location);
  const remote = /\bremote\b/i.test(`${loc} ${job.title ?? ""}`);
  const yearly =
    job.interval === "yearly" && (job.currency == null || /^usd$/i.test(String(job.currency)));
  const compMin = yearly && job.min_amount >= 10000 ? Math.round(job.min_amount) : null;
  const compMax = yearly && job.max_amount >= 10000 ? Math.round(job.max_amount) : null;
  return {
    uid: `js-${job.id}`, // driver ids are already li-/in- prefixed -> js-li-..., js-in-...
    source: site,
    company: String(job.company ?? "?").trim() || "?",
    title: String(job.title ?? "?").trim(),
    url: job.job_url, // public posting URL (linkedin.com/jobs/view/..., indeed.com/viewjob?jk=...)
    location: loc,
    remote,
    posted_at: job.date_posted ?? null,
    description_text: job.description ?? null,
    comp_min: compMin,
    comp_max: compMax,
    raw: {
      id: job.id,
      search: searchTerm,
      jobspy_is_remote: !!job.is_remote, // text-derived, kept for the record only
      job_type: job.job_type,
      min_amount: job.min_amount,
      max_amount: job.max_amount,
      interval: job.interval,
      currency: job.currency,
      salary_source: job.salary_source,
      company_industry: job.company_industry,
      job_url_direct: job.job_url_direct,
    },
  };
}
