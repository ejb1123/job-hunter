// Job mail: what the Gmail sync kept from the user's personal inbox (employer
// replies, ATS and job-board mail, recruiter pitches, their sent outreach).
// Everything else it saw was dropped and is not here. Read-only list; the
// suggestions to act on are on Today.
import Link from "next/link";
import { listMail, mailCounts, getMailState, MAIL_KINDS, MAIL_KIND_LABELS } from "../../lib/db/index.mjs";
import PageHeader from "../components/ui/PageHeader";
import DataTable from "../components/ui/DataTable";
import EmptyState from "../components/ui/EmptyState";
import StatusBadge from "../components/ui/StatusBadge";
import RelDate from "../components/RelDate";
import { kindBadge, MailStatus } from "../components/MailRows";

export const dynamic = "force-dynamic";
export const metadata = { title: "Job mail" };

export default async function Mail({ searchParams }) {
  const sp = await searchParams;
  const kind = MAIL_KINDS.includes(sp.kind) ? sp.kind : null;
  const query = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const [rows, counts, state] = await Promise.all([listMail({ kind, query: query || undefined, limit: 300 }), mailCounts(), getMailState()]);
  const total = counts.reduce((n, c) => n + c.n, 0);
  const chip = (label, k, n) => (
    <Link key={label} className="ui-chip" href={k ? `/mail?kind=${k}` : "/mail"} aria-current={kind === k ? "page" : undefined}>
      {label}
      {n != null ? ` ${n}` : ""}
    </Link>
  );
  return (
    <>
      <PageHeader title="Job mail" meta={`${total} stored`} actions={<MailStatus state={state} compact />}>
        Job-related email from your personal Gmail, kept by the classifier with its reasons. Everything else it read was dropped.
      </PageHeader>
      <nav className="ui-chips" aria-label="Kind">
        {chip("all", null, total)}
        {MAIL_KINDS.map((k) => {
          const c = counts.find((x) => x.kind === k);
          return c ? chip(MAIL_KIND_LABELS[k], k, c.n) : null;
        })}
      </nav>
      <form className="ui-form" data-layout="inline" action="/mail">
        {kind && <input type="hidden" name="kind" value={kind} />}
        <input name="q" defaultValue={query} placeholder="search subject, sender, company, text" aria-label="Search job mail" />
        <button className="ui-btn" type="submit">
          Search
        </button>
      </form>
      {rows.length === 0 ? (
        <EmptyState>
          {state?.status === "not_connected" ? "Gmail is not connected. Follow docs/gmail-setup.md, then run scripts/gmail-auth." : "No job mail stored yet."}
        </EmptyState>
      ) : (
        <DataTable
          columns={[
            { key: "date", label: "Date", type: "date" },
            { key: "kind", label: "Kind", type: "text" },
            { key: "from", label: "From", type: "text", hide: "narrow" },
            { key: "subject", label: "Subject", type: "text" },
            { key: "about", label: "About", type: "text" },
            { key: "decision", label: "", type: "text", hide: "narrow" },
          ]}
          rows={rows.map((m) => ({
            key: m.id,
            values: { date: m.sent_at, kind: m.kind, from: m.from_name ?? m.from_email, subject: m.subject, about: m.app_company ?? m.company ?? "", decision: m.decision ?? "" },
            node: (
              <tr key={m.id}>
                <td className="ui-cell-nowrap">
                  <RelDate date={m.sent_at} />
                </td>
                <td>{kindBadge(m.kind)}</td>
                <td className="muted" data-hide="narrow">
                  {m.from_name ?? m.from_email}
                </td>
                <td>
                  <Link href={`/mail/${m.id}`} data-primary>
                    {m.subject || "(no subject)"}
                  </Link>
                </td>
                <td>
                  {m.application_slug ? (
                    <Link href={`/applications/${m.application_slug}`}>{m.app_company}</Link>
                  ) : m.candidates?.length ? (
                    <span className="ui-warn">{m.company}: {m.candidates.length} applications</span>
                  ) : (
                    <span className="muted">{m.company ?? (m.tracks?.length ? `tracks ${m.tracks.join(", ").toUpperCase()}` : "")}</span>
                  )}
                </td>
                <td data-hide="narrow">{m.decision && <StatusBadge tone={m.decision === "confirmed" ? "ok" : "off"}>{m.decision}</StatusBadge>}</td>
              </tr>
            ),
          }))}
        />
      )}
    </>
  );
}
