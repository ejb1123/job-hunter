"use client";
// The sidebar: every page, its live count and its jump key (press g, then the
// letter). Collapses to a rail of just the jump keys; the choice persists.
// Application detail pages belong to Pipeline; outreach threads to Contacts;
// digests to Runs.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { NAV_LINKS } from "../../lib/nav";
import ThemeToggle from "./ThemeToggle";

const isOn = (path, { href, also }) =>
  href === "/" ? path === "/" : path.startsWith(href) || also.some((a) => path.startsWith(a));

export default function Nav() {
  const path = usePathname() ?? "/";
  const [counts, setCounts] = useState({});

  // Counts are a convenience: refetched on every navigation and when the
  // window regains focus; a failed fetch just leaves them blank.
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/nav")
        .then((r) => (r.ok ? r.json() : {}))
        .then((c) => !stop && setCounts(c))
        .catch(() => {});
    load();
    window.addEventListener("focus", load);
    window.addEventListener("jh:changed", load);
    return () => {
      stop = true;
      window.removeEventListener("focus", load);
      window.removeEventListener("jh:changed", load);
    };
  }, [path]);

  function toggle() {
    const d = document.documentElement;
    const collapsed = d.dataset.nav === "collapsed";
    if (collapsed) delete d.dataset.nav;
    else d.dataset.nav = "collapsed";
    try {
      localStorage.setItem("nav", collapsed ? "open" : "collapsed");
    } catch {
      /* not persisted; still applies to this page view */
    }
  }

  const link = (l) => {
    const on = isOn(path, l);
    const c = counts[l.count];
    return (
      <Link
        key={l.href}
        href={l.href}
        className="ui-rail-link"
        aria-current={on ? "page" : undefined}
        title={`${l.label} (g then ${l.key})`}
      >
        <span className="ui-rail-key" aria-hidden="true">
          {l.key}
        </span>
        <span className="ui-rail-label">{l.label}</span>
        {c > 0 && (
          <span className="ui-rail-count" data-hot={l.hot ? "" : undefined} title={l.countTitle}>
            {c}
          </span>
        )}
      </Link>
    );
  };

  return (
    <aside className="ui-rail">
      <div className="ui-rail-head">
        <Link href="/" className="ui-brand">
          job-hunter
        </Link>
        <button type="button" className="ui-rail-toggle" onClick={toggle} title="Collapse or expand the sidebar ( [ )" aria-label="Collapse or expand the sidebar" data-nav-toggle>
          ⇤
        </button>
      </div>
      <nav className="ui-rail-nav" aria-label="Pages">
        {NAV_LINKS.filter((l) => !l.foot).map(link)}
      </nav>
      <div className="ui-rail-nav ui-rail-foot">
        <button type="button" className="ui-rail-link" data-assistant-toggle title="Assistant: ask what needs doing, hand over legwork (c)">
          <span className="ui-rail-key" aria-hidden="true">
            c
          </span>
          <span className="ui-rail-label">Assistant</span>
        </button>
        {NAV_LINKS.filter((l) => l.foot).map(link)}
        <ThemeToggle />
        <button type="button" className="ui-rail-link" data-shortcuts-open title="Keyboard shortcuts (?)">
          <span className="ui-rail-key" aria-hidden="true">
            ?
          </span>
          <span className="ui-rail-label">Shortcuts</span>
        </button>
      </div>
    </aside>
  );
}
