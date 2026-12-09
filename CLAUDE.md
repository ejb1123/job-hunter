# job-hunter

Local-first job-search app: experience bank, resume tailoring (Typst to PDF), pipeline tracking, posting discovery and fit scoring, a deterministic ATS report, optional Gmail (read and draft only), and an in-app assistant on the Claude Agent SDK. A Next.js app on http://127.0.0.1:3000 over a local Postgres database (`jobhunter`). All data lives in the database; rendered PDFs go to `out/` and are registered in `generated_files`.

## Rules

1. **NEVER SEND MAIL.** The app drafts; the user sends. `app/src/lib/gmail/gmail.mjs` is the only code that calls the Gmail API, and its only writes are drafts.create and drafts.update. `scripts/check-no-send` (run by `scripts/install-app` before every build) fails on any send call anywhere. Don't add one, and don't work around the check.
2. **Migrations are append-only.** A schema change is a new numbered file in `db/migrations/`, applied with `scripts/migrate`. Never edit an applied migration.
3. **Zero fabrication.** The experience bank is the only source of facts about the user. Code and prompts must never invent a number, title, skill or credential; an unknown is a `[NEEDED: question]` marker and a Facts-needed item.
4. **Rendered PDFs must pass the `pdftotext` extraction check.** Fix the template or the renderer, never the check.
5. **Outward-facing prose** (resumes, letters, outreach) passes the writing rules in `app/src/lib/slop.mjs`.
6. **The ATS report never shows a pass/fail or a generic "ATS match %".** A gap is never suggested as an addition. After changing `scripts/lib/ats.mjs` or `ATS_TERMS`, bump `ATS_ENGINE` in `app/src/lib/db/ats.mjs`.
7. Never run a bare `next build` in `app/` while the installed service is serving `app/.next`. Test builds use `JOBHUNTER_DIST_DIR=.next-test npx next build`.
8. Always set `DATABASE_URL` explicitly when testing against anything but the real database; the default is `postgres://localhost:5432/jobhunter`.

## Map

- `db/migrations/`: the schema (numbered SQL)
- `app/src/lib/db/`: the one data module the scripts and the app share; `scripts/lib/common.mjs` re-exports it
- `app/`: the Next.js app. `src/app/actions.js` is every write the UI can make; `src/app/components/ui/` holds the UI primitives; `src/app/tokens.css` holds the design tokens. Visual changes go in `tokens.css` and `components/ui/ui.css`, not in pages.
- `app/src/lib/attention.js`: what needs the user today (Today page, sidebar count, briefing input)
- `app/src/lib/assistant/`: the in-app assistant: `tools.mjs` (everything it can do, in three tiers: read, write, needs an approval card), `run.mjs` (one turn, the permission callback, the SDK options), `prompt.mjs` (its rules), `briefing.mjs` (the Today briefing)
- `app/src/lib/gmail/`: `gmail.mjs` (the one Gmail API module), `oauth.mjs` (loopback + PKCE login, token in `.secrets/`), `mime.mjs`, `drafts.mjs`
- `scripts/`: `scrape`, `score-posting`, `promote`, `tailor`, `render-resume`, `render-letter`, `headless`, `autopilot`, `ats`, `parse-pay`, `run` (tracked runs), `jh` (CLI data access), `migrate`, `backup-db`, `gmail-auth`, `mail-sync`, `check-no-send`, `check-lexicon`, `test-mail`, and the launchd installers `install-app`, `install-autopilot`, `install-backup`, `install-mail`
- `scripts/lib/`: `ats.mjs` (ATS report engine), `lexicon.mjs` (fit lexicon and ATS vocabulary), `location.mjs` (location filter), `mail-classify.mjs` (deterministic mail classifier; bump `MAIL_ENGINE` and run `scripts/mail-sync --reclassify` after a rule change), `mail-sync.mjs`, `render_resume.py`, `render_letter.py`
- `templates/`: Typst resume templates
- `tests/mail/`: Gmail integration tests against a fake Gmail and a throwaway database (`scripts/test-mail`)
- `docs/gmail-setup.md`, `docs/workflows/tailor.md`

## Working on it

- After changing app code on a machine where the service is installed: `scripts/install-app` (rebuilds, restarts, health-checks).
- A changed code path gets exercised, not only `node --check`ed.
- An enabled source or watch company saved in Settings is live on the next fetch.
