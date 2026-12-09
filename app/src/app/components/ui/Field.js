// Form field primitive: a <label> wrapping its caption and the control passed
// as children (input / select / textarea keep their native attributes).
//   grow   take the remaining width of a FieldRow
//   wide   take a full row
//   check  checkbox layout (control first, caption after)
//   hint   one short line under the control; `title` is the longer hover help
// FieldRow lays fields out on one wrapping line; with `grid` the fields sit
// in equal columns so labels and controls line up row to row (settings forms).
export default function Field({ label, hint, grow, wide, check, title, children }) {
  return (
    <label
      className="ui-field"
      data-grow={grow ? "" : undefined}
      data-wide={wide ? "" : undefined}
      data-check={check ? "" : undefined}
      title={title}
    >
      {check ? (
        <>
          {children}
          <span>{label}</span>
        </>
      ) : (
        <>
          <span>{label}</span>
          {children}
          {hint && <span className="ui-field-hint">{hint}</span>}
        </>
      )}
    </label>
  );
}

export function FieldRow({ grid, children }) {
  return (
    <div className="ui-field-row" data-grid={grid ? "" : undefined}>
      {children}
    </div>
  );
}
