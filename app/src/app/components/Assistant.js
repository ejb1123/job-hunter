"use client";
// The assistant drawer, mounted once in the layout so it survives page
// changes. Opens from the sidebar button or the `c` key (components/Keyboard.js
// sends "jh:assistant-toggle"); the Today briefing hands it a prompt with
// "jh:assistant-ask"; the Feedback page opens a stored thread with
// "jh:assistant-thread". It tells the server which page the user is on, streams the
// reply (POST /api/assistant/chat, newline-delimited JSON), shows each tool
// call as one line, and shows an approve/deny card when the assistant wants
// to do something that needs the user's click. Conversations are stored in
// Postgres; the thread list reads them back.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { renderMarkdown } from "../../lib/markdown";
import { relDate } from "../../lib/format";
import Button from "./ui/Button";

const PAGE_KINDS = [
  [/^\/postings\/([^/]+)/, "posting_uid", "posting"],
  [/^\/applications\/([^/]+)/, "application_slug", "application"],
  [/^\/contacts\/([^/]+)/, "contact_id", "contact"],
  [/^\/outreach\/([^/]+)/, "outreach_id", "outreach thread"],
  [/^\/resumes\/([^/]+)/, "variant_id", "resume variant"],
];

function pageContext(path) {
  const ctx = { path };
  let label = null;
  for (const [re, key, noun] of PAGE_KINDS) {
    const m = path.match(re);
    if (m && m[1] !== "new") {
      ctx[key] = decodeURIComponent(m[1]);
      label = `${noun} ${ctx[key]}`;
    }
  }
  return { ctx, label };
}

const STARTERS = {
  posting_uid: ["Is this posting worth my time?", "What are the gaps for this posting, and are they real?"],
  application_slug: ["What's the next step on this application?", "Draft a follow-up note for this application"],
  contact_id: ["Draft a short outreach note to this contact"],
  outreach_id: ["What should I send next in this thread?"],
};

const fromTimeline = (timeline) =>
  timeline.map((x) =>
    x.kind === "message"
      ? { kind: x.role, key: `m${x.id}`, messageId: x.id, text: x.content, interrupted: x.status !== "complete" }
      : { kind: "tool", key: `t${x.id}`, id: x.tool_use_id, status: x.status, summary: x.summary ?? x.tool, href: x.href }
  );

function Prose({ text, onNavigate }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div
      className="ui-prose ui-asst-prose"
      onClick={(e) => {
        const a = e.target.closest?.("a[href]");
        const href = a?.getAttribute("href");
        // links into the app open in place; anything else keeps the new tab
        if (href?.startsWith("/") && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          onNavigate(href);
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// One assistant reply. The thumbs-down files feedback (source: the user) with this
// message as evidence; the comment is optional.
function Reply({ item, threadId, page, onNavigate }) {
  const [state, setState] = useState("idle"); // idle | open | sending | sent | failed
  const [comment, setComment] = useState("");
  async function file(e) {
    e?.preventDefault();
    setState("sending");
    try {
      const res = await fetch("/api/assistant/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messageId: item.messageId, threadId, comment, page }),
      });
      setState(res.ok ? "sent" : "failed");
      if (res.ok) window.dispatchEvent(new Event("jh:changed"));
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="ui-asst-reply" data-streaming={item.streaming ? "" : undefined}>
      <Prose text={item.text} onNavigate={onNavigate} />
      {!item.streaming && (
        <div className="ui-asst-reply-foot">
          {item.interrupted && <span className="ui-asst-cut">cut short</span>}
          {state === "sent" ? (
            <span>Feedback filed</span>
          ) : state === "failed" ? (
            <span className="ui-asst-cut">Could not file that</span>
          ) : (
            item.messageId != null && (
              <button
                type="button"
                className="ui-asst-down"
                data-on={state !== "idle" ? "" : undefined}
                onClick={() => setState(state === "idle" ? "open" : "idle")}
                title="This reply was wrong or unhelpful: file it as feedback"
                aria-label="Thumbs down: file this reply as feedback"
              >
                👎
              </button>
            )
          )}
        </div>
      )}
      {(state === "open" || state === "sending") && (
        <form className="ui-asst-mini" onSubmit={file}>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="What was wrong? (optional)"
            maxLength={2000}
            autoFocus
            aria-label="What was wrong with this reply"
          />
          <Button type="submit" busy={state === "sending"}>
            File
          </Button>
        </form>
      )}
    </div>
  );
}

// Free-form feedback about the app, from the panel's Feedback button.
function FeedbackForm({ page, threadId, onDone }) {
  const [kind, setKind] = useState("idea");
  const [comment, setComment] = useState("");
  const [state, setState] = useState({ phase: "idle" });
  async function file(e) {
    e.preventDefault();
    setState({ phase: "sending" });
    try {
      const res = await fetch("/api/assistant/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, comment, page, threadId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setComment("");
      setState({ phase: "sent", created: body.created });
      window.dispatchEvent(new Event("jh:changed"));
    } catch (err) {
      setState({ phase: "error", error: String(err.message ?? err) });
    }
  }
  return (
    <form className="ui-form" data-layout="stack" onSubmit={file}>
      <p className="ui-asst-empty">
        Tell the people who work on this app what is broken, slow or missing. It goes on the <a href="/feedback" onClick={onDone}>Feedback</a> list,
        which is where the next round of work starts.
      </p>
      <label className="ui-field">
        <span>Kind</span>
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="bug">Something is broken</option>
          <option value="friction">Too many steps</option>
          <option value="missing_capability">Something is missing</option>
          <option value="idea">An idea</option>
          <option value="assistant_behavior">The assistant got it wrong</option>
        </select>
      </label>
      <label className="ui-field" data-wide="">
        <span>What happened, or what you want</span>
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={5} maxLength={4000} required />
      </label>
      <span className="ui-asst-ctx">filed against: {page}</span>
      <div className="ui-asst-card-actions">
        <Button type="submit" variant="primary" busy={state.phase === "sending"} disabled={!comment.trim()}>
          File feedback
        </Button>
        <Button onClick={onDone}>Back</Button>
      </div>
      {state.phase === "sent" && (
        <span className="ui-form-ok" role="status">
          ✓ {state.created ? "Filed" : "Counted on the matching open item"}
        </span>
      )}
      {state.phase === "error" && (
        <span className="ui-form-error" role="alert">
          ✗ {state.error}
        </span>
      )}
    </form>
  );
}

function ApprovalCard({ item, onDecide }) {
  const { card, decision, sending } = item;
  return (
    <div className="ui-asst-card" data-decision={decision ?? "waiting"}>
      <p className="ui-asst-card-title">{card.title}</p>
      {card.rows?.length > 0 && (
        <dl className="ui-asst-card-rows">
          {card.rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {card.before != null && (
        <div className="ui-asst-diff" data-side="before">
          <span>Now</span>
          <p>{card.before}</p>
        </div>
      )}
      {card.after != null && (
        <div className="ui-asst-diff" data-side="after">
          <span>{card.before != null ? "Becomes" : "Text"}</span>
          <p>{card.after}</p>
        </div>
      )}
      {card.cost && <p className="ui-asst-card-cost">{card.cost}</p>}
      {card.note && <p className="ui-asst-card-note">{card.note}</p>}
      {decision ? (
        <p className="ui-asst-card-verdict">
          {decision === "approved" ? "✓ Approved" : decision === "denied" ? "✗ Declined" : "Not answered in time; nothing was done"}
        </p>
      ) : (
        <div className="ui-asst-card-actions">
          <Button variant="primary" busy={sending === "approve"} disabled={!!sending} onClick={() => onDecide(item, "approve")}>
            Approve
          </Button>
          <Button busy={sending === "deny"} disabled={!!sending} onClick={() => onDecide(item, "deny")}>
            Deny
          </Button>
        </div>
      )}
    </div>
  );
}

export default function Assistant() {
  const path = usePathname() ?? "/";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("chat");
  const [thread, setThread] = useState(null); // { id, title } | null = a new thread
  const [items, setItems] = useState([]);
  const [threads, setThreads] = useState([]);
  const [usage, setUsage] = useState(null);
  const [lastTurn, setLastTurn] = useState(null); // {cost, input, steps} of the reply just finished
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const input = useRef(null);
  const scroller = useRef(null);
  const abort = useRef(null);
  const seq = useRef(0);
  const wantFocus = useRef(false);
  const { ctx, label: ctxLabel } = useMemo(() => pageContext(path), [path]);

  const key = () => `k${++seq.current}`;

  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch("/api/assistant/threads");
      if (!res.ok) return;
      const body = await res.json();
      setThreads(body.threads ?? []);
      setUsage(body.usage ?? null);
    } catch {
      /* the list is a convenience */
    }
  }, []);

  const openThread = useCallback(async (id) => {
    try {
      const res = await fetch(`/api/assistant/threads/${id}`);
      if (!res.ok) throw new Error();
      const { thread: t } = await res.json();
      setThread({ id: t.id, title: t.title });
      setItems(fromTimeline(t.timeline));
      setView("chat");
      try {
        localStorage.setItem("asst-thread", String(t.id));
      } catch {
        /* not remembered */
      }
    } catch {
      setThread(null);
      setItems([]);
    }
  }, []);

  const newThread = useCallback(() => {
    setThread(null);
    setItems([]);
    setView("chat");
    try {
      localStorage.removeItem("asst-thread");
    } catch {
      /* ignore */
    }
    requestAnimationFrame(() => input.current?.focus());
  }, []);

  const show = useCallback((next) => {
    setOpen(next);
    if (next) document.documentElement.dataset.asst = "open";
    else delete document.documentElement.dataset.asst;
    try {
      localStorage.setItem("asst-open", next ? "1" : "0");
    } catch {
      /* ignore */
    }
    wantFocus.current = next;
  }, []);

  // Focus the box once the drawer has actually rendered open (it is inert
  // while closed, so focusing earlier does nothing). Only after the user opened
  // it: a page load with the drawer already open leaves the keys to the page.
  useEffect(() => {
    if (open && wantFocus.current) {
      wantFocus.current = false;
      input.current?.focus();
    }
  }, [open]);

  // restore the last state once
  useEffect(() => {
    let wasOpen = false;
    let last = null;
    try {
      wasOpen = localStorage.getItem("asst-open") === "1";
      last = localStorage.getItem("asst-thread");
    } catch {
      /* fresh state */
    }
    if (wasOpen) {
      setOpen(true);
      document.documentElement.dataset.asst = "open";
    }
    if (last) openThread(last);
    loadThreads();
  }, [openThread, loadThreads]);

  const send = useCallback(
    async (text, { fresh = false } = {}) => {
      const message = String(text ?? "").trim();
      if (!message || abort.current) return;
      const base = fresh ? [] : null;
      const threadId = fresh ? null : thread?.id ?? null;
      if (fresh) setThread(null);
      setItems((prev) => [...(base ?? prev), { kind: "user", key: key(), text: message }]);
      setDraft("");
      setView("chat");
      setBusy(true);
      const controller = new AbortController();
      abort.current = controller;
      let changed = false;

      const apply = (ev) => {
        if (ev.t === "thread") {
          setThread({ id: ev.id, title: ev.title });
          try {
            localStorage.setItem("asst-thread", String(ev.id));
          } catch {
            /* ignore */
          }
        } else if (ev.t === "delta") {
          setItems((prev) => {
            const last = prev[prev.length - 1];
            if (last?.kind === "assistant" && last.streaming) {
              return [...prev.slice(0, -1), { ...last, text: last.text + ev.text }];
            }
            return [...prev, { kind: "assistant", key: key(), text: ev.text, streaming: true }];
          });
        } else if (ev.t === "text_end") {
          setItems((prev) => prev.map((x) => (x.streaming ? { ...x, streaming: false, messageId: ev.messageId ?? null } : x)));
        } else if (ev.t === "tool") {
          setItems((prev) => [
            ...prev.map((x) => (x.streaming ? { ...x, streaming: false } : x)),
            { kind: "tool", key: key(), id: ev.id, status: "running", summary: ev.label },
          ]);
        } else if (ev.t === "tool_end") {
          changed = true;
          setItems((prev) => prev.map((x) => (x.kind === "tool" && x.id === ev.id ? { ...x, status: ev.status, summary: ev.summary, href: ev.href } : x)));
        } else if (ev.t === "approval") {
          setItems((prev) => [...prev, { kind: "approval", key: key(), id: ev.id, card: ev.card }]);
        } else if (ev.t === "approval_end") {
          setItems((prev) => prev.map((x) => (x.kind === "approval" && x.id === ev.id ? { ...x, decision: ev.decision, sending: null } : x)));
        } else if (ev.t === "error") {
          setItems((prev) => [...prev, { kind: "error", key: key(), text: ev.message, quota: ev.code === "quota-exceeded" }]);
        } else if (ev.t === "done") {
          if (ev.usage) setUsage(ev.usage);
          setLastTurn(ev.turn ?? null);
        }
      };

      try {
        const res = await fetch("/api/assistant/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, message, context: ctx }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line.trim()) {
              try {
                apply(JSON.parse(line));
              } catch {
                /* a torn line: skip it */
              }
            }
          }
        }
      } catch (e) {
        const stopped = e?.name === "AbortError";
        setItems((prev) => [
          ...prev.map((x) =>
            x.streaming ? { ...x, streaming: false, interrupted: true } : x.kind === "tool" && x.status === "running" ? { ...x, status: "error", summary: `${x.summary} (interrupted)` } : x
          ),
          { kind: stopped ? "note" : "error", key: key(), text: stopped ? "Stopped." : `Could not reach the assistant: ${e?.message ?? e}` },
        ]);
      } finally {
        abort.current = null;
        setBusy(false);
        setItems((prev) => prev.map((x) => (x.streaming ? { ...x, streaming: false } : x)));
        loadThreads();
        if (changed) {
          router.refresh(); // the page may show what just changed
          window.dispatchEvent(new Event("jh:changed"));
        }
      }
    },
    [thread, ctx, router, loadThreads]
  );

  // sidebar button / `c` key / briefing "ask" buttons
  useEffect(() => {
    const toggle = () => show(!open);
    const ask = (e) => {
      show(true);
      if (e.detail?.prompt) send(e.detail.prompt, { fresh: true });
    };
    const click = (e) => {
      if (e.target.closest?.("[data-assistant-toggle]")) toggle();
    };
    const openOne = (e) => {
      show(true);
      if (e.detail?.id) openThread(e.detail.id);
    };
    window.addEventListener("jh:assistant-toggle", toggle);
    window.addEventListener("jh:assistant-ask", ask);
    window.addEventListener("jh:assistant-thread", openOne);
    document.addEventListener("click", click);
    return () => {
      window.removeEventListener("jh:assistant-toggle", toggle);
      window.removeEventListener("jh:assistant-ask", ask);
      window.removeEventListener("jh:assistant-thread", openOne);
      document.removeEventListener("click", click);
    };
  }, [open, show, send, openThread]);

  // keep the newest content in view
  useEffect(() => {
    const el = scroller.current;
    if (el && view === "chat") el.scrollTop = el.scrollHeight;
  }, [items, view, open]);

  async function decide(item, decision) {
    setItems((prev) => prev.map((x) => (x.key === item.key ? { ...x, sending: decision } : x)));
    try {
      const res = await fetch("/api/assistant/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id, decision }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setItems((prev) => prev.map((x) => (x.key === item.key ? { ...x, sending: null, decision: "expired" } : x)));
        setItems((prev) => [...prev, { kind: "error", key: key(), text: body.error ?? "That request is no longer waiting." }]);
      }
    } catch {
      setItems((prev) => prev.map((x) => (x.key === item.key ? { ...x, sending: null } : x)));
    }
  }

  async function removeThread(id) {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    setConfirmDelete(null);
    await fetch(`/api/assistant/threads/${id}`, { method: "DELETE" }).catch(() => {});
    if (thread?.id === id) newThread();
    loadThreads();
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && e.target.tagName !== "TEXTAREA") {
      e.stopPropagation();
      show(false);
    }
  }

  function onInputKey(e) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(draft);
    }
  }

  const starters = ["What needs me today?", ...Object.entries(STARTERS).flatMap(([k, v]) => (ctx[k] ? v : []))];
  const waiting = items.some((x) => x.kind === "approval" && !x.decision);

  return (
    <aside className="ui-asst" data-open={open ? "" : undefined} aria-label="Assistant" aria-hidden={!open} inert={!open} onKeyDown={onKeyDown}>
      <header className="ui-asst-head">
        <span className="ui-asst-title" title={thread?.title}>
          {view === "threads" ? "Threads" : view === "feedback" ? "Feedback" : thread?.title ?? "New thread"}
        </span>
        <button type="button" className="ui-tab" onClick={newThread} disabled={busy} title="Start a new thread">
          New
        </button>
        <button
          type="button"
          className="ui-tab"
          aria-selected={view === "threads"}
          onClick={() => {
            setView(view === "threads" ? "chat" : "threads");
            setConfirmDelete(null);
            loadThreads();
          }}
          title="Earlier threads"
        >
          Threads{threads.length ? ` ${threads.length}` : ""}
        </button>
        <button
          type="button"
          className="ui-tab"
          aria-selected={view === "feedback"}
          onClick={() => setView(view === "feedback" ? "chat" : "feedback")}
          title="Tell us what is broken, slow or missing in this app"
        >
          Feedback
        </button>
        <button type="button" className="ui-tab" onClick={() => show(false)} title="Close (c)" aria-label="Close the assistant">
          ✕
        </button>
      </header>

      {view === "feedback" ? (
        <div className="ui-asst-body">
          <FeedbackForm page={path} threadId={thread?.id} onDone={() => setView("chat")} />
        </div>
      ) : view === "threads" ? (
        <div className="ui-asst-body" ref={scroller}>
          {threads.length === 0 ? (
            <p className="ui-asst-empty">No threads yet. Each topic gets its own thread; they are kept here.</p>
          ) : (
            <ul className="ui-asst-threads">
              {threads.map((t) => (
                <li key={t.id} data-current={thread?.id === t.id ? "" : undefined}>
                  <button type="button" className="ui-asst-thread" onClick={() => openThread(t.id)} disabled={busy}>
                    <span>{t.title}</span>
                    <small title={relDate(t.updated_at)?.abs}>
                      {relDate(t.updated_at)?.label} · {t.turns} {t.turns === 1 ? "turn" : "turns"}
                    </small>
                  </button>
                  <button
                    type="button"
                    className="ui-tab"
                    onClick={() => removeThread(t.id)}
                    disabled={busy && thread?.id === t.id}
                    title="Delete this thread"
                  >
                    {confirmDelete === t.id ? "Delete?" : "✕"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="ui-asst-body" ref={scroller}>
          {items.length === 0 && (
            <div className="ui-asst-empty">
              <p>Ask what needs doing, or hand over the legwork. It reads the app's data, drafts, and asks before anything that matters. It never sends or submits.</p>
              <div className="ui-asst-starters">
                {starters.map((s) => (
                  <button key={s} type="button" className="ui-btn" onClick={() => send(s)} disabled={busy}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {items.map((x) => {
            if (x.kind === "user") {
              return (
                <p key={x.key} className="ui-asst-user">
                  {x.text}
                </p>
              );
            }
            if (x.kind === "assistant") {
              return <Reply key={x.key} item={x} threadId={thread?.id} page={path} onNavigate={(href) => router.push(href)} />;
            }
            if (x.kind === "tool") {
              return (
                <p key={x.key} className="ui-asst-tool" data-status={x.status}>
                  <span className="ui-asst-tool-mark" aria-hidden="true">
                    {x.status === "running" ? <span className="ui-spin" /> : x.status === "done" ? "✓" : x.status === "denied" ? "–" : "✗"}
                  </span>
                  {x.href && x.status === "done" ? (
                    <a
                      href={x.href}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) return;
                        e.preventDefault();
                        router.push(x.href);
                      }}
                    >
                      {x.summary}
                    </a>
                  ) : (
                    <span>{x.summary}</span>
                  )}
                </p>
              );
            }
            if (x.kind === "approval") return <ApprovalCard key={x.key} item={x} onDecide={decide} />;
            return (
              <p key={x.key} className={x.kind === "error" ? "ui-asst-error" : "ui-asst-note"} role={x.kind === "error" ? "alert" : undefined}>
                {x.text}
              </p>
            );
          })}
          {busy && !waiting && !items[items.length - 1]?.streaming && items[items.length - 1]?.kind !== "tool" && (
            <p className="ui-asst-note">
              <span className="ui-spin" aria-hidden="true" /> thinking
            </p>
          )}
        </div>
      )}

      <form
        className="ui-asst-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        {ctxLabel && (
          <span className="ui-asst-ctx" title="The assistant is told which page you are on">
            on this page: {ctxLabel}
          </span>
        )}
        <textarea
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onInputKey}
          rows={2}
          placeholder={waiting ? "Answer the card above first" : "Ask, or say what to do. Enter sends."}
          aria-label="Message the assistant"
        />
        <div className="ui-asst-compose-row">
          <span className="ui-asst-usage" title={usage ? `Model ${usage.model}. The cost is Claude Code's estimate, not a bill.` : undefined}>
            {lastTurn ? `Last reply est. $${lastTurn.cost.toFixed(2)}${lastTurn.steps ? ` (${lastTurn.steps} steps)` : ""} · ` : ""}
            {usage ? `${usage.used} of ${usage.cap} turns today · est. $${usage.cost.toFixed(2)}` : ""}
          </span>
          {busy ? (
            <Button onClick={() => abort.current?.abort()}>Stop</Button>
          ) : (
            <Button type="submit" variant="primary" disabled={!draft.trim()}>
              Send
            </Button>
          )}
        </div>
      </form>
    </aside>
  );
}
