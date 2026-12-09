// Expandable row primitive: long records (bank entries, open questions) as a
// scannable list. Closed, a row is one line: a mono `lead` (the stable id),
// the text clamped to `clamp` lines, and an `aside` of small facts or a
// button. Opening the row (click, or Enter on the keyboard-selected row)
// shows the whole text and whatever the page puts inside: details and the
// edit form. Plain <details>, so it works without client code.
//
//   <RowList>
//     <RowGroup>Optional group label</RowGroup>
//     <ExpandRow id="acme-corp-12" lead="acme-corp-12" html={…} aside={…}>
//       …edit form…
//     </ExpandRow>
//   </RowList>
//
// `html` is inline HTML that is already sanitized (lib/markdown.js output);
// `text` is plain text. `inactive` dims the row (retired, answered).
// `leadWidth` is a CSS width for the lead column when the default is too wide.
export function RowList({ children, leadWidth }) {
  return (
    <div className="ui-xrows" style={leadWidth ? { "--xrow-lead": leadWidth } : undefined}>
      {children}
    </div>
  );
}

export function RowGroup({ html, children }) {
  return html != null ? (
    <div className="ui-xrows-group" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <div className="ui-xrows-group">{children}</div>
  );
}

export default function ExpandRow({ id, lead, html, text, aside, inactive, clamp = 1, open = false, children }) {
  return (
    <details className="ui-xrow" id={id} data-row data-inactive={inactive ? "" : undefined} open={open || undefined}>
      <summary style={clamp !== 1 ? { "--xrow-clamp": clamp } : undefined}>
        <span className="ui-xrow-lead">{lead}</span>
        {html != null ? (
          <span className="ui-xrow-text" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <span className="ui-xrow-text">{text}</span>
        )}
        {aside != null && <span className="ui-xrow-aside">{aside}</span>}
      </summary>
      <div className="ui-xrow-body">{children}</div>
    </details>
  );
}
