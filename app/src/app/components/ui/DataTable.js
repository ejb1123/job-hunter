"use client";
// Data table primitive (sortable). Server pages keep fetching + rendering their own
// rows; they pass column defs, primitive per-column sort values, and the
// already-rendered <tr> nodes. This component only reorders those nodes, so
// per-row interactive children (RunButton, WatchlistCheck, links) survive
// sorting untouched.
//
// Contract:
//   columns: [{ key, label, type: "text"|"num"|"date", sortable?: false,
//               hide?: "narrow", width?: css width, title?: header hover text }]
//             hide:"narrow" drops the column under 900px — the page's <td>
//             for that column must carry data-hide="narrow" too.
//   minWidth: below this width the table scrolls sideways inside its frame
//             instead of squeezing its columns (dense tables with clipped cells).
//   rows:    [{ key, values: { [colKey]: primitive }, node: <tr> }]
//
// Click cycle per header: natural direction first (desc for num/date — big
// scores and fresh dates up top; asc for text), click again to flip, third
// click returns to the page's own default order (sort = null). Empty values
// sort to the bottom in either direction. Ties keep the default order.
//
// The header row sticks under the page's top bar while the page scrolls. The
// bar can be taller than one line (a wrapped title, a narrow window), so its
// real height is measured and handed to the CSS as --table-top. A table too
// wide for its frame scrolls sideways instead (data-scroll); a sideways
// scroller is its own scroll container, so there the header stays put.
import { useEffect, useMemo, useRef, useState } from "react";

function sortValue(v, type) {
  if (v == null || v === "") return null;
  if (type === "num") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (type === "date") {
    if (typeof v === "number") return v; // epoch ms (e.g. file mtimes)
    // Date-only strings are parsed as LOCAL dates, same as lib/format.
    const s = String(v);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s)
      ? new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
      : new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  return String(v).toLocaleLowerCase();
}

export default function DataTable({ className, columns, rows, minWidth }) {
  const [sort, setSort] = useState(null); // null = page's default order
  const wrap = useRef(null);
  const [frame, setFrame] = useState({ scroll: false, top: null });

  useEffect(() => {
    const el = wrap.current;
    const table = el?.querySelector("table");
    if (!el || !table || typeof ResizeObserver === "undefined") return undefined;
    const bar = document.querySelector("main .ui-bar");
    const measure = () => {
      const next = { scroll: table.offsetWidth > el.clientWidth + 1, top: bar ? bar.offsetHeight : null };
      setFrame((prev) => (prev.scroll === next.scroll && prev.top === next.top ? prev : next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (bar) ro.observe(bar);
    measure();
    return () => ro.disconnect();
  }, []);

  function clickHeader(col) {
    setSort((prev) => {
      const first = col.type === "num" || col.type === "date" ? "desc" : "asc";
      const second = first === "desc" ? "asc" : "desc";
      if (!prev || prev.key !== col.key) return { key: col.key, dir: first };
      return prev.dir === first ? { key: col.key, dir: second } : null;
    });
  }

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const mul = sort.dir === "asc" ? 1 : -1;
    return rows
      .map((r, i) => ({ r, i, v: sortValue(r.values?.[sort.key], col?.type) }))
      .sort((a, b) => {
        if (a.v === null) return b.v === null ? a.i - b.i : 1; // empties last
        if (b.v === null) return -1;
        const c = a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
        return c !== 0 ? c * mul : a.i - b.i; // stable on ties
      })
      .map((x) => x.r);
  }, [rows, columns, sort]);

  return (
    <div
      ref={wrap}
      className={`ui-table-wrap${className ? ` ${className}` : ""}`}
      data-scroll={frame.scroll ? "" : undefined}
      style={frame.top != null ? { "--table-top": `${frame.top}px` } : undefined}
    >
    <table className="ui-table" style={minWidth ? { minWidth } : undefined}>
      <thead>
        <tr>
          {columns.map((col) => {
            if (col.sortable === false || !col.label) {
              return <th key={col.key} data-hide={col.hide} style={col.width ? { width: col.width } : undefined}>{col.label}</th>;
            }
            const active = sort?.key === col.key;
            return (
              <th
                key={col.key}
                data-hide={col.hide}
                style={col.width ? { width: col.width } : undefined}
                aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
              >
                <button
                  type="button"
                  className="ui-sort"
                  onClick={() => clickHeader(col)}
                  title={
                    col.title && !active
                      ? col.title
                      : active
                      ? sort.dir === "asc"
                        ? `Sorted by ${col.label}, ascending — click to flip or reset`
                        : `Sorted by ${col.label}, descending — click to flip or reset`
                      : `Sort by ${col.label}`
                  }
                >
                  {col.label}
                  <span className="ui-sort-caret" aria-hidden="true">
                    {active && sort.dir === "asc" ? "▲" : "▼"}
                  </span>
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>{sorted.map((r) => r.node)}</tbody>
    </table>
    </div>
  );
}
