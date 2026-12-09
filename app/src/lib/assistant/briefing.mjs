// "What needs me today": one model run over the attention data, cached in
// the briefings table for the local day. Never runs on page load: the Today
// page's Brief me button asks for it (one assistant turn), and the autopilot
// may write it at the end of its sweep (one of ITS claude runs, not ours).
//
// The model gets no tools here. It sees a compact JSON of the same lists the
// Today page shows and returns structured output; every link it returns is
// checked against the links we handed it, so an item can only point at
// something real.
import { query } from "@anthropic-ai/claude-agent-sdk";
import * as db from "../db/index.mjs";
import { loadAttention } from "../attention.js";
import { displayTitle } from "../format.js";
import { BRIEFING_PROMPT } from "./prompt.mjs";
import { assistantCwd, friendlyError } from "./run.mjs";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "items"],
  properties: {
    headline: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "why", "href"],
        properties: {
          title: { type: "string" },
          why: { type: "string" },
          href: { type: "string" },
          ask: { type: "string" },
        },
      },
    },
  },
};

const clip = (s, n) => (String(s ?? "").length > n ? `${String(s).slice(0, n)}…` : String(s ?? ""));

/** The attention data as the model sees it; every row carries the link an item about it must use. */
export async function briefingData() {
  const a = await loadAttention();
  const app = (x) => ({
    company: x.posting.company,
    title: clip(displayTitle(x.posting), 90),
    status: x.status,
    fit: x.fit?.score ?? null,
    href: `/applications/${x.slug}`,
  });
  const live = a.apps.filter((x) => ["screen", "interview", "offer"].includes(x.status));
  return {
    today: db.localDay(),
    high_fit_bar: a.threshold,
    live_interviews_and_offers: live.map((x) => {
      const last = x.events?.[x.events.length - 1];
      return { ...app(x), last_event: last ? `${last.type} on ${last.at}${last.note ? `: ${clip(last.note, 140)}` : ""}` : null };
    }),
    audited_ready_to_submit: a.ready.map(app),
    ai_drafts_awaiting_review: a.autoApps.map(app),
    new_high_fit_postings: a.freshHigh.slice(0, 12).map((p) => ({
      title: clip(displayTitle(p), 90),
      company: p.company,
      fit: p.fit.score,
      requirement_rows: p.fit.rows,
      pay: p.comp,
      where: p.remote ? "Remote" : clip((p.location ?? "").split(";")[0], 60),
      age_days: p.age,
      track: p.track,
      href: `/postings/${p.uid}`,
    })),
    reminders_user_set_now_due: a.reminders.map(({ app: x, days, at, note }) => ({
      ...app(x), reminder_date: at, days_overdue: days, note: note ? clip(note, 160) : null,
    })),
    ats_fixes_before_sending: a.atsIssues.map(({ app: x, issues, match }) => ({
      ...app(x), rubric_match: match, issues, href: `/applications/${x.slug}#ats`,
    })),
    follow_up_due: a.followUps.map(({ app: x, days }) => ({ ...app(x), days_since_applied: days })),
    gone_quiet: a.stale.map(({ app: x, days }) => ({ ...app(x), days_without_update: days })),
    machine_raised_questions: a.unconfirmed.slice(0, 8).map((f) => ({ question: clip(f.body, 200), href: `/facts#fact-${f.id}` })),
    open_questions_backlog: { count: a.openFacts.length, href: "/facts" },
    watchlist_checks_due: { count: a.watchDue.length, companies: a.watchDue.slice(0, 8).map((c) => c.name), href: "/#watchlist" },
    new_high_fit_total: { count: a.freshHigh.length, href: "/#new" },
    employer_emails_to_confirm: a.mailReplies.slice(0, 8).map((m) => ({
      company: m.app_company ?? m.company, says: m.kind, suggests: m.options.map((o) => `${o.status} to ${o.to}`).join(" or "), date: m.sent_at.slice(0, 10), href: "/#mail",
    })),
    recruiter_inbound: { count: a.mailRecruiters.length, href: "/#recruiters" },
    gmail_needs_reconnecting: a.mailReconnect ? { href: "/settings/gmail" } : undefined,
  };
}

function hrefsIn(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => hrefsIn(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "href" && typeof v === "string") out.add(v);
      else hrefsIn(v, out);
    }
  }
  return out;
}

/**
 * Generate and store today's briefing. source: "manual" (takes an assistant
 * turn) | "autopilot" (takes one of the autopilot's claude runs).
 * Throws {code:"quota-exceeded"} when the relevant cap is spent.
 */
export async function generateBriefing({ source = "manual" } = {}) {
  const [settings, assistant] = await Promise.all([db.getSettings(), db.getAssistantSettings()]);
  const usageRow =
    source === "autopilot"
      ? (await db.takeClaudeRun(settings.llm.max_claude_runs_per_day, "briefing"), null)
      : await db.takeAssistantTurn({ kind: "briefing", model: assistant.model });

  const data = await briefingData();
  const allowed = hrefsIn(data);
  const started = Date.now();
  let result = null;
  let failure = null;
  try {
    for await (const m of query({
      prompt: `Write today's briefing from this data.\n\n${JSON.stringify(data)}`,
      options: {
        model: assistant.model,
        systemPrompt: BRIEFING_PROMPT,
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        permissionMode: "dontAsk",
        outputFormat: { type: "json_schema", schema: SCHEMA },
        persistSession: false,
        maxTurns: 6,
        cwd: assistantCwd(),
      },
    })) {
      if (m.type === "result") result = m;
    }
  } catch (e) {
    failure = e;
  }
  const usage = Object.values(result?.modelUsage ?? {});
  const sum = (k) => usage.reduce((n, u) => n + (u[k] ?? 0), 0);
  const out = result?.structured_output;
  const ok = !!result && !result.is_error && !!out && typeof out.headline === "string" && Array.isArray(out.items);
  if (usageRow) {
    await db.recordAssistantUsage(usageRow, {
      inputTokens: usage.length ? sum("inputTokens") + sum("cacheReadInputTokens") + sum("cacheCreationInputTokens") : null,
      outputTokens: usage.length ? sum("outputTokens") : null,
      costUsd: result?.total_cost_usd ?? null,
      durationMs: Date.now() - started,
      ok,
    });
  }
  if (!ok) {
    const detail = result?.errors?.join("; ") || (result?.is_error ? result.result : null) || failure?.message || "no structured result came back";
    throw Object.assign(new Error(friendlyError(detail)), { code: "run-failed" });
  }

  const plain = (s, n) => clip(String(s ?? "").replace(/[—―]/g, ",").replace(/\s+/g, " ").trim(), n);
  const items = out.items
    .filter((it) => it && typeof it.title === "string" && allowed.has(it.href))
    .slice(0, 7)
    .map((it) => ({
      title: plain(it.title, 120),
      why: plain(it.why, 300),
      href: it.href,
      ...(typeof it.ask === "string" && it.ask.trim() ? { ask: plain(it.ask, 300) } : {}),
    }));
  return db.saveBriefing({ headline: plain(out.headline, 400), items, model: assistant.model, source });
}
