// Polite JSON fetch with exponential backoff.
//
// Adapted from MadsLorentzen/ai-job-search (MIT License, Copyright (c) 2026
// Mads Lorentzen), .agents/skills/freehire-search/cli/src/helpers.ts —
// the retry/backoff-with-jitter loop and the "connection failure fails fast,
// transient server states retry" contract. Reimplemented in plain JS against
// our own error handling; the Danish/LinkedIn portal logic was not taken.
// https://github.com/MadsLorentzen/ai-job-search

const UA = process.env.JOBHUNTER_USER_AGENT || "job-hunter/1.0 (personal job search client)";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch a JSON document. GET by default; pass `body` (a plain object) to
 * POST it as JSON — same retry/backoff contract either way (Workday's cxs
 * listing endpoint is POST-only, everything else here is GET). Retries
 * 429/5xx with exponential backoff + jitter; returns null on 404 (a missing
 * board, not an error); throws on anything else. Connection failures throw
 * immediately so a dead source degrades the run quickly instead of hanging it.
 */
export async function fetchJson(url, { headers = {}, body, maxRetries = 4, timeoutMs = 20000 } = {}) {
  let delay = 500;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "User-Agent": UA,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new Error(`unreachable: ${url} (${e?.message ?? e})`);
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt === maxRetries) throw new Error(`${res.status} ${res.statusText}: ${url}`);
      await sleep(delay + Math.floor(Math.random() * 400));
      delay = Math.min(delay * 2, 8000);
      continue;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${url}`);
    const parsed = await res.json().catch(() => null);
    if (parsed === null) throw new Error(`unparseable JSON body: ${url}`);
    return parsed;
  }
}
