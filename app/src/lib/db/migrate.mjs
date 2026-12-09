// Tiny migration runner: db/migrations/NNN_name.sql, applied in filename
// order, one transaction per file, recorded in schema_migrations. No tool
// dependency — the SQL files are the migrations.
import fs from "node:fs";
import path from "node:path";
import { repoRoot, pool, q } from "./pool.mjs";

export function migrationFiles() {
  const dir = path.join(repoRoot(), "db", "migrations");
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((f) => ({ name: f, file: path.join(dir, f) }));
}

/** Apply every pending migration. Returns the names applied. */
export async function migrate({ log = () => {} } = {}) {
  await q(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const done = new Set((await q("SELECT name FROM schema_migrations")).map((r) => r.name));
  const applied = [];
  for (const m of migrationFiles()) {
    if (done.has(m.name)) continue;
    const sql = fs.readFileSync(m.file, "utf8");
    const client = await pool().connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [m.name]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error(`migration ${m.name} failed: ${err.message}`);
    } finally {
      client.release();
    }
    log(`applied ${m.name}`);
    applied.push(m.name);
  }
  return applied;
}

export async function pendingMigrations() {
  const exists = await q("SELECT to_regclass('public.schema_migrations') AS t");
  const done = exists[0].t
    ? new Set((await q("SELECT name FROM schema_migrations")).map((r) => r.name))
    : new Set();
  return migrationFiles().map((m) => m.name).filter((n) => !done.has(n));
}
