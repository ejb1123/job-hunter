// HTML → readable plain text for job descriptions.
//
// Adapted from MadsLorentzen/ai-job-search (MIT License, Copyright (c) 2026
// Mads Lorentzen), .agents/skills/freehire-search/cli/src/helpers.ts —
// cleanHtml / decodeHtmlEntities / numericEntity, near-verbatim (JS instead
// of TS; list items get a literal "- " marker so requirement bullets survive
// into the scoring heuristics).
// https://github.com/MadsLorentzen/ai-job-search

function numericEntity(cp) {
  return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
}

export function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => numericEntity(parseInt(dec, 10)))
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, hex) => numericEntity(parseInt(hex, 16)))
    .replace(/&nbsp;/g, " ");
}

/**
 * Strip a description's HTML into readable prose: <li> becomes a "- " bullet
 * line (the scoring heuristics key on bullet lines), block/line-break tags
 * become newlines, entities are decoded, tags removed. Null for empty input.
 */
export function cleanHtml(html) {
  if (!html) return null;
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|li|ul|ol|div|h\d|tr)>/gi, "\n")
    .replace(/<\/(h\d)>/gi, "\n");
  const text = decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}
