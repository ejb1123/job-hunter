// The ATS report engine: one deterministic report per (posting, resume).
// No LLM anywhere; every line of a report traces to a rule in this file.
//
// What it measures follows published primary sources, not resume-tool
// folklore:
//   parse      Greenhouse's documented parse-failure list [A]
//   rubric     recruiter-facing AI scoring against must-haves, as Workable
//              and Greenhouse describe it [A mechanism]: orders the queue,
//              never rejects
//   knockouts  application-form questions, the only documented auto-reject [A]
//   typos      strongest resume-level predictor in Lerner's data [B]
// There is deliberately no generic "ATS match %": that number is [C].
//
// The resume is read the way an ATS reads it: out of the rendered PDF with
// pdftotext, the same extraction the render gate uses. The markdown source is
// used only to know which lines are headings, entries and dates.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  ROOT, OUT, q, getProfile, getSettings, loadBank, loadSources, getWorksheet, getPosting, getApplication,
  getVariant, listVariants, resumeHash, atsInputHash, findAtsReport, saveAtsReport,
  ATS_ENGINE, ATS_WEIGHTS, ATS_FORMULA, ATS_MIN_ROWS, WORK_AUTH_LABEL,
} from "./common.mjs";
import { ATS_TERMS } from "./lexicon.mjs";
import { extractRequirements } from "./requirements.mjs";
import { makeLocationFilter } from "./location.mjs";
import { parsePay, payLabel, cleanPayText } from "../../app/src/lib/pay.mjs";

export { ATS_ENGINE };
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });

// =========================================================== term matching

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function formRegex(form) {
  if (form.startsWith("re:")) return new RegExp(form.slice(3), "g"); // case-sensitive by design
  const body = form.trim().split(/[\s-]+/).map(escRe).join("[\\s-]*");
  const wordy = /[a-z0-9]$/i.test(form);
  return new RegExp(`(?<![A-Za-z0-9])${body}${wordy ? "s?" : ""}(?![A-Za-z0-9${wordy ? "+#" : ""}])`, "gi");
}
const COMPILED = ATS_TERMS.flatMap((term) =>
  term.forms.map((form) => ({ term, form, re: formRegex(form), len: form.replace(/^re:/, "").length }))
).sort((a, b) => b.len - a.len);
const TERM_BY_LABEL = new Map(ATS_TERMS.map((t) => [t.label, t]));

/** How two spellings compare: "K8s" and "k8s" are the same wording, "Kubernetes" is not. */
const surfaceKey = (s) => s.toLowerCase().replace(/[\s-]+/g, "").replace(/(?<=[a-z]{3})s$/, "");

/**
 * Every vocabulary term in `text`, longest spelling first, each stretch of
 * text claimed once ("SQL Server" is not also "SQL"). Map: label -> Set of
 * the spellings found.
 */
export function findTerms(text) {
  let work = String(text ?? "");
  const found = new Map();
  for (const { term, re } of COMPILED) {
    re.lastIndex = 0;
    let hit = false;
    work = work.replace(re, (m) => {
      hit = true;
      (found.get(term.label) ?? found.set(term.label, new Set()).get(term.label)).add(m.trim());
      return " ".repeat(m.length);
    });
    if (!hit) continue;
  }
  return found;
}

/**
 * The spellings of ONE term in `text`, without the claim-once rule. Used on
 * the resume and the bank: "Windows Server" on a resume does say Windows, and
 * a posting that asks for Windows should find it. (The claim-once rule is for
 * the posting side, where it stops one phrase becoming two rubric terms.)
 */
export function termIn(text, term) {
  const out = new Set();
  for (const form of term.forms) {
    const re = formRegex(form);
    for (const m of String(text ?? "").matchAll(re)) out.add(m[0].trim());
  }
  return [...out];
}

// =========================================================== resume: markdown structure

const NEEDED = /[ \t]*\[NEEDED:[^\]]*\]/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const plain = (s) => s.replace(/\*\*(.+?)\*\*/g, "$1");

/** The same constrained structure scripts/lib/render_resume.py parses. */
export function parseResumeMarkdown(md) {
  const doc = { name: null, contact: null, sections: [] };
  let cur = null;
  let para = [];
  const flush = () => {
    const text = para.join(" ").trim();
    para = [];
    if (!text) return;
    if (cur) cur.blocks.push({ kind: "para", text: plain(text) });
    else if (doc.contact == null) doc.contact = plain(text);
  };
  for (const raw of String(md ?? "").replace(HTML_COMMENT, "").replace(NEEDED, "").split("\n")) {
    const line = raw.trim();
    if (!line) flush();
    else if (line.startsWith("### ")) {
      flush();
      const m = line.match(/^###\s+(.*?)\s*(?:\(([^)]*)\))?\s*$/);
      cur?.blocks.push({ kind: "entry", text: plain(m[1]), dates: m[2] ?? "" });
    } else if (line.startsWith("## ")) {
      flush();
      cur = { title: plain(line.slice(3).trim()), blocks: [] };
      doc.sections.push(cur);
    } else if (line.startsWith("# ")) {
      flush();
      if (doc.name == null) doc.name = plain(line.slice(2).trim());
    } else if (line.startsWith("- ")) {
      flush();
      const t = line.slice(2).trim().replace(/[\s—–,-]+$/, "");
      if (t.replace(/[\s—–,-]/g, "")) cur?.blocks.push({ kind: "bullet", text: plain(t) });
    } else para.push(line);
  }
  flush();
  return doc;
}

// Section names an ATS parser recognizes, by what they hold.
const SECTION_CLASS = [
  ["experience", /^(?:professional |work |relevant |employment )?(?:experience|employment|work history)$|^employment history$|^career history$/i],
  ["projects", /^(?:selected |personal |side |key )?projects?$/i],
  ["skills", /^(?:technical |core |key )?(?:skills|competencies|technologies)(?: (?:&|and) \w+)?$|^skills summary$/i],
  ["summary", /^(?:professional |career |executive )?(?:summary|profile|objective)$|^about$/i],
  ["education", /^education(?: (?:&|and) \w+)?$/i],
  ["certifications", /^(?:certifications?|licenses?(?: (?:&|and) certifications?)?)$/i],
];
export const sectionClass = (title) => SECTION_CLASS.find(([, re]) => re.test(String(title).trim()))?.[0] ?? "other";

const normLine = (s) =>
  String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** Cut the extracted PDF text into the resume's sections by its heading lines. */
export function segmentPdfText(pdfText, doc) {
  const titles = new Map(doc.sections.map((s) => [normLine(s.title).toLowerCase(), s.title]));
  const segs = [{ title: null, cls: "header", lines: [] }];
  for (const raw of pdfText.replace(/\f/g, "\n").split("\n")) {
    const line = normLine(raw);
    if (!line) continue;
    const t = titles.get(line.toLowerCase());
    if (t && !segs.some((s) => s.title === t)) segs.push({ title: t, cls: sectionClass(t), lines: [] });
    else segs[segs.length - 1].lines.push(line);
  }
  return segs;
}

// =========================================================== PDF extraction

function pdfFacts(pdf) {
  const text = run("pdftotext", ["-enc", "UTF-8", pdf, "-"]).stdout ?? "";
  const info = run("pdfinfo", [pdf]).stdout ?? "";
  const images = (run("pdfimages", ["-list", pdf]).stdout ?? "").split("\n").slice(2).filter((l) => l.trim()).length;
  const fonts = (run("pdffonts", [pdf]).stdout ?? "").split("\n").slice(2).filter((l) => l.trim());
  const bbox = run("pdftotext", ["-enc", "UTF-8", "-bbox-layout", pdf, "-"]).stdout ?? "";
  const pages = [];
  for (const pm of bbox.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const lines = [];
    for (const lm of pm[3].matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/line>/g)) {
      const words = [...lm[5].matchAll(/<word [^>]*>([^<]*)<\/word>/g)].map((w) =>
        w[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      );
      lines.push({ x0: +lm[1], y0: +lm[2], x1: +lm[3], y1: +lm[4], words, text: words.join(" ") });
    }
    pages.push({ width: +pm[1], height: +pm[2], lines });
  }
  return {
    text,
    pages,
    pageCount: Number(info.match(/^Pages:\s+(\d+)/m)?.[1] ?? pages.length),
    bytes: fs.statSync(pdf).size,
    images,
    fonts,
    fontsNotEmbedded: fonts.filter((l) => /\s(no)\s+(?:yes|no)\s+(?:yes|no)\s+\d+\s+\d+\s*$/.test(l)).length,
  };
}

/**
 * The PDF an ATS would receive for this resume text. The registered render is
 * used when it is the current one (same markdown, gate recorded, still on
 * disk under out/); otherwise the markdown is rendered into a private cache
 * through the same renderer and gate, without registering anything.
 */
export function resolveResumePdf({ key, markdown, registered = null, app = false }) {
  const hash = resumeHash(markdown);
  if (
    registered && registered.path.startsWith("out/") && registered.checks != null &&
    fs.existsSync(path.join(ROOT, registered.path)) && registered.current
  ) {
    return { hash, pdf: path.join(ROOT, registered.path), source: "registered", checks: registered.checks, rel: registered.path };
  }
  const dir = path.join(OUT, ".ats", `${key.replace(/[^a-z0-9._-]/gi, "_").slice(0, 60)}-${hash.slice(0, 12)}`);
  const pdf = path.join(dir, "resume.pdf");
  const resultPath = path.join(dir, "result.json");
  if (!fs.existsSync(pdf) || !fs.existsSync(resultPath)) {
    fs.mkdirSync(dir, { recursive: true });
    const md = path.join(dir, "resume.md");
    fs.writeFileSync(md, markdown);
    const res = run(
      "uv",
      ["run", "--quiet", "--script", path.join(ROOT, "scripts", "lib", "render_resume.py"), md,
        "--out-dir", dir, "--stem", "resume", "--json", resultPath, ...(app ? ["--app"] : [])],
      { cwd: ROOT }
    );
    if (!fs.existsSync(pdf) || !fs.existsSync(resultPath)) {
      throw new Error(`could not render the resume for the ATS check: ${(res.stderr || res.stdout || res.error?.message || "").trim().slice(-400)}`);
    }
  }
  const result = JSON.parse(fs.readFileSync(resultPath, "utf8"))[0];
  return { hash, pdf, source: "cache-render", checks: result.checks, rel: path.relative(ROOT, pdf) };
}

// =========================================================== 1. parse check

const DATE_RANGE =
  /^(?:(?:\d{1,2}\/)?\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4})\s*(?:[–—-]|to)\s*(?:present|current|now|(?:\d{1,2}\/)?\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4})$/i;

/** Years covered by dated roles: earliest start to latest end (Present = today). */
export function datedSpanYears(entries) {
  const pts = [];
  for (const e of entries) {
    const m = String(e.dates).match(/(?:(\d{1,2})\/)?(\d{4})\s*(?:[–—-]|to)\s*(present|current|now|(?:(\d{1,2})\/)?(\d{4}))/i);
    if (!m) continue;
    const start = new Date(Number(m[2]), Number(m[1] ?? 1) - 1, 1);
    const end = m[5] ? new Date(Number(m[5]), Number(m[4] ?? 12) - 1, 28) : new Date();
    pts.push([start, end]);
  }
  if (!pts.length) return null;
  const lo = Math.min(...pts.map((p) => p[0].getTime()));
  const hi = Math.max(...pts.map((p) => p[1].getTime()));
  return Math.round(((hi - lo) / (365.25 * 86400000)) * 10) / 10;
}

function parseCheck({ doc, facts, gate, profile, pdfSource }) {
  const items = [];
  const add = (key, label, status, detail = "") => items.push({ key, label, status, detail });
  const text = facts.text;
  const flat = normLine(text);
  const lower = flat.toLowerCase();

  // -- text-extractable
  const srcWords = doc.sections
    .flatMap((s) => s.blocks.map((b) => b.text))
    .join(" ")
    .match(/[A-Za-z][A-Za-z0-9+#.-]{3,}/g) ?? [];
  const uniq = [...new Set(srcWords.map((w) => w.toLowerCase().replace(/[.-]+$/, "")))];
  const lost = uniq.filter((w) => !lower.includes(w));
  const recovered = uniq.length ? 1 - lost.length / uniq.length : 0;
  if (flat.length < 400) add("text", "Text-based PDF", "fail", `only ${flat.length} characters extract: this is an image or an empty text layer`);
  else if (recovered < 0.98) add("text", "Text-based PDF", recovered < 0.9 ? "fail" : "warn", `${lost.length} of ${uniq.length} source words do not extract, e.g. ${lost.slice(0, 5).join(", ")}`);
  else add("text", "Text-based PDF", "pass", `${flat.length.toLocaleString("en-US")} characters extract; ${uniq.length - lost.length} of ${uniq.length} distinct source words recovered${facts.fontsNotEmbedded ? `; ${facts.fontsNotEmbedded} font(s) not embedded` : ", fonts embedded"}`);

  // -- single column, reading order (the render gate's own checks + geometry)
  const gateFails = (gate ?? []).filter((c) => !c.ok);
  let side = 0;
  let tableRows = 0;
  for (const pg of facts.pages) {
    const ls = pg.lines;
    for (let i = 0; i < ls.length; i++) {
      const row = ls.filter((o) => Math.min(o.y1, ls[i].y1) - Math.max(o.y0, ls[i].y0) > 0.5 * Math.min(o.y1 - o.y0, ls[i].y1 - ls[i].y0));
      const wordy = row.filter((o) => o.words.length >= 3);
      if (wordy.length >= 2 && wordy[0] === ls[i]) {
        const sorted = [...wordy].sort((a, b) => a.x0 - b.x0);
        if (sorted.some((o, k) => k > 0 && o.x0 - sorted[k - 1].x1 > 18)) side++;
      }
      if (row.length >= 3 && row[0] === ls[i]) tableRows++;
    }
  }
  if (gateFails.length) {
    add("order", "Single column, reading order", "fail", `the render gate failed: ${gateFails.map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ""}`).join("; ")}`);
  } else if (side >= 3) {
    add("order", "Single column, reading order", "fail", `${side} places where two blocks of text sit side by side: a columned layout`);
  } else {
    add("order", "Single column, reading order", side ? "warn" : "pass",
      `${gate ? `render gate passed (${gate.length} checks: headings in sequence, every bullet recovered)` : "no gate result"}${side ? `; ${side} line(s) with side-by-side text` : "; no side-by-side text blocks"}`);
  }

  // -- contact in the body
  const first = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6).join(" \n ");
  const phoneDigits = String(profile?.phone ?? "").replace(/\D/g, "");
  const want = [
    ["name", doc.name, (t) => !!doc.name && normLine(t).toLowerCase().includes(normLine(doc.name).toLowerCase())],
    ["email", profile?.email, (t) => /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t) && (!profile?.email || t.toLowerCase().includes(profile.email.toLowerCase()))],
    ["phone", profile?.phone, (t) => (phoneDigits ? t.replace(/\D/g, "").includes(phoneDigits) : /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(t))],
  ];
  const missingAnywhere = want.filter(([, , test]) => !test(text)).map(([k]) => k);
  const missingTop = want.filter(([, , test]) => !test(first)).map(([k]) => k);
  const p1 = facts.pages[0];
  const contactLine = p1?.lines.find((l) => /@/.test(l.text));
  const margin = contactLine && p1 ? Math.min(contactLine.y0, p1.height - contactLine.y1) : null;
  const repeated = facts.pages.length > 1 && facts.pages.slice(1).every((pg) => pg.lines.some((l) => /@/.test(l.text)));
  if (missingAnywhere.length) add("contact", "Name, email, phone in the body", "fail", `not found in the extracted text: ${missingAnywhere.join(", ")}`);
  else if (repeated) add("contact", "Name, email, phone in the body", "fail", "the contact line repeats on every page, which is how a header or footer extracts");
  else if (missingTop.length) add("contact", "Name, email, phone in the body", "warn", `present, but not in the first lines a parser reads: ${missingTop.join(", ")}`);
  else if (margin != null && margin < 24) add("contact", "Name, email, phone in the body", "warn", `the contact line sits ${Math.round(margin)}pt from the page edge, inside the usual header/footer margin`);
  else add("contact", "Name, email, phone in the body", "pass", `first lines of page 1, in reading order${margin != null ? `, ${Math.round(margin)}pt inside the page edge` : ""}`);

  // -- section headings
  const classes = doc.sections.map((s) => ({ title: s.title, cls: sectionClass(s.title) }));
  const notFound = doc.sections.filter((s) => !text.split("\n").some((l) => normLine(l).toLowerCase() === normLine(s.title).toLowerCase()));
  const has = (c) => classes.some((x) => x.cls === c);
  const odd = classes.filter((x) => x.cls === "other").map((x) => x.title);
  const notes = [];
  let st = "pass";
  if (!has("experience")) { st = "fail"; notes.push("no Experience section a parser would recognize"); }
  if (!has("skills")) { if (st === "pass") st = "warn"; notes.push("no Skills section"); }
  if (notFound.length) { st = "fail"; notes.push(`heading(s) do not extract on their own line: ${notFound.map((s) => s.title).join(", ")}`); }
  if (odd.length) { if (st === "pass") st = "warn"; notes.push(`non-standard heading(s): ${odd.join(", ")}`); }
  if (has("education") || has("certifications")) {
    notes.push("has an Education or Certifications section: check every line of it against the bank");
  } else {
    notes.push("no Education section: the ATS Education fields stay empty (see Knockouts when the posting asks for a degree)");
  }
  add("sections", "Standard section headings", st, `${classes.map((x) => x.title).join(" · ")}. ${notes.join("; ")}`);

  // -- dates per role
  const roleEntries = [];
  for (const s of doc.sections) {
    const cls = sectionClass(s.title);
    if (cls !== "experience" && cls !== "projects") continue;
    for (const b of s.blocks) if (b.kind === "entry") roleEntries.push({ ...b, cls });
  }
  const pdfLines = text.split("\n").map(normLine);
  const bad = [];
  const soft = [];
  for (const e of roleEntries) {
    const d = normLine(e.dates);
    const idx = pdfLines.findIndex((l) => l.includes(normLine(e.text)));
    const near = idx >= 0 && pdfLines.slice(idx, idx + 2).join(" ").includes(d);
    if (!d) (e.cls === "experience" ? bad : soft).push(`${clip(e.text, 50)}: no dates`);
    else if (!DATE_RANGE.test(d)) (e.cls === "experience" ? bad : soft).push(`${clip(e.text, 50)}: "${d}" is not a start-to-end range`);
    else if (!near) soft.push(`${clip(e.text, 50)}: the dates extract away from the role line`);
  }
  const expCount = roleEntries.filter((e) => e.cls === "experience").length;
  if (!expCount) add("dates", "Dates parseable per role", "fail", "no role entries under Experience");
  else if (bad.length) add("dates", "Dates parseable per role", "fail", bad.concat(soft).join("; "));
  else add("dates", "Dates parseable per role", soft.length ? "warn" : "pass",
    soft.length ? soft.join("; ") : `${roleEntries.length} entries, each with a start-to-end range next to its title`);

  // -- tables, images, letter-spacing
  const spaced = text.match(/(?:\b[A-Za-z] ){4,}[A-Za-z]\b/);
  const ti = [];
  let tst = "pass";
  if (facts.images) { tst = "fail"; ti.push(`${facts.images} embedded image(s)`); }
  if (tableRows >= 3) { tst = "fail"; ti.push(`${tableRows} rows laid out in three or more cells: a table`); }
  if (spaced) { tst = "fail"; ti.push(`letter-spaced text ("${spaced[0].trim()}")`); }
  add("tables", "No tables, images or letter-spaced text", tst,
    ti.length ? ti.join("; ") : "no embedded images, no table-like rows, no letter-spaced text (as far as extraction can tell)");

  // -- size and pages
  const kb = Math.round(facts.bytes / 1024);
  const sizeBad = facts.bytes > 2.5 * 1024 * 1024;
  add("size", "File size and page count", sizeBad ? "fail" : facts.pageCount > 2 ? "warn" : "pass",
    `${kb} KB (Greenhouse parses files under 2.5 MB), ${facts.pageCount} page${facts.pageCount === 1 ? "" : "s"}${facts.pageCount > 2 ? ": long for a resume" : ""}`);

  const status = items.some((i) => i.status === "fail") ? "fail" : items.some((i) => i.status === "warn") ? "warn" : "pass";
  return { status, items, pdf_source: pdfSource };
}

// =========================================================== 5. typos

// Words aspell's dictionary lacks that are ordinary in this field. Product
// and vendor names come from the vocabulary and the bank instead.
const JARGON = `failover netboot simulcast datacenter hyperconverged runbook runbooks playbook playbooks backbone
  multi mesh endpoint endpoints uptime downtime keyframe repo repos config configs dev ops infra admin
  onboarding onboarded rollout rollouts namespace namespaces microservice microservices toolchain
  hypervisor hypervisors virtualization virtualized containerized provisioned provisioning diskless
  mTLS gRPC sysadmin telemetry observability scalable scalability geo metro metros cutover
  untrusted misconfiguration misconfigurations decommissioned preregistered ingest transcoding
  encoder encoders decode decoders bitrate fleetwide plugin plugins codebase frontend backend
  hardcoded changelog airgapped orchestrator orchestrators scheduler schedulers webhook webhooks
  mainboard motherboard integrations anycast stateful stateless truthed unicast multicast failback rebalancing reimaging reimaged`
  .split(/\s+/).filter(Boolean);

function buildAllowlist(bank, profile, doc) {
  const allow = new Set(JARGON.map((w) => w.toLowerCase()));
  const addWords = (s) => {
    for (const w of String(s ?? "").match(/[A-Za-z][A-Za-z']+/g) ?? []) allow.add(w.toLowerCase());
  };
  for (const t of ATS_TERMS) for (const f of t.forms) addWords(f.replace(/^re:/, "").replace(/\\[bsd]|\(\?[^)]*\)|[\\^$?*+()[\]|]/g, " "));
  for (const t of ATS_TERMS) addWords(t.label);
  for (const e of bank.entries) {
    addWords((e.rawSkills ?? e.skills).join(" "));
    addWords(e.section);
    // Names and product words in the entry text: anything written with a
    // capital or a digit. Ordinary lowercase prose is NOT allowlisted, so a
    // misspelling copied out of a bank entry is still caught.
    for (const w of e.text.match(/[A-Za-z0-9][A-Za-z0-9'+#.-]*/g) ?? []) {
      if (/[A-Z0-9]/.test(w)) addWords(w);
    }
  }
  addWords(profile?.name);
  addWords(profile?.location);
  addWords(doc.name);
  return allow;
}

function typoCheck(pdfText, allow) {
  const cleaned = pdfText
    .replace(/\S+@\S+/g, " ")
    .replace(/\b(?:https?:\/\/|www\.)\S+/g, " ")
    .replace(/\b[\w-]+\.(?:com|net|org|io|live|us|dev)\b/gi, " ")
    .replace(/\S*\d\S*/g, " ")
    .replace(/[’‘]/g, "'");
  const flat = pdfText.replace(/\s+/g, " ");
  const context = (w) => {
    const i = flat.indexOf(w);
    return i < 0 ? "" : clip(flat.slice(Math.max(0, i - 40), i + w.length + 40), 100);
  };
  const res = run("aspell", ["-a", "-l", "en_US", "--ignore-case"], { input: cleaned.replace(/^/gm, "^") });
  if (res.error || res.status !== 0) {
    return { checked: false, tool: null, words: [], doubled: [], note: `spellcheck did not run (${res.error?.message ?? (res.stderr || "").trim()}): install aspell (brew install aspell)` };
  }
  const words = new Map();
  for (const line of res.stdout.split("\n")) {
    const m = line.match(/^([&#]) (\S+)(?: \d+ \d+: (.*)| \d+)?$/);
    if (!m) continue;
    const w = m[2];
    const bare = w.replace(/'s$/i, "");
    if (bare.length < 3 || allow.has(bare.toLowerCase()) || allow.has(w.toLowerCase())) continue;
    if (/^[A-Z]{2,6}s?$/.test(bare)) continue; // an initialism, not a misspelling
    if (!words.has(w)) words.set(w, { word: w, context: context(w), suggest: (m[3] ?? "").split(", ").filter(Boolean).slice(0, 3) });
  }
  const doubled = [];
  for (const m of flat.matchAll(/\b([A-Za-z]{2,})\s+\1\b/gi)) {
    if (/^(?:had|that)$/i.test(m[1])) continue;
    doubled.push({ word: m[1], context: clip(flat.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30), 90) });
  }
  return { checked: true, tool: "aspell en_US", words: [...words.values()], doubled };
}

// =========================================================== 2+3. rubric and missing terms

const BANK_SKIP = /^\s*\**\s*(?:RETIRED CLAIM|HARD RULE)|NOT for resume/i;
// How the bank denies a term. Each pattern is a shape actually found in the
// bank, not "a negative word somewhere nearby": the first version treated any
// no/not/zero within three words as a denial and read "zero recorded downtime
// during the migration" as denying Migration, while missing "No evidence of
// owning a budget line" (four words away) — both caught reading the output
//.
//   "No AWS", "no MySQL/Postgres evidence", "shows no Azure infrastructure work"
//   "No evidence of owning a budget line"
//   "never attribute Azure to Acme", "do not call the Azure work production"
//   "RDMA no"
const DENIALS_BEFORE = [
  /\b(?:no|zero)\s+(?:[\w.+#-]+\/)?$/i,
  /\bno\s+(?:evidence|experience|claim|record|sign)\b[^.;]{0,50}$/i,
  /\b(?:never|don't|do not|not|cannot|can't)\s+(?:claim|attribute|call|state|say|use|list|imply)\b[^.;]{0,50}$/i,
  /\bwithout\s+(?:any\s+)?$/i,
];
const NEGATED_AFTER = /^[^,;]{0,30}\b(?:no|NO)\b\s*(?:experience|evidence)?\s*$/;

/**
 * What the bank says about a term.
 *   entries  live entries that state it (the only thing that makes it "supported")
 *   denied   entries that only deny it ("No AWS") — one of these and it is a gap
 *   caution  entries that both state and qualify it, and notes that are not
 *            resume material: they neither support nor deny, but the user should read them
 */
function bankSupport(term, bank) {
  const res = term.forms.map(formRegex);
  const entries = [];
  const denied = [];
  const caution = [];
  for (const e of bank.entries) {
    if (/^contact/i.test(e.id)) continue; // a "Contact ..." bank section holds identity lines, not evidence
    const note = e.strength === "n/a" || e.skills.includes("gap") || BANK_SKIP.test(e.text);
    let inText = false;
    let snippet = null;
    let negated = false;
    let at = 0;
    for (const clause of e.text.split(/(?<=[.;!?])\s+|\s+[—–]\s+|\s*[()]\s*/)) {
      const base = e.text.indexOf(clause, at);
      if (base >= 0) at = base;
      for (const re of res) {
        re.lastIndex = 0;
        const m = re.exec(clause);
        if (!m) continue;
        const lead = clause.slice(0, m.index);
        if (DENIALS_BEFORE.some((d) => d.test(lead)) || NEGATED_AFTER.test(clause.slice(m.index + m[0].length))) negated = true;
        else if (!inText) {
          inText = true;
          const i = Math.max(0, base) + m.index;
          snippet = `${i > 70 ? "…" : ""}${clip(e.text.slice(Math.max(0, i - 70), i + 110), 180)}`;
        }
      }
    }
    const tags = (e.rawSkills ?? e.skills).join(" , ");
    const inTag = res.some((re) => { re.lastIndex = 0; return re.test(tags); });
    if (!inText && inTag && !negated) snippet = `skills tag: ${clip((e.rawSkills ?? e.skills).join(", "), 140)}`;
    const stated = inText || inTag;
    if (negated && !inText) denied.push({ id: e.id });
    else if (stated && (note || negated)) caution.push({ id: e.id });
    else if (stated) entries.push({ id: e.id, strength: e.strength, section: e.section, where: inText && inTag ? "text and skills tag" : inText ? "text" : "skills tag", snippet });
  }
  // An entry whose skills tag names the term claims it on purpose; a word that
  // only turns up in the prose can be incidental. Tagged entries lead.
  const rank = (x) => (x.where === "text and skills tag" ? 0 : x.where === "skills tag" ? 1 : 2) + (x.strength === "strong" ? 0 : x.strength === "medium" ? 0.3 : 0.6);
  entries.sort((a, b) => rank(a) - rank(b));
  return { entries, denied, caution };
}

const AI_TITLE = /\b(?:AI|ML|machine learning|LLM|GenAI|generative)\b/i;

export function buildRubric({ title, rows, source }) {
  const crit = new Map();
  const note = (label, cls, forms, from) => {
    const rank = { must: 3, duty: 2, nice: 1 };
    const cur = crit.get(label) ?? { label, class: cls, posting_forms: new Set(), from, rows: 0 };
    if (rank[cls] > rank[cur.class]) { cur.class = cls; cur.from = from; }
    for (const f of forms) cur.posting_forms.add(f);
    cur.rows++;
    crit.set(label, cur);
  };
  for (const [label, forms] of findTerms(title)) note(label, "must", forms, `title: ${clip(title, 110)}`);
  let minYears = null;
  let yearsFrom = null;
  for (const row of rows) {
    // scraped text carries markdown escapes ("10\+ years") and HTML entities
    const r = { ...row, requirement: cleanPayText(row.requirement) };
    const cls = r.kind === "nice" ? "nice" : r.section === "responsibilities" ? "duty" : "must";
    for (const [label, forms] of findTerms(r.requirement)) note(label, cls, forms, clip(r.requirement, 140));
    const y = r.min_years ?? r.requirement.toLowerCase().match(/(\d{1,2})\s*\+?\s*(?:years|yrs|year)/)?.[1];
    if (y != null && cls === "must" && Number(y) > (minYears ?? 0) && Number(y) <= 25) { minYears = Number(y); yearsFrom = clip(r.requirement, 140); }
  }
  return {
    source,
    rows: rows.length,
    criteria: [...crit.values()].map((c) => ({ ...c, posting_forms: [...c.posting_forms], weight: ATS_WEIGHTS[c.class] })),
    min_years: minYears,
    years_from: yearsFrom,
  };
}

function scoreRubric(rubric, segs, doc) {
  const evidenceText = segs.filter((s) => s.cls === "experience" || s.cls === "projects").map((s) => s.lines.join(" ")).join(" \n ");
  const listText = segs.filter((s) => s.cls !== "experience" && s.cls !== "projects" && s.cls !== "header").map((s) => s.lines.join(" ")).join(" \n ");
  const out = [];
  for (const c of rubric.criteria) {
    const term = TERM_BY_LABEL.get(c.label);
    const ev = termIn(evidenceText, term);
    const li = termIn(listText, term);
    const placement = ev.length ? "bullet" : li.length ? "listed" : "absent";
    const postingKeys = new Set(c.posting_forms.map(surfaceKey));
    const resumeForms = [...new Set([...ev, ...li])];
    // same wording, or one inside the other ("scripting" / "scripting languages")
    const verbatim = resumeForms.some((f) => [...postingKeys].some((k) => k === surfaceKey(f) || k.includes(surfaceKey(f)) || surfaceKey(f).includes(k)));
    const form = placement === "absent" ? null : verbatim ? "verbatim" : "synonym";
    const points = placement === "absent" ? 0 : (placement === "bullet" ? 1 : 0.6) * (verbatim ? 1 : 0.8);
    out.push({ ...c, type: "term", placement, form, points: Math.round(points * 100) / 100, resume_forms: resumeForms });
  }
  if (rubric.min_years != null) {
    const exp = doc.sections.filter((s) => sectionClass(s.title) === "experience").flatMap((s) => s.blocks.filter((b) => b.kind === "entry"));
    const span = datedSpanYears(exp);
    out.push({
      label: `${rubric.min_years}+ years of experience`, type: "years", class: "must", weight: ATS_WEIGHTS.must,
      posting_forms: [`${rubric.min_years}+ years`], from: rubric.years_from, rows: 1,
      placement: span != null && span >= rubric.min_years ? "bullet" : "absent", form: null,
      points: span != null && span >= rubric.min_years ? 1 : 0,
      resume_forms: span != null ? [`${span} years of dated roles under Experience`] : [],
    });
  }
  const wsum = out.reduce((s, c) => s + c.weight, 0);
  const got = out.reduce((s, c) => s + c.weight * c.points, 0);
  const thin = rubric.rows < ATS_MIN_ROWS || out.length < ATS_MIN_ROWS;
  const order = { must: 0, duty: 1, nice: 2 };
  out.sort((a, b) => order[a.class] - order[b.class] || a.points - b.points || a.label.localeCompare(b.label));
  return {
    state: thin ? "thin" : "scored",
    match: thin ? null : Math.round((100 * got) / wsum),
    formula: ATS_FORMULA,
    weights: ATS_WEIGHTS,
    source: rubric.source,
    rows: rubric.rows,
    points: Math.round(got * 100) / 100,
    weight_total: wsum,
    thin_reason: thin
      ? `${rubric.rows} requirement row${rubric.rows === 1 ? "" : "s"} and ${out.length} rubric term${out.length === 1 ? "" : "s"} extracted from this posting: fewer than ${ATS_MIN_ROWS} is too thin to score`
      : null,
    by_class: Object.fromEntries(["must", "duty", "nice"].map((k) => {
      const cs = out.filter((c) => c.class === k);
      return [k, { terms: cs.length, matched: cs.filter((c) => c.points > 0).length }];
    })),
    criteria: out,
  };
}

function missingTerms(rubric, bank) {
  const supported = [];
  const gaps = [];
  const listedOnly = [];
  const theirWay = [];
  const supportCache = new Map();
  const support = (label) => {
    if (!supportCache.has(label)) supportCache.set(label, bankSupport(TERM_BY_LABEL.get(label), bank));
    return supportCache.get(label);
  };
  for (const c of rubric.criteria) {
    if (c.type !== "term") continue;
    const term = TERM_BY_LABEL.get(c.label);
    if (c.placement === "absent") {
      const s = support(c.label);
      if (s.entries.length && !s.denied.length) {
        supported.push({
          label: c.label, class: c.class, posting_forms: c.posting_forms, from: c.from,
          entries: s.entries.slice(0, 5), caution: s.caution.map((e) => e.id),
        });
      } else {
        const nearest = term.family
          ? ATS_TERMS.filter((t) => t.family === term.family && t.label !== term.label)
              .map((t) => ({ label: t.label, s: support(t.label) }))
              .filter((x) => x.s.entries.length && !x.s.denied.length)
              .map((x) => ({ label: x.label, entries: x.s.entries.slice(0, 3).map((e) => e.id) }))
          : [];
        gaps.push({
          label: c.label, class: c.class, posting_forms: c.posting_forms, from: c.from,
          family: term.family, nearest,
          contested: s.denied.length
            ? { denies: s.denied.map((e) => e.id), mentions: s.entries.map((e) => e.id) }
            : null,
        });
      }
    } else {
      if (c.placement === "listed") {
        const s = support(c.label);
        const exp = s.entries.filter((e) => !/^skills(?:-|$)/.test(e.id)); // a "Skills ..." bank section is a list, not experience
        if (exp.length && !s.denied.length) listedOnly.push({ label: c.label, class: c.class, entries: exp.slice(0, 4) });
      }
      if (c.form === "synonym") theirWay.push({ label: c.label, class: c.class, posting_says: c.posting_forms, resume_says: c.resume_forms });
    }
  }
  const order = { must: 0, duty: 1, nice: 2 };
  const byClass = (a, b) => order[a.class] - order[b.class] || a.label.localeCompare(b.label);
  return { supported: supported.sort(byClass), gaps: gaps.sort(byClass), listed_only: listedOnly.sort(byClass), their_wording: theirWay.sort(byClass) };
}

// =========================================================== 4. knockouts

// Pay-transparency and EEO paragraphs name education, certifications and
// location as "factors" without requiring any of them.
const BOILER = /salary range|pay range|compensation (?:range|will)|will be based on|factors (?:including|such as)|equal opportunity|regardless of|accommodation|benefits include|401\(?k/i;

// A sentence ends at a newline or at ". " — but not after a one-letter word,
// so "U.S. Citizenship is required" stays one sentence ("U.S." and "e.g." were
// cutting knockout quotes down to "**U.S.").
const SENTENCE_END = /\n|(?<!(?:^|[^A-Za-z])[A-Za-z])\.\s/;
const sentenceStart = (text, at) => {
  for (let i = at - 1; i >= 0; i--) {
    if (text[i] === "\n") return i + 1;
    if (text[i] === "." && /\s/.test(text[i + 1] ?? "") && !/(?:^|[^A-Za-z])[A-Za-z]$/.test(text.slice(Math.max(0, i - 2), i))) return i + 1;
  }
  return 0;
};
// A heading line ("**Security Clearance Requirements:**") says nothing by
// itself; the requirement is in the bullets under it, so those are read too.
const isHeading = (s) => /:\s*$/.test(s.replace(/[*_#\s]+$/g, "").trim() + (/:\**\s*$/.test(s) ? ":" : "")) && s.replace(/[*_#:\s]/g, "").length < 60;

/** The first sentence that matches `re` and is not legal boilerplate. */
const sentenceWith = (text, re, { skipBoiler = false } = {}) => {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    const start = sentenceStart(text, m.index);
    let end = text.slice(m.index).search(SENTENCE_END);
    end = end < 0 ? text.length : m.index + end + 1;
    let sentence = text.slice(start, end).trim();
    if (isHeading(sentence)) {
      const under = [];
      for (const line of text.slice(end).split("\n")) {
        const t = line.trim();
        if (!t) { if (under.length) break; continue; }
        if (!/^[*\-•]\s/.test(t) && under.length) break;
        if (isHeading(t)) break;
        under.push(t.replace(/^[*\-•]\s+/, ""));
        if (under.length >= 4) break;
      }
      if (under.length) sentence = `${sentence.replace(/[*_]+/g, "").trim()} ${under.join("; ")}`;
    }
    if (skipBoiler && BOILER.test(sentence)) continue;
    return clip(sentence, 220);
  }
  return null;
};

function knockouts({ text, posting, rubric, bank, settings, pay, locationOk, profile }) {
  const out = [];
  const add = (key, label, level, quote, standing, bankIds = []) => out.push({ key, label, level, quote, standing, bank: bankIds });
  const ids = (re, max = 3) => bank.entries.filter((e) => re.test(e.text) || re.test(e.skills.join(", "))).map((e) => e.id).slice(0, max);

  // years
  if (rubric.min_years != null) {
    const span = bank.careerYears != null ? Math.round(bank.careerYears * 10) / 10 : null;
    const ok = span != null && span >= rubric.min_years;
    add("years", `Minimum ${rubric.min_years}+ years`, ok ? "ok" : "flag", rubric.years_from,
      span == null
        ? "The bank has no dated roles to total."
        : ok
          ? `The bank's dated roles span about ${span} years (earliest dated role to today). If the form asks for years in one named technology, answer from the role dates that used it: the bank does not track years per technology.`
          : `The bank's dated roles span about ${span} years, short of ${rubric.min_years}. Answer the form with the true number.`);
  }
  // degree
  const degree = /\b(?:bachelor(?:'s|s)?|master(?:'s|s)?|b\.?s\.?c?\b|b\.?a\.?\b|m\.?s\.?\b|ph\.?d|college degree|university degree|degree in|degree or|(?:4|four)[- ]year degree|undergraduate degree)\b/i;
  const dq = sentenceWith(text, degree, { skipBoiler: true });
  if (dq) {
    // An experience route replaces the degree. "or related field" / "or
    // relevant discipline" names another field of study, not a substitute
    // ("Bachelor's in SE or related STEM field" still requires a degree), so
    // "related/relevant" only count when experience follows them.
    const equiv = /equivalent|or (?:related|relevant|relative|comparable|commensurate) (?:work |professional |industry |hands-on )?experience|hands-on experience|in lieu|absence of (?:a )?degree|without a degree|or \d+\+? years|preferred|nice to have|a plus|desired|or experience/i.test(dq);
    const noDegree = ids(/no degree/i);
    add("degree", "Degree", equiv ? "ok" : noDegree.length ? "flag" : "ask", dq,
      `${noDegree.length ? "The bank records no degree (cited entry)." : "Answer from what the bank records about education; never imply a degree it does not state."} ${equiv
        ? "This posting accepts equivalent experience or lists the degree as preferred: a missing degree is not a knockout here."
        : "The posting does not offer an equivalent-experience route in this sentence. Without the degree, a yes/no degree question on the form is a knockout risk: answer truthfully and pair this application with outreach to a person."}`,
      noDegree);
  }
  // certifications
  const cert = /\b(?:CCNA|CCNP|CCIE|CISSP|CISM|CISA|CEH|Security\+|Network\+|A\+|CompTIA|PMP|ITIL(?: v?\d)? (?:Foundation|certif\w+)|RHCSA|RHCE|MCSE|MCSA|CKA|CKAD|CKS|AWS Certified|Azure (?:Administrator|Solutions Architect)|AZ-\d{3}|VCP|JNCIA|JNCIP|NSE ?\d|GIAC|certifications?|certified)\b/i;
  const cq = sentenceWith(text, cert, { skipBoiler: true });
  if (cq && !/certified (?:b[- ]?corp|great place)|equal opportunity/i.test(cq)) {
    const soft = /preferred|a plus|nice to have|desired|bonus|or equivalent|helpful/i.test(cq);
    const noCerts = ids(/no certifications/i);
    add("certs", "Certifications", soft ? "ok" : noCerts.length ? "flag" : "ask", cq,
      `${noCerts.length ? "The bank records no certifications (cited entry)." : "Answer from the certifications the bank records, and only those."} ${soft ? "Listed as preferred here." : "If the form asks whether you hold one you do not, answer \"No\"; never list one as in progress unless that is true."}`,
      noCerts);
  }
  // clearance / citizenship
  const clear = /\b(?:security clearance|secret clearance|top secret|TS\/SCI|public trust|clearance (?:required|eligib\w+)|active clearance|u\.?s\.? citizen(?:ship)?|us person)\b/i;
  // Standing comes from the profile (migration 006), never guessed.
  const clq = sentenceWith(text, clear);
  if (clq) {
    const held = { secret: 1, top_secret: 2, ts_sci: 3 }[profile?.clearance] ?? 0;
    const needLevel = /ts\/sci|sci\b/i.test(clq) ? 3 : /top secret|\bts\b/i.test(clq) ? 2 : /secret/i.test(clq) ? 1 : 0;
    const mustHold = /\b(?:active|current|existing|must (?:hold|have|possess)|currently hold|required at (?:time of )?(?:hire|start))\b/i.test(clq)
      && !/\b(?:ability|able|eligib\w+|willing(?:ness)?) to (?:obtain|get|acquire)|obtain(?:able)?\b|eligible for\b/i.test(clq);
    const citizenOnly = needLevel === 0 && !/clearance|public trust/i.test(clq);
    const citizen = profile?.work_authorization === "us_citizen";
    let level, standing;
    if (!profile?.clearance && !profile?.work_authorization) {
      level = "ask";
      standing = "Not recorded in the profile (Settings, Profile). Answer this one yourself, truthfully.";
    } else if (citizenOnly) {
      level = citizen ? "ok" : "flag";
      standing = citizen ? "US citizen (profile)." : "The posting asks for US citizenship and the profile does not record it.";
    } else if (held && held >= needLevel) {
      level = "ok";
      standing = `An active clearance at the required level is held (profile: ${profile.clearance}).`;
    } else if (mustHold) {
      level = "flag";
      standing = `Hard knockout: the posting needs an active clearance${needLevel ? " at this level" : ""} and none is held${profile?.clearance === "willing" ? " (willing to obtain, which this posting doesn't accept as written)" : ""}. Answer truthfully; only worth applying with a referral who confirms sponsorship of a new clearance.`;
    } else {
      level = profile?.clearance === "willing" || held ? "ok" : "ask";
      standing = profile?.clearance === "willing"
        ? `No clearance held; willing to obtain one${citizen ? ", and a US citizen (the usual eligibility requirement)" : ""}. Answer "No" to "do you hold" and "Yes" to "willing/able to obtain".`
        : "No clearance held; the posting's wording doesn't say whether one must be held at hire. Answer truthfully.";
    }
    add("clearance", "Clearance or citizenship", level, clq, standing);
  }
  // work authorization
  const auth = /\b(?:authori[sz]ed to work|work authori[sz]ation|sponsor(?:ship)?|visa|e-verify|right to work|employment eligibility)\b/i;
  const aq = sentenceWith(text, auth);
  if (aq) {
    const wa = profile?.work_authorization;
    if (!wa) add("authorization", "Work authorization or sponsorship", "ask", aq,
      "Not recorded in the profile (Settings, Profile). Answer the form's authorization and sponsorship questions yourself.");
    else if (wa === "needs_sponsorship") add("authorization", "Work authorization or sponsorship",
      /\b(?:no|not|unable to|cannot|will not|won't|doesn't|does not)\b[^.]{0,40}sponsor/i.test(aq) ? "flag" : "ask", aq,
      "Sponsorship is needed (profile). Answer the sponsorship question truthfully.");
    else add("authorization", "Work authorization or sponsorship", "ok", aq,
      `${WORK_AUTH_LABEL[wa]} (profile). Answer "Yes" to authorized to work in the US and "No" to needing sponsorship.`);
  }
  // location
  const onsite = /\b(?:on-?site|in[- ]office|in the office|hybrid(?!\s+(?:cloud|infrastructure|environments?|it\b|identity|exchange|m365|data|networks?|deployments?|architectures?|join|ad\b|azure|entra|work ?loads?|solutions?|storage))|days? (?:a|per) week in|relocat\w+|must (?:live|reside|be located)|commut\w+)\b/i;
  const oq = sentenceWith(text, onsite);
  const loc = posting?.location ?? null;
  if (posting?.remote || /\bremote\b/i.test(loc ?? "")) {
    add("location", "Location", oq && /must (?:live|reside|be located)/i.test(oq) ? "flag" : "ok", oq ?? (loc ? `Listed location: ${clip(loc, 120)}` : null),
      `${posting?.remote && !/\bremote\b/i.test(loc ?? "") ? `The board flags this posting remote (listed location: ${clip(loc ?? "none", 60)})` : "Listed as remote"}; remote in the US is in scope.${oq ? " The posting also mentions on-site, hybrid or relocation terms: read the quoted line." : ""}`);
  } else if (loc && /^(?:\s*(?:the\s+)?(?:united states(?: of america)?|usa|us|u\.s\.a?\.?)\s*[;,]?)+\s*$/i.test(loc)) {
    add("location", "Location", oq ? "ask" : "ok", oq ?? `Listed location: ${clip(loc, 120)}`,
      `Listed as "${clip(loc, 60)}" with no city, which is how employers list a remote-US role; remote in the US is in scope.${oq ? " The posting also mentions on-site, hybrid or relocation terms: read the quoted line and confirm before applying." : ""}`);
  } else if (loc || oq) {
    const inRadius = loc ? locationOk(loc) : null;
    add("location", "Location", inRadius ? "ok" : "flag", oq ?? `Listed location: ${clip(loc, 120)}`,
      inRadius
        ? `Listed location "${clip(loc, 80)}" matches a metro location under Settings, Filters.`
        : `Listed location "${clip(loc ?? "not stated", 80)}" matches no metro location under Settings, Filters and the posting is not marked remote. A "can you work on-site / will you relocate" question is a knockout risk.`);
  }
  // travel
  const travel = /\b(?:travel(?:ing)?\b[^.\n]{0,40}\d{1,3}\s?%|\d{1,3}\s?%[^.\n]{0,25}travel|travel (?:is )?required|willing(?:ness)? to travel|ability to travel|occasional travel|overnight travel)\b/i;
  const tq = sentenceWith(text, travel);
  if (tq) add("travel", "Travel", "ask", tq,
    "How much travel to accept is your answer to give. Any travel or site-visit history the bank records is cited.",
    ids(/site-visit|travel events|field work/i, 2));
  // pay
  const floor = settings.autopilot.comp_floor;
  const expects = sentenceWith(text, /\b(?:salary (?:expectations?|requirements?|history)|desired (?:salary|compensation)|compensation expectations?)\b/i);
  const top = posting?.comp_max ?? pay?.annual_max ?? null;
  const low = posting?.comp_min ?? pay?.annual_min ?? null;
  const band = low != null || top != null
    ? `$${low != null ? Number(low).toLocaleString("en-US") : "?"}${top != null ? ` to $${Number(top).toLocaleString("en-US")}` : " and up"} a year${pay && pay.interval !== "year" ? ` (stated as ${payLabel(pay)}, annualized)` : ""}`
    : null;
  if (band && top != null && top < floor) {
    add("pay", "Pay", "flag", pay?.text ? clip(pay.text, 200) : expects,
      `Listed band ${band} tops out below the $${floor.toLocaleString("en-US")} pay floor (Settings), so it is below the bar regardless of fit.`);
  } else if (band) {
    add("pay", "Pay", low != null && low < floor && top != null ? "ok" : "ok", pay?.text ? clip(pay.text, 200) : expects,
      `Listed band ${band}. ${top == null ? `No stated top; the bottom is ${low < floor ? "below" : "at or above"} the $${floor.toLocaleString("en-US")} floor.` : `The top is at or above the $${floor.toLocaleString("en-US")} floor${low != null && low < floor ? ", the bottom is below it: a salary-expectation answer at the floor sits inside their band" : ""}.`}`);
  } else {
    add("pay", "Pay", expects ? "ask" : "ok", expects,
      `No pay band found in the posting. Floor is $${floor.toLocaleString("en-US")}: apply, and screen on the recruiter call${expects ? "; the posting asks for salary expectations, so have the number ready" : ""}.`);
  }
  // shift / on-call
  const shift = /\b(?:on-?call|24\s?[x/]\s?7|after[- ]hours|night shift|weekend(?:s)? (?:work|shift|availability)|shift work|rotating shift|rotation|overnight)\b/i;
  const sq = sentenceWith(text, shift);
  // Standing from the profile (migration 007), never guessed.
  if (sq) {
    const oc = profile?.accepts_on_call;
    const history = "Any escalation or on-call history the bank records is cited.";
    if (oc === true) add("oncall", "Shift or on-call", "ok", sq,
      `On-call is accepted (profile). ${history} Answer "yes" to availability, and describe past rotations only as the bank records them.`,
      ids(/escalation point|escalation engineering/i, 2));
    else if (oc === false) add("oncall", "Shift or on-call", "flag", sq,
      `On-call is not accepted (profile). If the posting requires a rotation, this is a knockout. ${history}`,
      ids(/escalation point|escalation engineering/i, 2));
    else add("oncall", "Shift or on-call", "ask", sq,
      `${history} Whether a rotation is accepted is not recorded (Settings, Profile).`,
      ids(/escalation point|escalation engineering/i, 2));
  }

  return out;
}

// =========================================================== the report

let sharedCtx = null;
/** Bank, profile, settings and the location filter: loaded once per process. */
export async function atsContext() {
  if (!sharedCtx) {
    const [bank, profile, settings, sources] = await Promise.all([loadBank(), getProfile(), getSettings(), loadSources()]);
    // loadBank lowercases skill tags; case-sensitive spellings (CDN, BGP) need them as written
    const raw = new Map((await q("SELECT id, skills FROM bank_entries WHERE NOT retired")).map((r) => [r.id, r.skills ?? []]));
    for (const e of bank.entries) e.rawSkills = (raw.get(e.id) ?? []).filter((x) => x && x.toLowerCase() !== "n/a");
    sharedCtx = { bank, profile, settings, locationOk: makeLocationFilter(sources.location), resumeCache: new Map() };
  }
  return sharedCtx;
}

/** Parse + typos for one resume PDF: the same for every posting it is scored against. */
function resumeSide(ctx, { key, markdown, registered, app }) {
  const hash = resumeHash(markdown);
  if (ctx.resumeCache.has(hash)) return ctx.resumeCache.get(hash);
  const doc = parseResumeMarkdown(markdown);
  const pdf = resolveResumePdf({ key, markdown, registered, app });
  const facts = pdfFacts(pdf.pdf);
  const segs = segmentPdfText(facts.text, doc);
  const parse = parseCheck({ doc, facts, gate: pdf.checks, profile: ctx.profile, pdfSource: pdf.source });
  const typos = typoCheck(facts.text, buildAllowlist(ctx.bank, ctx.profile, doc));
  const side = {
    hash, doc, segs, parse, typos,
    resume: { hash, pdf: pdf.rel, pdf_source: pdf.source, bytes: facts.bytes, pages: facts.pageCount },
  };
  ctx.resumeCache.set(hash, side);
  return side;
}

/**
 * Build one report.
 *   subject: { kind: "application", slug } | { kind: "variant", variant_id }
 *   posting: the postings row (or null), postingText: JD text to read,
 *   title/company, markdown: the resume, registered: its current PDF row.
 */
export async function buildReport({ subject, posting, postingText, title, company, source, url, markdown, registered, worksheet }) {
  const ctx = await atsContext();
  const side = resumeSide(ctx, {
    key: subject.kind === "application" ? subject.slug : subject.variant_id,
    markdown, registered, app: subject.kind === "application",
  });
  const text = cleanPayText(postingText ?? "");
  const rows = worksheet?.requirements?.length
    ? worksheet.requirements.map((r) => ({ requirement: r.requirement, kind: r.kind, section: r.section, min_years: r.min_years ?? null }))
    : extractRequirements(text).map((r) => ({ requirement: r.text, kind: r.kind, section: r.section, min_years: null }));
  const hasPosting = text.trim().length > 0;
  const rubricDef = buildRubric({ title: title ?? "", rows, source: worksheet?.requirements?.length ? "worksheet" : "extracted" });
  const rubric = hasPosting
    ? scoreRubric(rubricDef, side.segs, side.doc)
    : { state: "no_posting", match: null, formula: ATS_FORMULA, weights: ATS_WEIGHTS, criteria: [], rows: 0, thin_reason: "no posting text to score against" };
  const missing = missingTerms(rubric, ctx.bank);

  // The role itself is AI/ML when the title says so, or when AI/ML terms
  // sit among what the posting requires or has you doing. AI tooling listed
  // only as a nice-to-have (an observability role that would like LLM
  // experience) does not make the role an AI role.
  const ai = rubric.criteria.filter((c) => TERM_BY_LABEL.get(c.label)?.domain === "ai");
  const aiTerms = ai.map((c) => c.label);
  const aiCore = ai.filter((c) => c.class !== "nice").length;
  const aiFlag = (AI_TITLE.test(title ?? "") && ai.length >= 1) || aiCore >= 2 || (ai.length >= 3 && aiCore >= 1);
  const pay = parsePay(text);
  const kos = hasPosting
    ? knockouts({ text, posting: posting ?? { location: null, remote: null }, rubric: rubricDef, bank: ctx.bank, settings: ctx.settings, pay, locationOk: ctx.locationOk, profile: ctx.profile })
    : [];
  const isWorkday = source === "workday" || /myworkdayjobs\.com/i.test(url ?? "");
  const matched = rubric.criteria.filter((c) => c.type === "term" && c.points > 0);

  const report = {
    engine: ATS_ENGINE,
    subject: { ...subject, posting_uid: posting?.uid ?? null, title, company, source: source ?? null },
    resume: side.resume,
    parse: side.parse,
    rubric,
    missing,
    ai_domain: {
      flag: aiFlag, terms: aiTerms,
      note: aiFlag ? "judge by hand — AI domain: the same words name a different discipline in AI/ML roles, so this rubric match is not trusted without a read" : null,
    },
    knockouts: kos,
    typos: side.typos,
    workday: {
      applies: isWorkday,
      skills: isWorkday ? matched.map((c) => c.label) : [],
      note: isWorkday ? "Workday never fills the Skills field from the resume: type these in on the application form. Every one is on this resume." : null,
    },
    pay: pay ? { ...pay, label: payLabel(pay) } : null,
  };
  return {
    report,
    resume_hash: side.hash,
    rubric_match: rubric.match,
    rubric_state: rubric.state,
    parse_status: side.parse.status,
    typo_count: side.typos.words.length + side.typos.doubled.length,
    knockout_flags: kos.filter((k) => k.level !== "ok").length,
    supported_missing_must: missing.supported.filter((m) => m.class === "must").length,
    ai_domain: aiFlag,
  };
}

// =========================================================== stored reports

const fromRow = (row) => ({
  resume_hash: row.resume_hash, rubric_match: row.rubric_match, rubric_state: row.rubric_state,
  parse_status: row.parse_status, typo_count: row.typo_count, knockout_flags: row.knockout_flags,
  supported_missing_must: row.supported_missing_must, ai_domain: row.ai_domain, report: row.report,
});

/**
 * The report for one subject: the stored one when nothing it depends on
 * changed, else computed and stored. opts.force recomputes; opts.store =
 * false computes without writing (scripts/tailor's look at a draft it has
 * not saved yet).
 */
export async function reportFor(input, { force = false, store = true } = {}) {
  const { posting, markdown, application_slug = null, variant_id = null } = input;
  const posting_uid = posting?.uid ?? null;
  const resume_hash = resumeHash(markdown);
  const input_hash = await atsInputHash({ resume_hash, posting_uid, application_slug });
  const key = { application_slug, posting_uid, variant_id, resume_hash };
  if (store && !force) {
    const existing = await findAtsReport(key);
    if (existing && existing.input_hash === input_hash) return { ...fromRow(existing), reused: true };
  }
  const worksheet = posting_uid ? await getWorksheet(posting_uid) : null;
  const built = await buildReport({ ...input, worksheet });
  if (store) await saveAtsReport({ ...key, ...built, input_hash });
  return { ...built, reused: false };
}

const currentPdf = (files, docUpdatedAt, wantPath = null) => {
  const f = (files ?? []).find((x) => x.kind === "resume_pdf" && (!wantPath || x.path === wantPath));
  if (!f) return null;
  return { path: f.path, checks: f.checks, current: f.exists && new Date(f.rendered_at) >= new Date(docUpdatedAt) };
};

/** An application's tailored resume against its posting. opts.markdown overrides the stored resume text. */
export async function applicationReport(app, opts = {}) {
  const posting = app.posting_uid ? await getPosting(app.posting_uid) : null;
  const markdown = opts.markdown ?? app.doc.resume.content;
  return reportFor(
    {
      subject: { kind: "application", slug: app.slug },
      posting,
      postingText: posting?.description_text ?? app.doc.posting?.content ?? "",
      title: app.posting.title, company: app.posting.company,
      source: posting?.source ?? app.posting.source, url: posting?.url ?? app.posting.url,
      markdown,
      registered: opts.markdown ? null : currentPdf(app.files, app.doc.resume.updated_at),
      application_slug: app.slug,
    },
    opts
  );
}

/** Each base variant against one posting, best rubric match first. */
export async function postingVariantReports(posting, opts = {}) {
  const out = [];
  for (const { id } of await listVariants()) {
    const v = await getVariant(id);
    out.push(await reportFor(
      {
        subject: { kind: "variant", variant_id: v.id },
        posting, postingText: posting.description_text ?? "",
        title: posting.title, company: posting.company, source: posting.source, url: posting.url,
        markdown: v.content,
        registered: currentPdf(v.files, v.updated_at, `out/${v.id}.pdf`),
        variant_id: v.id,
      },
      opts
    ));
  }
  return out.sort((a, b) => (b.rubric_match ?? -1) - (a.rubric_match ?? -1));
}

/**
 * Bring a posting's reports up to date after something changed (a rescore, a
 * render): its application's tailored resume when there is one, else the
 * base variants. Returns the reports.
 */
export async function refreshPostingAts(uid, opts = {}) {
  const posting = await getPosting(uid);
  if (!posting) return [];
  const app = posting.application_slug ? await getApplication(posting.application_slug) : null;
  if (app?.doc.resume) return [await applicationReport(app, opts)];
  return postingVariantReports(posting, opts);
}

/** "A 71 · C 64 · B 40": the variant comparison in one line. */
export function variantLine(reports) {
  return reports
    .map((r) => `${r.report.subject.variant_id}: ${r.rubric_state === "scored" ? `${r.rubric_match}/100` : "too thin to score"}`)
    .join(" · ");
}

// =========================================================== text rendering (CLI, run logs, digest)

const MARK = { pass: "PASS", warn: "WARN", fail: "FAIL" };
export function headline(r) {
  const rep = r.report;
  const match = r.rubric_state === "scored" ? `rubric match ${r.rubric_match}/100` : r.rubric_state === "thin" ? "rubric too thin to score" : "no posting to score against";
  const bits = [match, `parse ${r.parse_status}`];
  bits.push(`${r.typo_count} typo${r.typo_count === 1 ? "" : "s"}`);
  if (rep.missing.supported.length) bits.push(`${rep.missing.supported.length} missing term${rep.missing.supported.length === 1 ? "" : "s"} the bank backs`);
  if (r.knockout_flags) bits.push(`${r.knockout_flags} knockout${r.knockout_flags === 1 ? "" : "s"} to prepare`);
  if (r.ai_domain) bits.push("AI domain: judge by hand");
  return bits.join(" · ");
}

export function renderText(r) {
  const rep = r.report;
  const L = [];
  const s = rep.subject;
  L.push(`ATS report — ${s.title ?? "?"} @ ${s.company ?? "?"}`);
  L.push(`resume: ${s.kind === "application" ? `application ${s.slug}` : `base variant ${s.variant_id}`} · ${rep.resume.pdf} (${rep.resume.pdf_source}, ${rep.resume.pages} page, ${Math.round(rep.resume.bytes / 1024)} KB)`);
  L.push(headline(r));
  if (rep.ai_domain.flag) L.push(`!! ${rep.ai_domain.note} (${rep.ai_domain.terms.join(", ")})`);
  L.push("", `PARSE — ${MARK[rep.parse.status]}`);
  for (const i of rep.parse.items) L.push(`  ${MARK[i.status]}  ${i.label}: ${i.detail}`);

  const ru = rep.rubric;
  L.push("", ru.state === "scored" ? `RUBRIC MATCH — ${ru.match}/100  (${ru.points} of ${ru.weight_total} weighted points; requirements from the ${ru.source === "worksheet" ? "fit worksheet" : "posting text"}, ${ru.rows} rows)` : `RUBRIC MATCH — not scored: ${ru.thin_reason}`);
  L.push(`  ${ru.formula}`);
  for (const c of ru.criteria) {
    const how = c.type === "years" ? (c.points ? "met" : "not met") : c.placement === "absent" ? "absent" : `${c.placement === "bullet" ? "in a bullet" : "Skills/summary only"}${c.form ? `, ${c.form}` : ""}`;
    L.push(`  ${c.class.padEnd(4)} w${c.weight} ${String(c.points).padEnd(4)} ${c.label} — ${how}${c.resume_forms?.length ? ` [${c.resume_forms.join(", ")}]` : ""}`);
  }
  const m = rep.missing;
  L.push("", `MISSING, SUPPORTED BY THE BANK (${m.supported.length}) — true to add; check the cited entry first`);
  for (const x of m.supported) L.push(`  ${x.class.padEnd(4)} ${x.label} — ${x.entries.map((e) => `${e.id} (${e.strength}, ${e.where})`).join(", ")}${x.caution?.length ? ` · read first: ${x.caution.join(", ")}` : ""}\n         ${x.entries[0].snippet}`);
  L.push("", `MISSING, NOT SUPPORTED (${m.gaps.length}) — real gaps: never add these; prepare an honest answer or skip`);
  for (const x of m.gaps) {
    const near = x.nearest?.length ? ` · nearest evidence: ${x.nearest.map((n) => `${n.label} (${n.entries.join(", ")})`).join("; ")}` : "";
    const con = x.contested ? ` · the bank denies it in ${x.contested.denies.join(", ")}${x.contested.mentions.length ? `, mentions it in ${x.contested.mentions.join(", ")}` : ""}` : "";
    L.push(`  ${x.class.padEnd(4)} ${x.label}${near}${con}`);
  }
  if (m.listed_only.length) {
    L.push("", `IN SKILLS ONLY (${m.listed_only.length}) — the bank has an experience entry that could carry it in a bullet`);
    for (const x of m.listed_only) L.push(`  ${x.class.padEnd(4)} ${x.label} — ${x.entries.map((e) => e.id).join(", ")}`);
  }
  if (m.their_wording.length) {
    L.push("", `THEIR WORDING (${m.their_wording.length}) — same thing, different spelling`);
    for (const x of m.their_wording) L.push(`  ${x.label}: posting says "${x.posting_says.join('", "')}", resume says "${x.resume_says.join('", "')}"`);
  }
  L.push("", `KNOCKOUT PREP (${rep.knockouts.length})`);
  for (const k of rep.knockouts) {
    L.push(`  [${k.level === "ok" ? "ok" : k.level === "flag" ? "FLAG" : "you answer"}] ${k.label}: ${k.standing}${k.bank.length ? ` (bank: ${k.bank.join(", ")})` : ""}`);
    if (k.quote) L.push(`         posting: "${k.quote}"`);
  }
  const t = rep.typos;
  L.push("", t.checked ? `TYPOS — ${t.words.length} likely, ${t.doubled.length} doubled word${t.doubled.length === 1 ? "" : "s"} (${t.tool})` : `TYPOS — not checked: ${t.note}`);
  for (const w of t.words) L.push(`  ${w.word}${w.suggest.length ? ` (did you mean ${w.suggest.join(", ")}?)` : ""} — …${w.context}…`);
  for (const w of t.doubled) L.push(`  doubled "${w.word}" — …${w.context}…`);
  if (rep.workday.applies) L.push("", `WORKDAY SKILLS FIELD — type these in: ${rep.workday.skills.join(", ") || "(no matched terms)"}`);
  if (rep.pay) L.push("", `PAY — ${rep.pay.label}${rep.pay.interval !== "year" ? ` = $${rep.pay.annual_min.toLocaleString("en-US")}${rep.pay.annual_max != null ? ` to $${rep.pay.annual_max.toLocaleString("en-US")}` : "+"} a year` : ""}  ("${clip(rep.pay.text, 120)}")`);
  return L.join("\n") + "\n";
}
