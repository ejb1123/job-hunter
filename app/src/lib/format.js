// Shared human-facing formatting: relative dates, display names, action
// labels. One helper per concern so every page phrases things the same way
// (contract: no uid/slug as a primary label, relative dates everywhere).

/** Relative label + absolute string for a date or timestamp.
 *  Date-only strings ("2026-08-11") are day-granular and parsed as LOCAL
 *  dates (new Date("YYYY-MM-DD") is UTC midnight, which shifts a day in US
 *  timezones). Timestamps get minute/hour granularity within a day.
 *  Returns { label, abs } or null when unparseable. */
export function relDate(input) {
  if (input == null || input === "") return null;
  const s = String(input);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = dateOnly
    ? new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
    : new Date(s);
  if (Number.isNaN(d.getTime())) return null;

  const now = new Date();
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);

  const abs = dateOnly
    ? s
    : d.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  // Same calendar day with a real timestamp: minute/hour granularity.
  if (dayDiff === 0 && !dateOnly) {
    const mins = Math.round((now.getTime() - d.getTime()) / 60000);
    if (mins < 1) return { label: "just now", abs };
    if (mins < 60) return { label: `${mins} min ago`, abs };
    const hrs = Math.round(mins / 60);
    return { label: `${hrs} hour${hrs === 1 ? "" : "s"} ago`, abs };
  }
  if (dayDiff === 0) return { label: "today", abs };
  if (dayDiff === 1) return { label: "yesterday", abs };
  if (dayDiff === -1) return { label: "tomorrow", abs };

  const plural = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const span = (n) =>
    n < 14 ? plural(n, "day") : n < 60 ? plural(Math.round(n / 7), "week") : plural(Math.round(n / 30), "month");
  return dayDiff > 0
    ? { label: `${span(dayDiff)} ago`, abs }
    : { label: `in ${span(-dayDiff)}`, abs };
}

/** "2026-08-acme-senior-platform-engineer" -> "Acme Senior Platform Engineer".
 *  Last-resort display name when an application has no posting.company. */
export function humanizeSlug(slug) {
  return String(slug)
    .replace(/^\d{4}-\d{2}-/, "")
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// ---- short titles for Hacker News postings ---------------------------------
// A "Who is hiring?" comment has no title field, so the scraper stores the
// first 120 characters of the comment as the title: usually the conventional
// header "Company | Role | Location | Full-time | $comp | url", sometimes
// running on into the first sentence. displayTitle() picks the role out of
// that header for lists and headings. Display only: the stored title and the
// full comment are untouched, and the posting page shows them.
const HN_ROLE =
  /\b(engineers?|engineering|eng|developers?|sysadmin|administrators?|admin|architects?|designers?|scientists?|researchers?|managers?|lead|director|head of|sre|devops|analysts?|technicians?|specialists?|consultants?|founding|interns?|roles|positions|openings)\b/i;
const HN_NOT_ROLE = /\b(remote|on-?site|hybrid|https?:|www\.)|\$\s?\d|^\W*$/i;
export const HN_NO_ROLE = "Roles in the post";

/** Split on commas that are not inside parentheses. */
function splitList(s) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** The role from an HN header line, or null when the header names none. */
export function hnRole(title, company) {
  const segments = String(title ?? "").split("|").map((x) => x.trim());
  if (segments.length < 2) return null;
  const co = String(company ?? "").trim().toLowerCase();
  // the first segment is the company (sometimes "Company (site.com)")
  const rest = co && segments[0].toLowerCase().startsWith(co.slice(0, 12)) ? segments.slice(1) : segments;
  const i = rest.findIndex((x) => HN_ROLE.test(x) && !HN_NOT_ROLE.test(x));
  if (i < 0) return null;
  let role = rest[i];
  // several roles in one segment: name two, count the rest
  const list = splitList(role);
  if (list.length > 2) role = `${list.slice(0, 2).join(", ")} +${list.length - 2} more`;
  // the last segment can run on into the comment's first sentence
  if (role.length > 72) role = role.slice(0, 71).replace(/\s+\S*$/, "") + "…";
  return role;
}

/** The title to show for a posting or application in lists and headings.
 *  Pass { source, title, company }; only HN-shaped titles are shortened. */
export function displayTitle(p) {
  const title = String(p?.title ?? "").trim();
  if (!title) return "";
  const company = String(p?.company ?? "").trim();
  const hnShaped = company && title.includes("|") && title.toLowerCase().startsWith(company.toLowerCase().slice(0, 12));
  // source is not always loaded (run labels): fall back on the header shape
  const isHn = p?.source != null ? p.source === "hn" : hnShaped;
  if (!isHn) return title;
  return hnRole(title, company) ?? (hnShaped || title.length >= 100 ? HN_NO_ROLE : title);
}

/** Primary display name for an application: "Acme — Senior Platform Engineer". */
export function appName(app) {
  const { company } = app?.posting ?? {};
  const title = displayTitle(app?.posting);
  if (company && title) return `${company} — ${title}`;
  return company ?? humanizeSlug(app?.slug ?? "");
}

/** Primary display name for a posting row from the index. */
export function postingName(p) {
  const company = p?.company?.trim();
  const title = displayTitle(p);
  if (company && title) return `${company} — ${title}`;
  return title || company || String(p?.uid ?? "");
}

/** What each pipeline action is called in the UI. Internal names stay in
 *  code and APIs; only labels change (contract item 8). */
export const ACTION_LABELS = {
  scrape: "Fetch postings",
  score: "Score fit",
  promote: "Add to pipeline",
  adjudicate: "AI review",
  tailor: "Tailor resume",
  render: "Render resume PDF",
  "render-letter": "Render cover-letter PDF",
  "render-variant": "Render resume variant",
  audit: "Verify claims (AI)",
  "draft-resume": "AI resume draft",
  "cover-letter": "AI cover letter",
  autopilot: "Autopilot sweep",
  ats: "ATS check",
  mail: "Check mail",
};

export const actionLabel = (action) => ACTION_LABELS[action] ?? action;

/** Fit-score tier against the autopilot threshold (Settings → score
 *  threshold, 7 by default): high = at or above it, mid = within 2 points
 *  below, low = the rest. One rule for the score cell, the quick filters and
 *  the dashboard. */
export const DEFAULT_SCORE_THRESHOLD = 7;
export function scoreTier(score, threshold = DEFAULT_SCORE_THRESHOLD) {
  if (score == null || score === "") return "none";
  const n = Number(score);
  const t = Number(threshold) || DEFAULT_SCORE_THRESHOLD;
  return n >= t ? "high" : n >= t - 2 ? "mid" : "low";
}

/** Compact age for dense tables: "today", "3d", "5w", "4mo". */
export function shortAge(days) {
  if (days == null || !Number.isFinite(Number(days))) return null;
  const d = Number(days);
  return d <= 0 ? "today" : d < 14 ? `${d}d` : d < 60 ? `${Math.round(d / 7)}w` : `${Math.round(d / 30)}mo`;
}
