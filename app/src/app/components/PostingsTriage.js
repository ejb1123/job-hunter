"use client";
// The Postings triage surface: server-side search (title, company and
// description — a plain GET form) plus instant quick filters over the rows
// already on the page: track, fit tier, remote/local, and new since your
// last visit. Filter choices live in the URL, so a reload or a shared link
// keeps them. Rows arrive server-rendered (see postings/page.js); this
// component only decides which of them the DataTable shows.
//
// "New since last visit": the time of the previous visit is kept in this
// browser (localStorage). A visit ends after an hour away; until there is a
// previous visit to compare against, "new" means first seen in the last day.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import DataTable from "./ui/DataTable";
import EmptyState from "./ui/EmptyState";

const VISIT_GAP_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const Since = createContext(null);

function readVisit() {
  const now = Date.now();
  try {
    const last = Number(localStorage.getItem("postings:last")) || 0;
    let prev = Number(localStorage.getItem("postings:prev")) || 0;
    if (last && now - last > VISIT_GAP_MS) {
      prev = last;
      localStorage.setItem("postings:prev", String(prev));
    }
    localStorage.setItem("postings:last", String(now));
    return prev || now - DAY_MS;
  } catch {
    return now - DAY_MS;
  }
}

/** A dot beside postings first seen since the last visit. */
export function NewMark({ firstSeen }) {
  const since = useContext(Since);
  if (since == null || !(new Date(firstSeen).getTime() > since)) return null;
  return <span className="ui-dot" title="New since your last visit" aria-label="New since your last visit" />;
}

function Toggle({ on, onClick, count, title, children }) {
  return (
    <button type="button" className="ui-toggle" aria-pressed={on} onClick={onClick} title={title}>
      {children}
      {count != null && <span className="ui-toggle-count">{count}</span>}
    </button>
  );
}

export default function PostingsTriage({ columns, rows, tracks, tiers, sources, states, server, initial, emptyText }) {
  const [f, setF] = useState(initial); // { track, tier, where, fresh }
  const [since, setSince] = useState(null);
  const form = useRef(null);

  useEffect(() => setSince(readVisit()), []);

  // keep the quick filters in the URL without a server round trip
  useEffect(() => {
    const url = new URL(window.location.href);
    const set = (k, v) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
    set("track", f.track);
    set("tier", f.tier);
    set("where", f.where);
    set("new", f.fresh ? "1" : "");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [f]);

  const isNew = (r) => since != null && r.facets.firstSeen > since;
  const pick = (key, value) => setF((prev) => ({ ...prev, [key]: prev[key] === value ? "" : value }));

  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!f.track || r.facets.tracks.includes(f.track)) &&
          (!f.tier || r.facets.tier === f.tier) &&
          (!f.where || (f.where === "remote") === r.facets.remote) &&
          (!f.fresh || (since != null && r.facets.firstSeen > since))
      ),
    [rows, f, since]
  );
  const n = (test) => rows.filter(test).length;
  const newCount = since == null ? null : n(isNew);
  const quick = f.track || f.tier || f.where || f.fresh;
  const filtered = quick || server.q || server.source || server.state !== "open";

  function markSeen() {
    const now = Date.now();
    try {
      localStorage.setItem("postings:prev", String(now));
      localStorage.setItem("postings:last", String(now));
    } catch {
      /* applies to this page view only */
    }
    setSince(now);
    setF((prev) => ({ ...prev, fresh: false }));
  }

  return (
    <Since.Provider value={since}>
      <form ref={form} className="ui-filters" method="get" action="/postings" role="search">
        <input
          type="search"
          name="q"
          data-search
          defaultValue={server.q}
          placeholder="Search title, company, description"
          aria-label="Search title, company, description"
          title={'Full-text search. Try: ceph, "network engineer", -sales. Press / to focus.'}
          size={32}
        />
        <select name="source" defaultValue={server.source} aria-label="Source" onChange={() => form.current?.requestSubmit()}>
          <option value="">Any source</option>
          {sources.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select name="state" defaultValue={server.state} aria-label="Show" onChange={() => form.current?.requestSubmit()}>
          {states.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {/* the quick filters ride along when the search is submitted */}
        {f.track && <input type="hidden" name="track" value={f.track} />}
        {f.tier && <input type="hidden" name="tier" value={f.tier} />}
        {f.where && <input type="hidden" name="where" value={f.where} />}
        {f.fresh && <input type="hidden" name="new" value="1" />}
        <span className="ui-filters-end">
          {shown.length === rows.length ? `${rows.length} postings` : `${shown.length} of ${rows.length}`}
          {server.q ? ", best match first" : ""}
          {filtered && (
            <>
              {" · "}
              <Link href="/postings" onClick={() => setF({ track: "", tier: "", where: "", fresh: false })}>
                Clear filters
              </Link>
            </>
          )}
        </span>
      </form>
      <div className="ui-filters" role="group" aria-label="Quick filters">
        <span className="ui-seg">
          <span className="ui-seg-label">Track</span>
          {tracks.map((t) => (
            <Toggle key={t.id} on={f.track === t.id} onClick={() => pick("track", t.id)} count={n((r) => r.facets.tracks.includes(t.id))} title={t.label}>
              {t.id.toUpperCase()}
            </Toggle>
          ))}
        </span>
        <span className="ui-seg">
          <span className="ui-seg-label">Fit</span>
          {tiers.map((t) => (
            <Toggle key={t.id} on={f.tier === t.id} onClick={() => pick("tier", t.id)} count={n((r) => r.facets.tier === t.id)} title={t.title}>
              {t.label}
            </Toggle>
          ))}
        </span>
        <span className="ui-seg">
          <span className="ui-seg-label">Where</span>
          <Toggle on={f.where === "remote"} onClick={() => pick("where", "remote")} count={n((r) => r.facets.remote)}>
            Remote
          </Toggle>
          <Toggle on={f.where === "local"} onClick={() => pick("where", "local")} count={n((r) => !r.facets.remote)}>
            Local
          </Toggle>
        </span>
        <span className="ui-seg">
          <Toggle on={f.fresh} onClick={() => setF((prev) => ({ ...prev, fresh: !prev.fresh }))} count={newCount} title="First seen since your last visit to this page">
            <span className="ui-dot" aria-hidden="true" /> New since last visit
          </Toggle>
          {newCount > 0 && (
            <button type="button" className="ui-btn" data-variant="quiet" onClick={markSeen} title="Start counting new postings from now">
              Mark all seen
            </button>
          )}
        </span>
      </div>
      {shown.length > 0 ? (
        <DataTable columns={columns} rows={shown} minWidth="51rem" />
      ) : (
        <EmptyState>{filtered ? "Nothing matches these filters." : emptyText}</EmptyState>
      )}
    </Since.Provider>
  );
}
