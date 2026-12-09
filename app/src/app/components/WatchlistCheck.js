"use client";
// "Checked" button for a Tier-1 watchlist row: one click writes
// last_checked=today on the watchlist row via /api/watchlist/check, then
// refreshes the server-rendered page so the row's relative date and due
// ordering update in place — same feedback pattern as RunButton, minus the
// run polling (this write is synchronous).
import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";

export default function WatchlistCheck({ company }) {
  const [state, setState] = useState({ phase: "idle" });
  const router = useRouter();

  async function go() {
    setState({ phase: "saving" });
    try {
      const res = await fetch("/api/watchlist/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setState({ phase: "done" });
      router.refresh(); // re-sorts the list and re-renders the date
    } catch (e) {
      setState({ phase: "error", error: String(e.message ?? e) });
    }
  }

  if (state.phase === "done") {
    return <span className="ui-verdict" data-ok="true">✓ checked today</span>;
  }
  return (
    <>
      <Button onClick={go} busy={state.phase === "saving"} title={`Record that you checked ${company}'s careers page today`}>
        {state.phase === "saving" ? "saving…" : "Checked"}
      </Button>
      {state.phase === "error" && <span className="ui-verdict" data-ok="false"> {state.error}</span>}
    </>
  );
}
