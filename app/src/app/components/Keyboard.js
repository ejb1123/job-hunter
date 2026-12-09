"use client";
// The keyboard layer, mounted once in the layout.
//
//   j / k        move the selection through the page's rows
//   Enter        open the selected row
//   (row keys)   any control in the selected row that carries data-hotkey
//                (Button's `hotkey` prop) is pressed by that key
//   /            focus the page's search box (or go to Postings and focus it)
//   g then key   jump to a page (letters in lib/nav.js, shown in the sidebar)
//   u            up to the parent page (the crumb in the top bar)
//   [            collapse or expand the sidebar
//   c            open or close the assistant (components/Assistant.js)
//   ?            the cheat sheet
//   Esc          leave a field / clear the selection
//
// "Rows" are whatever the page marks with data-row (list rows, pipeline
// cards) plus every DataTable body row. Selection is a data-selected
// attribute this component owns; it is re-applied after the server refreshes
// the page (a dismissed row disappears and the next one takes its place).
// Keys are never taken while typing in a field or when a modifier is held.
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { NAV_LINKS } from "../../lib/nav";

const ROWS = "[data-row], .ui-table tbody tr";
const G_WINDOW_MS = 1500;

const typing = (el) =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

function rows() {
  const main = document.querySelector("main");
  if (!main) return [];
  // offsetParent is null for anything inside a closed <details> or hidden pane
  return [...main.querySelectorAll(ROWS)].filter((r) => r.offsetParent !== null);
}

export default function Keyboard() {
  const router = useRouter();
  const path = usePathname() ?? "/";
  const dialog = useRef(null);
  const index = useRef(-1);
  const gAt = useRef(0);

  useEffect(() => {
    const key = `sel:${path}`;
    try {
      const stored = sessionStorage.getItem(key);
      index.current = stored == null ? -1 : Number(stored);
    } catch {
      index.current = -1;
    }

    function apply({ scroll = false } = {}) {
      const list = rows();
      if (index.current >= list.length) index.current = list.length - 1;
      for (const el of document.querySelectorAll("[data-selected]")) {
        if (el !== list[index.current]) el.removeAttribute("data-selected");
      }
      const el = list[index.current];
      if (el && !el.hasAttribute("data-selected")) el.setAttribute("data-selected", "");
      if (el && scroll) el.scrollIntoView({ block: "nearest" });
      try {
        if (index.current >= 0) sessionStorage.setItem(key, String(index.current));
        else sessionStorage.removeItem(key);
      } catch {
        /* selection just won't survive a reload */
      }
      return el ?? null;
    }

    function focusSearch() {
      const input = document.querySelector("main [data-search], main input[type='search']");
      if (!input) return false;
      input.focus();
      input.select?.();
      return true;
    }

    // "/" pressed on a page without a search box: we navigated to Postings.
    try {
      if (sessionStorage.getItem("focus-search") === "1" && path === "/postings") {
        sessionStorage.removeItem("focus-search");
        requestAnimationFrame(focusSearch);
      }
    } catch {
      /* ignore */
    }

    // Re-apply the selection when the page's rows change under us.
    let raf = 0;
    const main = document.querySelector("main");
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => index.current >= 0 && apply());
    });
    if (main) observer.observe(main, { childList: true, subtree: true });
    if (index.current >= 0) apply();

    function toggleSheet() {
      const d = dialog.current;
      if (!d) return;
      if (d.open) d.close();
      else d.showModal();
    }

    function onKey(e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (typing(target)) {
        if (e.key === "Escape") target.blur();
        return;
      }
      if (dialog.current?.open) {
        if (e.key === "?") {
          e.preventDefault();
          toggleSheet();
        }
        return; // Esc is the dialog's own
      }

      // second key of "g then letter"
      if (gAt.current && Date.now() - gAt.current < G_WINDOW_MS) {
        gAt.current = 0;
        const link = NAV_LINKS.find((l) => l.key === e.key.toLowerCase());
        if (link) {
          e.preventDefault();
          router.push(link.href);
        }
        return;
      }
      gAt.current = 0;

      // A letter means what the shift key says, not what caps lock says:
      // shift+A must never fire from a bare "a" typed with caps lock on, and
      // j/k keep working with it on.
      const key = /^[a-z]$/i.test(e.key) ? (e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()) : e.key;

      const list = rows();
      const move = (delta) => {
        if (list.length === 0) return;
        e.preventDefault();
        index.current =
          index.current < 0 ? (delta > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, index.current + delta));
        apply({ scroll: true });
      };

      switch (key) {
        case "j":
          return move(1);
        case "k":
          return move(-1);
        case "g":
          gAt.current = Date.now();
          return;
        case "/":
          e.preventDefault();
          if (!focusSearch()) {
            try {
              sessionStorage.setItem("focus-search", "1");
            } catch {
              /* lands on Postings without focus */
            }
            router.push("/postings");
          }
          return;
        case "?":
          e.preventDefault();
          return toggleSheet();
        case "[":
          e.preventDefault();
          document.querySelector("[data-nav-toggle]")?.click();
          return;
        case "c":
          e.preventDefault();
          window.dispatchEvent(new Event("jh:assistant-toggle"));
          return;
        case "u": {
          const back = document.querySelector("main [data-back]");
          if (back) {
            e.preventDefault();
            back.click();
          }
          return;
        }
        case "Escape":
          index.current = -1;
          apply();
          return;
        case "Enter": {
          // a focused link or button keeps its own Enter
          const active = document.activeElement;
          if (active && active !== document.body && active.tagName !== "TR") return;
          const row = list[index.current];
          // an expandable row (ui/ExpandRow) opens in place; other rows follow their link
          const link = row?.matches("a[href]")
            ? row
            : row?.matches("details")
            ? row.querySelector(":scope > summary")
            : row?.querySelector("a[data-primary], a[href]");
          if (link) {
            e.preventDefault();
            link.click();
          }
          return;
        }
        default: {
          if (key.length !== 1) return;
          const row = list[index.current];
          const control = row?.querySelector(`[data-hotkey="${CSS.escape(key)}"]`);
          if (control && !control.disabled) {
            e.preventDefault();
            control.click();
          }
        }
      }
    }

    function onClick(e) {
      if (e.target.closest?.("[data-shortcuts-open]")) toggleSheet();
    }

    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [path, router]);

  const K = ({ children }) => <kbd className="ui-kbd">{children}</kbd>;
  return (
    <dialog ref={dialog} className="ui-dialog" aria-label="Keyboard shortcuts">
      <div className="ui-dialog-head">
        <h2>Keyboard shortcuts</h2>
        <button type="button" className="ui-btn" data-variant="quiet" onClick={() => dialog.current?.close()}>
          Close <K>esc</K>
        </button>
      </div>
      <div className="ui-dialog-body">
        <dl className="ui-keys">
          <p className="ui-keys-title">Rows</p>
          <dt>
            <K>j</K> <K>k</K>
          </dt>
          <dd>Next / previous row</dd>
          <dt>
            <K>enter</K>
          </dt>
          <dd>Open the selected row (bank entries and questions expand in place)</dd>
          <dt>
            <K>x</K>
          </dt>
          <dd>Dismiss or restore the posting</dd>
          <dt>
            <K>shift</K> <K>A</K>
          </dt>
          <dd>Add the posting to the pipeline</dd>
          <dt>
            <K>s</K>
          </dt>
          <dd>Score or re-score the posting</dd>
          <dt>
            <K>o</K>
          </dt>
          <dd>Open the original posting in a new tab</dd>
          <dt>
            <K>esc</K>
          </dt>
          <dd>Clear the selection, or leave a field</dd>
        </dl>
        <dl className="ui-keys">
          <p className="ui-keys-title">Anywhere</p>
          <dt>
            <K>/</K>
          </dt>
          <dd>Search postings</dd>
          <dt>
            <K>u</K>
          </dt>
          <dd>Up to the parent page</dd>
          <dt>
            <K>[</K>
          </dt>
          <dd>Collapse or expand the sidebar</dd>
          <dt>
            <K>c</K>
          </dt>
          <dd>Open or close the assistant</dd>
          <dt>
            <K>?</K>
          </dt>
          <dd>This sheet</dd>
          <p className="ui-keys-title">Go to: g, then</p>
          {NAV_LINKS.map((l) => (
            <span key={l.href} style={{ display: "contents" }}>
              <dt>
                <K>g</K> <K>{l.key}</K>
              </dt>
              <dd>{l.label}</dd>
            </span>
          ))}
        </dl>
      </div>
    </dialog>
  );
}
