// One assistant turn: the user's message in, a stream of events out, everything
// persisted as it happens. Runs the Claude Agent SDK in this process, on
// the user's own Claude Code login (no API key).
//
// What the options below guarantee, in code rather than in the prompt:
//   tools: []              no built-in tools at all: no Bash, no file
//                          Read/Write/Edit, no WebFetch/WebSearch, no subagents
//   mcpServers + strict    only our in-process server; the user's own MCP servers
//                          and claude.ai connectors (mail, calendar) are not
//                          loaded
//   settingSources: []     none of the user's Claude Code settings, hooks, plugins,
//                          skills or CLAUDE.md files apply to the assistant
//   canUseTool             every tool call is decided here, in our code: read
//                          and low-risk write tools pass, the approve tier
//                          waits for the user's click on a card, and anything that
//                          is not one of our tools is denied. No allowedTools
//                          list, so no call skips this callback.
//   always_ask             the approve tier is also marked on the server
//                          config, so no allow rule could ever pre-approve it
// The init message is checked against that: a session that reports any tool
// other than ours is stopped before it can act.
import fs from "node:fs";
import path from "node:path";
import { query, tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import * as db from "../db/index.mjs";
import { buildSystemPrompt } from "./prompt.mjs";
import { TOOLS, SERVER, APPROVE_TOOLS, toolFor, toolId } from "./tools.mjs";

const APPROVAL_TIMEOUT_MS = 15 * 60_000;
const MAX_TURNS = 40;

// Approvals waiting on the user's click, shared by the chat route (which creates
// them) and the approve route (which settles them). On globalThis because
// Next can instantiate a module once per route bundle.
const PENDING = (globalThis[Symbol.for("jobhunter.assistant.pending")] ??= new Map());

export function settleApproval(id, decision) {
  const p = PENDING.get(id);
  if (!p) return false;
  p.resolve(decision === "approve" ? "approved" : "denied");
  return true;
}

/** Sessions live under a directory of their own, not among the user's project sessions. */
export function assistantCwd() {
  const dir = path.join(db.repoRoot(), "runs", "assistant");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function describeContext(context) {
  if (!context || typeof context !== "object") return "";
  const parts = [];
  if (context.path) parts.push(`page ${context.path}`);
  if (context.posting_uid) parts.push(`posting uid ${context.posting_uid}`);
  if (context.application_slug) parts.push(`application slug ${context.application_slug}`);
  if (context.contact_id) parts.push(`contact id ${context.contact_id}`);
  if (context.outreach_id) parts.push(`outreach thread id ${context.outreach_id}`);
  if (context.variant_id) parts.push(`resume variant id ${context.variant_id}`);
  return parts.length ? `<page_context>The user is looking at: ${parts.join("; ")}</page_context>\n\n` : "";
}

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
/** Keep only well-formed fields of what the browser says the page is. */
export function cleanContext(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  if (typeof input.path === "string" && /^\/[\w\-./#]{0,200}$/.test(input.path)) out.path = input.path;
  for (const k of ["posting_uid", "application_slug", "contact_id", "outreach_id", "variant_id"]) {
    if (typeof input[k] === "string" && ID_RE.test(input[k])) out[k] = input[k];
  }
  return out;
}

const text = (s) => ({ content: [{ type: "text", text: s }] });

// Hard cap on what one tool call hands the model: a result is
// re-sent on every later step of the reply, so one oversized read multiplies.
const MAX_TOOL_RESULT_CHARS = 24_000;
function capResult(s, name) {
  if (s.length <= MAX_TOOL_RESULT_CHARS) return s;
  console.error(`[assistant] ${name} result capped: ${s.length} chars`);
  return `${s.slice(0, MAX_TOOL_RESULT_CHARS)}\n\n[TRUNCATED: this result was ${s.length} characters and was cut at ${MAX_TOOL_RESULT_CHARS}. The part above is incomplete; call ${name} again with a narrower filter instead of guessing at what was cut.]`;
}

function buildServer(turn) {
  const defs = TOOLS.map((t) =>
    tool(
      t.name,
      t.description,
      t.schema,
      async (args) => {
        try {
          const out = await t.run(args, { threadId: turn.threadId, context: turn.context });
          turn.finished.push({ name: t.name, key: JSON.stringify(args), ok: true, summary: out.summary, href: out.href });
          return text(capResult(typeof out.data === "string" ? out.data : JSON.stringify(out.data), t.name));
        } catch (e) {
          const known = e instanceof db.ValidationError;
          if (!known) console.error(`[assistant] tool ${t.name} failed:`, e);
          const msg = known ? e.message : `The tool failed: ${e?.message ?? e}`;
          turn.finished.push({ name: t.name, key: JSON.stringify(args), ok: false, summary: `${t.label} failed: ${msg}` });
          return { ...text(msg), isError: true };
        }
      },
      { annotations: { readOnlyHint: t.tier === "read", destructiveHint: t.tier === "approve", openWorldHint: false } }
    )
  );
  const server = createSdkMcpServer({ name: SERVER, version: "1.0.0", tools: defs, alwaysLoad: true });
  return { ...server, tools: APPROVE_TOOLS.map((name) => ({ name, permission_policy: "always_ask" })) };
}

/**
 * Run one turn. `emit(event)` receives the stream the panel renders:
 *   {t:"thread", id, title} {t:"delta", text} {t:"text_end", messageId}
 *   {t:"tool", id, tool, label} {t:"tool_end", id, status, summary, href}
 *   {t:"approval", id, toolUseId, card} {t:"approval_end", id, decision}
 *   {t:"done", status, usage} {t:"error", message, code}
 * `signal` aborts the turn (the browser went away or the user pressed Stop).
 */
export async function runTurn({ threadId, message, context, emit, signal }) {
  const body = db.validate.text(message, "Message", { max: 20_000, required: true }).trim();
  if (!body) throw new db.ValidationError("Type a message first");
  const ctx = cleanContext(context);
  const [settings, tracks, assistant, profile] = await Promise.all([db.getSettings(), db.listTracks(), db.getAssistantSettings(), db.getProfile()]);

  let thread = threadId ? await db.getAssistantThread(threadId) : null;
  if (threadId && !thread) throw new db.ValidationError("That thread no longer exists");
  // Quota before anything is written: a refused turn leaves no trace.
  const usageRow = await db.takeAssistantTurn({ kind: "chat", threadId: thread?.id ?? null, model: assistant.model });
  if (!thread) {
    thread = await db.createAssistantThread({
      title: body.split("\n")[0].slice(0, 70),
      context: ctx,
      model: assistant.model,
    });
  } else {
    await db.settleAssistantToolCalls(thread.id);
  }
  await db.exec("UPDATE assistant_usage SET thread_id = $2 WHERE id = $1", [usageRow, thread.id]);
  emit({ t: "thread", id: thread.id, title: thread.title });
  await db.addAssistantMessage(thread.id, { role: "user", content: body, context: ctx });

  const turn = {
    threadId: thread.id,
    context: ctx,
    finished: [], // tool handler outcomes, matched to tool_use ids as results arrive
    calls: new Map(), // tool_use_id -> { rowId, name, key, tier }
    pendingText: "",
    streamed: new Set(), // API message ids whose text arrived as deltas
    current: null,
    sawText: false,
  };
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  signal?.addEventListener("abort", onAbort);

  const flushText = async (status = "complete") => {
    const t = turn.pendingText.trim();
    turn.pendingText = "";
    if (!t) return null;
    return (await db.addAssistantMessage(thread.id, { role: "assistant", content: t, status })).id;
  };

  const canUseTool = async (name, input, opts) => {
    const def = toolFor(name);
    if (!def || (opts.mcpServer && opts.mcpServer.source !== "sdk")) {
      return { behavior: "deny", message: "That tool is not available in this app." };
    }
    if (def.tier !== "approve") return { behavior: "allow", updatedInput: input };
    const call = turn.calls.get(opts.toolUseID);
    let card;
    try {
      card = await def.describe(input);
    } catch (e) {
      const msg = e instanceof db.ValidationError ? e.message : `Could not prepare that: ${e?.message ?? e}`;
      if (call) call.refused = msg;
      return { behavior: "deny", message: msg };
    }
    const id = `${thread.id}-${opts.toolUseID}`;
    const decision = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("expired"), APPROVAL_TIMEOUT_MS);
      const done = (d) => {
        clearTimeout(timer);
        resolve(d);
      };
      PENDING.set(id, { resolve: done });
      opts.signal?.addEventListener("abort", () => done("expired"));
      abort.signal.addEventListener("abort", () => done("expired"));
      emit({ t: "approval", id, toolUseId: opts.toolUseID, card });
    });
    PENDING.delete(id);
    emit({ t: "approval_end", id, decision });
    if (call) {
      call.approval = decision;
      await db.finishAssistantToolCall(call.rowId, { approval: decision });
    }
    if (decision === "approved") return { behavior: "allow", updatedInput: input };
    return {
      behavior: "deny",
      message:
        decision === "denied"
          ? "The user declined this. Do not retry it; ask what they want instead."
          : "The user did not answer the approval card, so nothing was done. Do not retry; tell them it is waiting on them.",
    };
  };

  const options = {
    model: assistant.model,
    systemPrompt: buildSystemPrompt({
      tracks,
      compFloor: settings.autopilot.comp_floor,
      threshold: settings.autopilot.score_threshold,
      profile,
    }),
    tools: [],
    mcpServers: { [SERVER]: buildServer(turn) },
    strictMcpConfig: true,
    settingSources: [],
    permissionMode: "default",
    canUseTool,
    includePartialMessages: true,
    // Steps per reply and a cost cap per reply, both from Settings
    //. maxBudgetUsd counts only this query() call's spend,
    // not a resumed session's carried-over total.
    maxTurns: assistant.maxSteps ?? MAX_TURNS,
    ...(assistant.turnBudgetUsd > 0 ? { maxBudgetUsd: assistant.turnBudgetUsd } : {}),
    cwd: assistantCwd(),
    abortController: abort,
    stderr: (line) => {
      if (/error|denied|fail/i.test(line)) console.error("[assistant] cli:", line.trim().slice(0, 500));
    },
    ...(thread.session_id ? { resume: thread.session_id } : {}),
  };

  const started = Date.now();
  let result = null;
  let failure = null;

  const consume = async (opts, prompt) => {
    for await (const m of query({ prompt, options: opts })) {
      if (m.type === "system" && m.subtype === "init") {
        if (process.env.JH_ASSISTANT_DEBUG) {
          console.error("[assistant] init:", JSON.stringify({
            version: m.claude_code_version, model: m.model, auth: m.apiKeySource, mode: m.permissionMode, tools: m.tools,
            mcp: m.mcp_servers, plugins: m.plugins, skills: m.skills, agents: m.agents, commands: m.slash_commands?.length,
          }));
        }
        const foreign = (m.tools ?? []).filter((n) => !toolFor(n));
        if (foreign.length) {
          abort.abort();
          throw new Error(`the session exposed tools that are not ours (${foreign.slice(0, 5).join(", ")}); stopped`);
        }
        turn.sessionId = m.session_id;
        await db.setAssistantSession(thread.id, m.session_id, m.model);
      } else if (m.type === "stream_event" && m.parent_tool_use_id == null) {
        const ev = m.event;
        if (ev.type === "message_start") turn.current = ev.message?.id ?? null;
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
          turn.pendingText += ev.delta.text;
          turn.sawText = true;
          if (turn.current) turn.streamed.add(turn.current);
          emit({ t: "delta", text: ev.delta.text });
        } else if (ev.type === "content_block_stop" && turn.pendingText) {
          emit({ t: "text_end", messageId: await flushText() });
        }
      } else if (m.type === "assistant") {
        for (const block of m.message?.content ?? []) {
          if (block.type === "text" && !turn.streamed.has(m.message?.id) && block.text?.trim()) {
            // no partial events arrived for this block: deliver it whole
            emit({ t: "delta", text: block.text });
            turn.pendingText = block.text;
            emit({ t: "text_end", messageId: await flushText() });
          } else if (block.type === "tool_use" && !turn.calls.has(block.id)) {
            if (turn.pendingText) emit({ t: "text_end", messageId: await flushText() });
            const def = toolFor(block.name);
            const short = def?.name ?? block.name;
            const row = await db.addAssistantToolCall(thread.id, { toolUseId: block.id, tool: short, input: block.input });
            turn.calls.set(block.id, { rowId: row.id, name: short, key: JSON.stringify(block.input ?? {}), tier: def?.tier });
            emit({ t: "tool", id: block.id, tool: short, label: def?.label ?? short });
          }
        }
      } else if (m.type === "user" && Array.isArray(m.message?.content)) {
        for (const block of m.message.content) {
          if (block.type !== "tool_result") continue;
          const call = turn.calls.get(block.tool_use_id);
          if (!call || call.done) continue;
          call.done = true;
          // The handler sees the input after schema parsing, so its JSON can
          // differ from the model's; fall back to the oldest outcome of that tool.
          let i = turn.finished.findIndex((f) => f.name === call.name && f.key === call.key);
          if (i < 0) i = turn.finished.findIndex((f) => f.name === call.name);
          const fin = i >= 0 ? turn.finished.splice(i, 1)[0] : null;
          let status = fin ? (fin.ok ? "done" : "error") : block.is_error ? "error" : "done";
          let summary = fin?.summary ?? call.name;
          if (!fin && (call.approval === "denied" || call.approval === "expired")) {
            status = "denied";
            summary = `${call.approval === "denied" ? "Declined" : "Not answered"}: ${toolFor(toolId(call.name))?.label ?? call.name}`;
          } else if (!fin && call.refused) {
            status = "error";
            summary = `Not done: ${call.refused}`;
          } else if (!fin && block.is_error) {
            summary = `Not done: ${call.name}`;
          }
          await db.finishAssistantToolCall(call.rowId, { status, summary, href: fin?.href });
          emit({ t: "tool_end", id: block.tool_use_id, status, summary, href: fin?.href ?? null });
        }
      } else if (m.type === "result") {
        result = m;
      }
    }
  };

  try {
    // The stored session can be gone (Claude Code prunes old transcripts).
    // That shows up before any model output, as a thrown error or as an
    // error result. Start a fresh session then, handing it the conversation
    // so far from our own copy.
    let firstError = null;
    try {
      await consume(options, describeContext(ctx) + body);
    } catch (e) {
      firstError = e;
    }
    const nothingHappened = turn.calls.size === 0 && !turn.sawText && !turn.pendingText;
    const lost = thread.session_id && nothingHappened && !abort.signal.aborted && (firstError || result?.is_error);
    if (lost) {
      const why = firstError?.message ?? result?.errors?.join("; ") ?? result?.subtype;
      console.error(`[assistant] could not resume session ${thread.session_id} (${why}); starting a new one`);
      result = null;
      const { resume: _gone, ...fresh } = options;
      turn.freshSession = true; // its totals start at zero, not at the stored baseline
      const prior = (thread.timeline ?? [])
        .filter((x) => x.kind === "message")
        .slice(-24)
        .map((x) => `${x.role === "user" ? "The user" : "You"}: ${x.content.slice(0, 4000)}`)
        .join("\n\n");
      const recap = prior
        ? `<earlier_conversation>\nThe earlier part of this thread, from the app's own record (tool results are not included; look things up again):\n\n${prior}\n</earlier_conversation>\n\n`
        : "";
      await consume(fresh, recap + describeContext(ctx) + body);
    } else if (firstError) {
      throw firstError;
    }
  } catch (e) {
    failure = e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }

  const aborted = abort.signal.aborted;
  await flushText(aborted || failure ? "interrupted" : "complete").catch(() => {});
  await db.settleAssistantToolCalls(thread.id).catch(() => {});

  // Per-turn accounting. On a resumed session the SDK's
  // total_cost_usd and modelUsage are the SESSION's running totals (sdk.d.ts:
  // "a resumed or forked session continues from the total its transcript
  // saved"), so this turn's spend is the difference from the totals stored
  // after the thread's previous turn. Booking the raw totals is what made one
  // question look like 4.7M tokens / $5.
  const usage = Object.values(result?.modelUsage ?? {});
  const sum = (k) => usage.reduce((n, u) => n + (u[k] ?? 0), 0);
  const totals = usage.length || result?.total_cost_usd != null
    ? {
        session_id: turn.sessionId ?? null,
        cost: result?.total_cost_usd ?? 0,
        input: sum("inputTokens") + sum("cacheReadInputTokens") + sum("cacheCreationInputTokens"),
        cache_read: sum("cacheReadInputTokens"),
        output: sum("outputTokens"),
      }
    : null;
  const prev = thread.session_totals;
  const sameSession = !turn.freshSession && prev && totals && prev.session_id && prev.session_id === totals.session_id;
  const base = sameSession ? prev : { cost: 0, input: 0, cache_read: 0, output: 0 };
  // A total below the baseline means the session's counter restarted (a
  // /clear or a transcript without saved totals): this turn is all of it.
  const restarted = totals && (totals.cost < (base.cost ?? 0) || totals.input < (base.input ?? 0));
  const d = (k) => (totals ? totals[k] - (restarted ? 0 : base[k] ?? 0) : null);
  // A baseline written before cache reads were tracked (migration 005 rows)
  // has none: report the turn's cache reads as unknown rather than inflated.
  const cacheReadKnown = !sameSession || restarted || base.cache_read != null;
  const turnCost = totals ? Math.max(0, d("cost")) : null;
  const ok = !!result && !result.is_error && !failure;
  await db.recordAssistantUsage(usageRow, {
    inputTokens: totals ? Math.max(0, d("input")) : null,
    outputTokens: totals ? Math.max(0, d("output")) : null,
    cacheReadTokens: totals && cacheReadKnown ? Math.max(0, d("cache_read")) : null,
    costUsd: turnCost,
    apiCalls: result?.num_turns ?? null,
    stopReason: result && result.subtype !== "success" ? result.subtype : null,
    durationMs: Date.now() - started,
    ok,
  });
  if (totals?.session_id) {
    await db.exec("UPDATE assistant_threads SET session_totals = $2 WHERE id = $1", [thread.id, JSON.stringify(totals)]);
  }
  await db.exec(
    `UPDATE assistant_messages SET usage_id = $2 WHERE id = (
       SELECT id FROM assistant_messages WHERE thread_id = $1 AND role = 'user' ORDER BY position DESC LIMIT 1)`,
    [thread.id, usageRow]
  );

  if (!ok && !aborted) {
    const detail =
      result?.subtype === "error_max_turns"
        ? `It hit the ${assistant.maxSteps}-step limit for one reply (Settings, Assistant). Ask again with a narrower request.`
        : result?.subtype === "error_max_budget_usd"
        ? `It hit the $${assistant.turnBudgetUsd.toFixed(2)} cost cap for one reply (Settings, Assistant). Ask a narrower question, or raise the cap.`
        : result?.errors?.join("; ") || (result?.is_error ? result.result : null) || failure?.message || "The run ended without a result.";
    console.error("[assistant] turn failed:", detail);
    emit({ t: "error", message: friendlyError(detail), code: "run-failed" });
  }
  emit({
    t: "done",
    status: aborted ? "stopped" : ok ? "ok" : "error",
    usage: await db.assistantUsageToday(),
    turn: turnCost == null ? null : { cost: turnCost, input: totals ? Math.max(0, d("input")) : null, steps: result?.num_turns ?? null },
  });
}

/** Turn the CLI's failure text into something the user can act on. */
export function friendlyError(detail) {
  const d = String(detail ?? "");
  if (/not logged in|\/login|authentication|401|OAuth|credential/i.test(d)) {
    return `The assistant could not sign in to Claude from the app's background service. Run \`claude\` once in a terminal to check the login, then \`scripts/install-app\`. (${d.slice(0, 200)})`;
  }
  if (/rate limit|429|usage limit|overloaded|529/i.test(d)) {
    return `Claude is rate-limited or over capacity right now. Try again in a few minutes. (${d.slice(0, 200)})`;
  }
  return `The assistant run failed: ${d.slice(0, 400)}`;
}
