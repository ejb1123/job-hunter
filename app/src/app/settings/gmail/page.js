// Settings → Gmail: the connection to the user's personal Gmail (docs/gmail-setup.md).
// Connected as, last check, scopes, where the login is stored, and a
// disconnect that revokes it at Google and deletes the token file. Signing
// in happens in a terminal (scripts/gmail-auth): it needs a browser redirect
// to a loopback port the app server does not own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getMailState, mailCounts } from "../../../lib/db/index.mjs";
import { tokenPath, clientPath, SCOPES } from "../../../lib/gmail/oauth.mjs";
import SettingsNav from "../../components/SettingsNav";
import PageHeader from "../../components/ui/PageHeader";
import Section from "../../components/ui/Section";
import StatusBadge from "../../components/ui/StatusBadge";
import RelDate from "../../components/RelDate";
import ActionForm, { Submit } from "../../components/ActionForm";
import { MailStatus } from "../../components/MailRows";
import { disconnectGmailAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gmail settings" };

const TONE = { ok: "ok", not_connected: "off", needs_reconnect: "danger", error: "warn" };
const LABEL = { ok: "connected", not_connected: "not connected", needs_reconnect: "needs reconnecting", error: "last check failed" };

export default async function GmailSettings() {
  const [state, counts] = await Promise.all([getMailState(), mailCounts()]);
  const hasToken = fs.existsSync(tokenPath());
  const hasClient = fs.existsSync(clientPath());
  const job = fs.existsSync(path.join(os.homedir(), "Library", "LaunchAgents", `${process.env.JOBHUNTER_LABEL_PREFIX || "local.job-hunter"}.mail.plist`));
  const c = state?.last_counts ?? {};
  const stored = counts.reduce((n, x) => n + x.n, 0);
  const rows = [
    ["Status", <><StatusBadge tone={TONE[state?.status] ?? "off"}>{LABEL[state?.status] ?? state?.status}</StatusBadge> {state?.status_detail ?? ""}</>],
    ["Connected as", state?.email ?? "nobody"],
    ["Last check", state?.last_sync_at ? <RelDate date={state.last_sync_at} /> : "never"],
    ["Last good check", state?.last_ok_at ? <><RelDate date={state.last_ok_at} />{c.mode ? ` · ${c.mode}: looked at ${c.looked ?? 0}, kept ${c.stored ?? 0}, dropped ${c.dropped ?? 0}` : ""}</> : "never"],
    ["Scopes granted", state?.scopes?.length ? state.scopes.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", ") : "none"],
    ["Scopes asked for", SCOPES.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", ") + " (read mail; create and update drafts. The app never sends: scripts/check-no-send)"],
    ["Login stored", hasToken ? ".secrets/gmail-token.json in the repo (owner-only file, gitignored, never in the database)" : "no token file"],
    ["OAuth client", hasClient ? ".secrets/gmail-client.json" : "not set up (docs/gmail-setup.md)"],
    ["Scheduled check", job ? "installed: every 30 minutes (scripts/install-mail)" : "not installed: run scripts/install-mail after connecting"],
    ["Stored job mail", `${stored} message${stored === 1 ? "" : "s"}`],
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />
      <Section title="Gmail" note="your personal Gmail only; job mail is kept, everything else is dropped" show actions={<MailStatus state={state} compact />}>
        {state?.status === "needs_reconnect" && <MailStatus state={state} />}
        <dl className="ui-facts">
          {rows.map(([k, val]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
        <h3>Connect or reconnect</h3>
        <p>
          In a terminal: <code>scripts/gmail-auth</code> (first time: <code>scripts/gmail-auth --client ~/Downloads/client_secret_….json</code>).
          The full click-by-click guide is <code>docs/gmail-setup.md</code>.
        </p>
        {hasToken && (
          <>
            <h3>Disconnect</h3>
            <p className="muted">Revokes the login at Google and deletes the token file. Stored job mail stays in the database.</p>
            <ActionForm action={disconnectGmailAction} inline confirm="Disconnect Gmail? The saved login is revoked and deleted; reconnect with scripts/gmail-auth.">
              <Submit danger>Disconnect Gmail</Submit>
            </ActionForm>
          </>
        )}
      </Section>
    </>
  );
}
