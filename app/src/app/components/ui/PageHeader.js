// Page header primitive: the sticky top bar every page starts with.
//   back      { href, label } — parent page, shown as a crumb before the title
//   title     the page's <h1>
//   meta      counts and facts about the page, quiet, beside the title
//   actions   primary actions, right-aligned
//   children  one short description line under the bar (optional)
import Link from "next/link";

export default function PageHeader({ title, back, meta, actions, children }) {
  return (
    <>
      <header className="ui-bar">
        <div className="ui-bar-title">
          {back && (
            <Link className="ui-back" href={back.href} data-back>
              {back.label}
            </Link>
          )}
          <h1 title={typeof title === "string" ? title : undefined}>{title}</h1>
          {meta && <span className="ui-bar-meta">{meta}</span>}
        </div>
        {actions && <div className="ui-bar-actions">{actions}</div>}
      </header>
      {children && <p className="ui-page-description">{children}</p>}
    </>
  );
}
