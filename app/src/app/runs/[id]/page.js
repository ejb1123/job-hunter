import Link from "next/link";
import { notFound } from "next/navigation";
import { getRun } from "../../../lib/db/index.mjs";
import { runLabeler } from "../../../lib/runlabels";
import RunLog from "../../components/RunLog";
import PageHeader from "../../components/ui/PageHeader";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return { title: "Run" };
  const { verb, target } = (await runLabeler())(run);
  return { title: target ? `${verb} — ${target}` : verb };
}

export default async function RunDetail({ params }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) notFound();
  const { verb, target } = (await runLabeler())(run);
  return (
    <>
      <PageHeader
        back={{ href: "/runs", label: "Runs" }}
        title={<>{verb} {target ? <span className="muted">{target}</span> : null}</>}
        meta={<code>{id}</code>}
      />
      <RunLog id={id} />
    </>
  );
}
