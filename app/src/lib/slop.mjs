// The writing rules, enforced in code for anything saved as outward-facing
// prose: the assistant's outreach drafts and document edits, and every draft
// pushed to Gmail (lib/gmail/drafts.mjs). One list, one check.
export const BANNED = [
  "significantly", "dramatically", "extremely", "robust", "comprehensive", "pivotal", "seamless", "seamlessly", "truly",
  "delve", "leverage", "leveraging", "utilize", "utilizing", "foster", "bolster", "underscore", "unveil", "streamline",
];

/** The reasons a text breaks the writing rules; empty when it passes. */
export function outwardProblems(text) {
  const problems = [];
  if (/[—―]/.test(text)) problems.push("contains an em-dash");
  const hits = BANNED.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(text));
  if (hits.length) problems.push(`uses banned words: ${hits.join(", ")}`);
  return problems;
}
