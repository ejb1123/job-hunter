// The board, one lane per stage with its count. A stage change is made on
// the application's page (status form) and logged as an event. Cards are
// keyboard rows: j / k walks them lane by lane, Enter opens one.
import Link from "next/link";
import { listApplications, listTracks, getSettings, atsByApplication, localDay, STAGES, LIVE_STAGES } from "../../lib/db/index.mjs";
import { appName, shortAge, displayTitle } from "../../lib/format";
import { daysSince, STALE_DAYS } from "../../lib/attention";
import ActionForm, { Submit } from "../components/ActionForm";
import { createApplicationAction } from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import Card from "../components/ui/Card";
import StatusBadge from "../components/ui/StatusBadge";
import EmptyState from "../components/ui/EmptyState";
import Callout from "../components/ui/Callout";
import Score from "../components/ui/Score";
import Match from "../components/ui/Match";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pipeline" };

const STAGE_LABELS = {
  discovered: "Discovered",
  applied: "Applied",
  screen: "Screening",
  interview: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  ghosted: "Ghosted",
  withdrawn: "Withdrawn",
};
const LIVE = LIVE_STAGES;

// Empty lanes teach: what the stage means and the exact next action.
const STAGE_EMPTY = {
  discovered: "Add a posting to the pipeline from the Postings page.",
  applied: "After you submit one, set its status to applied on the application page.",
  screen: "Applications move here when a recruiter responds.",
  interview: "Log an interview event when one gets scheduled.",
  offer: "Log an offer event when one arrives.",
  rejected: "Log rejections so the record stays honest.",
  ghosted: "Move an application here after about 3 weeks of silence.",
  withdrawn: "Applications you closed yourself: the posting went stale, or you decided not to pursue it.",
};

export default async function Pipeline() {
  const [apps, tracks, settings, ats] = await Promise.all([listApplications(), listTracks(), getSettings(), atsByApplication()]);
  const today = localDay();
  const threshold = Number(settings.autopilot.score_threshold);
  const byStage = Object.fromEntries(STAGES.map((s) => [s, []]));
  for (const app of apps) (byStage[app.status] ?? byStage.discovered).push(app);
  // drafts left on a closed application are not waiting on anyone (same rule as Today)
  const autoCount = apps.filter((a) => a.auto && LIVE.includes(a.status)).length;
  const live = apps.filter((a) => LIVE.includes(a.status)).length;

  return (
    <>
      <PageHeader
        title="Pipeline"
        meta={`${apps.length} applications · ${live} live · ${byStage.interview.length + byStage.screen.length} in conversation`}
      />
      {autoCount > 0 && (
        <Callout>
          <StatusBadge tone="auto">AI draft, needs review</StatusBadge> {autoCount} application
          {autoCount === 1 ? " carries" : "s carry"} AI-drafted documents waiting for your review. Nothing is
          submitted until you review it.
        </Callout>
      )}
      {apps.length === 0 && (
        <EmptyState>
          No applications yet. Pick a posting on the <Link href="/postings">Postings</Link> page and
          add it to the pipeline, or add one by hand below.
        </EmptyState>
      )}
      <div className="ui-board">
        {STAGES.map((stage) => (
          <section key={stage} className="ui-lane" data-stage={stage} aria-label={STAGE_LABELS[stage] ?? stage}>
            <h2 className="ui-lane-head">
              {STAGE_LABELS[stage] ?? stage}
              <span className="ui-lane-count">{byStage[stage].length}</span>
            </h2>
            {byStage[stage].length === 0 && <p className="ui-lane-empty">{STAGE_EMPTY[stage]}</p>}
            {byStage[stage].map((app) => {
              const uid = app.posting?.posting_id;
              const last = lastEvent(app);
              const days = last ? daysSince(last) : null;
              const quiet = LIVE.includes(stage) && days != null && days >= STALE_DAYS;
              return (
                <div key={app.slug} className="ui-ticket" data-row>
                  <Link href={`/applications/${app.slug}`} className="ui-ticket-main" data-primary>
                    <span className="ui-ticket-company">{app.posting.company ?? appName(app)}</span>
                    <span className="ui-ticket-title">{displayTitle(app.posting)}</span>
                  </Link>
                  <div className="ui-ticket-meta">
                    {app.fit?.score != null && (
                      <Score value={app.fit.score} threshold={threshold} href={app.posting_uid ? `/postings/${uid}#fit` : undefined} />
                    )}
                    {ats.get(app.slug) && (
                      <Match
                        value={ats.get(app.slug).rubric_match}
                        state={ats.get(app.slug).rubric_state}
                        ai={ats.get(app.slug).ai_domain}
                        href={`/applications/${app.slug}#ats`}
                        title={`ATS rubric match of the tailored resume${ats.get(app.slug).stale ? " (out of date: the resume changed since)" : ""} · parse ${ats.get(app.slug).parse_status} · open the report`}
                      />
                    )}
                    {app.track ? <span title="Track">{String(app.track).toUpperCase()}</span> : null}
                    {app.follow_up && (
                      <span
                        className={app.follow_up.at <= today ? "ui-warn" : undefined}
                        title={`Follow-up reminder for ${app.follow_up.at}${app.follow_up.note ? `: ${app.follow_up.note}` : ""}`}
                      >
                        {app.follow_up.at <= today ? "follow up now" : `follow up ${app.follow_up.at.slice(5)}`}
                      </span>
                    )}
                    {days != null && (
                      <span className={quiet ? "ui-warn" : undefined} title={quiet ? `Nothing logged for ${days} days` : `Last event ${last}`}>
                        {shortAge(days)}
                      </span>
                    )}
                    {app.auto && <StatusBadge tone="auto">AI draft</StatusBadge>}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <Card collapsible title="Add an application by hand" id="add">
        <p className="muted">
          For a role found outside the scraped boards (a referral, a pasted LinkedIn post). Paste
          the job description so tailoring has a frozen copy to work against.
        </p>
        <ActionForm action={createApplicationAction} resetOnOk>
          <FieldRow>
            <Field grow label="Company">
              <input name="company" required maxLength={200} />
            </Field>
            <Field grow label="Title">
              <input name="title" required maxLength={300} />
            </Field>
            <Field label="Track">
              <select name="track" defaultValue="">
                <option value="">—</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id.toUpperCase()} — {t.label}
                  </option>
                ))}
              </select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field grow label="Posting URL">
              <input name="url" type="url" maxLength={2000} placeholder="https://…" />
            </Field>
            <Field label="Location">
              <input name="location" maxLength={300} />
            </Field>
            <Field label="Source">
              <input name="source" maxLength={60} placeholder="referral, linkedin…" />
            </Field>
          </FieldRow>
          <Field label="Job description (optional, pasted)">
            <textarea name="posting_md" rows={6} className="prose" />
          </Field>
          <FieldRow>
            <Submit primary>Add to pipeline</Submit>
          </FieldRow>
        </ActionForm>
      </Card>
    </>
  );
}

function lastEvent(app) {
  const last = app.events[app.events.length - 1];
  return last?.at ?? null;
}
