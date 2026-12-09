// Scraped posting text, cleaned for ANALYSIS (requirement extraction, pay
// parsing, the ATS report). One normalizer for every reader:
// the fit scorer read JobSpy's markdown-escaped text raw, so "10\+ years"
// never became a minimum-years row while the ATS engine, which cleaned its
// own copy, read it fine.
//
// Stored description_text is NOT rewritten with this: it is markdown that
// the app renders, and unescaping "\#" or "\*" there would change how it
// displays. Clean at analysis time; the raw payload stays as scraped.

const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "—", ndash: "–", hellip: "…", bull: "•", middot: "·",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", trade: "™", reg: "®", copy: "©",
};

export function cleanScrapedText(input) {
  return String(input ?? "")
    .replace(/&#(\d{1,6});/g, (m, d) => safeChar(Number(d), m))
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => safeChar(parseInt(h, 16), m))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    // markdown escapes (JobSpy/Indeed): "10\+ years", "\- item", "C\#"
    .replace(/\\([.\-+*_#()\[\]~$!>|`{}])/g, "$1")
    .replace(/[   ]/g, " ");
}

function safeChar(code, fallback) {
  try {
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
  } catch {
    return fallback;
  }
}
