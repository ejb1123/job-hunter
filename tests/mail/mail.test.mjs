// tests/mail — the Gmail integration against recorded-shape API responses
// (fake-gmail.mjs) and a throwaway database that scripts/test-mail creates,
// migrates and seeds (seed.mjs) with a fictional pipeline. It refuses to run
// against any other database. No network, no real Gmail.
//
// Also: the feedback daily cap, bank search and the bank-write guards, which
// share this throwaway database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createFakeGmail } from "./fake-gmail.mjs";
import { MESSAGES, SRE, SPE, GLOBEX } from "./fixtures.mjs";
import { seed, THREAD } from "./seed.mjs";

if (!/jobhunter_mailtest/.test(process.env.DATABASE_URL ?? "")) throw new Error("run through scripts/test-mail (needs the throwaway database)");
const SECRETS = process.env.JOBHUNTER_SECRETS_DIR;
if (!SECRETS || !SECRETS.includes("mailtest")) throw new Error("JOBHUNTER_SECRETS_DIR must be the test's temp dir");

const db = await import("../../scripts/lib/common.mjs");
const { syncMail, mailContext } = await import("../../scripts/lib/mail-sync.mjs");
const { classify, screen } = await import("../../scripts/lib/mail-classify.mjs");
const { summarize } = await import("../../app/src/lib/gmail/mime.mjs");
const { createGmail, assertAllowed } = await import("../../app/src/lib/gmail/gmail.mjs");
const { saveGmailDraft } = await import("../../app/src/lib/gmail/drafts.mjs");
const { gmailMessage } = await import("./fake-gmail.mjs");

const quiet = () => {};
const writeSecrets = (token = {}) => {
  fs.mkdirSync(SECRETS, { recursive: true });
  fs.writeFileSync(path.join(SECRETS, "gmail-client.json"), JSON.stringify({ installed: { client_id: "123-test.apps.googleusercontent.com", client_secret: "GOCSPX-test" } }));
  fs.writeFileSync(
    path.join(SECRETS, "gmail-token.json"),
    JSON.stringify({ refresh_token: "1//test-refresh", access_token: "ya29.stale", expiry: new Date(Date.now() - 1000).toISOString(), ...token })
  );
};
const clearSecrets = () => fs.rmSync(SECRETS, { recursive: true, force: true });
const reset = async () => {
  await db.exec("DELETE FROM mail_messages");
  await db.exec("UPDATE mail_state SET email = NULL, history_id = NULL, status = 'not_connected', status_detail = NULL, token_mtime = NULL, last_ok_at = NULL");
};

before(async () => {
  await seed(db);
  await reset();
});
after(async () => {
  clearSecrets();
  await db.closeDb();
});

test("not connected: no token file, nothing is called, a clean status", async () => {
  clearSecrets();
  const fake = createFakeGmail({ messages: MESSAGES });
  const r = await syncMail({ gmail: createGmail({ transport: fake.transport }), log: quiet });
  assert.equal(r.status, "not_connected");
  assert.equal(fake.calls.length, 0);
  assert.equal((await db.getMailState()).status, "not_connected");
});

test("first pass: every fixture lands where it was read to land", async () => {
  writeSecrets();
  const fake = createFakeGmail({ messages: MESSAGES });
  const lines = [];
  const r = await syncMail({ gmail: createGmail({ transport: fake.transport }), log: (s) => lines.push(s) });
  assert.equal(r.status, "ok", JSON.stringify(r));
  // the token was refreshed through the token endpoint, once
  assert.equal(fake.calls.filter((c) => c.path === "/token").length, 1);
  // only reads went to Gmail
  assert.ok(fake.calls.filter((c) => c.path.startsWith("/gmail/")).every((c) => c.method === "GET"));
  for (const f of MESSAGES) {
    const row = await db.getMail(f.id);
    const e = f.expect;
    if (e.dropped) {
      assert.equal(row, null, `${f.id} (${f.subject}) should be dropped, got ${row?.kind}`);
      continue;
    }
    assert.ok(row, `${f.id} (${f.subject}) should be stored`);
    assert.equal(row.kind, e.kind, `${f.subject}: kind ${row.kind}; reasons ${JSON.stringify(row.reasons)}`);
    if ("app" in e) assert.equal(row.application_slug, e.app, `${f.subject}: matched ${row.application_slug}`);
    if (e.candidates) assert.deepEqual([...row.candidates].sort(), [...e.candidates].sort());
    if (e.tracks) assert.deepEqual([...row.tracks].sort(), [...e.tracks].sort(), `${f.subject}: tracks ${row.tracks}`);
    if (e.location) assert.equal(row.location.verdict, e.location, `${f.subject}: ${row.location?.why}`);
    if ("belowFloor" in e) assert.equal(!!row.pay?.below_floor, e.belowFloor, `${f.subject}: pay ${JSON.stringify(row.pay)}`);
    if (e.noBody) assert.equal(row.body, null);
    assert.ok(row.reasons.length >= 1 && row.reasons.every((x) => x.why), "every verdict has reasons in words");
  }
  // print what each rule admitted, for the human read
  console.log(lines.join("\n"));
  const st = await db.getMailState();
  assert.equal(st.status, "ok");
  assert.equal(st.email, "alex.example@example.com");
  assert.equal(st.history_id, "912345");
});

test("Today's suggestions: forward moves only, ambiguous Northwind asks which, closed Initech stays quiet", async () => {
  const { stage, recruiter } = await db.mailSuggestions();
  const by = Object.fromEntries(stage.map((s) => [s.id, s]));
  assert.deepEqual(by["18c1a0000000e001"].options.map((o) => [o.slug, o.to]), [[SRE, "applied"]]);
  assert.deepEqual(by["18c1a0000000e002"].options.map((o) => [o.slug, o.to]), [[SPE, "screen"]]);
  assert.equal(by["18c1a0000000e003"].options.length, 2);
  assert.deepEqual(by["18c1a0000000n001"].options.map((o) => [o.slug, o.to]), [[GLOBEX, "rejected"]]);
  assert.equal(by["18c1a0000000x001"], undefined, "Initech is already rejected: no suggestion");
  assert.deepEqual(recruiter.map((r) => r.id).sort(), ["18c1a0000000r001", "18c1a0000000r003"]);
});

test("confirm writes the stage event with the email; dismiss is remembered", async () => {
  const before = await db.getApplication(SPE);
  await db.decideMail("18c1a0000000e002", { decision: "confirmed", slug: SPE, stage: "screen" });
  const after = await db.getApplication(SPE);
  assert.equal(after.status, "screen");
  const ev = after.events[after.events.length - 1];
  assert.equal(ev.type, "screen");
  assert.match(ev.note, /Senior Platform Engineer - Build Tooling, next steps/);
  assert.match(ev.note, /https:\/\/mail\.google\.com\/mail\/u\/alex\.example%40example\.com\/#all\/18c1a0000000e002/);
  assert.equal(after.events.length, before.events.length + 1);
  // the ambiguous one: picking an application it is not about is refused
  await assert.rejects(db.decideMail("18c1a0000000e003", { decision: "confirmed", slug: GLOBEX, stage: "screen" }), /not one this email could be about/);
  await db.decideMail("18c1a0000000n001", { decision: "dismissed" });
  const { stage } = await db.mailSuggestions();
  assert.ok(!stage.some((s) => s.id === "18c1a0000000n001" || s.id === "18c1a0000000e002"));
  assert.equal((await db.getApplication(GLOBEX)).status, "discovered", "dismiss changes nothing");
  // a second pass never re-asks a decided message
  writeSecrets();
  const fake = createFakeGmail({ messages: MESSAGES });
  await db.exec("UPDATE mail_state SET history_id = NULL");
  await syncMail({ gmail: createGmail({ transport: fake.transport }), days: 30, log: quiet });
  assert.equal((await db.getMail("18c1a0000000n001")).decision, "dismissed");
});

test("incremental: history after the stored id; a 404 falls back to a window", async () => {
  writeSecrets();
  await db.exec("UPDATE mail_state SET history_id = '912345', email = 'alex.example@example.com', status = 'ok', last_ok_at = now() - interval '2 days'");
  const fresh = {
    id: "18c1a0000000n002",
    from: "Globex Talent <careers@globex.example>",
    subject: "Interview invitation: Systems Engineer II (Customer Solutions)",
    date: new Date().toISOString(),
    text: "Hi Alex, we would like to invite you to a technical interview with the hiring manager. Please share your availability.",
  };
  const fake = createFakeGmail({
    messages: [...MESSAGES, fresh],
    historyId: 912400,
    history: [{ id: "912399", messages: [{ id: fresh.id, threadId: fresh.id }], messagesAdded: [{ message: { id: fresh.id, threadId: fresh.id, labelIds: ["INBOX", "UNREAD"] } }] }],
  });
  const r = await syncMail({ gmail: createGmail({ transport: fake.transport }), log: quiet });
  assert.equal(r.status, "ok");
  assert.equal(r.counts.mode, "history");
  assert.equal(r.counts.looked, 1, "only the new message is read");
  assert.equal((await db.getMail(fresh.id)).kind, "interview");
  assert.equal((await db.getMailState()).history_id, "912400");

  await db.exec("UPDATE mail_state SET last_ok_at = now() - interval '2 days'");
  const expired = createFakeGmail({ messages: MESSAGES, oldestHistoryId: 999999 });
  const r2 = await syncMail({ gmail: createGmail({ transport: expired.transport }), log: quiet });
  assert.equal(r2.status, "ok");
  assert.match(r2.counts.mode, /history expired/);
  assert.ok(expired.calls.some((c) => c.path.endsWith("/messages") && /newer_than:3d/.test(c.query.q)), "window = days since the last good pass + 1");
});

test("a dead login: needs_reconnect once, then no retries until the token file changes", async () => {
  writeSecrets();
  const fake = createFakeGmail({ refresh: "invalid_grant" });
  const r = await syncMail({ gmail: createGmail({ transport: fake.transport }), log: quiet });
  assert.equal(r.status, "needs_reconnect");
  const st = await db.getMailState();
  assert.equal(st.status, "needs_reconnect");
  assert.match(st.status_detail, /scripts\/gmail-auth/);
  const fake2 = createFakeGmail({ refresh: "invalid_grant" });
  const r2 = await syncMail({ gmail: createGmail({ transport: fake2.transport }), log: quiet });
  assert.equal(r2.status, "skipped");
  assert.equal(fake2.calls.length, 0, "the scheduled job does not hammer a dead login");
  // reconnecting rewrites the token file: the next pass tries again
  await new Promise((res) => setTimeout(res, 1100));
  writeSecrets({ refresh_token: "1//new-login" });
  const fake3 = createFakeGmail({ messages: MESSAGES });
  const r3 = await syncMail({ gmail: createGmail({ transport: fake3.transport }), log: quiet });
  assert.equal(r3.status, "ok");
});

test("discretion: a login for another account reads nothing", async () => {
  writeSecrets();
  await db.exec("UPDATE mail_state SET status = 'ok', token_mtime = NULL");
  const fake = createFakeGmail({ email: "alex@work.example", messages: MESSAGES });
  const r = await syncMail({ gmail: createGmail({ transport: fake.transport }), log: quiet });
  assert.equal(r.status, "error");
  assert.match(r.detail, /not alex\.example@example\.com/);
  assert.ok(!fake.calls.some((c) => /\/messages|\/history/.test(c.path)), "no message was listed or read");
});

test("drafts: create, update the same draft, recreate when sent, slop refused, never a send", async () => {
  writeSecrets();
  await db.exec("UPDATE mail_state SET status = 'ok', email = 'alex.example@example.com', token_mtime = NULL");
  const fake = createFakeGmail({ messages: MESSAGES });
  const gmail = createGmail({ transport: fake.transport });
  const thread = THREAD;
  const input = { outreachId: thread, to: "brian@harborstaffing.example", subject: "Senior DevOps Engineer (remote), resume attached", body: "Brian,\n\nI'd like to be considered for the remote Senior DevOps Engineer role.\n\nThanks,\nAlex Example" };
  const r1 = await saveGmailDraft(input, { gmail });
  assert.equal(r1.created, true);
  const t1 = await db.getOutreach(thread);
  assert.equal(t1.extra.gmail_draft.id, r1.id);
  const raw = Buffer.from(fake.state.drafts.get(r1.id).raw, "base64url").toString("utf8");
  assert.match(raw, /^From: alex\.example@example\.com\r\nTo: brian@harborstaffing\.example\r\nSubject: Senior DevOps Engineer \(remote\), resume attached\r\n/);
  const r2 = await saveGmailDraft({ ...input, body: `${input.body}\n\nP.S. Remote only.` }, { gmail });
  assert.equal(r2.created, false);
  assert.equal(r2.id, r1.id, "the same draft is updated");
  await assert.rejects(saveGmailDraft({ ...input, body: "A robust fit — truly." }, { gmail }), /em-dash.*banned words: robust, truly|em-dash/);
  await assert.rejects(saveGmailDraft({ ...input, subject: "x\r\nBcc: a@b.c" }, { gmail }), /one line/);
  // The user sends it from Gmail; the next save makes a new draft instead of failing
  const sentId = fake.sendDraftAsUser(r1.id);
  // the sync notices and asks "went out: mark sent?"
  const r = await syncMail({ gmail, days: 2, log: quiet });
  assert.equal(r.status, "ok");
  assert.equal(r.counts.sent, 1);
  const { sent } = await db.mailSuggestions();
  assert.deepEqual(sent.map((s) => [s.id, s.outreach_id]), [[sentId, thread]]);
  await db.decideMail(sentId, { decision: "confirmed" });
  const t2 = await db.getOutreach(thread);
  assert.equal(t2.status, "sent");
  assert.equal(t2.extra.sent_log[0].via, "gmail");
  assert.equal(t2.extra.gmail_draft, undefined, "a sent draft is forgotten; the next save starts a new one");
  const r3 = await saveGmailDraft(input, { gmail });
  assert.equal(r3.created, true);
  assert.ok(!fake.calls.some((c) => /send/i.test(c.path)), "no request ever named send");
  assert.ok(fake.calls.filter((c) => c.method !== "GET").every((c) => /\/drafts(\/[^/]+)?$/.test(c.path) || c.path === "/token"));
});

test("mark sent by hand", async () => {
  const id = THREAD;
  await db.exec("UPDATE outreach_threads SET status = 'draft', started = NULL, extra = extra - 'sent_log' WHERE id = $1", [id]);
  const t = await db.markOutreachSent(id, { at: db.localDay(), via: "by hand" });
  assert.equal(t.status, "sent");
  assert.equal(t.started, db.localDay());
  await assert.rejects(db.markOutreachSent(id, { at: "2099-01-01" }), /future/);
});

test("the Gmail guard refuses every write but drafts.create and drafts.update", () => {
  const s = "se" + "nd";
  for (const [m, p] of [["POST", `/users/me/messages/${s}`], ["POST", `/users/me/drafts/${s}`], ["DELETE", "/users/me/drafts/r1"], ["POST", "/users/me/messages/x/modify"]]) {
    assert.throws(() => assertAllowed(m, p), /refused/);
  }
  assert.equal(assertAllowed("POST", "/users/me/drafts"), "drafts.create");
  assert.equal(assertAllowed("PUT", "/users/me/drafts/r1"), "drafts.update");
});

test("classifier edge rules read in isolation", async () => {
  const ctx = await mailContext();
  const one = (def) => {
    const g = gmailMessage(def);
    const meta = summarize(g.metadata());
    const s = screen(meta, ctx);
    return s.keep ? classify({ ...meta, body: def.text }, ctx) : null;
  };
  // "unable to offer" is a rejection, not an offer
  assert.equal(one({ id: "t1", from: "Northwind <no-reply@us.greenhouse-mail.io>", subject: "Northwind update", date: new Date().toISOString(), text: "We are unable to offer you the Site Reliability Engineer - Core Services role." }).kind, "rejection");
  // a real offer
  assert.equal(one({ id: "t2", from: "Jordan Pike <jordan.pike@northwind.example>", subject: "Offer", date: new Date().toISOString(), text: "We are pleased to extend you an offer for the Site Reliability Engineer - Core Services role. Your offer letter is attached." }).kind, "offer");
  // rescheduling with "unfortunately" stays an invite
  assert.equal(one({ id: "t3", from: "Jordan Pike <jordan.pike@northwind.example>", subject: "Senior Platform Engineer - Build Tooling", date: new Date().toISOString(), text: "Unfortunately I need to move our call. Could you share your availability for Thursday?" }).kind, "invite");
  // "summit" lowercase in an ATS mail does not match Summit the company
  const r = one({ id: "t4", from: "Acme <no-reply@lever.co>", subject: "Thanks for applying", date: new Date().toISOString(), text: "Thank you for applying. We celebrate every summit our team reaches." });
  assert.equal(r.application_slug, null);
});

// ---- the feedback cap counts only the assistant's own initiative --------
test("feedback cap: a self-initiated item over the cap is refused, a user-requested one is not, dev is never capped", async () => {
  await db.exec("DELETE FROM feedback");
  const today = await db.one("SELECT count(*)::int AS n FROM feedback WHERE source = 'assistant' AND created_at::date = current_date");
  for (let i = today.n; i < db.MAX_NEW_FEEDBACK_PER_DAY; i++) {
    const r = await db.submitFeedback({ source: "assistant", kind: "idea", area: `test-area-${i}`, summary: `Distinct test idea number ${i} about widgets ${i * 7}` });
    assert.equal(r.created, true);
  }
  const capped = await db.submitFeedback({ source: "assistant", kind: "idea", area: "test-area-x", summary: "One more self-initiated idea about gadgets" });
  assert.equal(capped.capped, true);
  const asked = await db.submitFeedback({ source: "user", kind: "idea", area: "test-area-y", summary: "The user asked for this one about sprockets" });
  assert.equal(asked.created, true);
  const dev = await db.submitFeedback({ source: "dev", kind: "bug", area: "test-area-z", summary: "A dev session filed this about cogs" });
  assert.equal(dev.created, true);
});

// ---- bank search and bank-write guards ------------------------
test("bank search finds a claim by its key terms across all sections; bank writes need the user's attribution", async () => {
  const { TOOL_BY_NAME } = await import("../../app/src/lib/assistant/tools.mjs");
  const out = await TOOL_BY_NAME.bank_entries.run({ query: "forty branch offices" });
  assert.ok(out.data.entries.some((e) => e.id === "acme-corp-2"), "acme-corp-2 states 'forty branch offices'");
  assert.match(out.data.searched, /all \d+ sections/);
  await assert.rejects(
    TOOL_BY_NAME.add_bank_entry.describe({ section_id: "side-project", body: "The lab cluster opened in November 2025." }),
    /per user/
  );
  const ok = await TOOL_BY_NAME.add_bank_entry.describe({ section_id: "side-project", body: `Development on the lab cluster started November 2025 (per user, ${db.localDay()})` });
  assert.ok(ok.after.includes("per user"));
  const e = await db.getBankEntry("side-project-1");
  const card = await TOOL_BY_NAME.edit_bank_entry.describe({ id: e.id, body: `${e.body} The quokka cluster was inferred (per user, ${db.localDay()})` });
  const added = card.rows.find(([k]) => k === "New in this text")[1];
  assert.match(added, /quokka/, "an inference shows up as new words on the card");
});
