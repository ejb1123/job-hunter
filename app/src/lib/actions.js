// Server-side plumbing for the action API: same-origin guard and starting
// runs (via scripts/run so web-triggered and hand-run actions share one
// registry — the `runs` table). Localhost-only by construction: the start
// script binds --hostname 127.0.0.1 (app/package.json), and requireLocal()
// rejects anything that doesn't look like a same-origin loopback request
// (DNS-rebinding / CSRF hygiene).
import path from "node:path";
import { spawnSync } from "node:child_process";
import { repoRoot, getSettings, usageToday, ID_RE } from "./db/index.mjs";

// Today's headless-AI usage against the daily cap, so buttons that spend a
// run can say the cost up front ("uses 1 of today's 16 AI runs, 3 used").
// Same ledger and cap the enforcement code reads (claude_usage, settings).
export async function aiQuota() {
  const [settings, used] = await Promise.all([getSettings(), usageToday()]);
  return { used, cap: settings.llm.max_claude_runs_per_day };
}

/** One sentence stating what a headless click costs, for confirm dialogs. */
export async function aiCostNote(runs = 1) {
  const { used, cap } = await aiQuota();
  const tally = cap != null ? `${used} of today's ${cap} used so far` : `${used} used today`;
  return `This uses ${runs} AI run${runs === 1 ? "" : "s"} (${tally}).`;
}

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** null when host/origin/referer describe a local same-origin request, else the reason. */
export function localViolation(get) {
  const host = get("host") ?? "";
  if (!LOOPBACK.test(host)) return "this app is localhost-only";
  const origin = get("origin");
  if (origin && origin !== "null" && !LOOPBACK_ORIGIN.test(origin)) return "cross-origin requests are rejected";
  const referer = get("referer");
  if (!origin && referer) {
    let ok = false;
    try {
      ok = LOOPBACK_ORIGIN.test(new URL(referer).origin);
    } catch {
      /* unparseable referer: reject */
    }
    if (!ok) return "cross-origin requests are rejected";
  }
  return null;
}

/** Returns null when the request is a local same-origin one, else a Response. */
export function requireLocal(req) {
  const why = localViolation((h) => req.headers.get(h));
  return why ? Response.json({ error: why }, { status: 403 }) : null;
}

// Actions the web UI may start, and how many path segments each takes.
// Deterministic ones spawn existing scripts; adjudicate / draft-resume /
// cover-letter / audit go through scripts/headless (judgment — each costs a
// claude run, capped per day in code); autopilot is the full scheduled sweep.
export const WEB_ACTIONS = {
  scrape: 0,
  score: 1, // uid; scripts/run recomputes when a worksheet exists
  promote: 1, // uid
  adjudicate: 1, // uid (headless)
  tailor: 1, // slug
  render: 1, // slug — resume PDF
  "render-letter": 1, // slug — cover-letter PDF
  "render-variant": 1, // resume variant id, or "all"
  "draft-resume": 1, // slug (headless)
  "cover-letter": 1, // slug (headless)
  audit: 1, // slug (headless)
  autopilot: 0, // scrape + score + auto-tailor (headless)
  ats: 1, // application slug or posting uid — the deterministic ATS report (no AI)
  mail: 0, // one pass over new Gmail messages (scripts/mail-sync; read-only at Gmail)
};

export function startRun(action, arg) {
  const arity = WEB_ACTIONS[action];
  if (arity === undefined) return { error: `unknown action "${action}"`, status: 404 };
  if (arity === 1 && !(arg && ID_RE.test(arg) && !arg.includes(".."))) return { error: "missing or invalid id", status: 400 };
  if (arity === 0 && arg) return { error: `${action} takes no id`, status: 400 };

  const root = repoRoot();
  const res = spawnSync(
    process.execPath,
    [path.join(root, "scripts", "run"), action, ...(arg ? [arg] : [])],
    { cwd: root, encoding: "utf8", timeout: 20000 }
  );
  const id = (res.stdout ?? "").trim().split("\n").pop();
  if (res.status !== 0 || !id) {
    return {
      error: `could not start run: ${(res.stderr ?? "").trim() || `exit ${res.status}`}`,
      status: 500,
    };
  }
  return { id };
}
