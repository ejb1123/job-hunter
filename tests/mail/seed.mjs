// The fictional pipeline the mail tests run against: a profile, three tracks
// with title keywords, location terms, five applications at made-up companies,
// one outreach thread and a small experience bank. Every name here is invented.
// Called once from mail.test.mjs against the throwaway database
// (scripts/test-mail); it refuses any other database.
import { SRE, SPE, GLOBEX, INITECH } from "./fixtures.mjs";

export const SUMMIT = "2026-08-summit-network-engineer";
export const THREAD = "harbor-staffing-email-2026-12";

export async function seed(db) {
  if (!/jobhunter_mailtest/.test(process.env.DATABASE_URL ?? "")) throw new Error("seed.mjs only runs against the throwaway test database");

  await db.exec(
    `INSERT INTO profile (id, name, email, location) VALUES (true, 'Alex Example', 'alex.example@example.com', 'Springfield, IL')
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, location = EXCLUDED.location`
  );

  const tracks = [
    ["a", "Network / systems engineer", ["network engineer", "systems engineer", "infrastructure engineer"]],
    ["b", "IT manager", ["it manager", "director of it"]],
    ["c", "Cloud / platform engineer", ["infrastructure engineer", "platform engineer", "site reliability engineer", "devops engineer"]],
  ];
  let position = 0;
  for (const [id, label, keywords] of tracks) {
    await db.exec("INSERT INTO tracks (id, label, position) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING", [id, label, position++]);
    for (const term of keywords) {
      await db.exec("INSERT INTO filter_terms (kind, track_id, term) VALUES ('track_title', $1, $2) ON CONFLICT DO NOTHING", [id, term]);
    }
  }
  for (const [kind, term] of [["metro", "Springfield, IL"], ["metro", "Shelbyville, IL"], ["remote", "remote"], ["foreign", "canada"]]) {
    await db.exec("INSERT INTO filter_terms (kind, term) VALUES ($1, $2) ON CONFLICT DO NOTHING", [kind, term]);
  }

  const apps = [
    [SRE, "Northwind", "Site Reliability Engineer - Core Services", "c", "discovered"],
    [SPE, "Northwind", "Senior Platform Engineer - Build Tooling", "c", "discovered"],
    [GLOBEX, "Globex", "Systems Engineer II (Customer Solutions)", "a", "discovered"],
    [INITECH, "Initech", "Senior Platform Engineer", "c", "rejected"],
    [SUMMIT, "Summit", "Network Engineer", "a", "withdrawn"],
  ];
  for (const [slug, company, title, track, status] of apps) {
    await db.exec(
      `INSERT INTO applications (slug, company, title, url, source, location, track_id, status)
       VALUES ($1, $2, $3, $4, 'test', 'Remote', $5, $6) ON CONFLICT (slug) DO NOTHING`,
      [slug, company, title, `https://jobs.example/${slug}`, track, status]
    );
    await db.exec(
      `INSERT INTO application_events (application_slug, position, at, type, note)
       VALUES ($1, 1, current_date - 20, 'discovered', 'seeded') ON CONFLICT DO NOTHING`,
      [slug]
    );
  }

  await db.exec(
    `INSERT INTO outreach_threads (id, company, channel, status, body)
     VALUES ($1, 'Harbor Staffing', 'email', 'draft', 'Draft to the recruiter.') ON CONFLICT (id) DO NOTHING`,
    [THREAD]
  );

  const sections = [
    ["acme-corp", "Acme Corp, Springfield IL — Systems Engineer (01/2020–present)", [
      "Runs a three-node virtualization cluster for a 60-person office.",
      "Moved forty branch offices to a new firewall platform over two quarters.",
    ]],
    ["side-project", "Side project — lab cluster (2025–present)", ["Built a small lab cluster for load testing."]],
  ];
  position = 0;
  for (const [id, heading, entries] of sections) {
    await db.exec(
      "INSERT INTO bank_sections (id, heading, position, next_seq) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING",
      [id, heading, position++, entries.length + 1]
    );
    for (const [i, body] of entries.entries()) {
      await db.exec(
        `INSERT INTO bank_entries (id, section_id, seq, position, body, strength)
         VALUES ($1, $2, $3, $3, $4, 'strong') ON CONFLICT (id) DO NOTHING`,
        [`${id}-${i + 1}`, id, i + 1, body]
      );
    }
  }
}
