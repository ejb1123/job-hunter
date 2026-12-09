// Card primitive: a bordered surface. With `collapsible` it is a <details>
// whose <summary> is the title (closed unless `open`); otherwise a <section>.
// Disclosure is the unboxed inline variant ("edit" under a table row).
export default function Card({ title, collapsible = false, open = false, id, children }) {
  if (collapsible) {
    return (
      <details className="ui-card" open={open || undefined} id={id}>
        <summary>{title}</summary>
        {children}
      </details>
    );
  }
  return (
    <section className="ui-card" id={id}>
      {title && <h3 className="ui-card-title">{title}</h3>}
      {children}
    </section>
  );
}

export function Disclosure({ label, open = false, children }) {
  return (
    <details className="ui-disclosure" open={open || undefined}>
      <summary>{label}</summary>
      {children}
    </details>
  );
}
