// Feedback: what the assistant and the user have filed about the app and about the
// assistant itself. Open items are the backlog a dev session starts from
// (`scripts/jh feedback list`). A row opens in place to the details, the
// evidence and the status form.
import Link from "next/link";
import {
  listFeedback, feedbackCounts, FEEDBACK_KINDS, FEEDBACK_STATUSES, FEEDBACK_SOURCES, FEEDBACK_KIND_LABELS,
} from "../../lib/db/index.mjs";
import { relDate } from "../../lib/format";
import ActionForm, { Submit } from "../components/ActionForm";
import { setFeedbackStatusAction } from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import StatusBadge from "../components/ui/StatusBadge";
import EmptyState from "../components/ui/EmptyState";
import ExpandRow, { RowList } from "../components/ui/ExpandRow";
import OpenThread from "../components/OpenThread";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feedback" };

const KIND_TONE = { bug: "danger", friction: "warn", missing_capability: "info", idea: "draft", assistant_behavior: "auto" };
const STATUS_TONE = { open: "warn", accepted: "info", done: "ok", wontfix: "off" };
const pick = (v, allowed) => (allowed.includes(v) ? v : null);

function Evidence({ ev }) {
  const rows = [];
  const add = (label, node) => rows.push([label, node]);
  if (ev.page) add("Page", <Link href={ev.page}>{ev.page}</Link>);
  if (ev.thread_id) {
    add(
      "Thread",
      <>
        <OpenThread id={ev.thread_id}>open assistant thread {ev.thread_id}</OpenThread>
        {ev.message_id ? `, message ${ev.message_id}` : ""}
      </>
    );
  }
  if (ev.tool) add("Tool", <code className="ui-code">{ev.tool}</code>);
  if (ev.error) add("Error", <code className="ui-code">{ev.error}</code>);
  if (ev.posting_uid) add("Posting", <Link href={`/postings/${ev.posting_uid}`}>{ev.posting_uid}</Link>);
  if (ev.application_slug) add("Application", <Link href={`/applications/${ev.application_slug}`}>{ev.application_slug}</Link>);
  if (ev.quote) add("You said", `"${ev.quote}"`);
  if (ev.excerpt) add("Reply", ev.excerpt);
  if (!rows.length) return null;
  return (
    <dl className="ui-facts">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function Feedback({ searchParams }) {
  const sp = await searchParams;
  const status = sp.status === "all" ? "all" : pick(sp.status, FEEDBACK_STATUSES) ?? "open";
  const kind = pick(sp.kind, FEEDBACK_KINDS);
  const source = pick(sp.source, FEEDBACK_SOURCES);
  const [items, counts] = await Promise.all([listFeedback({ status, kind, source }), feedbackCounts()]);
  const href = (patch) => {
    const q = new URLSearchParams();
    const next = { status, kind, source, ...patch };
    if (next.status && next.status !== "open") q.set("status", next.status);
    if (next.kind) q.set("kind", next.kind);
    if (next.source) q.set("source", next.source);
    const s = q.toString();
    return s ? `/feedback?${s}` : "/feedback";
  };
  const chip = (label, patch, on, count) => (
    <Link key={label} className="ui-toggle" aria-pressed={on ? "true" : "false"} href={href(patch)}>
      {label}
      {count != null && <span className="ui-toggle-count">{count}</span>}
    </Link>
  );

  return (
    <>
      <PageHeader title="Feedback" meta={`${counts.open} open · ${counts.accepted} accepted · ${counts.done} done`}>
        Filed by the assistant when a tool fails, when you ask for something it cannot do, or when you correct it; and by you, from the
        assistant panel. A repeat of an open item is counted on it, not filed again.
      </PageHeader>

      <div className="ui-filters">
        <span className="ui-seg">
          <span className="ui-seg-label">Status</span>
          {FEEDBACK_STATUSES.map((s) => chip(s, { status: s }, status === s, counts[s]))}
          {chip("all", { status: "all" }, status === "all")}
        </span>
        <span className="ui-seg">
          <span className="ui-seg-label">Kind</span>
          {chip("any", { kind: null }, !kind)}
          {FEEDBACK_KINDS.map((k) => chip(FEEDBACK_KIND_LABELS[k], { kind: k }, kind === k))}
        </span>
        <span className="ui-seg">
          <span className="ui-seg-label">From</span>
          {chip("anyone", { source: null }, !source)}
          {chip("assistant", { source: "assistant" }, source === "assistant")}
          {chip("You", { source: "user" }, source === "user")}
          {chip("dev sessions", { source: "dev" }, source === "dev")}
        </span>
        <span className="ui-filters-end">{items.length} shown</span>
      </div>

      {items.length === 0 ? (
        <EmptyState>
          Nothing here. The assistant files an item when something goes wrong or is missing; you can file one from the assistant panel
          (Feedback), or thumbs-down any of its replies.
        </EmptyState>
      ) : (
        <RowList leadWidth="5.2rem">
          {items.map((f) => {
            const seen = relDate(f.last_seen_at);
            const closed = f.status === "done" || f.status === "wontfix";
            return (
              <ExpandRow
                key={f.id}
                id={`fb-${f.id}`}
                lead={<StatusBadge tone={KIND_TONE[f.kind]}>{FEEDBACK_KIND_LABELS[f.kind]}</StatusBadge>}
                text={f.summary}
                inactive={closed}
                aside={
                  <>
                    <span className="ui-cell-mono muted" title="Where">{f.area}</span>
                    {f.occurrences > 1 && <span className="ui-cell-mono" title={`Seen ${f.occurrences} times`}>×{f.occurrences}</span>}
                    <span className="muted" title={seen?.abs}>{seen?.label}</span>
                    <StatusBadge tone={STATUS_TONE[f.status]}>{f.status}</StatusBadge>
                  </>
                }
              >
                <p className="ui-xrow-facts">
                  #{f.id} · filed by {f.source === "user" ? "you" : f.source === "dev" ? "a dev session" : "the assistant"} {relDate(f.created_at)?.label}
                  {f.occurrences > 1 ? ` · seen ${f.occurrences} times, last ${seen?.label}` : ""}
                  {f.resolved_at ? ` · closed ${relDate(f.resolved_at)?.label}` : ""}
                </p>
                {f.details && <p className="ui-fb-details">{f.details}</p>}
                <Evidence ev={f.evidence ?? {}} />
                {(f.evidence?.more ?? []).length > 0 && (
                  <details className="ui-disclosure">
                    <summary>{f.evidence.more.length} more occurrence{f.evidence.more.length === 1 ? "" : "s"}</summary>
                    {f.evidence.more.map((ev, i) => (
                      <Evidence key={i} ev={ev} />
                    ))}
                  </details>
                )}
                <ActionForm action={setFeedbackStatusAction} hidden={{ id: f.id }}>
                  <FieldRow>
                    <Field label="Status">
                      <select name="status" defaultValue={f.status}>
                        {FEEDBACK_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field grow label="Resolution" hint="What was done; the commit hash when a change fixed it.">
                      <input name="resolution" defaultValue={f.resolution ?? ""} maxLength={2000} />
                    </Field>
                  </FieldRow>
                  <FieldRow>
                    <Submit>Save</Submit>
                  </FieldRow>
                </ActionForm>
              </ExpandRow>
            );
          })}
        </RowList>
      )}
    </>
  );
}
