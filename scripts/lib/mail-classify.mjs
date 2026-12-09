// scripts/lib/mail-classify.mjs — the deterministic classifier for job mail
//. Pure: no network, no database.
//
// Two passes, so the sync reads a body only when it has reason to:
//   screen(meta)        headers + snippet. Is this possibly job mail, and is
//                       the body worth fetching? Anything it rejects is
//                       dropped and never stored.
//   classify(msg, ctx)  headers + body. Returns null (drop) or the record:
//                       kind, sender class, the application it is about, and
//                       every rule that fired as { rule, why } in words, so
//                       the user can judge the suggestion on Today.
//
// Every rule here was read against what it admits: tests/mail/ runs the
// fixtures and prints each verdict with its reasons. Phrase lists are
// incomplete by design; a miss means no suggestion, never a stage change
// (the user confirms every move).
import { kwRegex, makeLocationFilter } from "./location.mjs";
import { parsePay, payLabel } from "../../app/src/lib/pay.mjs";

export const MAIL_ENGINE = "mail-1";

// ---- senders --------------------------------------------------------------
// Applicant-tracking systems: mail from these is about an application.
export const ATS_DOMAINS = [
  "greenhouse.io", "greenhouse-mail.io", "lever.co", "hire.lever.co", "ashbyhq.com", "myworkday.com",
  "myworkdayjobs.com", "workday.com", "smartrecruiters.com", "smartrecruitersmail.com", "icims.com", "jobvite.com",
  "jobvitemail.com", "bamboohr.com", "workablemail.com", "workable.com", "breezy.hr", "applytojob.com", "jazzhr.com",
  "recruitee.com", "taleo.net", "successfactors.com", "oraclecloud.com", "avature.net", "paylocity.com", "ukg.com",
  "ultipro.com", "rippling.com", "dover.com", "gem.com", "goodtime.io", "paradox.ai", "hirevue.com", "teamtailor.com",
  "pinpointhq.com", "eightfold.ai", "phenom.com",
];
// Job boards. LinkedIn and Indeed also send social and marketing mail, so
// only the job senders count there.
export const JOB_BOARD_DOMAINS = [
  "linkedin.com", "indeed.com", "indeedemail.com", "glassdoor.com", "ziprecruiter.com", "dice.com", "monster.com",
  "wellfound.com", "angel.co", "builtin.com", "hired.com", "otta.com", "welcometothejungle.com", "simplyhired.com",
  "careerbuilder.com", "usajobs.gov", "themuse.com", "remotive.com", "weworkremotely.com", "workatastartup.com",
];
const LINKEDIN_JOB_SENDERS = /^(jobs-noreply|jobalerts-noreply|jobs-listings|inmail-hit-reply|hit-reply|messages-noreply|messaging-digest-noreply|linkedin-recruiter|talent)/;
const LINKEDIN_INMAIL = /^(inmail-hit-reply|hit-reply|linkedin-recruiter)/;
// Personal mailbox providers: never a company domain.
const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "aol.com",
  "proton.me", "protonmail.com", "comcast.net", "verizon.net", "msn.com", "gmx.com", "zoho.com",
]);

const domainIs = (domain, list) => !!domain && list.some((d) => domain === d || domain.endsWith(`.${d}`));
const compact = (s) => String(s ?? "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
// "mail.acme.co" -> "acme"; "globex.com" -> "globex"; "x.co.uk" -> "x"
export function domainLabel(domain) {
  const parts = String(domain ?? "").toLowerCase().split(".").filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  const sld = parts.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2]) ? 3 : 2;
  return parts[parts.length - sld];
}
const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

// Company suffixes that are not part of the name the user would see in mail.
const SUFFIX = /\b(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|holdings|group|technologies|technology)\.?$/i;
export function companyNames(company) {
  const full = String(company ?? "").replace(/\s+/g, " ").trim();
  const names = new Set([full]);
  let short = full.replace(/,/g, "").trim();
  for (let i = 0; i < 3; i++) short = short.replace(SUFFIX, "").replace(/[\s,]+$/, "").trim();
  if (short && short.length >= 3) names.add(short);
  return [...names].filter(Boolean);
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
// A one-word company name ("Relay", "Summit") is also an English word: match
// it only capitalized as written. Multi-word names match case-insensitively.
function nameRegex(name) {
  const multi = /\s/.test(name.trim());
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(name)}(?![A-Za-z0-9])`, multi ? "i" : "");
}

/** How the sender relates to job search: { cls, why } */
export function senderClass(from, apps = []) {
  const domain = from?.domain ?? "";
  const local = (from?.email ?? "").split("@")[0];
  if (domainIs(domain, ATS_DOMAINS)) return { cls: "ats", why: `sent through an applicant-tracking system (${domain})` };
  if (domainIs(domain, JOB_BOARD_DOMAINS)) {
    if (domainIs(domain, ["linkedin.com"]) && !LINKEDIN_JOB_SENDERS.test(local)) return { cls: "other", why: `LinkedIn social or marketing sender (${local}@)` };
    return { cls: "job_board", why: `job board (${domain})` };
  }
  const hit = companyByDomain(domain, apps);
  if (hit) return { cls: "company", why: hit.why };
  return { cls: "other", why: null };
}

/** Pipeline companies whose domain this is: { company, apps, why } | null */
export function companyByDomain(domain, apps) {
  if (!domain || FREEMAIL.has(domain) || domainIs(domain, ATS_DOMAINS) || domainIs(domain, JOB_BOARD_DOMAINS)) return null;
  const label = domainLabel(domain);
  if (label.length < 3) return null;
  const hits = [];
  for (const a of apps) {
    const appHost = hostOf(a.url);
    const appLabel = appHost && !domainIs(appHost, ATS_DOMAINS) && !domainIs(appHost, JOB_BOARD_DOMAINS) && !/ycombinator\.com$/.test(appHost) ? domainLabel(appHost) : null;
    const key = compact(a.company);
    if (appLabel && appLabel === label) hits.push({ a, why: `sender domain ${domain} is the domain of ${a.company}'s job posting (${appHost})` });
    else if (key === label) hits.push({ a, why: `sender domain ${domain} is ${a.company}'s name` });
    else if (label.length >= 6 && key.startsWith(label)) hits.push({ a, why: `sender domain ${domain} starts ${a.company}'s name` });
  }
  if (!hits.length) return null;
  return { company: hits[0].a.company, apps: hits.map((h) => h.a), why: hits[0].why };
}

// ---- phrase rules ------------------------------------------------------------
// Each rule: [id, regex, what it means in words]. Matched on the lowercased,
// whitespace-collapsed subject + body.
const R = (id, re, why) => ({ id, re, why });
const REJECTION = [
  R("rej-not-moving-forward", /\bnot (?:to )?(?:be )?(?:mov(?:e|ing)|go(?:ing)?|proceed(?:ing)?) forward with (?:your|you)\b/, "says it is not moving forward with them"),
  R("rej-other-candidates", /\b(?:move|moving|go|going|proceed|proceeding) forward with (?:other|another|a different) (?:candidate|applicant)/, "says it is moving forward with other candidates"),
  R("rej-pursue-others", /\bpursu(?:e|ing) other (?:candidates|applicants)/, "says it is pursuing other candidates"),
  R("rej-will-not-proceed", /\b(?:will|would) not be (?:moving|proceeding|progressing|advancing)\b/, "says it will not be proceeding"),
  R("rej-decided-not", /\bdecided not to (?:proceed|move forward|progress|advance|continue)\b/, "says it decided not to proceed"),
  R("rej-different-direction", /\b(?:decided to |chose to |will )?(?:go|move|going|moving) in a different direction\b/, "says it is going in a different direction"),
  R("rej-filled", /\b(?:position|role|req(?:uisition)?|opening) (?:has|have) (?:now )?been filled\b/, "says the position has been filled"),
  R("rej-no-longer", /\bno longer (?:under consideration|being considered|considering your)/, "says they are no longer under consideration"),
  R("rej-not-selected", /\b(?:were|was|have|has) not (?:been )?selected\b/, "says they were not selected"),
  R("rej-unable-offer", /\b(?:unable|not able) to offer you\b/, "says it is unable to offer them the role"),
  R("rej-regret", /\bregret to (?:inform|let you know|tell you)\b/, "says it regrets to inform them"),
  R("rej-not-a-match", /\b(?:not (?:the right|a strong enough|a) (?:fit|match)|isn't the right (?:fit|match))\b/, "says they are not the right fit"),
  R("rej-closed-candidacy", /\b(?:closed|declined) your (?:application|candidacy)\b/, "says their application was closed"),
];
const OFFER = [
  R("offer-pleased", /\b(?:pleased|happy|excited|delighted|thrilled) to (?:extend|offer you|make you)\b/, "says it is pleased to extend an offer"),
  R("offer-letter", /\b(?:offer letter|offer of employment|employment offer|formal offer|verbal offer|written offer)\b/, "mentions an offer letter or offer of employment"),
  R("offer-extend", /\bextend(?:ing)? (?:you )?an offer\b/, "says it is extending an offer"),
];
// Later rounds: suggests "interview" (or a note when they are already there).
const INTERVIEW = [
  R("int-round", /\b(?:technical|final|onsite|on-site|panel|hiring manager|second|2nd|third|3rd|next|virtual onsite|loop|team) (?:round |stage )?interviews?\b/, "names a later interview round"),
  R("int-meet-team", /\bmeet (?:with )?(?:the|our) (?:team|hiring manager)\b/, "invites them to meet the team or hiring manager"),
  R("int-assessment", /\b(?:take[- ]home|technical assessment|coding (?:challenge|exercise)|skills assessment)\b/, "names a technical assessment"),
];
// First contact to talk: suggests "screen".
const INVITE = [
  R("inv-schedule", /\b(?:schedule|set up|book|arrange|find) (?:a|an|some|the|your) (?:time|call|interview|phone|video|chat|conversation|meeting|screen)\b/, "asks to schedule a call or interview"),
  R("inv-availability", /\b(?:your|share (?:your|some)|send (?:me|us) (?:your|some)|what is your|what's your|what are your) (?:availability|available times)\b|\bwhen (?:are|would) you (?:be )?(?:available|free)\b/, "asks for their availability"),
  R("inv-like-to", /\b(?:would|'d) (?:like|love) to (?:invite you|speak with you|chat with you|talk with you|connect with you|set up|schedule|move you forward|move forward with you)\b/, "says it would like to talk or schedule"),
  R("inv-invite", /\binvit(?:e|ing) you to (?:a|an|interview|speak|chat|meet|the next)\b/, "invites them to interview or talk"),
  R("inv-screen", /\b(?:phone|recruiter|initial|intro(?:ductory)?|first[- ]round) (?:screen|call|interview|conversation)\b/, "names a phone or recruiter screen"),
  R("inv-link", /\b(?:calendly\.com|goodtime\.io|cal\.com\/|ashbyhq\.com\/[^\s]*schedul|greenhouse\.io\/[^\s]*schedul|use the link below to (?:schedule|book|pick))/, "carries a scheduling link"),
  R("inv-calendar", /^(?:invitation|updated invitation|confirmed):/, "is a calendar invitation"),
  R("inv-interview-scheduled", /\binterview (?:invitation|request|confirmation|scheduled|confirmed)\b/, "is an interview invitation or confirmation"),
];
const RECEIVED = [
  R("rcv-thanks-applying", /\bthank(?:s| you) for (?:applying|your application|submitting your application|your interest in (?:joining|the|our|working))\b/, "thanks them for applying"),
  R("rcv-received", /\b(?:we(?:'ve| have)? received|has been received|have received|was received|was sent to|was submitted|has been submitted|successfully submitted|successfully applied)\b/, "confirms an application was received or sent"),
  R("rcv-under-review", /\b(?:application|candidacy) is (?:now )?(?:under review|being reviewed)\b/, "says the application is under review"),
];
// Recruiter inbound: someone pitching a role. Needs two signals (one from
// SELF/PITCH and one ROLE), or one from a LinkedIn InMail sender.
const RECRUITER_SELF = [
  R("rec-self-id", /\bi(?:'m| am) (?:a|an|the) (?:\w+ ){0,3}(?:recruiter|sourcer|talent (?:partner|acquisition|advisor|specialist|lead)|recruiting (?:partner|lead|manager))\b/, "the sender says they are a recruiter"),
  R("rec-came-across", /\b(?:came across|found|saw|reviewed|was impressed by|was looking at) your (?:profile|background|resume|experience|linkedin)\b/, "says they came across their profile"),
  R("rec-background-fit", /\byour (?:background|experience|profile|skill ?set) (?:looks|seems|caught|stood out|is (?:a )?(?:great|strong|good)|would be|aligns|matches)\b/, "says their background fits a role"),
  R("rec-open-to", /\b(?:would you be|are you|might you be) (?:open|interested) (?:to|in)\b|\bopen to (?:new )?(?:opportunities|a conversation|hearing|exploring)\b/, "asks if they are open to a role"),
  R("rec-hiring-for", /\b(?:i(?:'m| am)|we(?:'re| are)) (?:currently )?(?:recruiting|hiring|looking|searching) for (?:a|an|the|our|my client)\b/, "says they are hiring for a role"),
  R("rec-agency", /\b(?:my client|our client|staffing (?:agency|firm)|recruiting (?:agency|firm)|talent (?:agency|firm)|on behalf of (?:a|our|my) client)\b/, "names an agency or client"),
];
const RECRUITER_ROLE = [
  R("rec-role", /\b(?:opportunity|opportunities|role|position|opening|req|requisition|job description|contract|contract[- ]to[- ]hire|full[- ]time|w2|c2h|engineer|administrator|architect|manager|director)\b/, "names a role or opportunity"),
];

const firstHits = (rules, text) => rules.filter((r) => r.re.test(text)).map((r) => ({ rule: r.id, why: r.why, quote: quoteOf(r.re, text) }));
function quoteOf(re, text) {
  const m = text.match(re);
  if (!m) return null;
  const a = Math.max(0, m.index - 50);
  const b = Math.min(text.length, m.index + m[0].length + 50);
  return `${a ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}`;
}
const norm = (s) => String(s ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

// ---- pass 1: headers + snippet ---------------------------------------------------
/**
 * screen(meta, ctx) -> { keep, fetchBody, why }. `meta` is mime.summarize()
 * of a metadata-format message. Drops the user's own mail, chats, spam and trash.
 */
export function screen(meta, ctx) {
  const labels = meta.labels ?? [];
  if (labels.some((l) => ["SENT", "DRAFT", "SPAM", "TRASH", "CHAT"].includes(l))) return { keep: false, why: "their own, a chat, spam or trash" };
  if (ctx.self && meta.from?.email === ctx.self) return { keep: false, why: "from themselves" };
  const s = senderClass(meta.from, ctx.apps);
  const text = norm(`${meta.subject} ${meta.snippet}`);
  if (s.cls === "ats" || s.cls === "company") return { keep: true, fetchBody: true, why: s.why };
  if (s.cls === "job_board") {
    // An alert is kept from its headers; mail about an application or from a
    // person gets its body read.
    const personal = LINKEDIN_INMAIL.test((meta.from?.email ?? "").split("@")[0]) || /indeedemail\.com$/.test(meta.from?.domain ?? "");
    const aboutApp = /\b(?:your application|application (?:was|has been)|applied|update on your|viewed your)\b/.test(text);
    return { keep: true, fetchBody: personal || aboutApp, why: s.why };
  }
  // Anyone else: only a recruiter-looking message is worth a body read.
  // Newsletters and promotions are not recruiter inbound.
  if (meta.list_id || /bulk|list/i.test(meta.precedence ?? "") || labels.includes("CATEGORY_PROMOTIONS")) return { keep: false, why: "a list or promotion" };
  const self = firstHits(RECRUITER_SELF, text);
  const role = firstHits(RECRUITER_ROLE, text);
  const named = ctx.apps.some((a) => companyNames(a.company).some((n) => nameRegex(n).test(`${meta.subject}`)));
  if (self.length || (role.length && /\b(?:recruit|talent|hiring|staffing)\b/.test(text)) || named) {
    return { keep: true, fetchBody: true, why: self[0]?.why ?? (named ? "the subject names a pipeline company" : "recruiting words in the subject or preview") };
  }
  return { keep: false, why: "no job signal in the sender, subject or preview" };
}

// ---- matching mail to an application -------------------------------------------
const TITLE_STOP = new Set(["senior", "sr", "lead", "staff", "principal", "engineer", "engineering", "the", "and", "of", "for", "a", "an", "to", "in", "ii", "iii", "remote", "us", "usa", "professional", "services"]);
const titleTokens = (t) => norm(t).split(/[^a-z0-9+#]+/).filter((w) => w.length > 1 && !TITLE_STOP.has(w));

/** Which of `apps` (one company) this text is about: { app, why } | { candidates, why } */
export function pickApplication(apps, text) {
  if (apps.length === 1) return { app: apps[0], why: null };
  const t = norm(text);
  const scored = apps.map((a) => {
    const full = norm(a.title).replace(/[^a-z0-9+# ]+/g, " ").replace(/\s+/g, " ").trim();
    const flat = t.replace(/[^a-z0-9+# ]+/g, " ").replace(/\s+/g, " ");
    const phrase = full.length > 8 && flat.includes(full);
    const toks = titleTokens(a.title);
    const hit = toks.filter((w) => kwRegex(w).test(t)).length;
    return { a, phrase, score: (phrase ? 100 : 0) + hit, of: toks.length, hit };
  });
  scored.sort((x, y) => y.score - x.score);
  const [best, next] = scored;
  if (best.score > 0 && best.score > next.score) {
    return { app: best.a, why: best.phrase ? `names the job title "${best.a.title}"` : `matches ${best.hit} of ${best.of} distinctive words of the title "${best.a.title}" (the other ${apps.length - 1} ${apps.length === 2 ? "application matches" : "match"} fewer)` };
  }
  return { candidates: apps, why: `${apps.length} applications at ${apps[0].company} and the mail does not say which` };
}

/** Pipeline company named in an ATS or board message: { apps, why } | null */
function companyNamed(m, apps) {
  const places = [
    ["sender name", m.from?.name ?? ""],
    ["subject", m.subject ?? ""],
    ["body", String(m.body ?? m.snippet ?? "").slice(0, 3000)],
  ];
  for (const [where, text] of places) {
    const hit = apps.filter((a) => companyNames(a.company).some((n) => nameRegex(n).test(text)));
    if (hit.length) {
      const company = hit[0].company;
      return { apps: hit.filter((a) => a.company === company), why: `the ${where} names ${company}` };
    }
  }
  return null;
}

// ---- recruiter inbound: tracks, pay, location -----------------------------------
function trackMatches(text, ctx) {
  const t = norm(text);
  const out = [];
  for (const [id, tr] of Object.entries(ctx.tracks ?? {})) {
    const hits = (tr.title_keywords ?? []).filter((k) => kwRegex(k.toLowerCase()).test(t));
    if (hits.length) out.push({ track: id, terms: hits.slice(0, 4) });
  }
  const excluded = (ctx.title_exclude ?? []).filter((k) => kwRegex(k.toLowerCase()).test(t));
  return { matches: out, excluded };
}

// Location from a recruiter's prose: an explicit "Location:" line is judged
// with the scrape filter (per listed location); otherwise only clear
// words count. Unknown is a fine answer: they ask on the call.
function locationVerdict(text, ctx) {
  const ok = ctx.locationOk ?? makeLocationFilter(ctx.location ?? {});
  const line = String(text).match(/^\s*(?:\*\*)?(?:location|work location|based in|office)(?:\*\*)?\s*[:\-]\s*(.{2,120})$/im);
  if (line) {
    const loc = line[1].trim();
    return ok(loc) ? { verdict: "ok", why: `location line "${loc}" passes the location rules` } : { verdict: "out", why: `location line "${loc}" is outside the location rules` };
  }
  const t = norm(text);
  if (/\b(?:fully remote|100% remote|remote[- ](?:first|friendly|role|position|opportunity)|work from home|remote (?:within|in) the (?:us|united states))\b/.test(t)) return { verdict: "ok", why: "says the role is remote" };
  const metro = (ctx.location?.metro_keywords ?? []).find((k) => ok(k) && kwRegex(k.toLowerCase()).test(t));
  if (metro) return { verdict: "ok", why: `names ${metro}, within the drive radius` };
  if (/\b(?:onsite|on-site|hybrid|in office|in-office)\b/.test(t)) return { verdict: "unknown", why: "on-site or hybrid, and no town within the radius is named" };
  return { verdict: "unknown", why: "no location stated" };
}

// ---- pass 2: the verdict ---------------------------------------------------------
/**
 * classify(m, ctx) -> record | null. `m`: mime.summarize() plus `body`.
 * ctx: { apps, tracks, title_exclude, location, locationOk?, compFloor, self }.
 */
export function classify(m, ctx) {
  const reasons = [];
  const sender = senderClass(m.from, ctx.apps);
  if (sender.cls === "other" && sender.why) return null; // LinkedIn social mail
  if (sender.why) reasons.push({ rule: `sender-${sender.cls}`, why: sender.why });
  const text = norm(`${m.subject}\n${m.body ?? m.snippet ?? ""}`);
  const subjectText = norm(m.subject);

  // Which application: the sender's domain, else a company the mail names.
  let company = null;
  let app = null;
  let candidates = [];
  if (sender.cls === "company") {
    const byDomain = companyByDomain(m.from.domain, ctx.apps);
    company = byDomain.company;
    const pick = pickApplication(byDomain.apps, `${m.subject}\n${m.body ?? m.snippet ?? ""}`);
    app = pick.app ?? null;
    candidates = pick.candidates ?? [];
    if (pick.why) reasons.push({ rule: app ? "match-title" : "match-ambiguous", why: pick.why });
  } else {
    // For ATS and board mail, and for anyone else, a named pipeline company
    // links the message. Freemail recruiters naming a company count too.
    const named = companyNamed(m, ctx.apps);
    if (named) {
      company = named.apps[0].company;
      reasons.push({ rule: "match-company", why: named.why });
      const pick = pickApplication(named.apps, `${m.subject}\n${m.body ?? m.snippet ?? ""}`);
      app = pick.app ?? null;
      candidates = pick.candidates ?? [];
      if (pick.why) reasons.push({ rule: app ? "match-title" : "match-ambiguous", why: pick.why });
    }
  }
  const linked = !!(app || candidates.length);

  // What it says. Rejection outranks everything: rejections thank you for
  // your interest and mention the interview you had.
  const rej = firstHits(REJECTION, text);
  const off = firstHits(OFFER, text);
  const intv = firstHits(INTERVIEW, text);
  const inv = firstHits(INVITE, subjectText).concat(firstHits(INVITE, text)).filter((h, i, a) => a.findIndex((x) => x.rule === h.rule) === i);
  const rcv = firstHits(RECEIVED, text);
  let kind = null;
  let hits = [];
  if (rej.length) [kind, hits] = ["rejection", rej];
  else if (off.length && linked) [kind, hits] = ["offer", off];
  else if (intv.length && (inv.length || linked)) [kind, hits] = ["interview", [...intv, ...inv]];
  else if (inv.length && (linked || sender.cls === "ats" || sender.cls === "company")) [kind, hits] = ["invite", inv];
  else if (rcv.length && (linked || sender.cls === "ats" || sender.cls === "job_board" || sender.cls === "company")) [kind, hits] = ["received", rcv];

  // A pitch for a new role (not mail about one they applied to).
  const recSelf = firstHits(RECRUITER_SELF, text);
  const recRole = firstHits(RECRUITER_ROLE, text);
  const inmail = LINKEDIN_INMAIL.test((m.from?.email ?? "").split("@")[0]) || /indeedemail\.com$/.test(m.from?.domain ?? "");
  const isPitch = recRole.length && (recSelf.length >= 1) && (recSelf.length >= 2 || inmail || sender.cls === "other" || sender.cls === "job_board");
  if ((!kind || (kind === "invite" && !linked)) && isPitch && sender.cls !== "ats") {
    kind = "recruiter";
    hits = [...recSelf, recRole[0]];
  }

  if (!kind) {
    if (sender.cls === "ats" || sender.cls === "company") kind = "update";
    else if (sender.cls === "job_board") kind = linked ? "update" : "job_board";
    else return null; // a stranger's mail with no recruiting signal: not job mail
  }
  reasons.push(...hits.slice(0, 4).map((h) => ({ rule: h.rule, why: h.why, ...(h.quote ? { quote: h.quote } : {}) })));

  const rec = { kind, sender_class: sender.cls, company, application_slug: app?.slug ?? null, candidates: candidates.map((a) => a.slug), reasons, tracks: [], pay: null, location: null };

  if (kind === "recruiter") {
    const full = `${m.subject}\n${m.body ?? m.snippet ?? ""}`;
    const tm = trackMatches(full, ctx);
    rec.tracks = tm.matches.map((x) => x.track);
    if (tm.matches.length) rec.reasons.push({ rule: "track", why: tm.matches.map((x) => `track ${x.track.toUpperCase()}: ${x.terms.join(", ")}`).join("; ") });
    else rec.reasons.push({ rule: "track-none", why: "names no title from their tracks" });
    if (tm.excluded.length) rec.reasons.push({ rule: "title-exclude", why: `also names excluded titles: ${tm.excluded.join(", ")}` });
    const pay = parsePay(full);
    if (pay) {
      const floor = Number(ctx.compFloor ?? 0);
      const below = pay.annual_max != null && floor && pay.annual_max < floor;
      rec.pay = { label: payLabel(pay), annual_min: pay.annual_min, annual_max: pay.annual_max, below_floor: !!below };
      rec.reasons.push({ rule: below ? "pay-below-floor" : "pay", why: below ? `pay ${payLabel(pay)} tops out under the $${floor.toLocaleString("en-US")} floor` : `pay ${payLabel(pay)}` });
    }
    rec.location = locationVerdict(full, ctx);
    rec.reasons.push({ rule: `location-${rec.location.verdict}`, why: rec.location.why });
    if (!company && m.from?.domain && !FREEMAIL.has(m.from.domain) && !domainIs(m.from.domain, JOB_BOARD_DOMAINS)) rec.company = guessCompany(m);
  }
  return rec;
}

// Recruiter's firm, for the "add contact" action: their signature's domain.
function guessCompany(m) {
  const label = domainLabel(m.from.domain);
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : null;
}

// suggestStage (what a kind of mail suggests for a stage) lives in the data
// layer, app/src/lib/db/mail.mjs, because Today reads it too.
export { suggestStage } from "../../app/src/lib/db/mail.mjs";
