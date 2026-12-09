// scripts/lib/location.mjs — the location filter scripts/scrape applies to
// every posting, in its own module so it can be tested against real rows
// without running a scrape.
//
// Location is judged PER LISTED LOCATION. ATSes join several offices with ";"
// ("San Jose, CA, USA; United States of America"). A posting passes when any
// one part is acceptable:
//   - the part names a metro town (a place you would commute to — metro_keywords), or
//   - the part says remote explicitly (remote_keywords: remote/anywhere/...)
//     and isn't a foreign-only remote, or
//   - the part is a BARE country/region and nothing else ("United States",
//     "USA", "Americas"): employers list a country alone for remote-US roles.
// A country marker riding next to a city ("New York, New York, USA") is NOT
// remote. Matching "usa"/"united states" anywhere in the string was a bug:
// it admitted on-site NYC/SF/Seattle/Austin roles as remote.
// The employer-set isRemote flag (a structured ATS field, never a text
// heuristic) still counts, with the same foreign check.

// Word-bounded keyword regexes ("it manager" must not match "audit manager";
// "salem" must not match "Winston-Salem Rd").
export const kwRegex = (k) =>
  new RegExp(
    `(?<![a-z0-9])${k.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![a-z0-9])`
  );

const BARE_COUNTRY =
  /^(?:the\s+)?(?:united\s+states(?:\s+of\s+america)?|usa|us|u\.s\.a?\.?|americas|north\s+america)$/;
const US_MENTION = /(?<![a-z0-9])(?:us|usa|u\.s\.a?\.?|united\s+states|america|americas)(?![a-z0-9])/;
// Country/region words are handled by BARE_COUNTRY, never as remote keywords:
// if Settings still lists them under remote, they're ignored here.
const COUNTRY_WORDS = new Set(["us", "usa", "u.s.", "u.s.a.", "united states", "america", "americas", "north america"]);

// A metro token ending in a two-letter US state (", il") also matches the
// spelled-out state, with or without the comma: "Springfield, IL",
// "Springfield IL" and "Springfield, Illinois" all pass; bare "Springfield"
// (which could be any of a dozen) does not.
const METRO_STATES = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut",
  de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois",
  in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana",
  ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york",
  nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania",
  ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah",
  vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};
function metroRegex(k) {
  const m = String(k).toLowerCase().match(/^(.+),\s*([a-z]{2})$/);
  if (!m || !METRO_STATES[m[2]]) return kwRegex(String(k).toLowerCase());
  const town = m[1].trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(
    `(?<![a-z0-9])${town},?\\s+(${m[2]}|${METRO_STATES[m[2]].replace(/\s+/g, "\\s+")})(?![a-z0-9])`
  );
}

// cfgLocation = loadSources().location: { metro_keywords, remote_keywords, foreign_markers }
export function makeLocationFilter(cfgLocation = {}) {
  const FOREIGN = (cfgLocation.foreign_markers ?? []).flatMap((s) =>
    String(s).split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  const REMOTE_RES = (cfgLocation.remote_keywords ?? [])
    .map((k) => String(k).toLowerCase().trim())
    .filter((k) => k && !COUNTRY_WORDS.has(k))
    .map(kwRegex);
  const METRO_RES = (cfgLocation.metro_keywords ?? []).map(metroRegex);
  const foreignOnly = (s) => FOREIGN.some((k) => k && s.includes(k)) && !US_MENTION.test(s);

  return function locationOk(loc, { isRemote = false } = {}) {
    const l = (loc ?? "").toLowerCase();
    const parts = l
      .split(/[;\n]/)
      .map((s) => s.trim().replace(/[.,()\s-]+$/g, ""))
      .filter(Boolean);
    for (const part of parts) {
      if (METRO_RES.some((re) => re.test(part))) return true;
      // foreign check spans the whole location: "Bielefeld; Remote ..." is a
      // German remote; "Remote (Canada); Remote (United States)" still passes
      // on its US mention
      if (REMOTE_RES.some((re) => re.test(part)) && !foreignOnly(l)) return true;
      // bare country, possibly repeated ("United States, UNITED STATES" —
      // SmartRecruiters echoes country into the city slot)
      const tokens = part.split(",").map((t) => t.trim()).filter(Boolean);
      if (tokens.length && tokens.every((t) => BARE_COUNTRY.test(t))) return true;
    }
    if (isRemote && !foreignOnly(l)) return true;
    return false;
  };
}

// HN comments put a pipe-separated header first ("Company | Role | City |
// REMOTE (US) | Full-time ...") and prose after it, often on the same line
// once HTML is cleaned. Only the short header fields are location evidence;
// the prose is not ("U.S. citizenship required" is not a remote-US offer). Long middle segments are prose and dropped; the LAST segment
// usually runs header straight into prose ("Remote (USA, most states) or
// Onsite (NYC) We're building..."), so its first 60 chars are kept.
export function hnHeader(firstLine) {
  const segs = String(firstLine ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  return segs
    .map((s, i) => (s.length <= 60 ? s : i === segs.length - 1 ? s.slice(0, 60) : ""))
    .filter(Boolean)
    .join("; ");
}
