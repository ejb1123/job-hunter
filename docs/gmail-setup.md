# Gmail setup (personal Gmail, one time)

This connects job-hunter to your **personal** Gmail (the address on your profile and your resume) so it can:

1. spot employer replies to your applications and suggest the stage change on Today;
2. catch recruiter emails that name one of your tracks;
3. save outreach messages into your Gmail **Drafts** for you to send;
4. let the in-app assistant read the job mail it stored.

It **never sends mail**. The app only reads mail and creates or updates drafts; you send from Gmail. Work mail is never touched. The app refuses any login that is not the address on your profile.

Time: about 10 minutes. Everything below was checked against Google's docs on 2026-12-07. Sources are listed at the end.

---

## Why "Personal" mode (read this first)

Google gives an OAuth app three audience types. Which one you pick decides whether the login quietly dies after a week:

| Audience | Login lasts | Warning screen | Verification |
|---|---|---|---|
| External, **Testing** | **7 days**, then the refresh token expires | yes | no |
| External, **In production**, unverified | until revoked or unused for 6 months | "Google hasn't verified this app" on every sign-in | needed above 100 users; not for you |
| **Personal** | until revoked or unused for 6 months | **none** | **none** |

Use **Personal**. Google's own words: Personal mode apps "do not require OAuth app verification, are not subject to the OAuth user cap or 7-day test user token expiration, and do not display the unverified app screen." Only the Google account that created the project can sign in to it.

Personal mode is a **one-time choice for a project**. A project already set up as External or Internal can't be switched, so start from a fresh project.

> Fallback, only if Personal mode is not offered to your account: create the project as **External**, add yourself as a test user, then go to **Audience** and click **Publish app** to move it to **In production**. Never leave it in Testing: the 7-day expiry would end your login every week. In production but unverified, you will see "Google hasn't verified this app" when you sign in. You can click through it because you are the developer. No verification is needed at one user.

---

## 1. Create the project and the Desktop OAuth client (Personal mode)

Sign in to Chrome **with your personal Google account**. If your work Google account is signed in too, use a separate Chrome profile or a private window, so the project is created under your personal account.

1. Open **https://console.cloud.google.com/auth/overview/personal**
2. For the project, pick **Create a project** (the default name is `personal-mode-app`; rename it `job-hunter` if you like).
3. For **Application type**, choose **Desktop app**.
4. Tick **Accept the Terms of Service**, then click **Continue**.
5. In the **OAuth client created** dialog, click **Download JSON**. The file lands in Downloads as `client_secret_<numbers>.apps.googleusercontent.com.json`.
   - **Do this before you close the dialog.** Google shows the full client secret only once. If you lose it, open **Google Auth Platform > Clients > your client**, click **Add Secret**, and download the JSON again.
   - Leave **"Use this client for an AI-powered agent"** unticked if it appears. It can't be changed later.

## 2. Enable the Gmail API

1. Open **https://console.cloud.google.com/apis/library/gmail.googleapis.com** and check that the project picker at the top shows your new project.
2. Click **Enable**. If it already says **Manage**, it's enabled.

## 3. Add the two Gmail scopes

1. Open **Google Auth Platform > Data Access**: https://console.cloud.google.com/auth/scopes
2. Click **Add or Remove Scopes**.
3. Filter for `gmail` and tick exactly these two:
   - `https://www.googleapis.com/auth/gmail.readonly`: read your mail.
   - `https://www.googleapis.com/auth/gmail.compose`: create and update drafts.
4. Click **Update**, then **Save**.

Why these two: they are the minimum. Every narrower scope fails one of the needs:
- `gmail.metadata` can't search mail or read message bodies.
- No scope creates drafts without also being able to send. `gmail.compose` is the narrowest that creates drafts, and it also allows sending.

The app limits itself in code instead:
- `app/src/lib/gmail/gmail.mjs` refuses every write except creating and updating a draft.
- `scripts/check-no-send` fails the build if any code could send.

Both scopes are classed "restricted". Personal mode needs no verification for them. (Google's docs list no special caveat for restricted scopes on a personal @gmail.com account in Personal mode; if sign-in refuses them, use the External/In production fallback above.)

## 4. Connect: `scripts/gmail-auth`

In Terminal:

```
cd path/to/job-hunter
scripts/gmail-auth --client ~/Downloads/client_secret_*.json
```

What happens:

1. The script copies the client JSON to `.secrets/gmail-client.json` (owner-only, gitignored). You can then delete the copy in Downloads.
2. It starts a one-off listener on `http://127.0.0.1:<random port>/` and opens your browser at Google's sign-in, with your personal address pre-filled.
3. Sign in **with your personal account** and allow both permissions. Tick every box if Google shows checkboxes: an unticked Gmail box means the app can't do that part.
4. Google redirects to the local listener and the page says **job-hunter is connected**. Close the tab.
5. The script checks which account signed in. Anything other than the address on your profile is revoked on the spot and not saved.
6. The login is saved to `.secrets/gmail-token.json` (mode 0600).

If the browser does not open, the script prints the sign-in URL: paste it into the Chrome profile where you use your personal account.

Then do the first check by hand (it reads the last 30 days):

```
scripts/mail-sync
```

It prints one line per message it kept (kind, application, date, id), and a summary of how many it dropped. Look at Today: employer replies and recruiter inbound show up there.

## 5. Install the 30-minute check

```
scripts/install-mail
```

This installs the launchd job `local.job-hunter.mail`. It runs `scripts/mail-sync` every 30 minutes and once at load, from the repo directory (which must not be under `~/Documents`, `~/Desktop` or `~/Downloads`: launchd jobs cannot read those). It logs to `runs/mail-launchd.log`. The **Check mail now** button on Today runs the same pass on demand.

Remove it with `scripts/install-mail --uninstall`.

---

## Where things are stored

| What | Where |
|---|---|
| OAuth client (ID + secret) | `.secrets/gmail-client.json`, mode 0600, gitignored |
| Your login (refresh token, short-lived access token) | `.secrets/gmail-token.json`, mode 0600, gitignored. Never in Postgres, so the nightly `pg_dump` never carries it. Time Machine does back it up; that is the trade-off for a file over the keychain. |
| Job mail | Postgres `mail_messages` (job-related only) |
| Sync state | Postgres `mail_state` (connected address, last check, Gmail history id) |

What is stored per message: ids, thread id, from, subject, date, Gmail's preview snippet, the classification and every reason for it, and the matched application. The full text is stored only for mail tied to an application or a recruiter pitch. Everything else the check reads is classified in memory and dropped. The database is never a copy of your inbox.

## When the login stops working

Google ends a login when:
- you revoke it (myaccount.google.com/permissions);
- it goes unused for 6 months;
- you change your Google password (Gmail scopes are tied to it);
- the client goes unused for 6 months, which auto-deletes it (restorable for 30 days).

On the next check:

- Today shows **"Gmail needs reconnecting"** with the command, and Settings, Gmail says why.
- The scheduled job checks once, records it, and **stops trying** until the token file changes. Nothing loops against Google's token endpoint.
- Run `scripts/gmail-auth` (no `--client` needed) and the next check picks up where it left off. If Gmail no longer has the old history point, the check falls back to a search window covering the days since the last good check.

If the client itself was deleted (`deleted_client`), restore it within 30 days under **Google Auth Platform > Clients**, or create a new Desktop client. Then run `scripts/gmail-auth --client <new json>`.

## Disconnect

Use **Settings > Gmail > Disconnect Gmail**, or run `scripts/gmail-auth --disconnect`. Either one revokes the login at Google and deletes the token file. Stored job mail stays in the database.

## Sources (checked 2026-12-07)

- Gmail scopes and their classes: developers.google.com/workspace/gmail/api/auth/scopes; restricted list: support.google.com/cloud/answer/13464325
- Per-method scopes: the "Authorization scopes" section of each reference page. Draft creation accepts mail.google.com, gmail.modify or gmail.compose. Sending accepts the same, plus gmail.send.
- Installed-app OAuth (loopback redirect, PKCE, no OOB): developers.google.com/identity/protocols/oauth2/native-app
- Refresh-token expiry (7 days in Testing; the other causes above): developers.google.com/identity/protocols/oauth2#expiration
- Personal mode: support.google.com/cloud/answer/15544987 and 15549945; when verification is not needed: support.google.com/cloud/answer/13464323
- Client secrets shown once; inactive clients deleted after 6 months: support.google.com/cloud/answer/15549257
