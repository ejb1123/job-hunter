// Status badge primitive. `tone` picks the color token: a pipeline stage
// (discovered/applied/screen/interview/offer/rejected/ghosted) or a semantic
// tone (ok, danger, warn, auto, info, draft, off, neutral).
export default function StatusBadge({ tone = "neutral", title, children }) {
  return (
    <span className="ui-badge" data-tone={tone} title={title}>
      {children}
    </span>
  );
}
