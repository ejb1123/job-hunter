// Rubric match primitive: the ATS report's headline number (0-100) with a
// thin meter. Deliberately one neutral color: the number orders resumes
// against a posting's must-haves, it is not a pass mark, and there is no
// evidence for any cutoff.
//   state  "scored" | "thin" (too few requirements to score) | "no_posting"
//   ai     the posting is AI/ML-heavy: the number is not trusted without a read
//   via    short label for which resume it is ("A", "B", "C", or nothing for a tailored one)
import Link from "next/link";

export default function Match({ value, state = "scored", ai = false, via, href, title }) {
  const scored = state === "scored" && value != null;
  const hint =
    title ??
    [
      scored ? `Rubric match ${value} of 100` : state === "thin" ? "Too few requirements extracted to score" : "No posting text to score against",
      via ? `best base variant: ${via}` : null,
      ai ? "AI/ML-heavy posting: judge by hand" : null,
      href ? "open the ATS report" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const body = (
    <>
      <span className="ui-match-meter" aria-hidden="true">
        <i style={{ width: `${scored ? Math.max(4, Math.min(100, value)) : 0}%` }} />
      </span>
      {scored ? value : state === "thin" ? "thin" : "–"}
      {via ? <span className="ui-match-via">{via}</span> : null}
      {ai ? (
        <span className="ui-match-flag" aria-hidden="true">
          AI
        </span>
      ) : null}
    </>
  );
  const props = { className: "ui-match", "data-state": scored ? "scored" : state, title: hint };
  return href ? (
    <Link href={href} {...props}>
      {body}
    </Link>
  ) : (
    <span {...props}>{body}</span>
  );
}
