import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getApplication, getApplicationAts, listTracks, getSettings, hasAutoMarker, canTransition, localDay, STAGES, DOC_KINDS, DOC_LABELS,
} from "../../../lib/db/index.mjs";
import { daysSince } from "../../../lib/attention";
import AtsCard from "../../components/AtsCard";
import { aiCostNote } from "../../../lib/actions";
import { appName, displayTitle } from "../../../lib/format";
import { renderMarkdown } from "../../../lib/markdown";
import RunButton from "../../components/RunButton";
import DocView from "../../components/DocView";
import RelDate from "../../components/RelDate";
import DataTable from "../../components/ui/DataTable";
import ActionForm, { Submit } from "../../components/ActionForm";
import {
  setStatusAction, addEventAction, updateEventAction, deleteEventAction, updateApplicationAction,
  saveDocumentAction, clearAutoMarkerAction, setFollowUpAction,
} from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Callout from "../../components/ui/Callout";
import Score from "../../components/ui/Score";
import Field, { FieldRow } from "../../components/ui/Field";
import Card, { Disclosure } from "../../components/ui/Card";
import StatusBadge from "../../components/ui/StatusBadge";
import EmptyState from "../../components/ui/EmptyState";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const app = await getApplication(decodeURIComponent(slug));
  return { title: app ? appName(app) : "Application" };
}

const TAILOR_BADGE = {
  untailored: "not tailored yet",
  draft: "draft",
  audited: "audited",
};

// Order the documents appear in; anything else follows.
const DOC_ORDER = ["resume", "cover_letter", "audit", "audit_auto", "submission_kit", "notes", "posting"];
const FILE_LABEL = {
  resume_pdf: "Resume PDF",
  cover_letter_pdf: "Cover-letter PDF",
  typst_source: "Typst source",
  other: "File",
};

export default async function ApplicationDetail({ params }) {
  const { slug } = await params;
  const app = await getApplication(decodeURIComponent(slug));
  if (!app) notFound();
  const [tracks, auditCost, draftCost, settings, ats] = await Promise.all([
    listTracks(), aiCostNote(1), aiCostNote(1), getSettings(), getApplicationAts(app.slug),
  ]);
  const followDays = app.follow_up ? daysSince(app.follow_up.at) : null;
  const threshold = Number(settings.autopilot.score_threshold);
  const uid = app.posting?.posting_id;
  const today = localDay();
  const nextStages = STAGES.filter((s) => canTransition(app.status, s).ok);
  const docs = [...app.documents].sort(
    (a, b) => (DOC_ORDER.indexOf(a.kind) + 100) % 100 - ((DOC_ORDER.indexOf(b.kind) + 100) % 100)
  );
  const missingKinds = Object.keys(DOC_KINDS).filter((k) => !app.doc[k] && k !== "audit_auto");
  const pdfs = app.files.filter((f) => f.kind !== "typst_source");

  return (
    <>
      <PageHeader
        back={{ href: "/pipeline", label: "Pipeline" }}
        title={<>{app.posting.company ?? appName(app)} <span className="muted">{app.posting.company ? displayTitle(app.posting) : ""}</span></>}
        meta={
          <>
            <StatusBadge tone={app.status}>{app.status}</StatusBadge>{" "}
            {app.auto && <StatusBadge tone="auto">AI draft, needs review</StatusBadge>}
          </>
        }
        actions={
          app.posting.url && (
            <a className="ui-btn" data-variant="quiet" href={app.posting.url} target="_blank" rel="noreferrer">
              Original posting ↗
            </a>
          )
        }
      />
      {app.auto && (
        <Callout>
          The AI-drafted documents below carry an AUTO marker. Review every claim, then press “Mark
          reviewed” on each to clear this badge. Nothing was or will be submitted automatically.
        </Callout>
      )}
      <p className="muted">
        {[
          app.track ? `Track ${String(app.track).toUpperCase()}` : null,
          app.posting.source,
          app.posting.location,
        ]
          .filter(Boolean)
          .join(" · ")}
        {app.fit?.score != null && (
          <>
            {" · fit "}
            <Score value={app.fit.score} threshold={threshold} href={app.posting_uid ? `/postings/${uid}#fit` : undefined} />
          </>
        )}
      </p>
      <Disclosure label="Edit company, title, track, link">
        <ActionForm action={updateApplicationAction} hidden={{ slug: app.slug }}>
          <FieldRow>
            <Field grow label="Company">
              <input name="company" defaultValue={app.posting.company ?? ""} required maxLength={200} />
            </Field>
            <Field grow label="Title">
              <input name="title" defaultValue={app.posting.title ?? ""} required maxLength={300} />
            </Field>
            <Field label="Track">
              <select name="track" defaultValue={app.track ?? ""}>
                <option value="">—</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field grow label="Posting URL">
              <input name="url" type="url" defaultValue={app.posting.url ?? ""} maxLength={2000} />
            </Field>
            <Field label="Location">
              <input name="location" defaultValue={app.posting.location ?? ""} maxLength={300} />
            </Field>
            <Field label="Source">
              <input name="source" defaultValue={app.posting.source ?? ""} maxLength={60} />
            </Field>
            <Submit>Save</Submit>
          </FieldRow>
        </ActionForm>
      </Disclosure>

      {app.doc.resume ? (
        ats ? (
          <AtsCard row={ats} arg={app.slug} title="ATS check: this tailored resume against the posting" />
        ) : (
          <div className="ui-actions muted" id="ats">
            No ATS check yet for this resume.{" "}
            <RunButton
              action="ats"
              arg={app.slug}
              label="Run the ATS check"
              title="scripts/ats: reads the resume PDF the way an ATS does. Parse check, rubric match, missing terms, knockout prep, typos. No AI."
            />
          </div>
        )
      ) : (
        app.posting_uid && (
          <p className="muted" id="ats">
            No tailored resume yet, so there is nothing to check here. Which base resume fits this posting best is on{" "}
            <Link href={`/postings/${uid}#ats`}>the posting page</Link>.
          </p>
        )
      )}

      <h2>Status</h2>
      <ActionForm action={setStatusAction} hidden={{ slug: app.slug }} resetOnOk>
        <FieldRow>
          <Field label="Move to">
            <select name="status" defaultValue={nextStages.includes("applied") && app.status === "discovered" ? "applied" : nextStages[0]}>
              {nextStages.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
          <Field label="On">
            <input name="at" type="date" defaultValue={today} required />
          </Field>
          <Field grow label="What happened (optional)">
            <input name="note" maxLength={8000} placeholder="e.g. submitted via Ashby; follow up in a week" />
          </Field>
          <Submit primary title={`Currently ${app.status}. Logs a dated event and moves the card on the board.`}>Change status</Submit>
        </FieldRow>
      </ActionForm>
      <ActionForm action={addEventAction} hidden={{ slug: app.slug }} resetOnOk>
        <FieldRow>
          <Field label="On">
            <input name="at" type="date" defaultValue={today} required />
          </Field>
          <Field grow label="Add a note to the history">
            <input name="note" required maxLength={8000} placeholder="e.g. recruiter replied, call Thursday" />
          </Field>
          <Submit>Add note</Submit>
        </FieldRow>
      </ActionForm>

      <ActionForm action={setFollowUpAction} hidden={{ slug: app.slug }}>
        <FieldRow>
          <Field label="Follow up on">
            <input name="at" type="date" defaultValue={app.follow_up?.at ?? ""} required />
          </Field>
          <Field grow label="What to do that day (optional)">
            <input name="note" maxLength={2000} defaultValue={app.follow_up?.note ?? ""} placeholder="e.g. email the recruiter if there is still no reply" />
          </Field>
          <Submit title="Shows on Today on that date, and stays there until you move or clear it">
            {app.follow_up ? "Move reminder" : "Set reminder"}
          </Submit>
          {app.follow_up && (
            <Submit quiet name="clear" value="1" title="Remove the reminder">
              Clear
            </Submit>
          )}
        </FieldRow>
        {app.follow_up && (
          <p className={followDays >= 0 ? "ui-note" : "muted"}>
            {followDays > 0
              ? `Follow-up was due ${followDays} day${followDays === 1 ? "" : "s"} ago`
              : followDays === 0
                ? "Follow-up is due today"
                : <>Reminder set for <RelDate date={app.follow_up.at} /></>}
            {app.follow_up.note ? `: ${app.follow_up.note}` : "."}
          </p>
        )}
      </ActionForm>

      <h2>History</h2>
      {app.events.length === 0 ? (
        <EmptyState>No events yet — status changes and notes you log above appear here.</EmptyState>
      ) : (
        <DataTable
          columns={[
            { key: "when", label: "When", type: "date" },
            { key: "event", label: "Event", type: "text" },
            { key: "details", label: "Details", type: "text" },
            { key: "edit", label: "", sortable: false },
          ]}
          rows={app.events.map((e, i) => {
            const { id, at, type, note, ...rest } = e ?? {};
            const extras = Object.entries(rest)
              .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
              .join(" · ");
            const details = [note, extras].filter(Boolean).join(" · ");
            return {
              key: id ?? i,
              values: { when: at, event: type, details },
              node: (
                <tr key={id ?? i}>
                  <td>
                    <RelDate date={at} dash="" />
                  </td>
                  <td>{type}</td>
                  <td className="muted">
                    {details}
                    <Disclosure label="Edit">
                      <ActionForm action={updateEventAction} hidden={{ id }}>
                        <FieldRow>
                          <Field label="Date">
                            <input name="at" type="date" defaultValue={at} required />
                          </Field>
                          <Field wide label="Note">
                            <textarea name="note" className="prose" rows={3} defaultValue={note ?? ""} maxLength={8000} />
                          </Field>
                          <Submit>Save</Submit>
                        </FieldRow>
                      </ActionForm>
                    </Disclosure>
                  </td>
                  <td className="ui-cell-actions">
                    <ActionForm
                      action={deleteEventAction}
                      hidden={{ id }}
                      inline
                      confirm={`Remove this ${type} event from the history? (The current status does not change.)`}
                    >
                      <Submit danger title="Remove an event logged by mistake">
                        Remove
                      </Submit>
                    </ActionForm>
                  </td>
                </tr>
              ),
            };
          })}
        />
      )}

      <h2>
        Documents{" "}
        <StatusBadge tone={app.tailorStatus === "audited" ? "ok" : app.tailorStatus === "draft" ? "draft" : "neutral"} title="untailored: no resume yet · draft: resume newer than its claim audit (or no audit) · audited: the claim audit is at least as new as the resume">
          {TAILOR_BADGE[app.tailorStatus] ?? app.tailorStatus}
        </StatusBadge>
      </h2>
      <div className="ui-actions">
        {!app.doc.resume && (
          <RunButton
            action="tailor"
            arg={app.slug}
            label="Tailor resume"
            title="scripts/tailor: assembles a draft from the experience bank — no AI, never overwrites an existing draft"
          />
        )}
        {app.doc.resume && (
          <RunButton
            action="render"
            arg={app.slug}
            label="Render resume PDF"
            title="scripts/render-resume: Typst → PDF, gated on the pdftotext extraction check"
          />
        )}{" "}
        {app.doc.cover_letter && (
          <RunButton
            action="render-letter"
            arg={app.slug}
            label="Render letter PDF"
            title="scripts/render-letter: Typst → PDF; fails while [SLOT] placeholders remain"
          />
        )}{" "}
        {app.doc.resume && (
          <RunButton
            action="audit"
            arg={app.slug}
            label="Verify claims (AI)"
            title="grounding audit: AI checks every resume claim against the experience bank (tailor.md step 5); saved separately from your own audit"
            confirm={`Verify every resume claim against the experience bank? ${auditCost}`}
          />
        )}{" "}
        {app.doc.resume && (
          <RunButton
            action="draft-resume"
            arg={app.slug}
            label="AI resume draft"
            title="headless drafter pass over the assembled resume (tailor.md step 3); the result is marked AUTO for your review"
            confirm={`Let the AI rework the resume draft? It replaces the current draft (the old one is kept in history). ${draftCost}`}
          />
        )}{" "}
        {app.doc.cover_letter && (
          <RunButton
            action="cover-letter"
            arg={app.slug}
            label="AI cover letter"
            title="headless drafter pass over the cover-letter scaffold; the result is marked AUTO for your review"
            confirm={`Let the AI fill the cover letter? It replaces the current letter (the old one is kept in history). ${draftCost}`}
          />
        )}
      </div>

      {pdfs.length > 0 && (
        <DataTable
          columns={[
            { key: "file", label: "Rendered file", type: "text" },
            { key: "gate", label: "Extraction check", type: "text" },
            { key: "rendered", label: "Rendered", type: "date" },
          ]}
          rows={pdfs.map((f) => {
            const name = f.path.split("/").pop();
            const gate = f.stale ? "out of date" : f.checks_passed == null ? "not recorded" : f.checks_passed ? "passed" : "FAILED";
            return {
              key: f.id,
              values: { file: name, gate, rendered: f.rendered_at },
              node: (
                <tr key={f.id}>
                  <td>
                    {f.exists ? (
                      <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                        {name}
                      </a>
                    ) : (
                      <span className="muted">{name} (missing on disk)</span>
                    )}{" "}
                    <span className="muted">
                      {FILE_LABEL[f.kind] ?? f.kind}
                      {f.pages ? ` · ${f.pages} page${f.pages === 1 ? "" : "s"}` : ""} · <code>{f.path}</code>
                    </span>
                  </td>
                  <td>
                    {f.stale ? (
                      <span className="ui-verdict" data-ok="false" title="The document was edited after this PDF was rendered, so the file no longer says what the document says. Render it again before sending.">
                        out of date: render again
                      </span>
                    ) : f.checks_passed == null ? (
                      <span className="muted" title="No gate result is recorded for this file. Re-render to record it.">
                        not recorded
                      </span>
                    ) : f.checks_passed ? (
                      <span className="ui-verdict" data-ok="true">passed ({(f.checks ?? []).length} checks)</span>
                    ) : (
                      <span className="ui-verdict" data-ok="false" title={(f.checks ?? []).filter((c) => !c.ok).map((c) => `${c.label}: ${c.detail}`).join("\n")}>
                        FAILED — do not send
                      </span>
                    )}
                  </td>
                  <td className="muted">
                    <RelDate date={f.rendered_at} />
                  </td>
                </tr>
              ),
            };
          })}
        />
      )}
      {docs.length === 0 && (
        <EmptyState>
          No documents yet — “Tailor resume” above assembles a draft from the experience bank (no
          AI), then you work docs/workflows/tailor.md.
        </EmptyState>
      )}

      {docs.map((d) => (
        <section key={d.id}>
          <h2>
            {d.kind === "other" ? d.name : DOC_LABELS[d.kind]}{" "}
            <span className="muted">
              changed <RelDate date={d.updated_at} />
              {d.updated_by ? ` by ${d.updated_by}` : ""}
            </span>
          </h2>
          {hasAutoMarker(d.content) && (
            <ActionForm action={clearAutoMarkerAction} hidden={{ slug: app.slug, kind: d.kind }} inline>
              <StatusBadge tone="auto">AI draft, needs review</StatusBadge>
              <Submit title="Removes the AUTO marker line. Do this only after checking every claim.">
                Mark reviewed
              </Submit>
            </ActionForm>
          )}
          <DocView
            path={d.kind === "other" ? null : `scripts/jh doc get ${app.slug} ${d.kind}`}
            raw={d.content}
            html={renderMarkdown(d.content)}
            edit={
              d.kind === "other"
                ? undefined
                : {
                    action: saveDocumentAction,
                    hidden: { slug: app.slug, kind: d.kind },
                    note:
                      d.kind === "resume"
                        ? "Markdown. Saving re-opens the claim audit (the resume is then newer than its audit). The previous version is kept."
                        : undefined,
                  }
            }
          />
        </section>
      ))}

      {missingKinds.length > 0 && (
        <Card collapsible title="Add a document">
          <ActionForm action={saveDocumentAction} hidden={{ slug: app.slug, create: "1" }} resetOnOk>
            <FieldRow>
              <Field label="Kind">
                <select name="kind" defaultValue={missingKinds.includes("notes") ? "notes" : missingKinds[0]}>
                  {missingKinds.map((k) => (
                    <option key={k} value={k}>
                      {DOC_LABELS[k]}
                    </option>
                  ))}
                </select>
              </Field>
            </FieldRow>
            <Field label="Markdown">
              <textarea name="content" rows={8} required />
            </Field>
            <FieldRow>
              <Submit>Add document</Submit>
            </FieldRow>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
