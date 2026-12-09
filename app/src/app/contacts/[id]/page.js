import Link from "next/link";
import { notFound } from "next/navigation";
import { getContact, listOutreach } from "../../../lib/db/index.mjs";
import { renderMarkdown } from "../../../lib/markdown";
import ActionForm, { Submit } from "../../components/ActionForm";
import { ContactFields } from "../../components/ContactFields";
import { saveContactAction, deleteContactAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import { FieldRow } from "../../components/ui/Field";
import EmptyState from "../../components/ui/EmptyState";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { id } = await params;
  const c = await getContact(id);
  return { title: c?.name ?? "Contact" };
}

export default async function ContactDetail({ params }) {
  const { id } = await params;
  const c = await getContact(id);
  if (!c) notFound();
  const threads = (await listOutreach()).filter((t) => t.contact_id === c.id);
  return (
    <>
      <PageHeader back={{ href: "/contacts", label: "Contacts" }} title={<>{c.name} <span className="muted">{[c.role, c.company].filter(Boolean).join(", ")}</span></>} />
      {c.notes && <div className="ui-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(c.notes) }} />}
      <h2>Outreach</h2>
      {threads.length === 0 ? (
        <EmptyState>
          No threads with {c.name} yet — start one from the <Link href="/contacts">Contacts</Link> page.
        </EmptyState>
      ) : (
        <ul>
          {threads.map((t) => (
            <li key={t.id}>
              <Link href={`/outreach/${t.id}`}>{t.channel ?? "thread"}</Link> — {t.status}
              {t.application_slug ? ` · about ${t.application_company}` : ""}
            </li>
          ))}
        </ul>
      )}
      <h2>Edit</h2>
      <ActionForm action={saveContactAction} hidden={{ id: c.id }}>
        <ContactFields c={c} />
        <FieldRow>
          <Submit>Save</Submit>
        </FieldRow>
      </ActionForm>
      <ActionForm
        action={deleteContactAction}
        hidden={{ id: c.id }}
        inline
        confirm={`Delete ${c.name}? Their outreach threads are kept but unlinked. (The row is kept in the revision history.)`}
      >
        <Submit danger>Delete contact</Submit>
      </ActionForm>
    </>
  );
}
