// Pay stated in a posting's description text -> an annual band.
//
// Sources without a structured salary field (LinkedIn, most Greenhouse and
// Ashby boards, HN) still state pay in prose: "$700.00 - $1,000.00 per
// month", "$45-65/hr", "The base salary range is $164,000 – $246,000".
// Until this existed those postings had no comp_min/comp_max, so the comp
// floor in autopilot could not see them (a $700 to $1,000 a
// month posting topped the high-fit list).
//
// Deterministic and conservative, in this order of preference:
//   1. an amount is only pay when the words around it say so (a unit like
//      "per hour", or a pay word like salary / compensation / pay range);
//   2. amounts that are something else are dropped: bonuses, stipends,
//      equity, funding raised, revenue, anything followed by million/billion;
//   3. several accepted bands (geo tiers, levels) widen to lowest-low and
//      highest-high. The floor skips a posting only when the TOP is under it,
//      so widening can never wrongly kill a posting.
// Hourly x 2,080, weekly x 52, monthly x 12, daily x 260 give the annual
// figure, i.e. the full-time equivalent of a part-time rate.
//
// Every row this parses was read before it was trusted. Pure module: no database, no I/O.
import { cleanScrapedText } from "./text.mjs";

const PER_YEAR = { hour: 2080, day: 260, week: 52, month: 12, year: 1 };
const SANE = { hour: [7, 500], day: [60, 4000], week: [300, 20000], month: [500, 60000], year: [10000, 2000000] };

const AMOUNT = String.raw`(?:US\s?\$|USD\s?\$?|\$)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?([kK])?(?![\d,]*\d)`;
const SECOND = String.raw`(?:US\s?\$|USD\s?\$?|\$)?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?([kK])?(?![\d,]*\d)`;
const RANGE_RE = new RegExp(`${AMOUNT}(?:\\s?(?:USD)?\\s*(?:-|–|—|to|and|up to)\\s*${SECOND})?`, "g");

const UNIT_AFTER = [
  ["hour", /^\s*(?:usd\s*)?(?:\/|per|an|a|each)?\s*(?:hour|hr)\b|^\s*(?:usd\s*)?hourly\b/i],
  ["month", /^\s*(?:usd\s*)?(?:\/|per|a|each)\s*(?:month|mo)\b|^\s*(?:usd\s*)?monthly\b/i],
  ["week", /^\s*(?:usd\s*)?(?:\/|per|a|each)\s*(?:week|wk)\b|^\s*(?:usd\s*)?weekly\b/i],
  ["day", /^\s*(?:usd\s*)?(?:\/|per|a)\s*day\b|^\s*(?:usd\s*)?daily\b/i],
  ["year", /^\s*(?:usd\s*)?(?:\/|per|a|each)\s*(?:year|yr|annum)\b|^\s*(?:usd\s*)?(?:annually|annual|yearly|per annum)\b/i],
];
const UNIT_BEFORE = [
  ["hour", /\b(?:hourly|per hour)\b[^.$]{0,40}$/i],
  ["month", /\bmonthly\b[^.$]{0,40}$/i],
  ["year", /\b(?:annual|annually|yearly|per year|base salary|salary)\b[^.$]{0,60}$/i],
];
const PAY_WORDS = /\b(salary|salaries|pay|paid|compensation|comp|wage|wages|rate|range|base|ote|earn|earning|earnings|starting at|targeted|offer)\b/i;
// What the amount is, when it is not pay.
const NOT_PAY_BEFORE =
  /\b(bonus|bonuses|stipend|equity|raised|raise|raising|funding|funded|revenue|arr|valuation|sign[- ]?on|signing|allowance|reimburse\w*|tuition|budget|budgets|grant|saved|saving|savings|401|relocation|referral|customers|assets|aum|series [a-f]|market|portfolio|transactions|payments|processed|per diem|credit|credits|discount|fee|fees|cost|costs|price|priced|spend|contract value|award)\b[^.]{0,45}$/i;
const NOT_PAY_AFTER = /^[ \t]*(?:m\b|mm\b|b\b|bn\b|million|billion|trillion|in (?:funding|revenue|arr)|bonus|stipend|sign[- ]?on|signing|in equity|of equity|arr\b|revenue|budget|allowance)/i;

// Another currency is not a dollar band this parser can compare to the floor.
const OTHER_CURRENCY_AFTER = /^\s*(?:CAD|EUR|GBP|AUD|NZD|CHF|INR|SGD)\b/;
const OTHER_CURRENCY_BEFORE = /(?:C|CA|A|AU|NZ|S|HK)$/;

/** Scraped text carries HTML entities (Greenhouse) and markdown escapes
 * (JobSpy). The one shared cleaner lives in lib/text.mjs. */
export const cleanPayText = cleanScrapedText;

const num = (digits, cents, k) => (Number(digits.replace(/,/g, "")) + (cents ? Number(`0.${cents}`) : 0)) * (k ? 1000 : 1);
const inRange = (v, [lo, hi]) => v >= lo && v <= hi;

/**
 * Parse pay out of description text.
 * Returns null, or { min, max, interval, annual_min, annual_max, text, bands }
 * where min/max are in the stated interval and `text` is the matched wording.
 */
export function parsePay(input) {
  const text = cleanPayText(input);
  if (!text.includes("$") && !/\bUSD\b/.test(text)) return null;
  const bands = [];
  for (const m of text.matchAll(RANGE_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    const before = text.slice(Math.max(0, start - 90), start);
    const after = text.slice(end, end + 48);
    let lo = num(m[1], m[2], m[3]);
    let hi = m[4] != null ? num(m[4], m[5], m[6]) : null;
    // "$120-150k": the k belongs to both ends
    if (hi != null && m[6] && !m[3] && lo < 1000) lo *= 1000;
    if (hi != null && hi < lo) continue; // "$5 - 2" is not a band
    if (NOT_PAY_AFTER.test(after) || OTHER_CURRENCY_AFTER.test(after) || OTHER_CURRENCY_BEFORE.test(before)) continue;
    // "bonus ... Base Salary Range: $140,000": the nearest label wins. An
    // amount is dropped only when the not-pay word sits closer to it than
    // any pay word does.
    const flat = before.replace(/\s+/g, " ");
    const notPay = flat.match(NOT_PAY_BEFORE);
    if (notPay) {
      const tail = flat.slice(notPay.index + notPay[1].length);
      if (!PAY_WORDS.test(tail)) continue;
    }
    // "$110,000+ annually": an open top. The floor must not read it as a cap.
    const openTop = hi == null && /^\s*\+/.test(after);

    const unitText = after.replace(/^\s*\+\s*/, " ");
    let interval = UNIT_AFTER.find(([, re]) => re.test(unitText))?.[0] ?? null;
    const unitStated = !!interval;
    if (!interval) interval = UNIT_BEFORE.find(([, re]) => re.test(before))?.[0] ?? null;
    const payWord = PAY_WORDS.test(before.slice(-70)) || PAY_WORDS.test(after.slice(0, 30));
    // No unit anywhere: only an amount that can only be a year's pay counts.
    if (!interval) {
      if (lo >= 20000 && (hi != null || payWord)) interval = "year";
      else continue;
    }
    if (!unitStated && !payWord && hi == null) continue; // a lone number with no pay word is not a band
    if (!inRange(lo, SANE[interval]) || (hi != null && !inRange(hi, SANE[interval]))) {
      // "annual salary ... $45-65" style mismatch: do not guess
      continue;
    }
    const f = PER_YEAR[interval];
    bands.push({
      min: lo,
      max: openTop ? null : (hi ?? lo),
      interval,
      annual_min: Math.round(lo * f),
      annual_max: openTop ? null : Math.round((hi ?? lo) * f),
      text: `${text.slice(Math.max(0, start - 30), start).replace(/\s+/g, " ").trimStart()}${m[0]}${after.match(/^[^.;|\n]{0,24}/)?.[0] ?? ""}`.trim(),
      strength: (unitStated ? 2 : 0) + (payWord ? 2 : 0) + (hi != null ? 1 : 0),
    });
  }
  if (!bands.length) return null;
  // Keep the best-attested bands; a weak stray never widens a strong one.
  const top = Math.max(...bands.map((b) => b.strength));
  const strong = bands.filter((b) => b.strength >= Math.min(top, 3));
  const lead = strong.reduce((a, b) => (b.strength > a.strength ? b : a));
  // A list of location bands labels only its first line ("Battle Creek, MI:
  // $124,531 - $161,889 Columbus, OH: $129,946 - ..."): the unlabelled ranges
  // in the same interval still widen the band, since under-reading the top is
  // the one error that could wrongly trip the floor.
  const kept = bands.filter((b) => strong.includes(b) || (b.min !== b.max && b.max != null && b.interval === lead.interval));
  const same = kept.filter((b) => b.interval === lead.interval);
  return {
    min: Math.min(...same.map((b) => b.min)),
    max: same.some((b) => b.max == null) ? null : Math.max(...same.map((b) => b.max)),
    interval: lead.interval,
    annual_min: Math.min(...kept.map((b) => b.annual_min)),
    annual_max: kept.some((b) => b.annual_max == null) ? null : Math.max(...kept.map((b) => b.annual_max)),
    text: [...new Set(kept.map((b) => b.text.replace(/\s+/g, " ")))].join(" | ").slice(0, 400),
    bands: kept.length,
  };
}

/** "$45-$65 an hour" style label for the stated band. */
export function payLabel(p) {
  if (!p) return null;
  const f = (n) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const band = p.max == null ? `${f(p.min)}+` : p.min === p.max ? f(p.min) : `${f(p.min)}-${f(p.max)}`;
  return p.interval === "year" ? `${band} a year` : `${band} per ${p.interval}`;
}
