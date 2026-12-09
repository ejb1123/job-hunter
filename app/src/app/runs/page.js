import Link from "next/link";
import { listRuns, listDigests } from "../../lib/db/index.mjs";
import { aiCostNote } from "../../lib/actions";
import RunButton from "../components/RunButton";
import { runLabeler, RUN_STATUS_LABEL } from "../../lib/runlabels";
import RelDate from "../components/RelDate";
import DataTable from "../components/ui/DataTable";
import PageHeader from "../components/ui/PageHeader";
import StatusBadge from "../components/ui/StatusBadge";
import EmptyState from "../components/ui/EmptyState";

export const dynamic = "force-dynamic";
export const metadata = { title: "Runs" };

function durationSecs(run) {
  if (!run.startedAt) return null;
  const end = run.endedAt ? new Date(run.endedAt) : new Date();
  return Math.max(0, Math.round((end - new Date(run.startedAt)) / 1000));
}

function duration(run) {
  const s = durationSecs(run);
  if (s == null) return "";
  return s < 90 ? `${s}s` : `${Math.round(s / 60)}m`;
}

export default async function Runs() {
  const [runs, label, digests, cost] = await Promise.all([listRuns(200), runLabeler(), listDigests(), aiCostNote(1)]);
  return (
    <>
      <PageHeader
        title="Runs"
        meta={`${runs.length} most recent`}
        actions={
          <>
            <Link className="ui-btn" data-variant="quiet" href="/digests">
              Digests ({digests.length})
            </Link>
            <RunButton
              action="autopilot"
              label="Run the autopilot sweep now"
              title="scripts/autopilot: fetch postings, score the new ones, auto-tailor the top scorers into AUTO drafts, write the day's digest. Nothing is ever submitted."
              confirm={`Run the full autopilot sweep now? It contacts every enabled job source and may spend several AI runs on drafts (4 per auto-tailored posting, capped by Settings). ${cost}`}
            />
          </>
        }
      >
        Every action this app or the schedule has started, with its captured log. Buttons on the
        Postings and application pages land here; so does <code>scripts/run</code> from a
        terminal.
      </PageHeader>
      {runs.length === 0 ? (
        <EmptyState>
          No runs yet — press any action button (e.g. “Fetch new postings” on the Postings page)
          and its log will appear here.
        </EmptyState>
      ) : (
        <DataTable
          columns={[
            { key: "action", label: "Action", type: "text" },
            { key: "status", label: "Status", type: "text" },
            { key: "started", label: "Started", type: "date" },
            { key: "duration", label: "Duration", type: "num" },
          ]}
          rows={runs.map((r) => {
            const { verb, target } = label(r);
            return {
              key: r.id,
              values: {
                action: [verb, target ?? r.arg].filter(Boolean).join(" — "),
                status: RUN_STATUS_LABEL[r.status] ?? r.status,
                started: r.startedAt,
                duration: durationSecs(r),
              },
              node: (
                <tr key={r.id}>
                  <td>
                    <Link href={`/runs/${r.id}`} title={r.id} data-primary>
                      {verb}
                    </Link>
                    {target ? <span className="muted"> — {target}</span> : null}
                    {!target && r.arg ? (
                      <span className="muted">
                        {" "}
                        — <code>{r.arg}</code>
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <StatusBadge tone={r.status}>{RUN_STATUS_LABEL[r.status] ?? r.status}</StatusBadge>
                  </td>
                  <td className="muted">
                    <RelDate date={r.startedAt} dash="" />
                  </td>
                  <td className="muted">{duration(r)}</td>
                </tr>
              ),
            };
          })}
        />
      )}
    </>
  );
}
