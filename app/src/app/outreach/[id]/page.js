import Link from "next/link";
import { notFound } from "next/navigation";
import { getOutreach, listContacts, listApplications, getMailState, mailForApplication, localDay } from "../../../lib/db/index.mjs";
import { renderMarkdown } from "../../../lib/markdown";
import ActionForm, { Submit } from "../../components/ActionForm";
import { ThreadFields } from "../../components/ContactFields";
import { saveOutreachAction, deleteOutreachAction, markOutreachSentAction, saveGmailDraftAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Field, { FieldRow } from "../../components/ui/Field";
import Section from "../../components/ui/Section";
import RelDate from "../../components/RelDate";
import StatusBadge from "../../components/ui/StatusBadge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outreach thread" };

export default async function OutreachDetail({ params }) {
  const { id } = await params;
  const t = await getOutreach(id);
  if (!t) notFound();
  const [contacts, applications, mail] = await Promise.all([listContacts(), listApplications(), getMailState()]);
  const contact = contacts.find((c) => c.id === t.contact_id);
  const replyable = t.application_slug ? await mailForApplication(t.application_slug) : [];
  const draft = t.extra?.gmail_draft ?? null;
  const sends = t.extra?.sent_log ?? [];
  const app = applications.find((x) => x.slug === t.application_slug);
  const gmailOn = mail?.status && mail.status !== "not_connected";
  // A thread body that opens with "Subject: …" carries its own subject line.
  const subjLine = String(t.body ?? "").match(/^\s*subject:\s*(.+)\n+/i);
  const bodyText = subjLine ? t.body.slice(subjLine[0].length) : t.body;
  return (
    <>
      <PageHeader back={{ href: "/contacts", label: "Contacts" }} title={<>Outreach: {contact?.name ?? t.company ?? t.id}{" "} <StatusBadge tone="screen"> {t.status} </StatusBadge></>}>
        {[t.channel, contact ? null : "no named contact yet", t.started ? `first sent ${t.started}` : "not sent yet"]
          .filter(Boolean)
          .join(" · ")}
        {contact && (
          <>
            {" · "}
            <Link href={`/contacts/${contact.id}`}>{contact.name}</Link>
          </>
        )}
        {t.application_slug && (
          <>
            {" · "}
            <Link href={`/applications/${t.application_slug}`}>application</Link>
          </>
        )}
      </PageHeader>
      {t.body && <div className="ui-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(t.body) }} />}

      <Section
        id="sent"
        title="Sent it?"
        note={
          sends.length
            ? `sent ${sends.map((x) => `${x.at} (${x.via})`).join(", ")}`
            : "after you send this yourself, record it here; nothing is sent from the app"
        }
        show
      >
        <ActionForm action={markOutreachSentAction} hidden={{ id: t.id }} inline>
          <Field label="Sent on">
            <input type="date" name="at" defaultValue={localDay()} max={localDay()} required />
          </Field>
          <Submit primary={t.status === "draft"}>Mark sent</Submit>
        </ActionForm>
      </Section>

      <Section
        id="gmail"
        title="Gmail draft"
        note={
          draft
            ? `saved to Gmail Drafts ${draft.saved_at.slice(0, 10)} to ${draft.to}; saving again updates that draft`
            : "puts this message in your Gmail Drafts to review and send yourself; it never sends"
        }
        show
      >
        {!gmailOn ? (
          <p className="muted">
            Gmail is not connected. Follow <code>docs/gmail-setup.md</code>, then run <code>scripts/gmail-auth</code>.
          </p>
        ) : (
          <ActionForm action={saveGmailDraftAction} hidden={{ id: t.id }}>
            <FieldRow>
              <Field grow label="To">
                <input type="email" name="to" defaultValue={draft?.to ?? contact?.email ?? ""} required maxLength={254} />
              </Field>
              <Field grow label="Subject">
                <input
                  name="subject"
                  defaultValue={draft?.subject ?? subjLine?.[1]?.trim() ?? (app ? `${app.posting.title}` : "")}
                  required
                  maxLength={300}
                />
              </Field>
              {replyable.length > 0 && (
                <Field label="Reply in thread" title="Make the draft a reply to an email stored for this application">
                  <select name="reply_to" defaultValue={draft?.reply_to ?? ""}>
                    <option value="">new email</option>
                    {replyable.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.sent_at.slice(0, 10)} {m.subject.slice(0, 60)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </FieldRow>
            <Field wide label="Message (plain text, exactly as it should read)" hint="No em-dashes or banned words; the save is refused if any are found.">
              <textarea name="body" rows={12} defaultValue={bodyText} required maxLength={20000} />
            </Field>
            <FieldRow>
              <Submit>{draft ? "Update the Gmail draft" : "Save to Gmail Drafts"}</Submit>
              {draft && (
                <span className="muted">
                  last saved <RelDate date={draft.saved_at} />
                </span>
              )}
            </FieldRow>
          </ActionForm>
        )}
      </Section>
      <h2>Edit</h2>
      <ActionForm action={saveOutreachAction} hidden={{ id: t.id }}>
        <ThreadFields t={t} contacts={contacts} applications={applications} />
        <FieldRow>
          <Submit>Save</Submit>
        </FieldRow>
      </ActionForm>
      <ActionForm action={deleteOutreachAction} hidden={{ id: t.id }} inline confirm="Delete this thread? (It is kept in the revision history.)">
        <Submit danger>Delete thread</Submit>
      </ActionForm>
    </>
  );
}
