// The postings inbox, built for triage: dense rows, quick filters, and
// promote / dismiss without leaving the list (keys: j k Enter x A s o).
import Link from "next/link";
import {
  listPostings, postingCounts, postingSources, listTracks, getSettings, atsByPosting, POSTING_STATES,
} from "../../lib/db/index.mjs";
import { scoreTier, shortAge, relDate, displayTitle } from "../../lib/format";
import ActionForm, { Submit } from "../components/ActionForm";
import { dismissPostingAction } from "../actions";
import RunButton from "../components/RunButton";
import PostingsTriage, { NewMark } from "../components/PostingsTriage";
import PageHeader from "../components/ui/PageHeader";
import StatusBadge from "../components/ui/StatusBadge";
import Score from "../components/ui/Score";
import Match from "../components/ui/Match";

export const dynamic = "force-dynamic";
export const metadata = { title: "Postings" };

const SOURCE_LABEL = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  hn: "HN hiring",
  remotive: "Remotive",
  themuse: "The Muse",
  usajobs: "USAJOBS",
  workday: "Workday",
  smartrecruiters: "SmartRecruiters",
  linkedin: "LinkedIn",
  indeed: "Indeed",
};

const STATE_LABEL = {
  open: "Open postings",
  dismissed: "Dismissed",
  duplicates: "Cross-source duplicates",
  all: "Everything",
};

const TIER_IDS = ["high", "mid", "low", "none"];

export default async function Postings({ searchParams }) {
  const sp = await searchParams;
  const one = (v) => (Array.isArray(v) ? v[0] : v) ?? "";
  const server = {
    q: one(sp.q).slice(0, 200),
    source: one(sp.source),
    state: POSTING_STATES.includes(one(sp.state)) ? one(sp.state) : "open",
  };
  const [postings, counts, sources, tracks, settings, ats] = await Promise.all([
    listPostings({ search: server.q, source: server.source, state: server.state }),
    postingCounts(),
    postingSources(),
    listTracks(),
    getSettings(),
    atsByPosting(),
  ]);
  const threshold = Number(settings.autopilot.score_threshold);
  const minRows = settings.autopilot.min_requirements;
  const trackIds = tracks.map((t) => t.id);
  const initial = {
    track: trackIds.includes(one(sp.track).toLowerCase()) ? one(sp.track).toLowerCase() : "",
    tier: TIER_IDS.includes(one(sp.tier)) ? one(sp.tier) : "",
    where: ["remote", "local"].includes(one(sp.where)) ? one(sp.where) : "",
    fresh: one(sp.new) === "1",
  };
  const tiers = [
    { id: "high", label: `${threshold}+`, title: `Fit ${threshold} or higher: the autopilot threshold` },
    { id: "mid", label: `${threshold - 2} to ${threshold}`, title: `Fit from ${threshold - 2} up to ${threshold}` },
    { id: "low", label: `under ${threshold - 2}`, title: `Fit below ${threshold - 2}` },
    { id: "none", label: "Unscored", title: "No fit score yet" },
  ];

  const columns = [
    { key: "fit", label: "Fit", type: "num", width: "5.5rem", title: "Sort by fit score" },
    { key: "ats", label: "ATS", type: "num", width: "5.5rem", title: "Sort by ATS rubric match (0-100): the tailored resume when the posting is in the pipeline, else the best base resume (its track letter is shown)" },
    { key: "title", label: "Title", type: "text", width: "31%" },
    { key: "company", label: "Company", type: "text", width: "15%" },
    { key: "location", label: "Location", type: "text", width: "14%" },
    { key: "comp", label: "Comp", type: "num", hide: "narrow" },
    { key: "track", label: "Track", type: "text", hide: "narrow" },
    { key: "posted", label: "Age", type: "date", title: "Sort by posting date" },
    { key: "actions", label: "", sortable: false },
  ];

  const rows = postings.map((p) => {
    const date = p.posted_at ?? p.first_seen;
    const loc = firstLoc(p);
    const trackList = p.track ? p.track.split(",") : [];
    const shown = displayTitle(p); // HN rows: the role from the header line, not the whole comment
    const at = ats.get(p.uid);
    return {
      key: p.uid,
      values: {
        fit: p.fit?.score,
        ats: at?.state === "scored" ? at.match : null,
        title: shown,
        company: p.company,
        location: p.remote ? `Remote ${loc}` : loc,
        comp: compNumber(p.comp),
        track: p.track,
        posted: p.age != null ? date : null,
      },
      facets: {
        tracks: trackList,
        tier: scoreTier(p.fit?.score, threshold),
        remote: !!p.remote,
        firstSeen: new Date(p.first_seen).getTime() || 0,
      },
      node: (
        <tr key={p.uid}>
          <td className="ui-cell-nowrap">
            <Score
              value={p.fit?.score}
              threshold={threshold}
              thin={p.fit ? (p.fit.rows ?? 0) < minRows : false}
              review={p.fit?.needsReview}
              href={p.fit ? `/postings/${p.uid}#fit` : undefined}
            />
          </td>
          <td className="ui-cell-nowrap">
            {at ? (
              <Match
                value={at.match}
                state={at.state}
                ai={at.ai}
                via={at.via === "variant" && at.track ? at.track.toUpperCase() : undefined}
                href={at.via === "application" ? `/applications/${at.slug}#ats` : `/postings/${p.uid}#ats`}
              />
            ) : null}
          </td>
          <td className="ui-cell-clip">
            <span className="ui-cell-title">
              <NewMark firstSeen={p.first_seen} />
              <Link href={`/postings/${p.uid}`} data-primary title={p.title}>
                {shown}
              </Link>
              {p.application_slug ? (
                <Link href={`/applications/${p.application_slug}`} title="Open the application">
                  <StatusBadge tone="applied">in pipeline</StatusBadge>
                </Link>
              ) : null}
              {p.dismissed ? <StatusBadge tone="off" title={p.dismissed_reason ?? undefined}>dismissed</StatusBadge> : null}
              {p.duplicate_of ? (
                <Link href={`/postings/${p.duplicate_of}`} title={`Duplicate of ${p.duplicate_of}`}>
                  <StatusBadge tone="off">duplicate</StatusBadge>
                </Link>
              ) : null}
            </span>
          </td>
          <td className="ui-cell-clip" title={p.company}>
            {p.company}
          </td>
          <td className="ui-cell-clip muted" title={p.location ?? undefined}>
            {p.remote ? <span className="ui-tag">Remote</span> : null}
            {p.remote && /^remote\b/i.test(loc) ? loc.replace(/^remote\b[\s,;:()-]*/i, "").replace(/\)$/, "") : loc}
          </td>
          <td className="ui-cell-nowrap muted" data-hide="narrow" title={p.comp ?? undefined}>
            {p.comp ? truncate(p.comp, 22) : ""}
          </td>
          <td className="ui-cell-mono muted" data-hide="narrow">
            {trackList.map((t) => t.toUpperCase()).join(" ")}
          </td>
          <td className="ui-cell-nowrap">
            {p.age == null ? (
              ""
            ) : (
              <time
                dateTime={String(date)}
                title={`${p.posted_at ? "Posted" : "First seen"} ${relDate(date)?.abs ?? date} · via ${SOURCE_LABEL[p.source] ?? p.source}`}
                className={p.age <= 7 ? "ui-fresh" : "muted"}
              >
                {shortAge(p.age)}
              </time>
            )}
          </td>
          <td className="ui-cell-actions">
            <RunButton
              compact
              variant="quiet"
              hotkey="s"
              action="score"
              arg={p.uid}
              label={p.fit ? "Re-score" : "Score"}
              title={
                p.fit
                  ? "Recalculate from the row statuses in the score breakdown (no AI, keeps your edits). Key: s"
                  : "Build the per-requirement score breakdown (no AI). Key: s"
              }
            />
            {!p.application_slug && !p.dismissed && (
              <RunButton
                compact
                hotkey="A"
                action="promote"
                arg={p.uid}
                label="Add"
                title="Add to the pipeline: creates the application with a frozen copy of the posting. Nothing is sent anywhere. Key: shift+A"
              />
            )}
            {!p.application_slug && (
              <ActionForm action={dismissPostingAction} hidden={{ uid: p.uid, dismiss: p.dismissed ? "0" : "1" }} inline>
                <Submit
                  quiet
                  hotkey="x"
                  title={p.dismissed ? "Put it back in the open list. Key: x" : "Hide it from the open list (nothing is deleted). Key: x"}
                >
                  {p.dismissed ? "Restore" : "Dismiss"}
                </Submit>
              </ActionForm>
            )}
            <a className="ui-btn" data-variant="quiet" data-hotkey="o" href={p.url} target="_blank" rel="noreferrer" title="Open the original posting in a new tab. Key: o">
              ↗
            </a>
          </td>
        </tr>
      ),
    };
  });

  return (
    <>
      <PageHeader
        title="Postings"
        meta={
          <>
            {counts.open} open · {counts.fresh} posted this week
            {counts.dismissed ? ` · ${counts.dismissed} dismissed` : ""} · {counts.duplicates} duplicates hidden
          </>
        }
        actions={
          <RunButton
            action="scrape"
            label="Fetch new postings"
            title="scripts/scrape: fetch every enabled board and source (Settings → Sources). No AI; contacts the job boards."
            confirm="Fetch new postings from every enabled source now? This contacts the job boards (LinkedIn/Indeed included when enabled) — at most once a day."
          />
        }
      />
      <PostingsTriage
        columns={columns}
        rows={rows}
        tracks={tracks.map((t) => ({ id: t.id, label: t.label }))}
        tiers={tiers}
        sources={sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s }))}
        states={POSTING_STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))}
        server={server}
        initial={initial}
        emptyText="No postings yet. Fetch them with the button above; the boards are listed under Settings → Sources."
      />
    </>
  );
}

const truncate = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

// HN postings carry the whole comment in location; show only its first segment.
const firstLoc = (p) =>
  p.source === "hn" ? (p.remote ? "" : "see post") : (p.location ?? "").split(";")[0];

// Comp strings are free text ("$155K–$185K", "155,000 USD"); pull the first
// number (×1000 for a k suffix) so the column sorts numerically. null when
// there's no number — those rows sort to the bottom.
const compNumber = (s) => {
  const m = String(s ?? "").match(/(\d[\d,.]*)\s*(k)?/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? (m[2] ? n * 1000 : n) : null;
};
