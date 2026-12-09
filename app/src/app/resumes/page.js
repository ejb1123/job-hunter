// Track resume variants: the base documents scripts/tailor starts from.
import Link from "next/link";
import { listVariants, getVariant, listTracks } from "../../lib/db/index.mjs";
import RunButton from "../components/RunButton";
import RelDate from "../components/RelDate";
import DataTable from "../components/ui/DataTable";
import ActionForm, { Submit } from "../components/ActionForm";
import { saveVariantAction } from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import Card from "../components/ui/Card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Resumes" };

export default async function Resumes() {
  const [variants, tracks] = await Promise.all([listVariants(), listTracks()]);
  const full = await Promise.all(variants.map((v) => getVariant(v.id)));
  const pdfOf = (id) => full.find((v) => v.id === id)?.files.find((f) => f.kind === "resume_pdf" && f.exists);
  return (
    <>
      <PageHeader
        title="Resume variants"
        meta={`${variants.length} variants`}
        actions={
          <RunButton
            action="render-variant"
            arg="all"
            label="Render all PDFs"
            title="scripts/render-resume --variants: Typst → PDF for every variant, gated on the pdftotext extraction check"
          />
        }
      >
        One base resume per track. “Tailor resume” on an application starts from its track’s
        variant; every bullet must trace to the <Link href="/bank">experience bank</Link>.
      </PageHeader>
      <DataTable
        columns={[
          { key: "title", label: "Variant", type: "text" },
          { key: "track", label: "Track", type: "text" },
          { key: "needed", label: "[NEEDED] markers", type: "num" },
          { key: "changed", label: "Last changed", type: "date" },
          { key: "pdf", label: "PDF", sortable: false },
        ]}
        rows={variants.map((v) => {
          const pdf = pdfOf(v.id);
          return {
            key: v.id,
            values: { title: v.title, track: v.track_id, needed: v.needed, changed: v.updated_at },
            node: (
              <tr key={v.id}>
                <td>
                  <Link href={`/resumes/${v.id}`} data-primary>{v.title}</Link>
                </td>
                <td>{v.track_id ? v.track_id.toUpperCase() : "—"}</td>
                <td className="muted">{v.needed || "none"}</td>
                <td className="muted">
                  <RelDate date={v.updated_at} />
                </td>
                <td>
                  {pdf ? (
                    <>
                      <a href={`/api/files/${pdf.id}`} target="_blank" rel="noreferrer">
                        open PDF
                      </a>{" "}
                      <span className="muted">
                        rendered <RelDate date={pdf.rendered_at} />
                        {new Date(pdf.rendered_at) < new Date(v.updated_at) ? " — older than the text, re-render" : ""}
                      </span>
                    </>
                  ) : (
                    <span className="muted">not rendered</span>
                  )}
                </td>
              </tr>
            ),
          };
        })}
      />
      <Card collapsible title="Add a variant">
        <ActionForm action={saveVariantAction} hidden={{ create: "1" }} resetOnOk>
          <FieldRow>
            <Field label="Id (lowercase-with-dashes; names the PDF)">
              <input name="id" required pattern="[a-z0-9][a-z0-9-]*" maxLength={80} placeholder="resume-track-a-noc" />
            </Field>
            <Field grow label="Title">
              <input name="title" required maxLength={200} />
            </Field>
            <Field label="Track">
              <select name="track_id" defaultValue="">
                <option value="">—</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
          </FieldRow>
          <Field label="Markdown (# Name, contact line, ## sections, ### Title, Company, City, ST (dates), - bullets)">
            <textarea name="content" rows={12} required />
          </Field>
          <FieldRow>
            <Submit>Add variant</Submit>
          </FieldRow>
        </ActionForm>
      </Card>
    </>
  );
}
