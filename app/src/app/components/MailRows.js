// Job mail on Today (lib/db/mail.mjs):
// a suggestion row shows what the classifier thinks, why, and the email, and
// the user confirms or dismisses it. Nothing moves until they click.
import Link from "next/link";
import ActionForm, { Submit } from "./ActionForm";
import StatusBadge from "./ui/StatusBadge";
import RunButton from "./RunButton";
import RelDate from "./RelDate";
import { decideMailAction, mailToContactAction, mailToPostingAction } from "../actions";
import { MAIL_KIND_LABELS, mailLink } from "../../lib/db/index.mjs";

const TONE = { offer: "offer", rejection: "rejected", interview: "interview", invite: "screen", received: "applied", update: "neutral", recruiter: "info", job_board: "off" };
const LOOKS = {
  offer: "looks like an offer",
  rejection: "looks like a rejection",
  interview: "looks like interview scheduling",
  invite: "looks like a screen invite",
  received: "confirms your application",
};

export const kindBadge = (kind) => <StatusBadge tone={TONE[kind] ?? "neutral"}>{MAIL_KIND_LABELS[kind] ?? kind}</StatusBadge>;

const fromLine = (m) => (m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email);

/** The reasons and the email itself, folded. */
export function MailEvidence({ m, email, open = false }) {
  return (
    <details className="ui-disclosure ui-mail" open={open || undefined}>
      <summary>why, and the email</summary>
      <ul className="ui-mail-reasons">
        {(m.reasons ?? []).map((r, i) => (
          <li key={i}>
            {r.why}
            {r.quote ? <q className="muted"> {r.quote}</q> : null}
          </li>
        ))}
      </ul>
      <div className="ui-mail-head">
        <b>{m.subject || "(no subject)"}</b>
        <span className="muted">
          {" "}
          · {fromLine(m)} · <RelDate date={m.sent_at} />
        </span>
      </div>
      <div className="ui-mail-body">{m.body ?? m.snippet}</div>
      <a href={mailLink(m.id, email)} target="_blank" rel="noopener">
        Open in Gmail
      </a>
      {" · "}
      <Link href={`/mail/${m.id}`}>stored copy</Link>
    </details>
  );
}

/** An employer reply that would move an application forward. */
export function MailStageRow({ m, email }) {
  const company = m.app_company ?? m.company ?? m.from_domain;
  const one = m.options.length === 1 ? m.options[0] : null;
  return (
    <li data-row className="ui-mailrow">
      <span className="ui-row-lead">{kindBadge(m.kind)}</span>
      <span className="ui-row-main">
        {one ? (
          <Link href={`/applications/${one.slug}`} data-primary>
            {company}
          </Link>
        ) : (
          <b>{company}</b>
        )}{" "}
        replied: {LOOKS[m.kind] ?? m.kind}
        {one ? (
          <>
            {" "}
            → move <span className="muted">{one.status}</span> to <b>{one.to}</b>
          </>
        ) : (
          <span className="ui-warn"> · {m.options.length} applications at {company}; pick which</span>
        )}
        <span className="ui-row-sub ui-mail-sub">
          “{m.subject}” · <RelDate date={m.sent_at} />
        </span>
        <MailEvidence m={m} email={email} />
      </span>
      <span className="ui-row-aside ui-mail-actions">
        <ActionForm action={decideMailAction} hidden={{ id: m.id, ...(one ? { target: `${one.slug}|${one.to}` } : {}) }} inline>
          {!one && (
            <select name="target" aria-label="Which application" defaultValue="">
              <option value="" disabled>
                which application?
              </option>
              {m.options.map((o) => (
                <option key={o.slug} value={`${o.slug}|${o.to}`}>
                  {o.title} ({o.status} → {o.to})
                </option>
              ))}
            </select>
          )}
          <Submit primary name="do" value="confirm" title="Log the stage change with a note linking this email">
            {one ? `Move to ${one.to}` : "Move"}
          </Submit>
          <Submit quiet name="do" value="dismiss" title="Not what it looks like: never ask about this email again">
            Dismiss
          </Submit>
        </ActionForm>
      </span>
    </li>
  );
}

/** The user's own message went out from a Gmail draft this app saved. */
export function MailSentRow({ m, email }) {
  const who = m.app_company ?? m.company ?? m.to_addr ?? "Outreach";
  return (
    <li data-row className="ui-mailrow">
      <span className="ui-row-lead">{kindBadge("sent")}</span>
      <span className="ui-row-main">
        <Link href={`/outreach/${m.outreach_id}`} data-primary>
          {who}
        </Link>{" "}
        email went out: mark the thread sent?
        <span className="ui-row-sub ui-mail-sub">
          “{m.subject}” to {m.to_addr} · <RelDate date={m.sent_at} />
        </span>
        <MailEvidence m={m} email={email} />
      </span>
      <span className="ui-row-aside ui-mail-actions">
        <ActionForm action={decideMailAction} hidden={{ id: m.id }} inline>
          <Submit primary name="do" value="sent" title="Record the send date on the outreach thread">
            Mark sent
          </Submit>
          <Submit quiet name="do" value="dismiss" title="Not this thread's message: never ask again">
            Dismiss
          </Submit>
        </ActionForm>
      </span>
    </li>
  );
}

/** A recruiter pitch that names one of the user's tracks. */
export function MailRecruiterRow({ m, email }) {
  const pay = m.pay ? `${m.pay.label}${m.pay.below_floor ? " (under your floor)" : ""}` : "pay not stated";
  const loc = m.location?.verdict === "ok" ? "location fits" : m.location?.verdict === "out" ? "outside your radius" : "location unclear";
  return (
    <li data-row className="ui-mailrow">
      <span className="ui-row-lead">
        {(m.tracks ?? []).map((t) => (
          <StatusBadge key={t} tone="info" title={`Track ${t.toUpperCase()}`}>
            {t.toUpperCase()}
          </StatusBadge>
        ))}
      </span>
      <span className="ui-row-main">
        <b>{m.from_name ?? m.from_email}</b>
        {m.company ? <span className="muted"> ({m.company})</span> : null}: “{m.subject}”
        <span className="ui-row-sub ui-mail-sub">
          {" "}
          <span className={m.pay?.below_floor ? "ui-warn" : undefined}>{pay}</span> ·{" "}
          <span className={m.location?.verdict === "out" ? "ui-warn" : undefined}>{loc}</span> · <RelDate date={m.sent_at} />
        </span>
        <MailEvidence m={m} email={email} />
      </span>
      <span className="ui-row-aside ui-mail-actions">
        <ActionForm action={mailToPostingAction} hidden={{ id: m.id }} inline>
          <Submit title="Add the role to Postings, where you can score, promote or dismiss it">Add posting</Submit>
        </ActionForm>
        <ActionForm action={mailToContactAction} hidden={{ id: m.id }} inline>
          <Submit title="Add the recruiter to Contacts">Add contact</Submit>
        </ActionForm>
        <ActionForm action={decideMailAction} hidden={{ id: m.id }} inline>
          <Submit quiet name="do" value="dismiss" title="Not interested: never show this email again">
            Dismiss
          </Submit>
        </ActionForm>
      </span>
    </li>
  );
}

/** One line: connected as, last check, and the button; or what to run. */
export function MailStatus({ state, compact = false }) {
  const s = state?.status ?? "not_connected";
  if (s === "needs_reconnect") {
    return (
      <p className="ui-callout" role="alert">
        <b>Gmail needs reconnecting.</b> Google refused the saved login (it expired or was revoked). Run{" "}
        <code>scripts/gmail-auth</code> in a terminal. Nothing is checked until then.{" "}
        <Link href="/settings/gmail">Gmail settings</Link>
      </p>
    );
  }
  if (s === "not_connected") {
    return compact ? null : (
      <p className="muted">
        Gmail is not connected. Follow <code>docs/gmail-setup.md</code>, then run <code>scripts/gmail-auth</code>.
      </p>
    );
  }
  return (
    <span className="ui-mail-status">
      {s === "error" ? (
        <span className="ui-warn" title={state.status_detail ?? ""}>
          last check failed: {String(state.status_detail ?? "").slice(0, 120)}{" "}
        </span>
      ) : (
        <span className="muted">
          {state.email}
          {state.last_ok_at ? (
            <>
              {" "}
              · checked <RelDate date={state.last_ok_at} />
            </>
          ) : (
            " · not checked yet"
          )}{" "}
        </span>
      )}
      <RunButton action="mail" label="Check mail now" title="Read new mail from your personal Gmail now (read-only; job mail is kept, the rest is dropped)" compact />
    </span>
  );
}
