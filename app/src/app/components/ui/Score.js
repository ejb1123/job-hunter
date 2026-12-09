// Fit score primitive: the number plus three signal bars filled by tier.
//   tier   "high" | "mid" | "low" from lib/format scoreTier()
//   thin   the score rests on too few requirement rows to trust —
//          bars render hollow
//   review count of rows still awaiting review (shown as a trailing mark)
// With `href` it links to the score breakdown.
import Link from "next/link";
import { scoreTier } from "../../../lib/format";

export default function Score({ value, threshold, thin = false, review = 0, href, title }) {
  if (value == null) {
    return (
      <span className="ui-score" data-tier="none" title="Not scored yet">
        <span className="ui-score-bars" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        –
      </span>
    );
  }
  const tier = scoreTier(value, threshold);
  const hint =
    title ??
    [
      `Fit ${Number(value).toFixed(1)} of 10`,
      thin ? "rests on very few requirement rows; judge by hand" : null,
      review ? `${review} row${review === 1 ? "" : "s"} await review` : null,
      href ? "open the breakdown" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const body = (
    <>
      <span className="ui-score-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {Number(value).toFixed(1)}
      {review ? (
        <span className="ui-score-flag" aria-hidden="true">
          *
        </span>
      ) : null}
    </>
  );
  const props = { className: "ui-score", "data-tier": tier, "data-thin": thin ? "" : undefined, title: hint };
  return href ? (
    <Link href={href} {...props}>
      {body}
    </Link>
  ) : (
    <span {...props}>{body}</span>
  );
}
