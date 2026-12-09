# job-hunter

A local-first job-search app for one person. It runs on your own machine, keeps everything in a local Postgres database, and serves a web UI on http://127.0.0.1:3000.

What it does:

- **Experience bank.** Every fact about your career lives in one place, as entries with stable ids. Resumes and letters may only say what a bank entry states.
- **Resume tailoring.** `scripts/tailor` assembles a per-application resume and cover-letter skeleton from the bank and a track's base resume. Typst renders the PDF, and the render fails unless `pdftotext` can read the text back out in order.
- **Pipeline tracking.** Applications move through stages (discovered, applied, screen, interview, offer, closed) with dated events, notes and follow-up reminders.
- **Posting discovery and fit scoring.** `scripts/scrape` polls the public job boards you enable (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, HN Who is hiring, Remotive, The Muse, USAJOBS, and optionally LinkedIn and Indeed through JobSpy). `scripts/score-posting` scores each posting against the bank with a worksheet you can read row by row. No LLM is involved in scoring.
- **ATS report.** A deterministic report per application: a parse check of the rendered PDF, a rubric match from 0 to 100, missing terms split into "the bank supports this" and "gap", knockout questions to prepare, and likely typos. It never gives a pass or fail.
- **Gmail, optional.** Reads job-related mail from your personal Gmail (employer replies, ATS mail, recruiter pitches) and can save an outreach message into your Gmail Drafts. It is draft-only: the app never sends mail.
- **In-app assistant.** A chat panel built on the Claude Agent SDK, running on your own Claude Code login. It reads your data through a fixed set of tools, and anything that changes the bank, a resume or your Gmail Drafts waits for your click on an approval card.
- **Autopilot, optional.** A scheduled sweep that fetches, scores and drafts tailored resumes for high-scoring postings. Everything it writes is marked as an AI draft for you to review. It never submits anything.

## Requirements

- Node.js 20.12 or newer
- PostgreSQL, running locally (developed against version 18; the install scripts assume Homebrew's `postgresql@18`; set `PG_BIN` if yours lives elsewhere)
- [Typst](https://typst.app) for PDF rendering
- poppler (`pdftotext`) for the extraction check and the ATS report
- [uv](https://docs.astral.sh/uv/) to run the Python render helpers
- aspell (optional; the ATS report's typo check skips itself without it)
- Claude Code, signed in (optional; needed for the assistant and the headless AI runs)
- macOS with launchd (optional; only the `scripts/install-*` service installers need it; everything else runs anywhere Node and Postgres do)

On macOS with Homebrew:

```
brew install node postgresql@18 typst poppler uv aspell
brew services start postgresql@18
```

## Setup

```
git clone <this repo> job-hunter
cd job-hunter
cp .env.example .env          # edit DATABASE_URL if your Postgres needs a user or password
createdb jobhunter
scripts/migrate               # applies db/migrations/*.sql
(cd app && npm ci)
npm run dev                   # http://127.0.0.1:3000
```

To run it as a background service on macOS instead of `npm run dev`:

```
scripts/install-app           # migrate, check, production build, launchd job, health check
```

Re-run `scripts/install-app` after changing app code. It refuses to install from `~/Documents`, `~/Desktop` or `~/Downloads`, because launchd jobs cannot read those folders.

### First run

The database starts empty. In the web app:

1. **Settings, Automation & profile**: your name, email, location, pay floor.
2. **Settings, Tracks & filters**: one or more tracks (the kinds of role you are after), the title keywords for each, and the metro and remote location terms.
3. **Settings, Sources**: the company boards and query sources to fetch. Add them switched off, check what a fetch would admit, then enable them. An enabled source is live on the next fetch.
4. **Bank**: add a section per employer or project, then the facts. Two section names are special to the ATS report: a section whose heading starts with "Contact" is never read as evidence, and one whose heading starts with "Skills" is treated as a skills list, not as experience.
5. **Resumes**: a base resume per track, written in markdown.

`scripts/jh` (run it bare for usage) reads and writes the same data from a terminal.

The fit lexicon in `scripts/lib/lexicon.mjs` ships with a vocabulary for infrastructure and networking roles. Edit it for your field.

### Optional pieces

- **Gmail**: follow `docs/gmail-setup.md`.
- **Scheduled jobs** (macOS): `scripts/install-autopilot` (daily sweep), `scripts/install-backup` (nightly `pg_dump` into `backups/`), `scripts/install-mail` (mail check every 30 minutes). Each takes `--print` and `--uninstall`.
- **Tailoring workflow**: `docs/workflows/tailor.md`.

## Tests

```
scripts/check-no-send         # fails if any code could send mail
scripts/test-mail             # Gmail integration tests on a throwaway database with a fake Gmail
```

`scripts/test-mail` creates and drops its own database (`jobhunter_mailtest`) and never touches `jobhunter`.

## Privacy model

- All data stays on your machine: Postgres on localhost, rendered PDFs under `out/`, backups under `backups/`. None of those are in git.
- The web server binds to 127.0.0.1 only.
- Outbound traffic is limited to: fetching public job postings, Gmail API calls if you connect Gmail, and model calls made through your own Claude Code login.
- The Gmail OAuth token is stored in `.secrets/` (owner-only file, gitignored), never in the database.
- **The app never sends mail.** `app/src/lib/gmail/gmail.mjs` is the only module that calls the Gmail API, and it refuses every write except creating and updating a draft. `scripts/check-no-send` scans the code for any send call and runs before every build in `scripts/install-app`.
- Nothing is ever submitted to an employer. You apply and you send.

## License

MIT. See `LICENSE`.

The retry and backoff loop in `scripts/lib/http.mjs` is adapted from MadsLorentzen/ai-job-search (MIT).
