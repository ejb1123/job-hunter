// Field sets shared by the add and edit forms (server-rendered inside ActionForm).
import { CHANNELS, OUTREACH_STATUSES } from "../../lib/db/index.mjs";
import Field, { FieldRow } from "./ui/Field";
import { displayTitle } from "../../lib/format";

export function ContactFields({ c = {} }) {
  return (
    <>
      <FieldRow>
        <Field grow label="Name">
          <input name="name" defaultValue={c.name ?? ""} required maxLength={160} />
        </Field>
        <Field grow label="Company">
          <input name="company" defaultValue={c.company ?? ""} maxLength={200} />
        </Field>
        <Field grow label="Role">
          <input name="role" defaultValue={c.role ?? ""} maxLength={200} />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="Best channel">
          <select name="channel" defaultValue={c.channel ?? ""}>
            <option value="">—</option>
            {CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Relationship">
          <input name="relationship" defaultValue={c.relationship ?? ""} maxLength={120} placeholder="recruiter, peer, referral…" />
        </Field>
        <Field label="Email">
          <input name="email" type="email" defaultValue={c.email ?? ""} maxLength={254} />
        </Field>
        <Field label="Phone">
          <input name="phone" defaultValue={c.phone ?? ""} maxLength={40} />
        </Field>
        <Field grow label="LinkedIn URL">
          <input name="linkedin" type="url" defaultValue={c.linkedin ?? ""} maxLength={2000} />
        </Field>
      </FieldRow>
      <Field label="How we know them">
        <input name="source" defaultValue={c.source ?? ""} maxLength={500} />
      </Field>
      <Field label="Notes (markdown — never goes on a resume)">
        <textarea name="notes" className="prose" rows={5} defaultValue={c.notes ?? ""} />
      </Field>
    </>
  );
}

export function ThreadFields({ t = {}, contacts, applications, withBody = true }) {
  return (
    <>
      <FieldRow>
        <Field label="Contact">
          <select name="contact_id" defaultValue={t.contact_id ?? ""}>
            <option value="">no named contact yet</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Company">
          <input name="company" defaultValue={t.company ?? ""} maxLength={200} />
        </Field>
        <Field grow label="About application">
          <select name="application_slug" defaultValue={t.application_slug ?? ""}>
            <option value="">—</option>
            {applications.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.posting.company} — {displayTitle(a.posting)}
              </option>
            ))}
          </select>
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="Channel">
          <select name="channel" defaultValue={t.channel ?? "linkedin"}>
            {CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select name="status" defaultValue={t.status ?? "draft"}>
            {OUTREACH_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="First sent">
          <input name="started" type="date" defaultValue={t.started ?? ""} />
        </Field>
        <Field label="Last touch">
          <input name="last_touch" type="date" defaultValue={t.last_touch ?? ""} />
        </Field>
      </FieldRow>
      {withBody && (
        <Field label="Thread log and drafts (markdown; no client names in outward prose)">
          <textarea name="body" className="prose" rows={12} defaultValue={t.body ?? ""} />
        </Field>
      )}
    </>
  );
}
