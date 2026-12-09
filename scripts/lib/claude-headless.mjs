// Claude headless backend: spawns `claude -p` (print mode) under the user's
// existing account on this Mac. Flags verified against `claude --help`
// (2.1.221, 2026-08-11):
//
//   -p --output-format json     single JSON result on stdout
//   --permission-mode dontAsk   never prompt; anything not explicitly
//                               allowed is auto-DENIED (a headless run must
//                               never hang on a permission prompt, and an
//                               explicit allowlist beats acceptEdits — the
//                               run can edit only the files its task names)
//   --allowedTools <rules>      per-task allowlist, repo-relative Edit/Write
//                               rules scoped to the exact target files
//   --disallowedTools <rules>   belt-and-braces denials that win over any
//                               allow rule: git, the experience bank, web
//   (no --model flag: the account's default model)
//
// Guardrails enforced HERE, in code, not in prompts:
//   - per-day run cap (claude_usage table) — quota burn is bounded even if a
//     caller loops.
//   - Bash/WebFetch/WebSearch denied, so no git and no exfiltration
// regardless of what a prompt or a poisoned posting
//     says.
//   - the experience bank lives in Postgres and a headless run has no Bash
//     and no database access, so it CANNOT write a "fact": it only ever sees
//     a read-only markdown export (also deny-listed for Edit/Write via
//     `denyTools`). Questions for the user go through the task's questions file,
//     which scripts/headless files under FACTS-NEEDED as UNCONFIRMED.
//   - hard timeout (config llm.run_timeout_minutes), SIGKILL on expiry.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ROOT, takeClaudeRun, usageToday as usageTodayDb } from "./common.mjs";

const DENY_ALWAYS = ["Bash", "WebFetch", "WebSearch"];

/** Headless runs used today (local day), from the claude_usage ledger. */
export const usageToday = () => usageTodayDb();

function claudeAvailable() {
  const dirs = (process.env.PATH ?? "").split(":");
  return dirs.some((d) => {
    try {
      fs.accessSync(path.join(d, "claude"), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export async function run({
  prompt,
  allowedTools = ["Read", "Grep", "Glob"],
  label,
  timeoutMs = 20 * 60_000,
  maxRunsPerDay = 16,
  denyTools = [],
  onOutput = () => {},
}) {
  if (!prompt?.trim()) throw new Error("claude-headless: empty prompt");
  if (!claudeAvailable()) {
    const err = new Error(
      "claude CLI not found on PATH — the headless backend is unavailable. " +
        "Install Claude Code (or fix PATH for launchd: scripts/install-autopilot bakes one in)."
    );
    err.code = "backend-unavailable";
    throw err;
  }
  const slot = await takeClaudeRun(maxRunsPerDay, label); // throws quota-exceeded
  const denied = [...DENY_ALWAYS, ...denyTools];

  const args = [
    "-p",
    "--output-format", "json",
    "--permission-mode", "dontAsk",
    "--allowedTools", allowedTools.join(","),
    "--disallowedTools", denied.join(","),
  ];

  onOutput(`[claude-headless] run ${slot} today · label: ${label ?? "unlabeled"}\n`);
  onOutput(`[claude-headless] allowed: ${allowedTools.join(", ")}\n`);
  onOutput(`[claude-headless] denied: ${denied.join(", ")}\n\n`);

  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    child.stdin.write(prompt);
    child.stdin.end();

    let out = "";
    let errOut = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (b) => {
      out += b.toString();
    });
    child.stderr.on("data", (b) => {
      errOut += b.toString();
      onOutput(b.toString());
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      const err = new Error(`claude CLI failed to spawn: ${e.message}`);
      err.code = "backend-unavailable";
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (killed) {
        return reject(
          Object.assign(new Error(`claude run killed after ${Math.round(timeoutMs / 60000)}min timeout`), {
            code: "timeout",
          })
        );
      }
      let parsed = null;
      try {
        parsed = JSON.parse(out);
      } catch {
        /* non-JSON output (e.g. auth error printed as text) — keep raw */
      }
      const resultText = parsed?.result ?? out.trim();
      onOutput(`\n[claude-headless] exit ${code}` + (parsed?.total_cost_usd != null ? ` · cost $${parsed.total_cost_usd.toFixed(4)}` : "") + `\n`);
      onOutput(`[claude-headless] result:\n${resultText}\n`);
      if (code !== 0 && !resultText) {
        return reject(
          Object.assign(new Error(`claude -p exited ${code}: ${errOut.slice(0, 2000) || "(no stderr)"}`), {
            code: "backend-unavailable",
          })
        );
      }
      resolve({
        ok: code === 0 && parsed?.is_error !== true,
        exitCode: code,
        resultText,
        costUsd: parsed?.total_cost_usd ?? null,
        sessionId: parsed?.session_id ?? null,
        raw: parsed,
      });
    });
  });
}
