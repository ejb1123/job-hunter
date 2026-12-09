// What needs the user today — one computation shared by the Today page and the
// sidebar count (GET /api/nav), so the number in the sidebar is always the
// number of rows on the page. Read-only: existing list queries, no writes.
import {
  listApplications, listPostings, getSettings, listWatchlist, listFacts, atsByApplication, stalePdfs, localDay,
  mailSuggestions, getMailState, PRE_SUBMIT_STAGES, LIVE_STAGES,
} from "./db/index.mjs";

// Every list below starts from the application's STAGE (lib/db/applications
// PRE_SUBMIT_STAGES / LIVE_STAGES / CLOSED_STAGES). The first version of this
// file listed what a "ready" application must NOT be (applied onward) and so
// let a rejected one through; a list of what it must be cannot
// leak a stage nobody thought of.
const ACTIVE = LIVE_STAGES;
export const FOLLOW_UP_DAYS = 7;
export const STALE_DAYS = 14;

// Whole days since a date-only string or timestamp. Date-only strings are
// parsed as LOCAL dates like lib/format does; Infinity for never/unparseable
// so never-checked sorts stalest.
export function daysSince(value) {
  if (!value) return Infinity;
  const s = value instanceof Date ? value.toISOString() : String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s)
    ? new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
    : new Date(s);
  if (Number.isNaN(d.getTime())) return Infinity;
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
}

const lastEvent = (app) => (app.events ?? [])[(app.events ?? []).length - 1] ?? null;

export async function loadAttention() {
  const [apps, postings, settings, watchlist, facts, ats, pdfs, mailSug, mailState] = await Promise.all([
    listApplications(),
    listPostings(),
    getSettings(),
    listWatchlist(),
    listFacts(),
    atsByApplication(),
    stalePdfs(),
    mailSuggestions(),
    getMailState(),
  ]);
  const threshold = Number(settings.autopilot.score_threshold);
  const minRows = settings.autopilot.min_requirements;
  const today = localDay();
  const preSubmit = (a) => PRE_SUBMIT_STAGES.includes(a.status) && !(a.events ?? []).some((e) => e?.type === "applied");

  // Audited, not an AI draft, not yet sent: waiting on the user to submit. Only an
  // application still in a pre-submit stage can be ready; one that was
  // rejected or ghosted without an "applied" event ever being logged is not.
  const ready = apps.filter((a) => a.tailorStatus === "audited" && !a.auto && preSubmit(a));
  // AI drafts to review: only while the application is still in play. A draft
  // left on a closed application is not a task.
  const autoApps = apps.filter((a) => a.auto && ACTIVE.includes(a.status));

  // Dated follow-up reminders the user (or the assistant, for them) set: due today or
  // overdue. The one list a closed application can appear in, because the
  // date is their explicit instruction ("try them again in March").
  const reminders = apps
    .filter((a) => a.follow_up && a.follow_up.at <= today)
    .map((a) => ({ app: a, days: daysSince(a.follow_up.at), at: a.follow_up.at, note: a.follow_up.note }))
    .sort((a, b) => b.days - a.days);

  // ATS problems on a draft that has not been sent: a parse failure, a likely
  // typo, or a must-have the posting names that the resume lacks and the bank
  // backs. From the stored report (scripts/ats), and only when that report
  // still describes the current resume text.
  const atsIssues = [];
  for (const app of apps) {
    const r = ats.get(app.slug);
    if (!r || r.stale || !preSubmit(app) || app.tailorStatus === "untailored") continue;
    const issues = [];
    const failed = (r.parse_items ?? []).filter((i) => i.status === "fail");
    if (failed.length) issues.push(`parse fail: ${failed.map((i) => i.label.toLowerCase()).join(", ")}`);
    if (r.typo_count) issues.push(`${r.typo_count} likely typo${r.typo_count === 1 ? "" : "s"}`);
    const musts = (r.supported ?? []).filter((m) => m.class === "must");
    if (musts.length) {
      issues.push(
        `${musts.length} must-have${musts.length === 1 ? "" : "s"} missing that the bank backs: ${musts.slice(0, 4).map((m) => m.label).join(", ")}${musts.length > 4 ? "…" : ""}`
      );
    }
    if (issues.length) atsIssues.push({ app, issues, match: r.rubric_match, state: r.rubric_state, ai: r.ai_domain });
  }

  // PDFs older than their text: base variants always (they are
  // what tailoring starts from and what the user sends when they have no time to
  // tailor), tailored ones only while the application is unsent. A
  // tailored resume that was never rendered is not listed: rendering is part
  // of finishing the draft, which "Drafts awaiting you" already covers.
  const bySlug = new Map(apps.map((x) => [x.slug, x]));
  const stalePdf = pdfs
    .filter((f) => f.kind === "variant" || (bySlug.get(f.application_slug) && preSubmit(bySlug.get(f.application_slug))))
    .map((f) => ({ ...f, app: f.application_slug ? bySlug.get(f.application_slug) : null }));

  // Quiet applications, split so nothing is listed twice:
  //   follow-up  last event is "applied", 7-13 days ago
  //   stale      any live stage, nothing logged for 14+ days
  // (applications already listed as ready, as AI drafts or under a due
  // reminder stay out of both; so does one with a reminder set for a later
  // date: the user already decided when to look at it again)
  const followUps = [];
  const stale = [];
  const listedAbove = new Set([...ready, ...autoApps, ...reminders.map((r) => r.app)].map((a) => a.slug));
  for (const app of apps) {
    if (!ACTIVE.includes(app.status) || listedAbove.has(app.slug)) continue;
    if (app.follow_up && app.follow_up.at > today) continue;
    const last = lastEvent(app);
    const when = last?.at ?? app.updated_at ?? app.created_at;
    const days = daysSince(when);
    if (!Number.isFinite(days)) continue;
    if (days >= STALE_DAYS) stale.push({ app, days, when });
    else if (last?.type === "applied" && days >= FOLLOW_UP_DAYS) followUps.push({ app, days, when });
  }
  stale.sort((a, b) => b.days - a.days);
  followUps.sort((a, b) => b.days - a.days);

  // Same trust gate as autopilot: a high score over too few extracted
  // requirement rows is noise, not a lead — those stay in the digest's
  // "judge by hand" list instead of topping the morning dashboard.
  const freshHigh = postings
    .filter(
      (p) =>
        p.age != null &&
        p.age <= 7 &&
        p.fit?.score >= threshold &&
        (p.fit.rows ?? 0) >= minRows &&
        !p.application_slug
    )
    .sort((a, b) => b.fit.score - a.fit.score);

  const openFacts = facts.filter((f) => !f.done);
  const unconfirmed = openFacts.filter((f) => f.kind === "unconfirmed");

  // Tier-1 watchlist (Settings → Local watchlist): local employers. auto_scraped
  // companies are fetched daily by scripts/scrape (their public Workday
  // board) — they need no hand-check, so they never go "due", carry no
  // Checked button, and sort to the bottom. Everyone else is a weekly manual
  // check: stalest first, anything never-checked or >7 days old is due.
  const watch = (watchlist ?? [])
    .map((c) => {
      const days = daysSince(c.last_checked);
      return { ...c, days, due: !c.auto_scraped && days > 7 };
    })
    .sort((a, b) => {
      if (!!a.auto_scraped !== !!b.auto_scraped) return a.auto_scraped ? 1 : -1;
      const da = a.days === Infinity ? Number.MAX_SAFE_INTEGER : a.days;
      const db = b.days === Infinity ? Number.MAX_SAFE_INTEGER : b.days;
      return db - da;
    });
  const watchDue = watch.filter((c) => c.due);

  // Job mail (lib/db/mail.mjs): employer replies that would move a stage,
  // and recruiter pitches that name one of their tracks. Suggestions only;
  // the user confirms or dismisses each. A dead Gmail login is one task too.
  const mailReplies = mailSug.stage;
  const mailRecruiters = mailSug.recruiter;
  const mailSent = mailSug.sent; // a draft this app saved went out: mark the thread sent?
  const mailReconnect = mailState?.status === "needs_reconnect";

  return {
    threshold,
    minRows,
    apps,
    postings,
    ready,
    autoApps,
    reminders,
    atsIssues,
    stalePdf,
    ats,
    followUps,
    stale,
    freshHigh,
    openFacts,
    unconfirmed,
    watch,
    watchDue,
    mailState,
    mailReplies,
    mailRecruiters,
    mailSent,
    mailReconnect,
    // What the sidebar shows beside Today: rows that are a task for today.
    // Open questions are a standing backlog, so only machine-raised ones count.
    attention:
      ready.length + autoApps.length + reminders.length + atsIssues.length + stalePdf.length + followUps.length + stale.length +
      freshHigh.length + unconfirmed.length + watchDue.length + mailReplies.length + mailRecruiters.length + mailSent.length + (mailReconnect ? 1 : 0),
    active: apps.filter((a) => ACTIVE.includes(a.status)).length,
  };
}
