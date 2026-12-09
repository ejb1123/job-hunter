"use client";
// The Today page's briefing: a short prioritized list the assistant wrote
// from the attention data. It is generated only when the user presses Brief me
// (one assistant turn) or by the autopilot at the end of its sweep, and is
// stored for the day; this component only shows the stored copy.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";
import Section from "./ui/Section";
import { relDate } from "../../lib/format";

export function BriefButton({ has, used, cap }) {
  const [state, setState] = useState({ phase: "idle" });
  const router = useRouter();
  async function go() {
    setState({ phase: "busy" });
    try {
      const res = await fetch("/api/assistant/briefing", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setState({ phase: "idle" });
      router.refresh();
    } catch (e) {
      setState({ phase: "error", error: String(e.message ?? e) });
    }
  }
  return (
    <>
      {state.phase === "error" && (
        <span className="ui-verdict" data-ok="false" role="alert">
          {state.error}
        </span>
      )}
      <Button
        variant="primary"
        onClick={go}
        busy={state.phase === "busy"}
        title={`Have the assistant write today's prioritized list. Uses 1 assistant turn (${used} of ${cap} used today).`}
      >
        {state.phase === "busy" ? "Writing the briefing…" : has ? "Brief me again" : "Brief me"}
      </Button>
    </>
  );
}

export default function Briefing({ briefing }) {
  const when = relDate(briefing.generated_at);
  const ask = (prompt) => window.dispatchEvent(new CustomEvent("jh:assistant-ask", { detail: { prompt } }));
  return (
    <Section
      id="briefing"
      title="Briefing"
      count={briefing.items.length}
      hot
      show
      note={
        <span title={when?.abs}>
          written {new Date(briefing.generated_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
          {briefing.source === "autopilot" ? " by the autopilot" : ""}; the lists below are live
        </span>
      }
    >
      {briefing.stale_count > 0 && (
        <p className="ui-brief-stale" role="status">
          Out of date: {briefing.stale_count === briefing.items.length ? "every item has" : `${briefing.stale_count} of ${briefing.items.length} items have`} changed since it was written.
          Use Brief me again to rebuild it.
        </p>
      )}
      <p className="ui-brief-headline">{briefing.headline}</p>
      {briefing.items.length > 0 && (
        <ol className="ui-rows ui-brief">
          {briefing.items.map((it, i) => (
            <li key={i} data-row data-stale={it.stale ? "true" : undefined}>
              <span className="ui-row-lead ui-cell-mono muted">{i + 1}</span>
              <span className="ui-row-main">
                <Link href={it.href} data-primary>
                  {it.title}
                </Link>{" "}
                <span className="ui-row-sub">{it.stale ? `Out of date: ${it.stale}.` : it.why}</span>
              </span>
              {it.ask && !it.stale && (
                <span className="ui-row-aside">
                  <Button variant="quiet" hotkey="a" onClick={() => ask(it.ask)} title={`Hand this to the assistant: ${it.ask}`}>
                    Have it done
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
