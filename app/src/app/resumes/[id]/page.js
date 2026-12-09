import Link from "next/link";
import { notFound } from "next/navigation";
import { getVariant, listTracks } from "../../../lib/db/index.mjs";
import { renderMarkdown } from "../../../lib/markdown";
import RunButton from "../../components/RunButton";
import DocView from "../../components/DocView";
import RelDate from "../../components/RelDate";
import ActionForm, { Submit } from "../../components/ActionForm";
import { saveVariantAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Field, { FieldRow } from "../../components/ui/Field";
import { Disclosure } from "../../components/ui/Card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { id } = await params;
  const v = await getVariant(id);
  return { title: v?.title ?? "Resume variant" };
}

export default async function VariantDetail({ params }) {
  const { id } = await params;
  const v = await getVariant(id);
  if (!v) notFound();
  const tracks = await listTracks();
  const pdfs = v.files.filter((f) => f.kind === "resume_pdf");
  return (
    <>
      <PageHeader
        back={{ href: "/resumes", label: "Resumes" }}
        title={<>{v.title}</>}
        meta={<>{v.track_id ? `Track ${v.track_id.toUpperCase()} · ` : ""}changed <RelDate date={v.updated_at} /></>}
        actions={
          <RunButton
            action="render-variant"
            arg={v.id}
            label="Render PDF"
            title="scripts/render-resume --variant: Typst → PDF, gated on the pdftotext extraction check"
          />
        }
      >
        {pdfs.length === 0 ? "No PDF rendered yet." : null}
        {pdfs.map((f, i) => (
          <span key={f.id}>
            {i > 0 ? " · " : ""}
            {f.exists ? (
              <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                {f.path.split("/").pop()}
              </a>
            ) : (
              <span>{f.path} (missing)</span>
            )}{" "}
            {f.checks_passed == null ? (
              <span title="No check result is recorded for this file; re-render to record it.">(check not recorded)</span>
            ) : f.checks_passed ? (
              <span className="ui-verdict" data-ok="true">extraction check passed</span>
            ) : (
              <span className="ui-verdict" data-ok="false">extraction check FAILED</span>
            )}
            , rendered <RelDate date={f.rendered_at} />
            {new Date(f.rendered_at) < new Date(v.updated_at) ? " (older than the text)" : ""}
          </span>
        ))}
      </PageHeader>
      <DocView
        path={`scripts/jh variant get ${v.id}`}
        raw={v.content}
        html={renderMarkdown(v.content)}
        edit={{
          action: saveVariantAction,
          hidden: { id: v.id },
          note: "Markdown. [NEEDED: …] markers and HTML comments never reach the PDF. After a bulk edit, check the bullet count per section.",
        }}
      />
      <Disclosure label="Edit title / track">
        <ActionForm action={saveVariantAction} hidden={{ id: v.id }}>
          <FieldRow>
            <Field grow label="Title">
              <input name="title" defaultValue={v.title} required maxLength={200} />
            </Field>
            <Field label="Track">
              <select name="track_id" defaultValue={v.track_id ?? ""}>
                <option value="">—</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Submit>Save</Submit>
          </FieldRow>
        </ActionForm>
      </Disclosure>
    </>
  );
}
