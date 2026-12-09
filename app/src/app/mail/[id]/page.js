// One stored job email: the classifier's verdict and every reason it gave,
// the application it is about, the user's decision, and the stored text.
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMail, getMailState, mailLink, suggestStage, MAIL_KIND_LABELS } from "../../../lib/db/index.mjs";
import PageHeader from "../../components/ui/PageHeader";
import StatusBadge from "../../components/ui/StatusBadge";
import RelDate from "../../components/RelDate";
import { kindBadge } from "../../components/MailRows";

export const dynamic = "force-dynamic";
export const metadata = { title: "Job email" };

export default async function MailDetail({ params }) {
  const { id } = await params;
  const [m, state] = await Promise.all([getMail(id), getMailState()]);
  if (!m) notFound();
  const to = m.application_slug ? suggestStage(m.kind, m.app_status) : null;
  const rows = [
    ["From", m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email],
    ["To", m.to_addr],
    ["Date", <RelDate key="d" date={m.sent_at} />],
    ["Kind", <>{kindBadge(m.kind)} {MAIL_KIND_LABELS[m.kind]}</>],
    ["Sender", m.sender_class],
    [
      "About",
      m.application_slug ? (
        <>
          <Link href={`/applications/${m.application_slug}`}>{m.app_company}: {m.app_title}</Link> ({m.app_status}
          {to ? `, suggests ${to}` : ""})
        </>
      ) : m.candidates?.length ? (
        `one of ${m.candidates.join(", ")}`
      ) : (
        m.company ?? "no application"
      ),
    ],
    ...(m.outreach_id ? [["Outreach", <Link key="o" href={`/outreach/${m.outreach_id}`}>{m.outreach_id}</Link>]] : []),
    ...(m.tracks?.length ? [["Tracks", m.tracks.join(", ").toUpperCase()]] : []),
    ...(m.pay ? [["Pay", `${m.pay.label}${m.pay.below_floor ? " (under your floor)" : ""}`]] : []),
    ...(m.location ? [["Location", m.location.why]] : []),
    ["Decision", m.decision ? <><StatusBadge tone={m.decision === "confirmed" ? "ok" : "off"}>{m.decision}</StatusBadge> {m.decision_note ?? ""}</> : "open (on Today, if it suggests something)"],
    ["Classifier", m.classifier],
  ];
  return (
    <>
      <PageHeader back={{ href: "/mail", label: "Job mail" }} title={m.subject || "(no subject)"}>
        <a href={mailLink(m.id, state?.email)} target="_blank" rel="noopener">
          Open in Gmail
        </a>
      </PageHeader>
      <dl className="ui-facts">
        {rows.map(([k, val]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{val}</dd>
          </div>
        ))}
      </dl>
      <h2>Why</h2>
      <ul className="ui-mail-reasons">
        {(m.reasons ?? []).map((r, i) => (
          <li key={i}>
            {r.why} <span className="muted">({r.rule})</span>
            {r.quote ? <q className="muted"> {r.quote}</q> : null}
          </li>
        ))}
      </ul>
      <h2>Text</h2>
      <div className="ui-mail-body">{m.body ?? `Text not stored for ${MAIL_KIND_LABELS[m.kind]} mail. Preview: ${m.snippet}`}</div>
    </>
  );
}
