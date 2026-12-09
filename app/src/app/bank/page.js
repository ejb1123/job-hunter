// The experience bank editor. This is the only source of facts about the user
//: every resume bullet, letter sentence and worksheet row
// cites entries here by id. Ids are permanent — editing an entry keeps its
// id, new entries take the section's next number, and entries are retired
// rather than deleted so old audits still resolve.
import { Fragment } from "react";
import { listBank, getDoc, STRENGTHS } from "../../lib/db/index.mjs";
import { renderMarkdown } from "../../lib/markdown";
import ActionForm, { Submit } from "../components/ActionForm";
import {
  addBankEntryAction, updateBankEntryAction, retireBankEntryAction, addBankSectionAction,
  updateBankSectionAction, saveDocAction,
} from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import Card, { Disclosure } from "../components/ui/Card";
import Section from "../components/ui/Section";
import StatusBadge from "../components/ui/StatusBadge";
import ExpandRow, { RowList, RowGroup } from "../components/ui/ExpandRow";

export const dynamic = "force-dynamic";
export const metadata = { title: "Experience bank" };

const inline = (s) => renderMarkdown(s).replace(/^<p>|<\/p>\s*$/g, "");
const shortHeading = (h) => h.split(/[,(—]/)[0].trim();

function EntryFields({ e = {}, listId }) {
  return (
    <>
      <Field label="Fact" hint="One paragraph, markdown bold allowed. Attribute it: (per user, YYYY-MM-DD).">
        <textarea name="body" className="prose" rows={e.body ? Math.min(14, Math.ceil(e.body.length / 110) + 1) : 3} defaultValue={e.body ?? ""} required />
      </Field>
      <FieldRow>
        <Field label="Tracks">
          <input name="tracks" defaultValue={e.tracks ?? ""} maxLength={80} placeholder="A,B,C" size={10} />
        </Field>
        <Field grow label="Skills" title="Comma-separated. Scoring matches postings against these.">
          <input name="skills" defaultValue={(e.skills ?? []).join(", ")} placeholder="comma-separated; scoring matches on these" />
        </Field>
        <Field label="Strength">
          <select name="strength" defaultValue={e.strength ?? "medium"}>
            {STRENGTHS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
      </FieldRow>
      <FieldRow>
        <Field grow label="Still needed" title="The missing fact that would upgrade this entry.">
          <input name="needed" defaultValue={e.needed ?? ""} maxLength={2000} placeholder="the missing fact that would upgrade it" />
        </Field>
        <Field grow label="Group heading">
          <input name="subheading" defaultValue={e.subheading ?? ""} maxLength={600} list={listId} placeholder="optional" />
        </Field>
      </FieldRow>
    </>
  );
}

// The small facts at the right end of a closed row: tracks, a strength badge
// only when the entry is not a strong one, a mark when a fact is still
// missing, and how many scored requirement rows cite it.
function EntryAside({ e }) {
  const needs = e.needed && e.needed !== "none";
  return (
    <>
      {e.retired && <StatusBadge tone="ghosted">retired</StatusBadge>}
      {needs && <span className="ui-dot" data-tone="warn" title={`Still needed: ${e.needed}`} aria-label="A fact is still needed" />}
      {e.strength === "weak" && <StatusBadge tone="warn" title="Strength: weak">weak</StatusBadge>}
      {e.strength === "medium" && <StatusBadge tone="off" title="Strength: medium">medium</StatusBadge>}
      {e.cited ? (
        <span className="ui-mono" title={`Cited by ${e.cited} scored requirement row${e.cited === 1 ? "" : "s"}`}>
          {e.cited}×
        </span>
      ) : null}
      <span className="ui-mono ui-xrow-tracks" title="Tracks">
        {(e.tracks ?? "").split(",").map((t) => t.trim()).filter(Boolean).join(" ")}
      </span>
    </>
  );
}

export default async function Bank() {
  const [sections, preamble] = await Promise.all([listBank(), getDoc("bank-preamble")]);
  const live = sections.reduce((n, s) => n + s.entries.filter((e) => !e.retired).length, 0);
  const retired = sections.reduce((n, s) => n + s.entries.filter((e) => e.retired).length, 0);

  return (
    <>
      <PageHeader
        title="Experience bank"
        meta={`${live} entries in ${sections.length} sections${retired ? ` · ${retired} retired` : ""}`}
      >
        The only source of facts about you: every resume bullet and letter sentence cites an entry id from here. Click a row to read
        or edit it.
      </PageHeader>
      <nav className="ui-jump" aria-label="Sections">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`}>
            {shortHeading(s.heading)} <span className="ui-toggle-count">{s.entries.filter((e) => !e.retired).length}</span>
          </a>
        ))}
      </nav>
      <Disclosure label="Rules for ids and entries">
        <ul className="ui-list muted">
          <li>Ids are permanent. Editing keeps the id; a new entry takes the section’s next number.</li>
          <li>An entry is retired, never deleted, so old audits still resolve.</li>
          <li>
            Sessions read the bank with <code>scripts/jh bank show</code>. The orange dot marks an entry still missing a fact; “3×”
            is how many scored requirement rows cite it.
          </li>
        </ul>
        {preamble && (
          <>
            <div className="ui-prose" data-size="ui" dangerouslySetInnerHTML={{ __html: renderMarkdown(preamble.body) }} />
            <Disclosure label="Edit preamble">
              <ActionForm action={saveDocAction} hidden={{ key: "bank-preamble", title: preamble.title }}>
                <textarea name="content" rows={10} defaultValue={preamble.body} />
                <FieldRow>
                  <Submit>Save</Submit>
                </FieldRow>
              </ActionForm>
            </Disclosure>
          </>
        )}
      </Disclosure>

      {sections.map((s) => {
        const subheadings = [...new Set(s.entries.map((e) => e.subheading).filter(Boolean))];
        let lastSub = null;
        return (
          <Section key={s.id} id={s.id} title={s.heading} count={s.entries.filter((e) => !e.retired).length} show>
            {s.note && <p className="ui-xrow-facts">{s.note}</p>}
            {subheadings.length > 0 && (
              <datalist id={`subheads-${s.id}`}>
                {subheadings.map((h) => (
                  <option key={h} value={h} />
                ))}
              </datalist>
            )}
            {s.entries.length > 0 && (
              <RowList>
                {s.entries.map((e) => {
                  const showSub = (e.subheading ?? null) !== lastSub && e.subheading;
                  lastSub = e.subheading ?? null;
                  return (
                    <Fragment key={e.id}>
                      {showSub && <RowGroup html={inline(e.subheading)} />}
                      <ExpandRow id={e.id} lead={e.id} html={inline(e.body)} inactive={e.retired} aside={<EntryAside e={e} />}>
                        {(e.skills.length > 0 || (e.needed && e.needed !== "none")) && (
                          <p className="ui-xrow-facts">
                            {e.skills.length > 0 && (
                              <>
                                <b>Skills</b> {e.skills.join(", ")}
                              </>
                            )}
                            {e.skills.length > 0 && e.needed && e.needed !== "none" && <br />}
                            {e.needed && e.needed !== "none" && (
                              <>
                                <b>Still needed</b> {e.needed}
                              </>
                            )}
                          </p>
                        )}
                        <ActionForm action={updateBankEntryAction} hidden={{ id: e.id }}>
                          <EntryFields e={e} listId={`subheads-${s.id}`} />
                          <FieldRow>
                            <Submit primary>Save entry</Submit>
                          </FieldRow>
                        </ActionForm>
                        <ActionForm
                          action={retireBankEntryAction}
                          hidden={{ id: e.id, retire: e.retired ? "0" : "1" }}
                          inline
                          confirm={e.retired ? undefined : `Retire ${e.id}? It stops grounding new scoring and tailoring; documents that already cite it keep working.`}
                        >
                          <Submit danger={!e.retired} quiet={e.retired}>{e.retired ? "Restore entry" : "Retire entry"}</Submit>
                        </ActionForm>
                      </ExpandRow>
                    </Fragment>
                  );
                })}
              </RowList>
            )}
            <Disclosure label={<>Add an entry (becomes <code>{s.id}-{s.next_seq}</code>)</>}>
              <ActionForm action={addBankEntryAction} hidden={{ section_id: s.id }} resetOnOk>
                <EntryFields listId={`subheads-${s.id}`} />
                <FieldRow>
                  <Submit>Add entry</Submit>
                </FieldRow>
              </ActionForm>
            </Disclosure>
            <Disclosure label="Edit section heading and note">
              <ActionForm action={updateBankSectionAction} hidden={{ id: s.id }}>
                <Field
                  label="Heading"
                  hint={<>Role spans like (08/2023–present) feed the career-length math. The section id <code>{s.id}</code> never changes.</>}
                >
                  <input name="heading" defaultValue={s.heading} required maxLength={300} />
                </Field>
                <Field label="Note">
                  <textarea name="note" className="prose" rows={3} defaultValue={s.note} />
                </Field>
                <FieldRow>
                  <Submit>Save</Submit>
                </FieldRow>
              </ActionForm>
            </Disclosure>
          </Section>
        );
      })}

      <Card collapsible title="Add a section (a new role or project)">
        <ActionForm action={addBankSectionAction} resetOnOk>
          <Field label="Heading" hint="For example: Acme Corp, Springfield IL — Network Engineer (01/2027–present). Its first two words become the permanent id prefix.">
            <input name="heading" required maxLength={300} />
          </Field>
          <Field label="Note (optional)">
            <textarea name="note" className="prose" rows={2} />
          </Field>
          <FieldRow>
            <Submit>Add section</Submit>
          </FieldRow>
        </ActionForm>
      </Card>
    </>
  );
}
