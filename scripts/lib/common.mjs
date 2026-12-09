// Shared plumbing for the CLIs. All data access goes through the one
// Postgres module the app also uses (app/src/lib/db/) — this file only pins
// the repo root and re-exports that module, so every script imports from
// "./lib/common.mjs" and nothing in scripts/ opens its own connection.
//
// The db module lives under app/ because that is where node_modules is: Node
// resolves `pg` and `yaml` from there for scripts and Next bundles the same
// files for the app, with no second dependency tree at the repo root.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.env.JOBHUNTER_ROOT ??= ROOT;

export * from "../../app/src/lib/db/index.mjs";

export const nowIso = () => new Date().toISOString();

// Rendered artifacts (PDF/Typst) stay on disk under out/ (gitignored), with
// their paths registered in generated_files.
export const OUT = path.join(ROOT, "out");
export const appOutDir = (slug) => path.join(OUT, "applications", slug);
