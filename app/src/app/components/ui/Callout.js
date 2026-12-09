// Callout primitive: a standing caution that applies to the whole page or
// block (AI drafts awaiting review, settings that go live on save).
export default function Callout({ children }) {
  return <p className="ui-callout">{children}</p>;
}
