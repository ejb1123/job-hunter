// Section primitive: a titled block with a count. `hot` colors the count
// when it is something to act on. With nothing in it, the section shrinks to
// one line that says what would land here (`empty`); `show` overrides that
// when the body is worth showing at a count of zero.
export default function Section({ id, title, count, hot, note, actions, empty, show, children }) {
  const has = show ?? (count == null || count > 0);
  return (
    <section className="ui-section" id={id}>
      <div className="ui-section-head">
        <h2>{title}</h2>
        {count != null && (
          <span className="ui-section-count" data-hot={hot && count > 0 ? "" : undefined}>
            {count}
          </span>
        )}
        {note && <span className="ui-section-note">{note}</span>}
        {actions && <span className="ui-section-actions">{actions}</span>}
      </div>
      {has ? children : <p className="ui-section-empty">{empty}</p>}
    </section>
  );
}
