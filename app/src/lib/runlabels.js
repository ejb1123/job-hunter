// Human labels for runs: "Score fit — Acme — Senior Platform Engineer"
// instead of action + raw uid/slug. Resolves a run's arg against the
// applications, postings and resume variants; falls back to the raw id when
// nothing matches.
import { q } from "./db/index.mjs";
import { appName, postingName, actionLabel } from "./format";

export async function runLabeler() {
  const names = new Map();
  try {
    const [apps, postings, variants] = await Promise.all([
      q("SELECT slug, company, title FROM applications"),
      q("SELECT uid, company, title FROM postings"),
      q("SELECT id, title FROM resume_variants"),
    ]);
    for (const p of postings) names.set(p.uid, postingName(p));
    for (const v of variants) names.set(v.id, v.title);
    for (const a of apps) names.set(a.slug, appName({ slug: a.slug, posting: a }));
  } catch {
    /* database unreachable: fall back to raw args */
  }
  return (run) => {
    const verb = actionLabel(run.action);
    if (!run.arg) return { verb, target: null };
    return { verb, target: run.arg === "all" ? "all variants" : (names.get(run.arg) ?? null) };
  };
}

// What each run status means to a human; classes stay on the raw status.
export const RUN_STATUS_LABEL = {
  running: "running",
  done: "done",
  failed: "failed",
  stale: "interrupted",
};
