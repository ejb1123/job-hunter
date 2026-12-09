import Link from "next/link";
import { listDigests } from "../../lib/db/index.mjs";
import RelDate from "../components/RelDate";
import PageHeader from "../components/ui/PageHeader";
import EmptyState from "../components/ui/EmptyState";

export const dynamic = "force-dynamic";
export const metadata = { title: "Digests" };

export default async function Digests() {
  const digests = await listDigests();
  return (
    <>
      <PageHeader back={{ href: "/runs", label: "Runs" }} title="Autopilot digests" meta={`${digests.length} days`}>One per day the autopilot sweep ran: what it fetched, scored, drafted and skipped, and why.</PageHeader>
      {digests.length === 0 ? (
        <EmptyState>No digests yet — the scheduled sweep writes one each morning once the schedule is installed.</EmptyState>
      ) : (
        <ul className="ui-rows">
          {digests.map((d) => (
            <li key={d.day} data-row>
              <span className="ui-row-main">
                <Link href={`/digests/${d.day}`}>{d.day}</Link>{" "}
                <span className="ui-row-sub">
                  <RelDate date={d.day} />
                </span>
              </span>
              <span className="ui-row-aside">{d.chars.toLocaleString("en-US")} characters</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
