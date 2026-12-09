// The one Postgres connection module, shared by scripts/ and the Next app.
// Postgres is the source of truth for everything; no data files are read at
// runtime.
//
// Connection: DATABASE_URL from the environment or the repo-root .env
// (default postgres://localhost:5432/jobhunter — local Homebrew Postgres,
// trust auth, nothing leaves the machine).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const DEFAULT_URL = "postgres://localhost:5432/jobhunter";

// ---- repo root -------------------------------------------------------------
// Scripts run from anywhere; `next start` runs with cwd = app/. The root is
// the directory that holds db/migrations.
const isRoot = (dir) => fs.existsSync(path.join(dir, "db", "migrations"));

let cachedRoot = null;
export function repoRoot() {
  if (cachedRoot) return cachedRoot;
  const candidates = [];
  if (process.env.JOBHUNTER_ROOT) candidates.push(process.env.JOBHUNTER_ROOT);
  try {
    // plain Node: this file is <root>/app/src/lib/db/pool.mjs
    candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
  } catch {
    /* bundled: import.meta.url is not a source path */
  }
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    candidates.push(dir);
    dir = path.dirname(dir);
  }
  const found = candidates.find(isRoot);
  if (!found) throw new Error(`job-hunter repo root (db/migrations) not found from ${process.cwd()}`);
  cachedRoot = fs.realpathSync(found);
  return cachedRoot;
}

// ---- environment -----------------------------------------------------------
let envLoaded = false;
export function loadEnv() {
  if (envLoaded) return;
  envLoaded = true;
  try {
    process.loadEnvFile(path.join(repoRoot(), ".env")); // never overrides a set variable
  } catch {
    /* no .env: defaults apply */
  }
}

export function databaseUrl() {
  loadEnv();
  return process.env.DATABASE_URL || DEFAULT_URL;
}

// ---- type parsing ----------------------------------------------------------
// Dates stay strings: pg's default turns a DATE into a JS Date at local
// midnight, which shifts the calendar day as soon as it is serialized in UTC.
// Timestamps become ISO strings so server components can pass them straight
// to client components and <time dateTime>.
pg.types.setTypeParser(1082, (v) => v); // date -> 'YYYY-MM-DD'
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz
pg.types.setTypeParser(1114, (v) => new Date(v + "Z").toISOString()); // timestamp
pg.types.setTypeParser(1700, (v) => parseFloat(v)); // numeric
pg.types.setTypeParser(20, (v) => parseInt(v, 10)); // int8 (counts, bigserial ids)

// ---- pool ------------------------------------------------------------------
// One pool per process. In the Next server the module can be instantiated
// more than once (per route bundle), so the pool is parked on globalThis.
const KEY = Symbol.for("jobhunter.pg.pool");

export function pool() {
  if (!globalThis[KEY]) {
    globalThis[KEY] = new pg.Pool({
      connectionString: databaseUrl(),
      max: 8,
      idleTimeoutMillis: 10_000,
      allowExitOnIdle: true, // CLI scripts exit when their work is done
    });
    globalThis[KEY].on("error", (err) => console.error("[db] idle client error:", err.message));
  }
  return globalThis[KEY];
}

/** Run a query; returns the rows. `db` is a transaction client or the pool. */
export async function q(text, params = [], db = pool()) {
  const res = await db.query(text, params);
  return res.rows;
}

export async function one(text, params = [], db = pool()) {
  const rows = await q(text, params, db);
  return rows[0] ?? null;
}

/** Run a statement; returns the affected row count. */
export async function exec(text, params = [], db = pool()) {
  const res = await db.query(text, params);
  return res.rowCount ?? 0;
}

/** Run fn(client) inside one transaction. */
export async function tx(fn) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  if (globalThis[KEY]) {
    const p = globalThis[KEY];
    globalThis[KEY] = null;
    await p.end();
  }
}

// ---- small shared helpers --------------------------------------------------
/** Local calendar day, YYYY-MM-DD (quota days and event dates are local). */
export const localDay = (d = new Date()) => d.toLocaleDateString("sv");

export const slugify = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "x";

export const ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i; // uids and slugs; no "/", no ".."
