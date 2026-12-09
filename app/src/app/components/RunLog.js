"use client";
// Live view of one run: polls GET /api/runs/<id> every 2s while running and
// keeps the log scrolled to its newest line until you scroll up.
import { useEffect, useRef, useState } from "react";
import { actionLabel, relDate } from "../../lib/format";
import StatusBadge from "./ui/StatusBadge";

const STATUS_LABEL = { running: "running", done: "done", failed: "failed", stale: "interrupted" };

export default function RunLog({ id }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const pre = useRef(null);
  const follow = useRef(true);

  useEffect(() => {
    let timer;
    let stop = false;
    async function tick() {
      try {
        const res = await fetch(`/api/runs/${id}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        if (stop) return;
        setData(body);
        setErr(null);
        if (body.run?.status === "running") timer = setTimeout(tick, 2000);
      } catch (e) {
        if (!stop) {
          setErr(String(e.message ?? e));
          timer = setTimeout(tick, 5000);
        }
      }
    }
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);

  useEffect(() => {
    const el = pre.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [data]);

  if (!data) return <p className="muted">{err ? `Could not load the run: ${err}` : "Loading…"}</p>;
  const { run, log } = data;
  const when = (iso) => (
    <time dateTime={iso} title={iso}>
      {relDate(iso)?.label ?? iso}
    </time>
  );
  return (
    <>
      <div className="ui-runline">
        <StatusBadge tone={run.status}>{STATUS_LABEL[run.status] ?? run.status}</StatusBadge>
        <span>{actionLabel(run.action)}</span>
        {run.arg ? <code>{run.arg}</code> : null}
        {run.exitCode != null ? <span>exit {run.exitCode}</span> : null}
        <span>started {when(run.startedAt)}</span>
        {run.endedAt ? <span>ended {when(run.endedAt)}</span> : null}
        {run.status === "running" ? <span>refreshing every 2s</span> : null}
        {err ? <span className="ui-verdict" data-ok="false">{err}</span> : null}
      </div>
      <pre
        ref={pre}
        className="ui-pre"
        data-log=""
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {log || "(no output yet)"}
      </pre>
    </>
  );
}
