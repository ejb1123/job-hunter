// Relative date with the absolute date in the title attribute (hover) and a
// machine-readable dateTime. Server-renderable; pages are force-dynamic so
// the label is fresh per request.
import { relDate } from "../../lib/format";

export default function RelDate({ date, dash = "—" }) {
  const r = relDate(date);
  if (!r) return <span className="muted">{dash}</span>;
  return (
    <time dateTime={String(date)} title={r.abs}>
      {r.label}
    </time>
  );
}
