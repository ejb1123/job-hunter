import Link from "next/link";
import { notFound } from "next/navigation";
import { getDigest } from "../../../lib/db/index.mjs";
import { renderMarkdown } from "../../../lib/markdown";
import DocView from "../../components/DocView";
import PageHeader from "../../components/ui/PageHeader";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { date } = await params;
  return { title: `Digest ${date}` };
}

export default async function DigestDetail({ params }) {
  const { date } = await params;
  const digest = await getDigest(date);
  if (!digest) notFound();
  return (
    <>
      <PageHeader back={{ href: "/digests", label: "All digests" }} title={<>Autopilot digest, {digest.date}</>} />
      <DocView path={`scripts/jh digest ${digest.date}`} raw={digest.body} html={renderMarkdown(digest.body)} />
    </>
  );
}
