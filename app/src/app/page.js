// Home = "what needs me today": a count strip, then one dense list per kind
// of task, most urgent first. Every row is keyboard-reachable (j / k, Enter).
// The lists come from lib/attention.js, which the sidebar count shares.
import Link from "next/link";
import { latestDigest, getBriefing, assistantUsageToday } from "../lib/db/index.mjs";
import { loadAttention, FOLLOW_UP_DAYS, STALE_DAYS } from "../lib/attention";
import { renderMarkdown } from "../lib/markdown";
import { relDate, shortAge, displayTitle } from "../lib/format";
import DocView from "./components/DocView";
import RelDate from "./components/RelDate";
import WatchlistCheck from "./components/WatchlistCheck";
import Briefing, { BriefButton } from "./components/Briefing";
import DataTable from "./components/ui/DataTable";
import PageHeader from "./components/ui/PageHeader";
import StatusBadge from "./components/ui/StatusBadge";
import Section from "./components/ui/Section";
import Score from "./components/ui/Score";
import Match from "./components/ui/Match";
import Card from "./components/ui/Card";
import { MailStageRow, MailRecruiterRow, MailSentRow, MailStatus } from "./components/MailRows";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today · job-hunter" };

function AppRow({ app, lead, aside, children }) {
  return (
    <li data-row>
      {lead != null && <span className="ui-row-lead">{lead}</span>}
      <span className="ui-row-main">
        <Link href={`/applications/${app.slug}`}>{app.posting.company ?? app.slug}</Link> {children}{" "}
        <span className="ui-row-sub">{displayTitle(app.posting)}</span>
      </span>
      {aside && <span className="ui-row-aside">{aside}</span>}
    </li>
  );
}

export default async function Today() {
  const [a, digest, briefing, asst] = await Promise.all([loadAttention(), latestDigest(), getBriefing(), assistantUsageToday()]);
  const { ready, autoApps, reminders, atsIssues, stalePdf, followUps, stale, freshHigh, openFacts, unconfirmed, watch, watchDue, threshold, minRows } = a;
  const { mailState, mailReplies, mailRecruiters, mailSent, mailReconnect } = a;
  const mailOn = mailState?.status && mailState.status !== "not_connected";
  const watchManual = watch.filter((c) => !c.auto_scraped);
  const drafts = ready.length + autoApps.length;
  const quiet = reminders.length + followUps.length + stale.length;

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const fitOf = (app) => (
    <Score
      value={app.fit?.score}
      threshold={threshold}
      href={app.posting_uid && app.fit ? `/postings/${app.posting_uid}#fit` : undefined}
    />
  );

  return (
    <>
      <PageHeader
        title="Today"
        meta={today}
        actions={
          <>
            <BriefButton has={!!briefing} used={asst.used} cap={asst.cap} />
            <Link className="ui-btn" href="/postings">
              Triage postings
            </Link>
            <Link className="ui-btn" href="/pipeline">
              Open the board
            </Link>
          </>
        }
      />

      <nav className="ui-strip" aria-label="What needs you today">
        {(mailOn || mailReplies.length + mailSent.length > 0) && (
          <a href="#mail" data-hot={mailReplies.length || mailSent.length || mailReconnect ? "" : undefined}>
            <b>{mailReplies.length + mailSent.length}</b> employer replies to confirm
          </a>
        )}
        {(mailOn || mailRecruiters.length > 0) && (
          <a href="#recruiters" data-hot={mailRecruiters.length ? "" : undefined}>
            <b>{mailRecruiters.length}</b> recruiter inbound
          </a>
        )}
        <a href="#new" data-hot={freshHigh.length ? "" : undefined}>
          <b>{freshHigh.length}</b> new high-fit postings
        </a>
        <a href="#drafts" data-hot={drafts ? "" : undefined}>
          <b>{drafts}</b> drafts awaiting you
        </a>
        <a href="#ats" data-hot={atsIssues.length ? "" : undefined}>
          <b>{atsIssues.length}</b> ATS fixes before sending
        </a>
        {stalePdf.length > 0 && (
          <a href="#pdfs" data-hot="">
            <b>{stalePdf.length}</b> PDFs to re-render
          </a>
        )}
        <a href="#quiet" data-hot={quiet ? "" : undefined}>
          <b>{quiet}</b> follow-ups and quiet applications
        </a>
        <a href="#facts" data-hot={unconfirmed.length ? "" : undefined}>
          <b>{openFacts.length}</b> facts needed
        </a>
        <a href="#watchlist" data-hot={watchDue.length ? "" : undefined}>
          <b>{watchDue.length}</b> watchlist checks due
        </a>
      </nav>

      {briefing && <Briefing briefing={briefing} />}

      {mailReconnect && <MailStatus state={mailState} />}

      <Section
        id="mail"
        title="Employer replies"
        count={mailReplies.length + mailSent.length}
        hot
        note="from your Gmail: emails about an application that suggest a stage change, and drafts you sent. Nothing changes until you click; the note links the email"
        actions={!mailReconnect ? <MailStatus state={mailState} compact /> : null}
        empty={
          mailOn
            ? "Nothing to confirm. A rejection, screen invite, interview scheduling, offer or application receipt from a pipeline company lands here."
            : "Gmail is not connected. Follow docs/gmail-setup.md, then run scripts/gmail-auth; employer replies will land here for you to confirm."
        }
      >
        <ul className="ui-rows">
          {mailReplies.map((m) => (
            <MailStageRow key={m.id} m={m} email={mailState?.email} />
          ))}
          {mailSent.map((m) => (
            <MailSentRow key={m.id} m={m} email={mailState?.email} />
          ))}
        </ul>
      </Section>

      {(mailOn || mailRecruiters.length > 0) && (
        <Section
          id="recruiters"
          title="Recruiter inbound"
          count={mailRecruiters.length}
          hot
          note="recruiter emails that name a title from your tracks, with pay and location as stated"
          actions={<Link href="/mail?kind=recruiter">All recruiter mail</Link>}
          empty="No recruiter pitch that names one of your tracks."
        >
          <ul className="ui-rows">
            {mailRecruiters.map((m) => (
              <MailRecruiterRow key={m.id} m={m} email={mailState?.email} />
            ))}
          </ul>
        </Section>
      )}

      <Section
        id="new"
        title="New high-fit postings"
        count={freshHigh.length}
        hot
        note={`fit ${threshold}+ on ${minRows}+ requirement rows, posted this week, not yet in the pipeline`}
        empty="None right now. Fetch new postings from the Postings page; anything that clears the bar lands here."
      >
        <ul className="ui-rows">
          {freshHigh.map((p) => (
            <li key={p.uid} data-row>
              <span className="ui-row-lead">
                <Score value={p.fit.score} threshold={threshold} review={p.fit.needsReview} href={`/postings/${p.uid}#fit`} />
              </span>
              <span className="ui-row-main">
                <Link href={`/postings/${p.uid}`} data-primary>
                  {displayTitle(p)}
                </Link>{" "}
                <span className="ui-row-sub">
                  {p.company}
                  {p.remote ? " · Remote" : p.location ? ` · ${p.location.split(";")[0]}` : ""}
                  {p.comp ? ` · ${p.comp}` : ""}
                </span>
              </span>
              <span className="ui-row-aside ui-fresh" title={relDate(p.posted_at ?? p.first_seen)?.abs}>
                {shortAge(p.age)}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="drafts"
        title="Drafts awaiting you"
        count={drafts}
        hot
        empty="Nothing to review or submit. AI drafts land here until you mark them reviewed; audited resumes land here until you log the application."
      >
        <ul className="ui-rows">
          {autoApps.map((app) => (
            <AppRow key={app.slug} app={app} lead={fitOf(app)} aside="check every claim, then mark reviewed">
              <StatusBadge tone="auto">AI draft, needs review</StatusBadge>
            </AppRow>
          ))}
          {ready.map((app) => (
            <AppRow key={app.slug} app={app} lead={fitOf(app)} aside="submit it, then log an applied event">
              <StatusBadge tone="ok">audited, ready to submit</StatusBadge>
            </AppRow>
          ))}
        </ul>
      </Section>

      <Section
        id="ats"
        title="ATS fixes before sending"
        count={atsIssues.length}
        hot
        note="unsent drafts with a parse failure, a likely typo, or a must-have the posting names that the bank backs and the resume does not say"
        empty="No unsent draft has an ATS problem. A tailored resume lands here when its ATS check finds a parse failure, a typo, or a must-have it could truthfully cover and does not."
      >
        <ul className="ui-rows">
          {atsIssues.map(({ app, issues, match, state, ai }) => (
            <li key={app.slug} data-row>
              <span className="ui-row-lead">
                <Match value={match} state={state} ai={ai} href={`/applications/${app.slug}#ats`} />
              </span>
              <span className="ui-row-main">
                <Link href={`/applications/${app.slug}#ats`} data-primary>
                  {app.posting.company ?? app.slug}
                </Link>{" "}
                <span className="ui-row-sub">{issues.join(" · ")}</span>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      {stalePdf.length > 0 && (
        <Section
          id="pdfs"
          title="PDFs to re-render"
          count={stalePdf.length}
          hot
          note="the text changed after the PDF was rendered, so the PDF on disk says something else; re-render before sending"
        >
          <ul className="ui-rows">
            {stalePdf.map((f) => (
              <li key={f.key} data-row>
                <span className="ui-row-main">
                  {f.kind === "variant" ? (
                    <Link href={`/resumes/${f.key}`} data-primary>
                      {f.title}
                    </Link>
                  ) : (
                    <Link href={`/applications/${f.application_slug}`} data-primary>
                      {f.app?.posting?.company ?? f.application_slug}
                    </Link>
                  )}{" "}
                  <span className="ui-row-sub">
                    {f.kind === "variant" ? "base resume" : f.title === "resume" ? "tailored resume" : "cover letter"}
                    {f.rendered_at ? " · edited after its last render" : " · never rendered"}
                  </span>
                </span>
                <span className="ui-row-aside">
                  <RelDate date={f.text_at} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        id="quiet"
        title="Follow-ups and quiet applications"
        count={quiet}
        hot
        note={`reminders you set that are due, applied ${FOLLOW_UP_DAYS}+ days ago with no reply, or nothing logged for ${STALE_DAYS}+ days: follow up, apply, or close it out`}
        empty={`Nothing is due and nothing has gone quiet. A reminder shows up on its date; an application shows up ${FOLLOW_UP_DAYS} days after you apply with nothing logged since, and any live application after ${STALE_DAYS} days without an update.`}
      >
        <ul className="ui-rows">
          {reminders.map(({ app, days, at, note }) => (
            <AppRow
              key={app.slug}
              app={app}
              lead={<StatusBadge tone="warn">{days > 0 ? "overdue" : "due today"}</StatusBadge>}
              aside={<span title={at}>{days > 0 ? `reminder was for ${days} day${days === 1 ? "" : "s"} ago` : "reminder set for today"}</span>}
            >
              {note ? <span className="ui-warn">{note}</span> : null}
            </AppRow>
          ))}
          {stale.map(({ app, days, when }) => (
            <AppRow
              key={app.slug}
              app={app}
              lead={<StatusBadge tone={app.status}>{app.status}</StatusBadge>}
              aside={
                <span title={relDate(when)?.abs}>
                  no update in {days} days
                </span>
              }
            >
            </AppRow>
          ))}
          {followUps.map(({ app, days, when }) => (
            <AppRow
              key={app.slug}
              app={app}
              lead={<StatusBadge tone={app.status}>{app.status}</StatusBadge>}
              aside={<span title={relDate(when)?.abs}>applied {days} days ago</span>}
            >
            </AppRow>
          ))}
        </ul>
      </Section>

      <Section
        id="facts"
        title="Facts needed"
        count={openFacts.length}
        hot={unconfirmed.length > 0}
        note={
          unconfirmed.length
            ? `${unconfirmed.length} raised by an AI review; nothing in them is a fact until you answer`
            : "open questions whose answers strengthen the resumes"
        }
        actions={<Link href="/facts">All questions</Link>}
        empty="No open questions. When a resume claim needs a number only you know, the question lands here."
      >
        <ul className="ui-rows">
          {openFacts.slice(0, 8).map((f) => (
            <li key={f.id} data-row>
              <span className="ui-row-lead ui-cell-mono muted">{f.number != null ? `#${f.number}` : ""}</span>
              <span className="ui-row-main">
                <Link href={`/facts#fact-${f.id}`}>{f.title || firstLine(f.body)}</Link>{" "}
                {f.kind === "unconfirmed" && <StatusBadge tone="auto">unconfirmed</StatusBadge>}
              </span>
              <span className="ui-row-aside">{f.section}</span>
            </li>
          ))}
          {openFacts.length > 8 && (
            <li data-row>
              <span className="ui-row-lead" />
              <span className="ui-row-main">
                <Link href="/facts">{openFacts.length - 8} more on the Facts needed page</Link>
              </span>
            </li>
          )}
        </ul>
      </Section>

      <Section
        id="watchlist"
        title="Local watchlist"
        count={watchDue.length}
        hot
        note={
          watch.length === 0
            ? null
            : watchDue.length
              ? `${watchDue.length} of ${watchManual.length} due a weekly look`
              : watchManual.length
                ? `all ${watchManual.length} checked within the week`
                : `all ${watch.length} fetched automatically`
        }
        actions={<Link href="/settings/watchlist">Edit the list</Link>}
        show={watch.length > 0}
        empty={watch.length === 0 ? "The watchlist is empty. Add local employers under Settings, Local watchlist." : null}
      >
        {watch.length > 0 && (
          <Card collapsible open={watchDue.length > 0} title={`${watch.length} employers within an hour's drive`}>
            <DataTable
              columns={[
                { key: "company", label: "Company", type: "text" },
                { key: "drive", label: "Drive", type: "num" },
                { key: "why", label: "Why watch it", type: "text", hide: "narrow" },
                { key: "checked", label: "Last checked", type: "date" },
                { key: "actions", label: "", sortable: false },
              ]}
              rows={watch.map((c) => ({
                key: c.name,
                values: { company: c.name, drive: c.drive_minutes, why: c.why, checked: c.last_checked },
                node: (
                  <tr key={c.name}>
                    <td>
                      <a href={c.careers_url} target="_blank" rel="noopener" data-primary>
                        {c.name}
                      </a>{" "}
                      {c.auto_scraped && (
                        <StatusBadge tone="off" title="Also fetched daily by scripts/scrape via its public Workday board (newest 100 postings); the weekly hand-check still covers the rest">
                          auto
                        </StatusBadge>
                      )}
                      <div className="muted">
                        {c.location}
                        {c.ats ? ` · ${c.ats}` : ""}
                      </div>
                    </td>
                    <td className="ui-cell-nowrap">{c.drive_minutes != null ? `${c.drive_minutes} min` : ""}</td>
                    <td className="muted" data-hide="narrow">
                      {c.why}
                    </td>
                    <td className="ui-cell-nowrap">
                      {c.auto_scraped ? (
                        <span className="muted">daily fetch</span>
                      ) : (
                        <>
                          {c.last_checked ? <RelDate date={c.last_checked} /> : <span className="muted">never</span>}{" "}
                          {c.due && <StatusBadge tone="warn">due</StatusBadge>}
                        </>
                      )}
                    </td>
                    <td className="ui-cell-actions">{!c.auto_scraped && <WatchlistCheck company={c.name} />}</td>
                  </tr>
                ),
              }))}
            />
          </Card>
        )}
      </Section>

      <Section
        id="digest"
        title="Latest autopilot digest"
        note={digest ? (relDate(digest.date)?.label ?? digest.date) : null}
        count={digest ? null : 0}
        actions={<Link href="/digests">All digests</Link>}
        empty="No digest yet. The scheduled autopilot sweep writes one each morning."
      >
        {digest && (
          <DocView path={`scripts/jh digest ${digest.date}`} raw={digest.body} html={renderMarkdown(digest.body)} />
        )}
      </Section>
    </>
  );
}

const firstLine = (s) => String(s ?? "").split("\n")[0].slice(0, 120);
