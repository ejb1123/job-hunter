// scripts/lib/mail-sync.mjs — one pass over new Gmail messages: list what
// arrived since the last pass, read headers, read a body only when the
// headers say job mail, classify, store what is job-related, drop the rest.
// Used by scripts/mail-sync (the launchd job and the "Check mail now" button)
// and by tests/mail/ with a recorded transport.
//
// Incremental by Gmail history id (users.history.list, messageAdded). The
// first pass, a changed account, or a history id Gmail no longer has (404)
// fall back to a bounded search window. Volume: one metadata read per new
// message, one full read per job-looking one, nothing else.
import fs from "node:fs";
import {
  getMailState, updateMailState, knownMailIds, upsertMail, listApplications, loadSources, getSettings, getProfile, pool, q,
} from "./common.mjs";
import { createGmail, GmailApiError } from "../../app/src/lib/gmail/gmail.mjs";
import { GmailAuthError, tokenPath, tokenMtime, loadToken } from "../../app/src/lib/gmail/oauth.mjs";
import { summarize, textBody, METADATA_HEADERS } from "../../app/src/lib/gmail/mime.mjs";
import { screen, classify, MAIL_ENGINE } from "./mail-classify.mjs";
import { makeLocationFilter } from "./location.mjs";

export const DEFAULT_DAYS = 30;
export const MAX_PER_PASS = 400; // messages looked at in one pass; the rest wait for the next

/** The classifier's view of the pipeline and the user's rules. */
export async function mailContext() {
  const [apps, sources, settings, profile, state] = await Promise.all([listApplications(), loadSources(), getSettings(), getProfile(), getMailState()]);
  return {
    apps: apps.map((a) => ({ slug: a.slug, company: a.posting.company, title: a.posting.title, status: a.status, url: a.posting.url })),
    tracks: sources.tracks,
    title_exclude: sources.title_exclude,
    location: sources.location,
    locationOk: makeLocationFilter(sources.location),
    compFloor: settings.autopilot.comp_floor,
    self: (state?.email ?? profile?.email ?? "").toLowerCase() || null,
    expected: (profile?.email ?? "").toLowerCase() || null,
  };
}

// Body is kept only for a message tied to an application or a recruiter pitch.
const keepsBody = (rec) => !!(rec.application_slug || rec.candidates.length || rec.kind === "recruiter");

/** Classify one message summary (+ body) and store it if it is job mail. */
async function consider(gmail, id, ctx, counts, log, dry) {
  const metaMsg = await gmail.getMessage(id, { format: "metadata", metadataHeaders: METADATA_HEADERS });
  const meta = summarize(metaMsg);
  const s = screen(meta, ctx);
  if (!s.keep) {
    counts.dropped++;
    return null;
  }
  let body = null;
  if (s.fetchBody) {
    const full = await gmail.getMessage(id, { format: "full" });
    body = textBody(full);
    counts.bodies++;
  }
  const rec = classify({ ...meta, body }, ctx);
  if (!rec) {
    counts.dropped++;
    return null;
  }
  const row = { ...meta, ...rec, body: keepsBody(rec) ? body : null, classifier: MAIL_ENGINE };
  if (!dry) await upsertMail(row);
  counts.stored++;
  counts.kinds[rec.kind] = (counts.kinds[rec.kind] ?? 0) + 1;
  log(`  ${rec.kind.padEnd(10)} ${rec.application_slug ?? (rec.candidates.length ? `one of ${rec.candidates.join(", ")}` : rec.company ?? "-")}  ${meta.sent_at.slice(0, 10)}  ${id}`);
  return row;
}

async function searchIds(gmail, days, log) {
  const ids = [];
  let pageToken;
  const qstr = `newer_than:${days}d -in:sent -in:drafts -in:chats -in:spam -in:trash`;
  log(`search window: last ${days} days`);
  do {
    const res = await gmail.listMessages({ q: qstr, maxResults: 100, pageToken });
    for (const m of res.messages ?? []) ids.push(m.id);
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < MAX_PER_PASS);
  return ids;
}

async function historyIds(gmail, startHistoryId) {
  const ids = [];
  let pageToken;
  let latest = startHistoryId;
  do {
    const res = await gmail.listHistory({ startHistoryId, pageToken });
    for (const h of res.history ?? []) for (const a of h.messagesAdded ?? []) if (a.message?.id) ids.push(a.message.id);
    if (res.historyId) latest = res.historyId;
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < MAX_PER_PASS * 2);
  return { ids: [...new Set(ids)], latest };
}

// ---- did a draft this app saved go out? ----------------------
const normSubject = (x) => String(x ?? "").replace(/^\s*((re|fwd?|fw):\s*)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * For each outreach thread with a Gmail draft this app saved: if the draft is
 * gone and a message to the same recipient with the same subject is in Sent
 * after it was saved, store that message (kind "sent", sender "self", no
 * text: the thread already has it) so Today asks "went out: mark sent?".
 * Reads only. A draft that vanished with no match in Sent was deleted: left
 * alone.
 */
export async function checkSentDrafts(gmail, { counts, log = () => {}, dry = false } = {}) {
  const threads = await q(
    `SELECT t.id, t.application_slug, t.company, t.extra->'gmail_draft' AS d FROM outreach_threads t
     WHERE t.extra ? 'gmail_draft' AND (t.extra->'gmail_draft'->>'saved_at')::timestamptz > now() - interval '45 days'
       AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.outreach_id = t.id AND m.kind = 'sent'
                       AND m.sent_at >= (t.extra->'gmail_draft'->>'saved_at')::timestamptz - interval '1 minute')`
  );
  for (const t of threads) {
    const d = t.d;
    try {
      await gmail.getDraft(d.id);
      continue; // still a draft
    } catch (e) {
      if (!(e instanceof GmailApiError && e.status === 404)) throw e;
    }
    const after = Math.floor(Date.parse(d.saved_at) / 1000) - 60;
    const res = await gmail.listMessages({ q: `in:sent to:${d.to} after:${after}`, maxResults: 10 });
    let hit = null;
    for (const ref of res.messages ?? []) {
      const meta = summarize(await gmail.getMessage(ref.id, { format: "metadata", metadataHeaders: METADATA_HEADERS }));
      if (!meta.labels.includes("SENT")) continue;
      const sameThread = d.thread_id && meta.thread_id === d.thread_id;
      if (normSubject(meta.subject) === normSubject(d.subject) || sameThread) {
        hit = { meta, sameThread };
        break;
      }
    }
    if (!hit) {
      log(`  outreach ${t.id}: its Gmail draft is gone and nothing matching is in Sent (deleted?); left alone`);
      continue;
    }
    const m = hit.meta;
    const row = {
      ...m,
      kind: "sent",
      sender_class: "self",
      company: t.company,
      application_slug: t.application_slug,
      outreach_id: t.id,
      candidates: [],
      tracks: [],
      reasons: [
        { rule: "draft-gone", why: `the Gmail draft saved from outreach thread ${t.id} is no longer in Drafts` },
        { rule: hit.sameThread ? "sent-same-thread" : "sent-same-subject", why: `a message to ${d.to}${hit.sameThread ? " in the same Gmail thread" : ` with the subject "${d.subject}"`} is in Sent, ${m.sent_at.slice(0, 10)}` },
      ],
      body: null,
      classifier: MAIL_ENGINE,
    };
    if (!dry) await upsertMail(row);
    if (counts) counts.sent = (counts.sent ?? 0) + 1;
    log(`  sent       outreach ${t.id}  ${m.sent_at.slice(0, 10)}  ${m.id}`);
  }
}

const bigger = (a, b) => (BigInt(a ?? 0) > BigInt(b ?? 0) ? String(a) : String(b));

/**
 * syncMail({ gmail, days, dry, log }) -> { status, counts?, detail? }
 * status: ok | not_connected | needs_reconnect | skipped | busy | error
 */
export async function syncMail({ gmail = createGmail(), days, dry = false, log = console.log } = {}) {
  const started = new Date().toISOString();
  const state = await getMailState();
  if (!fs.existsSync(tokenPath())) {
    await updateMailState({ status: "not_connected", status_detail: "no saved login (scripts/gmail-auth)", last_sync_at: started });
    return { status: "not_connected", detail: "Gmail is not connected: run scripts/gmail-auth (docs/gmail-setup.md). Nothing to do." };
  }
  // A dead login is not retried until the token file changes (a reconnect):
  // no 30-minute loop of refused refreshes.
  const mtime = tokenMtime();
  if (state.status === "needs_reconnect" && state.token_mtime && mtime && Math.abs(new Date(state.token_mtime) - mtime) < 1000) {
    return { status: "skipped", detail: "Gmail still needs reconnecting: run scripts/gmail-auth. Not retrying until the login changes." };
  }

  // One pass at a time (the schedule and the button can overlap).
  const lockClient = await pool().connect();
  try {
    const { locked } = (await lockClient.query("SELECT pg_try_advisory_lock(hashtext('jobhunter.mail-sync')) AS locked")).rows[0];
    if (!locked) return { status: "busy", detail: "another mail pass is running" };
    const counts = { looked: 0, known: 0, dropped: 0, bodies: 0, stored: 0, kinds: {}, mode: null };
    try {
      const ctx = await mailContext();
      const profile = await gmail.profile();
      const email = String(profile.emailAddress ?? "").toLowerCase();
      // Discretion: only the user's personal address, the one on their resume.
      if (ctx.expected && email !== ctx.expected) {
        const detail = `The saved login is for ${email}, not ${ctx.expected} (the address on your profile). Nothing was read. Run scripts/gmail-auth with your personal account.`;
        await updateMailState({ status: "error", status_detail: detail, last_sync_at: started });
        return { status: "error", detail };
      }
      ctx.self = email;
      let ids;
      let nextHistory = profile.historyId;
      if (state.history_id && state.email === email && !days) {
        try {
          const h = await historyIds(gmail, state.history_id);
          ids = h.ids;
          nextHistory = bigger(h.latest, profile.historyId);
          counts.mode = "history";
        } catch (e) {
          if (!(e instanceof GmailApiError && e.status === 404)) throw e;
          const since = state.last_ok_at ? Math.floor((Date.now() - Date.parse(state.last_ok_at)) / 86400000) + 1 : DEFAULT_DAYS; // whole days since, plus the partial one
          log("history id expired at Gmail (404): falling back to a search window");
          ids = await searchIds(gmail, Math.min(Math.max(since, 1), DEFAULT_DAYS), log);
          counts.mode = "window (history expired)";
        }
      } else {
        ids = await searchIds(gmail, days ?? DEFAULT_DAYS, log);
        counts.mode = "window";
      }
      const known = await knownMailIds(ids);
      const fresh = ids.filter((id) => !known.has(id)).slice(0, MAX_PER_PASS);
      counts.known = known.size;
      counts.looked = fresh.length;
      log(`${ids.length} message(s) since the last pass, ${known.size} already stored, ${fresh.length} to look at`);
      for (const id of fresh) {
        try {
          await consider(gmail, id, ctx, counts, log, dry);
        } catch (e) {
          if (e instanceof GmailApiError && e.status === 404) continue; // deleted since it was listed
          throw e;
        }
      }
      await checkSentDrafts(gmail, { counts, log, dry });
      if (!dry) {
        await updateMailState({
          email, history_id: nextHistory, status: "ok", status_detail: null, token_mtime: null,
          ...(loadToken()?.scope ? { scopes: String(loadToken().scope).split(/\s+/).filter(Boolean) } : {}),
          last_sync_at: started, last_ok_at: new Date().toISOString(), last_counts: counts,
        });
      }
      log(`stored ${counts.stored} (${Object.entries(counts.kinds).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}); ${counts.dropped} not job mail, dropped; ${gmail.calls} Gmail call(s)`);
      return { status: "ok", counts };
    } catch (e) {
      if (e instanceof GmailAuthError) {
        const st = e.code === "not_connected" ? "not_connected" : e.code === "needs_reconnect" ? "needs_reconnect" : "error";
        await updateMailState({ status: st, status_detail: e.message, last_sync_at: started, token_mtime: st === "needs_reconnect" ? tokenMtime()?.toISOString() ?? null : null });
        return { status: st, detail: e.message };
      }
      await updateMailState({ status: "error", status_detail: String(e.message ?? e).slice(0, 500), last_sync_at: started });
      return { status: "error", detail: String(e.message ?? e) };
    } finally {
      await lockClient.query("SELECT pg_advisory_unlock(hashtext('jobhunter.mail-sync'))");
    }
  } finally {
    lockClient.release();
  }
}

/** Re-run the classifier over stored mail (after a rule change). No network. */
export async function reclassifyStored({ log = console.log, dry = false } = {}) {
  const ctx = await mailContext();
  const rows = await q("SELECT * FROM mail_messages ORDER BY sent_at");
  let changed = 0;
  for (const r of rows) {
    const m = {
      id: r.id, thread_id: r.thread_id, labels: r.labels, snippet: r.snippet, sent_at: r.sent_at,
      from: { name: r.from_name, email: r.from_email, domain: r.from_domain }, subject: r.subject, body: r.body,
    };
    const rec = classify(m, ctx);
    if (!rec) {
      log(`  would drop now (kept as stored): ${r.id} ${r.kind}`);
      continue;
    }
    if (rec.kind !== r.kind || rec.application_slug !== r.application_slug) {
      changed++;
      log(`  ${r.id}: ${r.kind} -> ${rec.kind}${rec.application_slug !== r.application_slug ? `, ${r.application_slug ?? "-"} -> ${rec.application_slug ?? "-"}` : ""}`);
    }
    if (!dry) {
      await upsertMail({
        ...m, ...rec, to: r.to_addr, reply_to: r.reply_to, message_id_hdr: r.message_id_hdr,
        body: keepsBody(rec) ? r.body : null, classifier: MAIL_ENGINE,
      });
    }
  }
  return { total: rows.length, changed };
}
