// OAuth for the user's personal Gmail (docs/gmail-setup.md).
// The installed-app flow with a loopback redirect and
// PKCE (S256), per developers.google.com/identity/protocols/oauth2/native-app.
//
// Where the secrets live: <repo>/.secrets/ (directory 0700, files 0600,
// gitignored, never in Postgres so a pg_dump never carries them):
//   gmail-client.json  the Desktop OAuth client JSON the user downloads once
//   gmail-token.json   { refresh_token, access_token, expiry, scope, email }
// JOBHUNTER_SECRETS_DIR overrides the directory (the tests use a temp dir).
//
// No Gmail API call is made here: those live in gmail.mjs, the one module
// that talks to the Gmail API.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { repoRoot } from "../db/pool.mjs";

// Minimum scopes for "read job mail" + "create and update drafts". There is no
// narrower scope that creates drafts; gmail.compose can also send, which is
// why gmail.mjs refuses every write except drafts.create / drafts.update and
// scripts/check-no-send fails the build if a send call appears anywhere.
export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
];
export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** code: not_connected | needs_reconnect | no_client | scope | http */
export class GmailAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GmailAuthError";
    this.code = code;
  }
}

export const secretsDir = () => process.env.JOBHUNTER_SECRETS_DIR || path.join(repoRoot(), ".secrets");
export const clientPath = () => path.join(secretsDir(), "gmail-client.json");
export const tokenPath = () => path.join(secretsDir(), "gmail-token.json");

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Error(`${p} is not readable JSON: ${e.message}`);
  }
}

/** The Desktop client: { client_id, client_secret }, or null when absent. */
export function loadClient() {
  const j = readJson(clientPath());
  if (!j) return null;
  const c = j.installed ?? j.web ?? j;
  if (!c.client_id) throw new Error(`${clientPath()} has no client_id: download the Desktop client's JSON again`);
  return { client_id: c.client_id, client_secret: c.client_secret ?? null };
}

export const loadToken = () => readJson(tokenPath());

export function tokenMtime() {
  try {
    return fs.statSync(tokenPath()).mtime;
  } catch {
    return null;
  }
}

/** Atomic write, owner-only. */
export function saveToken(tok) {
  const dir = secretsDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tmp = path.join(dir, `.gmail-token.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(tok, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, tokenPath());
}

export function deleteToken() {
  try {
    fs.unlinkSync(tokenPath());
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

// ---- HTTP: one injectable transport, so the tests never touch the network --
// transport({ method, url, headers, body }) -> { status, json }
export async function fetchTransport({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { error: { message: text.slice(0, 300) } };
  }
  return { status: res.status, json };
}

const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null)).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded" };

// ---- the authorization request (scripts/gmail-auth) -------------------------
export function pkcePair() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function authUrl({ client_id, redirect_uri, state, code_challenge, login_hint }) {
  return `${AUTH_URL}?${form({
    client_id,
    redirect_uri,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    code_challenge,
    code_challenge_method: "S256",
    access_type: "offline", // refresh tokens are always issued to installed apps; harmless
    prompt: "consent", // a fresh refresh token on every reconnect
    login_hint,
  })}`;
}

export async function exchangeCode({ client, code, verifier, redirect_uri }, transport = fetchTransport) {
  const res = await transport({
    method: "POST",
    url: TOKEN_URL,
    headers: FORM,
    body: form({
      client_id: client.client_id,
      client_secret: client.client_secret, // "Optional" for Desktop clients; sent anyway
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri,
    }),
  });
  if (res.status !== 200 || !res.json?.refresh_token) {
    throw new GmailAuthError("http", `token exchange failed (${res.status}): ${JSON.stringify(res.json).slice(0, 300)}`);
  }
  return res.json;
}

/** Revoke at Google (best effort; the local file is deleted either way). */
export async function revokeToken(token, transport = fetchTransport) {
  const res = await transport({ method: "POST", url: REVOKE_URL, headers: FORM, body: form({ token }) });
  return res.status === 200;
}

// ---- access tokens for the Gmail module ---------------------------------------
/**
 * A valid access token, refreshing when it is within a minute of expiry or
 * when `force`. Throws GmailAuthError:
 *   not_connected   no token file (the user has not run scripts/gmail-auth)
 *   no_client       token exists but the client JSON is gone
 *   needs_reconnect Google said invalid_grant (expired, revoked, password
 *                   change, client deleted): only a new login fixes it
 */
export async function accessToken({ force = false, transport = fetchTransport, now = Date.now } = {}) {
  const tok = loadToken();
  if (!tok?.refresh_token) throw new GmailAuthError("not_connected", "Gmail is not connected: run scripts/gmail-auth");
  if (!force && tok.access_token && tok.expiry && Date.parse(tok.expiry) - now() > 60_000) return tok.access_token;
  const client = loadClient();
  if (!client) throw new GmailAuthError("no_client", `the OAuth client JSON is missing (${clientPath()}); see docs/gmail-setup.md`);
  const res = await transport({
    method: "POST",
    url: TOKEN_URL,
    headers: FORM,
    body: form({
      client_id: client.client_id,
      client_secret: client.client_secret,
      refresh_token: tok.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const err = res.json?.error;
  if (res.status === 400 || res.status === 401) {
    if (["invalid_grant", "unauthorized_client", "invalid_client", "deleted_client"].includes(err)) {
      throw new GmailAuthError(
        "needs_reconnect",
        `Google refused the saved login (${err}${res.json?.error_description ? `: ${res.json.error_description}` : ""}). Run scripts/gmail-auth to reconnect.`
      );
    }
  }
  if (res.status !== 200 || !res.json?.access_token) {
    throw new GmailAuthError("http", `token refresh failed (${res.status}): ${JSON.stringify(res.json).slice(0, 300)}`);
  }
  const next = {
    ...tok,
    access_token: res.json.access_token,
    expiry: new Date(now() + (Number(res.json.expires_in) || 3600) * 1000).toISOString(),
    ...(res.json.scope ? { scope: res.json.scope } : {}),
    ...(res.json.refresh_token ? { refresh_token: res.json.refresh_token } : {}),
  };
  saveToken(next);
  return next.access_token;
}
