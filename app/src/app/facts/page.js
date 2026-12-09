// FACTS-NEEDED: open questions whose answers strengthen the resumes. Answers
// belong in the experience bank (with a "(per user, date)" attribution) — this
// page tracks the questions. Machine-raised questions from AI reviews land
// here marked UNCONFIRMED and are never facts until the user answers.
import { Fragment } from "react";
import Link from "next/link";
import { listFacts, getDoc } from "../../lib/db/index.mjs";
import { renderMarkdown } from "../../lib/markdown";
import ActionForm, { Submit } from "../components/ActionForm";
import { addFactAction, updateFactAction, toggleFactAction } from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import Card from "../components/ui/Card";
import Section from "../components/ui/Section";
import StatusBadge from "../components/ui/StatusBadge";
import ExpandRow, { RowList, RowGroup } from "../components/ui/ExpandRow";

export const dynamic = "force-dynamic";
export const metadata = { title: "Facts needed" };

const inline = (s) => renderMarkdown(s).replace(/^<p>/, "").replace(/<\/p>\s*$/, "");
const paragraphs = (s) => String(s ?? "").trim().split(/\n\s*\n/);

// One question as a row. Closed: number, title and the start of the question,
// and the button that ticks it. Open: the whole question and the edit form.
function FactRow({ f }) {
  const parts = paragraphs(f.body);
  const title = f.title ? `<strong>${inline(f.title)}</strong> ` : "";
  return (
    <ExpandRow
      id={`fact-${f.id}`}
      lead={f.number != null ? `#${f.number}` : "auto"}
      html={title + inline(parts[0] ?? "")}
      clamp={f.done ? 1 : 2}
      inactive={f.done}
      aside={
        <>
          {f.kind === "unconfirmed" && <StatusBadge tone="auto" title="Raised by an AI review. Not a fact until you answer it.">unconfirmed</StatusBadge>}
          <ActionForm action={toggleFactAction} hidden={{ id: f.id, done: f.done ? "0" : "1" }} inline>
            <Submit quiet={f.done} title={f.done ? "Reopen this question" : "Mark this question answered"}>
              {f.done ? "Reopen" : "Mark answered"}
            </Submit>
          </ActionForm>
        </>
      }
    >
      {parts.length > 1 && <div className="ui-prose" data-size="ui" dangerouslySetInnerHTML={{ __html: renderMarkdown(f.body) }} />}
      <ActionForm action={updateFactAction} hidden={{ id: f.id }}>
        <FieldRow>
          <Field grow label="Question title">
            <input name="title" defaultValue={f.title} maxLength={300} />
          </Field>
          <Field label="Section">
            <input name="section" defaultValue={f.section} maxLength={200} list="fact-sections" />
          </Field>
          <Field check label="answered"><input type="checkbox" name="done" defaultChecked={f.done} /></Field>
        </FieldRow>
        <Field label="Details / answer so far (markdown)">
          <textarea name="body" className="prose" rows={Math.min(12, Math.ceil(f.body.length / 110) + 2)} defaultValue={f.body} />
        </Field>
        <FieldRow>
          <Submit primary>Save</Submit>
        </FieldRow>
      </ActionForm>
    </ExpandRow>
  );
}

// Rows under their section labels, in stored order.
function FactList({ items }) {
  let last = null;
  return (
    <RowList leadWidth="2.6rem">
      {items.map((f) => {
        const label = f.section !== last ? f.section : null;
        last = f.section;
        return (
          <Fragment key={f.id}>
            {label && <RowGroup>{label}</RowGroup>}
            <FactRow f={f} />
          </Fragment>
        );
      })}
    </RowList>
  );
}

export default async function Facts() {
  const [facts, preamble] = await Promise.all([listFacts(), getDoc("facts-needed-preamble")]);
  const open = facts.filter((f) => !f.done);
  const answered = facts.filter((f) => f.done);
  const sectionNames = [...new Set(facts.map((f) => f.section))].filter((n) => !n.startsWith("UNCONFIRMED"));

  return (
    <>
      <PageHeader title="Facts needed" meta={`${open.length} open · ${answered.length} answered`}>
        Questions whose answers strengthen the resumes. Put the answer in the <Link href="/bank">experience bank</Link> with
        “(per user, date)”, then mark the question answered.
      </PageHeader>

      <Section
        title="Open"
        count={open.length}
        hot
        note="most valuable first"
        empty="Nothing open. Questions raised by AI reviews and the ones you add land here."
      >
        <FactList items={open} />
      </Section>

      <Card collapsible title="Add a question">
        <ActionForm action={addFactAction} resetOnOk>
          <FieldRow>
            <Field grow label="Question title">
              <input name="title" required maxLength={300} placeholder="Acme Corp — campus scale." />
            </Field>
            <Field label="Section">
              <input name="section" defaultValue={sectionNames[sectionNames.length - 1] ?? "Open"} maxLength={200} list="fact-sections" />
            </Field>
          </FieldRow>
          <Field label="Details">
            <textarea name="body" className="prose" rows={3} />
          </Field>
          <FieldRow>
            <Submit>Add question</Submit>
          </FieldRow>
        </ActionForm>
      </Card>

      {answered.length > 0 && (
        <Card collapsible title={<>Answered <span className="ui-toggle-count">{answered.length}</span></>}>
          <FactList items={answered} />
        </Card>
      )}
      {preamble?.body && (
        <Card collapsible title="About this list">
          <div className="ui-prose" data-size="ui" dangerouslySetInnerHTML={{ __html: renderMarkdown(preamble.body) }} />
        </Card>
      )}
      <datalist id="fact-sections">
        {sectionNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}
