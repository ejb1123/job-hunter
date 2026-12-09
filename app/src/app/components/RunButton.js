"use client";
// One-click action button with feedback the whole way: disabled + spinner
// while the run executes, then an inline success/failure verdict with a log
// link — no need to open /runs to know how it went. Headless (AI) actions
// keep a confirm dialog whose text states the quota cost (the page passes it
// in via `confirm`, computed server-side from the usage ledger).
// On success the router refreshes so server-rendered data (scores, statuses)
// updates in place.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Button from "./ui/Button";

const POLL_MS = 2000;
const GIVE_UP_MS = 25 * 60 * 1000; // headless runs are killed at 20 min

export default function RunButton({ action, arg, label, title, confirm, variant, hotkey, compact }) {
  const [state, setState] = useState({ phase: "idle" });
  const router = useRouter();
  const startedRef = useRef(0);

  async function go() {
    if (confirm && !window.confirm(confirm)) return;
    setState({ phase: "starting" });
    try {
      const res = await fetch(
        `/api/actions/${action}${arg ? `/${encodeURIComponent(arg)}` : ""}`,
        { method: "POST" }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      startedRef.current = Date.now();
      setState({ phase: "running", id: body.id });
    } catch (e) {
      setState({ phase: "error", error: String(e.message ?? e) });
    }
  }

  useEffect(() => {
    if (state.phase !== "running") return undefined;
    let stop = false;
    let timer;
    async function poll() {
      try {
        const res = await fetch(`/api/runs/${state.id}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { run } = await res.json();
        if (stop) return;
        if (run.status === "running") {
          if (Date.now() - startedRef.current > GIVE_UP_MS) {
            setState({ phase: "slow", id: state.id });
            return;
          }
          timer = setTimeout(poll, POLL_MS);
          return;
        }
        if (run.status === "done") {
          setState({ phase: "done", id: state.id });
          window.dispatchEvent(new Event("jh:changed")); // sidebar counts
          router.refresh(); // pull fresh scores/statuses into the page
        } else {
          setState({ phase: "failed", id: state.id, status: run.status });
        }
      } catch {
        if (!stop) timer = setTimeout(poll, POLL_MS * 2);
      }
    }
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [state.phase, state.id, router]);

  if (state.phase === "done") {
    return (
      <span className="ui-verdict" data-ok="true">
        ✓ {compact ? "" : `${label} done `}
        <Link href={`/runs/${state.id}`}>
          log
        </Link>
      </span>
    );
  }
  if (state.phase === "failed") {
    return (
      <span className="ui-verdict" data-ok="false">
        ✗ {label} failed{" "}
        <Link href={`/runs/${state.id}`}>see the log</Link>
      </span>
    );
  }
  if (state.phase === "slow") {
    return (
      <span className="muted">
        {label} is still running:{" "}
        <Link href={`/runs/${state.id}`}>watch the log</Link>
      </span>
    );
  }

  const busy = state.phase === "starting" || state.phase === "running";
  return (
    <>
      <Button onClick={go} busy={busy} title={title} variant={variant} hotkey={hotkey}>
        {state.phase === "starting" ? "starting…" : state.phase === "running" ? "running…" : label}
      </Button>
      {state.phase === "error" && <span className="ui-verdict" data-ok="false"> {state.error}</span>}
    </>
  );
}
