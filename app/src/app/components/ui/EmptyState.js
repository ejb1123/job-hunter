// Empty-state primitive: what goes where a list would be. The text should
// teach — say what lands here and the next action.
export default function EmptyState({ children }) {
  return <p className="ui-empty">{children}</p>;
}
