import Link from "next/link";
import { listContacts, listOutreach, listApplications } from "../../lib/db/index.mjs";
import DataTable from "../components/ui/DataTable";
import RelDate from "../components/RelDate";
import ActionForm, { Submit } from "../components/ActionForm";
import { ContactFields, ThreadFields } from "../components/ContactFields";
import { saveContactAction, saveOutreachAction } from "../actions";
import { displayTitle } from "../../lib/format";
import PageHeader from "../components/ui/PageHeader";
import { FieldRow } from "../components/ui/Field";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contacts" };

export default async function Contacts() {
  const [contacts, outreach, applications] = await Promise.all([listContacts(), listOutreach(), listApplications()]);
  const threadsByContact = new Map();
  for (const t of outreach) {
    const list = threadsByContact.get(t.contact_id) ?? [];
    list.push(t);
    threadsByContact.set(t.contact_id, list);
  }

  return (
    <>
      <PageHeader title="Contacts" meta={`${contacts.length} people · ${outreach.length} outreach threads`}>
        People who can route an application around the ATS pile, and every outreach thread with
        them. Contact details stay on this machine and never go on a resume.
      </PageHeader>
      {contacts.length === 0 ? (
        <EmptyState>No contacts yet — add the first one below.</EmptyState>
      ) : (
        <DataTable
          columns={[
            { key: "name", label: "Name", type: "text" },
            { key: "company", label: "Company", type: "text" },
            { key: "role", label: "Role", type: "text" },
            { key: "channel", label: "Channel", type: "text" },
            { key: "relationship", label: "Relationship", type: "text" },
            { key: "outreach", label: "Outreach", type: "num" },
          ]}
          rows={contacts.map((c) => {
            const threads = threadsByContact.get(c.id) ?? [];
            return {
              key: c.id,
              values: {
                name: c.name,
                company: c.company,
                role: c.role,
                channel: c.channel,
                relationship: c.relationship,
                outreach: threads.length || null,
              },
              node: (
                <tr key={c.id}>
                  <td>
                    <Link href={`/contacts/${c.id}`}>{c.name}</Link>
                    {c.linkedin ? (
                      <>
                        {" "}
                        <a className="muted" href={c.linkedin} target="_blank" rel="noreferrer">
                          LinkedIn ↗
                        </a>
                      </>
                    ) : null}
                  </td>
                  <td>{c.company ?? ""}</td>
                  <td>{c.role ?? ""}</td>
                  <td>{c.channel ?? ""}</td>
                  <td>{c.relationship ?? ""}</td>
                  <td className="muted">
                    {threads.length === 0
                      ? "no threads yet"
                      : threads.map((t, i) => (
                          <span key={t.id}>
                            {i > 0 ? ", " : ""}
                            <Link href={`/outreach/${t.id}`}>{t.channel ?? "thread"}</Link> ({t.status})
                          </span>
                        ))}
                  </td>
                </tr>
              ),
            };
          })}
        />
      )}
      <Card collapsible title="Add a contact">
        <ActionForm action={saveContactAction} resetOnOk>
          <ContactFields />
          <FieldRow>
            <Submit>Add contact</Submit>
          </FieldRow>
        </ActionForm>
      </Card>

      <h2>Outreach threads</h2>
      {outreach.length === 0 ? (
        <EmptyState>No outreach yet — start a thread below when you draft the first message.</EmptyState>
      ) : (
        <DataTable
          columns={[
            { key: "who", label: "With", type: "text" },
            { key: "about", label: "About", type: "text" },
            { key: "channel", label: "Channel", type: "text" },
            { key: "status", label: "Status", type: "text" },
            { key: "touch", label: "Last touch", type: "date" },
          ]}
          rows={outreach.map((t) => {
            const who = t.contact_name ?? t.company ?? t.id;
            const about = t.application_slug ? `${t.application_company} — ${displayTitle({ company: t.application_company, title: t.application_title })}` : "";
            return {
              key: t.id,
              values: { who, about, channel: t.channel, status: t.status, touch: t.last_touch ?? t.started },
              node: (
                <tr key={t.id}>
                  <td>
                    <Link href={`/outreach/${t.id}`}>{who}</Link>
                  </td>
                  <td>
                    {t.application_slug ? <Link href={`/applications/${t.application_slug}`}>{about}</Link> : <span className="muted">—</span>}
                  </td>
                  <td>{t.channel ?? ""}</td>
                  <td>{t.status}</td>
                  <td className="muted">
                    <RelDate date={t.last_touch ?? t.started} dash="not sent yet" />
                  </td>
                </tr>
              ),
            };
          })}
        />
      )}
      <Card collapsible title="Start an outreach thread">
        <ActionForm action={saveOutreachAction} resetOnOk>
          <ThreadFields contacts={contacts} applications={applications} />
          <FieldRow>
            <Submit>Start thread</Submit>
          </FieldRow>
        </ActionForm>
      </Card>
    </>
  );
}
