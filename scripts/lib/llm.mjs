// Model-backend interface for headless judgment runs (adjudicate / draft /
// cover letter / grounding audit). One entry point — runJudgment() — behind
// which backends are swappable via the `llm_backend` setting (Settings → Automation):
//
//   claude-headless  spawns `claude -p` under the user's own account on this Mac
//                    (scripts/lib/claude-headless.mjs). Judgment tier.
//   ollama           stub for a future local Gemma extraction tier
//                    (scripts/lib/ollama.mjs) — refuses cleanly until built.
//
// Privacy: both backends run on this machine under the user's
// own credentials; no third-party API ever receives resume content.
//
// Prompt templates live in scripts/prompts/*.txt (plain text, git-versioned,
// {{VAR}} placeholders). The shared no-ai-slop distillation is
// scripts/prompts/no-ai-slop-distilled.txt — the claude backend gets it
// inline PLUS the skill invocation; a local model would embed only the
// distilled text (local models cannot load skills).
import fs from "node:fs";
import path from "node:path";
import { ROOT, getSettings } from "./common.mjs";
import * as claudeHeadless from "./claude-headless.mjs";
import * as ollama from "./ollama.mjs";

const PROMPTS_DIR = path.join(ROOT, "scripts", "prompts");

/** { llm, autopilot, schedule } from the settings row (Settings → Automation). */
export const loadAutopilotConfig = () => getSettings();

const BACKENDS = {
  "claude-headless": claudeHeadless,
  ollama,
};

export function slopRules() {
  return fs.readFileSync(path.join(PROMPTS_DIR, "no-ai-slop-distilled.txt"), "utf8").trim();
}

/** Render scripts/prompts/<name>.txt with {{VAR}} substitution. Throws on
 *  placeholders left unfilled — a silent hole in a judgment prompt is a bug. */
export function renderTemplate(name, vars) {
  const p = path.join(PROMPTS_DIR, `${name}.txt`);
  let text = fs.readFileSync(p, "utf8");
  for (const [k, v] of Object.entries(vars)) {
    text = text.split(`{{${k}}}`).join(String(v ?? ""));
  }
  const leftover = text.match(/\{\{[A-Z_]+\}\}/);
  if (leftover) throw new Error(`prompt template ${name}: unfilled placeholder ${leftover[0]}`);
  return text;
}

/**
 * Run one headless judgment step.
 * @param {object} opts
 *   prompt        full prompt text (build with renderTemplate)
 *   allowedTools  permission-rule strings, e.g. ["Read", "Edit(data/scores/x.yaml)"]
 *   label         short name for logs / the usage ledger
 *   onOutput      optional (chunk) => void, streamed as it arrives
 * @returns {Promise<{ok, exitCode, resultText, costUsd, sessionId, raw}>}
 * Throws { code: "backend-unavailable" | "quota-exceeded", message } when the
 * run cannot start — callers surface that verbatim instead of faking output.
 */
export async function runJudgment(opts) {
  const cfg = await loadAutopilotConfig();
  const backend = BACKENDS[cfg.llm.backend];
  if (!backend) {
    const err = new Error(
      `unknown LLM backend "${cfg.llm.backend}" in settings — known: ${Object.keys(BACKENDS).join(", ")}`
    );
    err.code = "backend-unavailable";
    throw err;
  }
  return backend.run({
    timeoutMs: cfg.llm.run_timeout_minutes * 60_000,
    maxRunsPerDay: cfg.llm.max_claude_runs_per_day,
    ...opts,
  });
}
