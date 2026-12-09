import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getPosting, getWorksheet, worksheetYaml, scoreHistory, getSettings, listPostingAts, getApplicationAts, ROW_STATUSES,
} from "../../../lib/db/index.mjs";
import AtsCard from "../../components/AtsCard";
import Match from "../../components/ui/Match";
import ActionForm, { Submit } from "../../components/ActionForm";
import { dismissPostingAction, updateRequirementAction } from "../../actions";
import { aiCostNote } from "../../../lib/actions";
import { humanizeSlug, displayTitle } from "../../../lib/format";
import RunButton from "../../components/RunButton";
import DocView from "../../components/DocView";
import RelDate from "../../components/RelDate";
import DataTable from "../../components/ui/DataTable";
import PageHeader from "../../components/ui/PageHeader";
import StatusBadge from "../../components/ui/StatusBadge";
import Score from "../../components/ui/Score";
import Field from "../../components/ui/Field";
import { Disclosure } from "../../components/ui/Card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { uid } = await params;
  const p = await getPosting(uid);
  return { title: p ? `${p.company} — ${displayTitle(p)}` : "Posting" };
}

// Plain-English one-liner under the score: what matched, what didn't.
function scoreSummary(ws) {
  const reqs = ws.requirements ?? [];
  const musts = reqs.filter((r) => r.kind === "must");
  const strong = musts.filter((r) => r.status === "strong").length;
  const partial = musts.filter((r) => r.status === "partial").length;
  const gaps = (ws.gaps ?? []).length;
  const review = ws.needs_review_count ?? 0;
  const parts = [
    `Matches ${strong} of ${musts.length} must-have requirement${musts.length === 1 ? "" : "s"} outright` +
      (partial ? `, ${partial} more partially` : ""),
    `${gaps} named gap${gaps === 1 ? "" : "s"}`,
  ];
  if (review) parts.push(`${review} row${review === 1 ? "" : "s"} still awaiting review`);
  return parts.join(" · ") + ".";
}

export default async function PostingDetail({ params }) {
  const { uid } = await params;
  const p = await getPosting(uid);
  if (!p) notFound();
  const [ws, history, settings, variantAts] = await Promise.all([
    getWorksheet(uid), scoreHistory(uid), getSettings(), listPostingAts(uid),
  ]);
  const appAts = p.application_slug ? await getApplicationAts(p.application_slug) : null;
  const bestVariant = variantAts.find((r) => r.rubric_state === "scored") ?? variantAts[0] ?? null;
  const threshold = Number(settings.autopilot.score_threshold);
  const minRows = settings.autopilot.min_requirements;
  const appSlug = p.application_slug;
  const reviewCost = ws?.needs_review_count ? await aiCostNote(1) : "";

  return (
    <>
      <PageHeader
        back={{ href: "/postings", label: "Postings" }}
        title={<>{displayTitle(p)} <span className="muted">{p.company}</span></>}
        meta={ws ? <Score value={ws.score?.value} threshold={threshold} thin={(ws.requirements ?? []).length < minRows} review={ws.needs_review_count} href="#fit" /> : null}
        actions={
          <a className="ui-btn" data-variant="quiet" href={p.url} target="_blank" rel="noreferrer">
            Original posting ↗
          </a>
        }
      >
        {[
          p.location ? firstLoc(p) : null,
          p.track ? `Track ${p.track.toUpperCase()}` : null,
          p.source,
        ]
          .filter(Boolean)
          .join(" · ")}
        {p.posted_at ? (
          <>
            {" · posted "}
            <RelDate date={p.posted_at} />
          </>
        ) : (
          <>
            {" · first seen "}
            <RelDate date={p.first_seen} />
          </>
        )}
        {p.age != null && p.age <= 7 ? <span className="ui-fresh"> · posted this week</span> : null}
      </PageHeader>

      {appSlug ? (
        <div className="ui-actions">
          <StatusBadge tone="applied">in pipeline</StatusBadge>
          <Link href={`/applications/${appSlug}`}>Open the application for {p.company ?? humanizeSlug(appSlug)}</Link>
        </div>
      ) : (
        <div className="ui-actions">
          <RunButton
            variant="primary"
            action="promote"
            arg={p.uid}
            label="Add to pipeline"
            title="creates the application with a frozen copy of the posting — nothing is sent anywhere"
          />{" "}
          <ActionForm action={dismissPostingAction} hidden={{ uid: p.uid, dismiss: p.dismissed ? "0" : "1" }} inline>
            {!p.dismissed && <input name="reason" placeholder="why (optional)" maxLength={500} aria-label="Reason for dismissing" />}
            <Submit title={p.dismissed ? "Put it back in the open list" : "Hide it from the open list (nothing is deleted)"}>
              {p.dismissed ? "Restore posting" : "Dismiss"}
            </Submit>
          </ActionForm>
          {p.dismissed && (
            <span className="muted">
              dismissed{p.dismissed_reason ? `: ${p.dismissed_reason}` : ""}
            </span>
          )}
        </div>
      )}

      <h2 id="ats">ATS: which resume fits</h2>
      {appAts ? (
        <p className="muted">
          This posting is in the pipeline. Its tailored resume has a rubric match of{" "}
          <Match value={appAts.rubric_match} state={appAts.rubric_state} ai={appAts.ai_domain} href={`/applications/${appAts.application_slug}#ats`} />{" "}
          (parse {appAts.parse_status}); the full check is on <Link href={`/applications/${appAts.application_slug}#ats`}>the application page</Link>.
        </p>
      ) : variantAts.length === 0 ? (
        <div className="ui-actions muted">
          Not checked yet.{" "}
          <RunButton
            action="ats"
            arg={p.uid}
            label="Check the base resumes"
            title="scripts/ats: scores each base resume (A, B, C) against this posting's must-haves. No AI."
          />{" "}
          compares the three base resumes against this posting, as a hint for which one to tailor from.
        </div>
      ) : (
        <>
          <p className="muted">
            {bestVariant?.rubric_state === "scored" ? (
              <>
                Best base resume to tailor from: <strong>{bestVariant.variant_title}</strong>.{" "}
              </>
            ) : (
              "Too few requirements were extracted from this posting to rank the base resumes. "
            )}
            Rubric match by base resume:{" "}
            {variantAts.map((r, i) => (
              <span key={r.variant_id}>
                {i > 0 && " · "}
                {r.track_id ? r.track_id.toUpperCase() : r.variant_id}{" "}
                <Match value={r.rubric_match} state={r.rubric_state} ai={r.ai_domain} />
                {r.variant_changed ? " (variant edited since)" : ""}
              </span>
            ))}
            . A hint, not a verdict: tailoring changes the number.
          </p>
          {bestVariant && (
            <AtsCard
              row={bestVariant}
              arg={p.uid}
              compact
              open={false}
              id="ats-best"
              title={`What ${bestVariant.variant_title} covers, what it is missing, and the knockout questions to prepare`}
            />
          )}
        </>
      )}

      {ws ? (
        <>
          <h2 id="fit">
            Fit score {ws.score?.value} of 10{" "}
            <span className="muted">
              must-have coverage {ws.score?.must_coverage} · nice-to-have{" "}
              {ws.score?.nice_coverage ?? "n/a"}
            </span>
          </h2>
          <p className="muted">{scoreSummary(ws)}</p>
          <DocView path={`scripts/jh worksheet get ${p.uid}`} raw={worksheetYaml(ws)}>
          <DataTable
            columns={[
              { key: "requirement", label: "Requirement", type: "text" },
              { key: "kind", label: "Kind", type: "text" },
              { key: "status", label: "Status", type: "num" },
              { key: "evidence", label: "Evidence (experience-bank entries)", type: "num" },
            ]}
            rows={(ws.requirements ?? []).map((r, i) => ({
              key: i,
              values: {
                requirement: r.requirement,
                kind: r.kind,
                // rank, not alphabet: descending = strongest match first
                status: STATUS_RANK[r.status] ?? 0,
                evidence: (r.matched_evidence ?? []).length,
              },
              node: (
                <tr key={i}>
                  <td>
                    {r.requirement}
                    {r.min_years != null && (
                      <div className="muted">asks {r.min_years}+ years</div>
                    )}
                    {r.note && <div className="ui-note">{r.note}</div>}
                  </td>
                  <td className="muted">
                    {r.kind}
                    {r.section === "responsibilities" ? " (resp.)" : ""}
                  </td>
                  <td>
                    <StatusBadge tone={r.status}>{r.status}</StatusBadge>
                    {r.needs_review && (
                      <div className="muted" title="the heuristic wasn't sure — review this row by hand or with AI review below">
                        needs review
                      </div>
                    )}
                    <Disclosure label="Judge">
                      <ActionForm action={updateRequirementAction} hidden={{ uid: p.uid, position: i + 1 }}>
                        <Field label="Status">
                          <select name="status" defaultValue={r.status}>
                            {ROW_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field check label="still needs review"><input type="checkbox" name="needs_review" defaultChecked={r.needs_review} /></Field>
                        <Field label="Note (cite the bank entry ids that decide it)">
                          <textarea name="note" className="prose" rows={3} defaultValue={r.note ?? ""} maxLength={4000} />
                        </Field>
                        <Submit title="Saves this row and recalculates the score">Save row</Submit>
                      </ActionForm>
                    </Disclosure>
                  </td>
                  <td>
                    {(r.matched_evidence ?? []).length === 0 ? (
                      <span className="muted">none</span>
                    ) : (
                      (r.matched_evidence ?? []).map((e) => (
                        <div key={e.entry} className="ui-evidence">
                          <code>{e.entry}</code>{" "}
                          <span className="muted">({e.strength})</span> {e.text}
                        </div>
                      ))
                    )}
                  </td>
                </tr>
              ),
            }))}
          />

          {(ws.gaps ?? []).length > 0 && (
            <>
              <h3>Gaps</h3>
              <ul>
                {ws.gaps.map((g, i) => (
                  <li key={i}>
                    <strong>{g.requirement}</strong>
                    <div className="muted">{g.why}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
          </DocView>
          <div className="ui-actions muted">
            The score is arithmetic over the statuses above (no AI): use “Judge” on a row to set
            its status, and the score recalculates.{" "}
            <RunButton
              action="score"
              arg={p.uid}
              label="Recalculate"
              title="redoes the arithmetic from the stored statuses — keeps your edits"
            />
            {ws.needs_review_count > 0 && (
              <>
                {" "}
                · or have AI judge the {ws.needs_review_count} unreviewed row
                {ws.needs_review_count === 1 ? "" : "s"} against the experience bank:{" "}
                <RunButton
                  action="adjudicate"
                  arg={p.uid}
                  label="AI review"
                  title="headless claude run — judges only the unreviewed rows; open questions go to Facts needed, never the bank"
                  confirm={`Run the AI review of ${ws.needs_review_count} unreviewed row${ws.needs_review_count === 1 ? "" : "s"}? ${reviewCost}`}
                />
              </>
            )}
          </div>
          {history.length > 1 && (
            <p className="muted">
              Score history:{" "}
              {history
                .slice(0, 8)
                .map((h) => `${h.score} (${h.reason}, ${String(h.scored_at).slice(0, 10)})`)
                .join(" ← ")}
            </p>
          )}
        </>
      ) : (
        <div className="ui-actions muted" id="fit">
          Not scored yet.{" "}
          <RunButton
            action="score"
            arg={p.uid}
            label="Score fit"
            title="builds the per-requirement score breakdown (no AI)"
          />{" "}
          builds the requirement-by-requirement score breakdown.
        </div>
      )}

      <h2>Job description (as scraped)</h2>
      {displayTitle(p) !== p.title && (
        <p className="muted">
          Hacker News comments have no title; lists show a short one taken from the header line. The full text is below, unchanged.
        </p>
      )}
      <pre className="ui-pre" data-measure="">{p.description_text ?? "(no description captured)"}</pre>
    </>
  );
}

const firstLoc = (p) =>
  p.source === "hn" ? (p.remote ? "Remote (see post)" : "see post") : (p.location ?? "").split(";")[0];

// Sort order for the worksheet's Status column: match strength, not the
// alphabet — descending puts the strongest evidence on top.
const STATUS_RANK = { strong: 3, partial: 2, gap: 1 };
