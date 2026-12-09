// The experience bank — the only source of facts about the user.
//
// Entry ids ('acme-corp-12') are STABLE STORED KEYS: audits and worksheets
// cite them, so an id never changes and is never reused. New entries take
// the section's next_seq, and entries are retired, not deleted.
import { q, one, exec, tx, pool, slugify } from "./pool.mjs";
import * as v from "./validate.mjs";

export const STRENGTHS = ["strong", "medium", "weak", "n/a"];

/** "Acme Corp, Springfield IL — Systems Engineer (08/2023–present)" -> "acme-corp" */
export function shortSectionId(heading) {
  return slugify(heading).split("-").slice(0, 2).join("-");
}

/** Parse "(08/2023–present)"-style spans out of a heading; returns years or null. */
function parseSpanYears(heading) {
  const m = heading.match(/\((\d{2})\/(\d{4})\s*[–-]\s*(?:present|(\d{2})\/(\d{4}))\)/i);
  if (!m) return null;
  const start = new Date(`${m[2]}-${m[1]}-01`);
  const end = m[3] ? new Date(`${m[4]}-${m[3]}-01`) : new Date();
  return (end - start) / (365.25 * 24 * 3600 * 1000);
}

/** Split an entry line into its prose and its trailing `[k: v | k: v]` tag block. */
export function splitTags(line) {
  let text = line.trim();
  const tags = {};
  const tagMatch =
    text.match(/\[([^\[\]]*\|[^\[\]]*)\]\s*`?\s*$/) || text.match(/`\[([^\[\]]*)\]`\s*$/);
  if (tagMatch) {
    text = text.slice(0, tagMatch.index).replace(/`$/, "").trim();
    for (const part of tagMatch[1].split("|")) {
      const kv = part.split(":");
      if (kv.length >= 2) tags[kv[0].trim().toLowerCase()] = kv.slice(1).join(":").trim();
    }
  }
  return { text, tags, hasTags: !!tagMatch };
}

/**
 * Parse the markdown bank into sections + entries using exactly the id rule
 * the old loader used: every `- ` line under a `##` heading is entry n of
 * that section; `###` subheadings do not reset the count.
 */
export function parseBankMarkdown(raw) {
  const sections = [];
  const preamble = [];
  let cur = null;
  let sub = null;
  for (const line of raw.split("\n")) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      cur = { id: shortSectionId(h[1].trim()), heading: h[1].trim(), note: [], entries: [] };
      sub = null;
      sections.push(cur);
      continue;
    }
    if (!cur) {
      preamble.push(line);
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      sub = h3[1].trim();
      continue;
    }
    const e = line.match(/^-\s+(.*)$/);
    if (!e) {
      // Free prose is only ever written directly under a heading in practice;
      // it is kept on the section so nothing in the file is dropped.
      if (line.trim()) cur.note.push(sub ? `(${sub}) ${line.trim()}` : line.trim());
      continue;
    }
    const { text, tags } = splitTags(e[1]);
    const seq = cur.entries.length + 1;
    const { tracks, skills, strength, needed, ...extra } = tags;
    cur.entries.push({
      id: `${cur.id}-${seq}`,
      seq,
      subheading: sub,
      body: text,
      tracks: tracks ?? null,
      skills: (skills ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      strength: strength ?? null,
      needed: needed ?? null,
      extra_tags: extra,
    });
  }
  return {
    preamble: preamble.join("\n").trim(),
    sections: sections.map((s) => ({ ...s, note: s.note.join("\n") })),
  };
}

/** Row -> the evidence unit scoring and tailoring consume (old loadBank shape). */
function toEvidenceEntry(r) {
  return {
    id: r.id,
    section: r.heading,
    text: r.body.replace(/\*\*/g, ""),
    skills: (r.skills ?? []).map((s) => s.trim().toLowerCase()).filter((s) => s && s !== "n/a"),
    tracks: (r.tracks ?? "").toLowerCase(),
    strength: (r.strength ?? "medium").split("/")[0].trim().toLowerCase(),
    needed: r.needed ?? null,
  };
}

/**
 * The bank as scoring/tailoring see it: live (non-retired) entries in
 * document order, role spans, and the career span.
 */
export async function loadBank(db = pool()) {
  const sections = await q("SELECT * FROM bank_sections ORDER BY position, id", [], db);
  const rows = await q(
    `SELECT e.*, s.heading FROM bank_entries e JOIN bank_sections s ON s.id = e.section_id
     WHERE NOT e.retired ORDER BY s.position, s.id, e.position, e.seq`,
    [],
    db
  );
  const roles = [];
  for (const s of sections) {
    const years = parseSpanYears(s.heading);
    if (years != null) roles.push({ section: s.heading, years });
  }
  const totalYears = roles.length ? Math.max(...roles.map((r) => r.years)) : null;
  // Career span: earliest "(MM/YYYY" anywhere in the bank text, to now.
  const allText = [...sections.flatMap((s) => [s.heading, s.note]), ...rows.map((r) => r.body)].join("\n");
  const starts = allText.match(/\((\d{2})\/(\d{4})/g) ?? [];
  const careerYears = starts.length
    ? (Date.now() -
        starts.map((s) => new Date(`${s.slice(4)}-${s.slice(1, 3)}-01`)).sort((a, b) => a - b)[0]) /
      (365.25 * 24 * 3600 * 1000)
    : null;
  return { entries: rows.map(toEvidenceEntry), roles, careerYears, totalYears };
}

/** Sections with all their entries (retired included), for the editor. */
export async function listBank(db = pool()) {
  const sections = await q("SELECT * FROM bank_sections ORDER BY position, id", [], db);
  const entries = await q(
    `SELECT e.*, (SELECT count(*) FROM evidence ev WHERE ev.bank_entry_id = e.id) AS cited
     FROM bank_entries e ORDER BY e.position, e.seq`,
    [],
    db
  );
  return sections.map((s) => ({ ...s, entries: entries.filter((e) => e.section_id === s.id) }));
}

export async function getBankEntry(id, db = pool()) {
  return one(
    `SELECT e.*, s.heading FROM bank_entries e JOIN bank_sections s ON s.id = e.section_id WHERE e.id = $1`,
    [id],
    db
  );
}

function cleanEntry(input) {
  const body = v.text(input.body, "Entry text", { max: 20_000, required: true }).trim();
  if (/\n/.test(body)) throw new v.ValidationError("A bank entry is one paragraph — remove the line breaks");
  return {
    body,
    subheading: v.str(input.subheading, "Subheading", { max: 600 }),
    tracks: v.str(input.tracks, "Tracks", { max: 80 }),
    skills: v.list(input.skills, "Skills", { maxItems: 60, maxLen: 120 }),
    strength: v.oneOf(input.strength, "Strength", STRENGTHS),
    needed: v.str(input.needed, "Needed", { max: 2000 }),
  };
}

/** Add an entry; its id is the section's next number and is permanent. */
export async function addBankEntry(sectionId, input) {
  const e = cleanEntry(input);
  return tx(async (db) => {
    const s = await one("SELECT id, next_seq FROM bank_sections WHERE id = $1 FOR UPDATE", [sectionId], db);
    if (!s) throw new v.ValidationError(`No bank section "${sectionId}"`);
    const id = `${s.id}-${s.next_seq}`;
    await exec(
      `INSERT INTO bank_entries (id, section_id, seq, position, subheading, body, tracks, skills, strength, needed)
       VALUES ($1, $2, $3, (SELECT coalesce(max(position), 0) + 1 FROM bank_entries WHERE section_id = $2),
               $4, $5, $6, $7, $8, $9)`,
      [id, s.id, s.next_seq, e.subheading, e.body, e.tracks, e.skills, e.strength, e.needed],
      db
    );
    await exec("UPDATE bank_sections SET next_seq = next_seq + 1 WHERE id = $1", [s.id], db);
    return id;
  });
}

/** Edit an entry in place. The id never changes (old text goes to revisions). */
export async function updateBankEntry(id, input, db = pool()) {
  const e = cleanEntry(input);
  const n = await exec(
    `UPDATE bank_entries SET body = $2, subheading = $3, tracks = $4, skills = $5, strength = $6, needed = $7
     WHERE id = $1`,
    [id, e.body, e.subheading, e.tracks, e.skills, e.strength, e.needed],
    db
  );
  if (!n) throw new v.ValidationError(`No bank entry "${id}"`);
  return id;
}

/** Retire (or restore) an entry: it stops grounding new work, but its id
 *  still resolves for the audits and worksheets that cite it. */
export async function retireBankEntry(id, retired = true, db = pool()) {
  const n = await exec(
    "UPDATE bank_entries SET retired = $2, retired_at = CASE WHEN $2 THEN now() END WHERE id = $1",
    [id, !!retired],
    db
  );
  if (!n) throw new v.ValidationError(`No bank entry "${id}"`);
}

export async function addBankSection(input, db = pool()) {
  const heading = v.str(input.heading, "Section heading", { max: 300, required: true });
  const id = shortSectionId(heading);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new v.ValidationError("Heading needs at least one letter or digit");
  try {
    await exec(
      `INSERT INTO bank_sections (id, heading, note, position)
       VALUES ($1, $2, $3, (SELECT coalesce(max(position), 0) + 1 FROM bank_sections))`,
      [id, heading, v.text(input.note, "Section note", { max: 20_000 })],
      db
    );
  } catch (e) {
    if (e.code === "23505") {
      throw new v.ValidationError(`A section with id "${id}" already exists — its first two heading words must be unique`);
    }
    throw e;
  }
  return id;
}

/** Heading and note are editable; the section id (and so every entry id) is not. */
export async function updateBankSection(id, input, db = pool()) {
  const n = await exec("UPDATE bank_sections SET heading = $2, note = $3 WHERE id = $1", [
    id,
    v.str(input.heading, "Section heading", { max: 300, required: true }),
    v.text(input.note, "Section note", { max: 20_000 }),
  ], db);
  if (!n) throw new v.ValidationError(`No bank section "${id}"`);
}

const tagBlock = (e) => {
  const parts = [];
  if (e.tracks != null) parts.push(`tracks: ${e.tracks}`);
  if (e.skills?.length) parts.push(`skills: ${e.skills.join(", ")}`);
  if (e.strength != null) parts.push(`strength: ${e.strength}`);
  if (e.needed != null) parts.push(`needed: ${e.needed}`);
  for (const [k, val] of Object.entries(e.extra_tags ?? {})) parts.push(`${k}: ${val}`);
  return parts.length ? ` \`[${parts.join(" | ")}]\`` : "";
};

/**
 * The bank as markdown, each entry prefixed with its id — what headless runs
 * and foreground sessions read (`scripts/jh bank show`). A read-only
 * rendering: the database is the bank.
 */
export async function bankMarkdown(db = pool()) {
  const sections = await listBank(db);
  const pre = await one("SELECT body FROM documents WHERE key = 'bank-preamble'", [], db);
  const out = [];
  if (pre?.body) out.push(pre.body, "");
  out.push(
    "> Generated from the database. Each entry starts with its stable id in",
    "> parentheses; cite claims by that id. Edit entries in the web app (Bank)",
    "> or with `scripts/jh bank`, never in an exported copy.",
    ""
  );
  for (const s of sections) {
    out.push(`## ${s.heading}`, "");
    if (s.note) out.push(s.note, "");
    let sub = null;
    for (const e of s.entries) {
      if (e.retired) continue;
      if ((e.subheading ?? null) !== sub) {
        sub = e.subheading ?? null;
        if (sub) out.push("", `### ${sub}`, "");
      }
      out.push(`- (${e.id}) ${e.body}${tagBlock(e)}`);
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
