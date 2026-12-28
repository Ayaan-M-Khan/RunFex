# Accounts and sign-in

How RunFex's accounts work, for people who change or review the code. For using them, see [Sign-in, security and privacy](guide/security-and-privacy.md).

RunFex has one account on each computer. It protects the RunFex window and its local server. It isn't an online account: there is no RunFex server, and nothing about it leaves the computer unless you use Google.

## Ways to sign in

| | Needs internet | Notes |
| --- | --- | --- |
| Username and password | No | Always available. scrypt, N = 2^17 |
| Google, with the build's client | Yes | Can also make the first account. See [google-oauth.md](google-oauth.md) |
| Google, with your own client | Yes | Add it in Sign-in & security. It wins over the build's |
| Two-step codes | No | Asked after either. Recovery codes are stored as hashes |

## The parts

| File | What it does |
| --- | --- |
| `server/auth.js` | Accounts, passwords, two-step codes, sessions, limits, and all the routes |
| `server/google-auth.js` | Which Google client to use, the flow, the return address, token checks, the picture |
| `server/totp.js` | Authenticator and recovery codes |
| `electron/main.js`, `electron/navigation.js` | Open Google's page in the default browser, only for `https://accounts.google.com`, and bring the window back |
| `public/features/sign-in.js` | Welcome, setup, waiting, retry and login screens |
| `public/features/security.js` | Your account, password, two-step, Google and sessions |
| `scripts/google-client.mjs` | Puts the Google client into a build |

## The first run, with Google

```
RunFex window                RunFex server (127.0.0.1)            Browser             Google
Continue with Google ──────▶ checks the setup code
                             makes state, nonce, PKCE verifier
                             listens on 127.0.0.1:<free port>
                             opens the sign-in page ────────────▶ ─────────────────▶ you choose
                                                                  ◀───────────────── an account
                             ◀── 127.0.0.1:<port>/?code&state ───
                             swaps the code + verifier ──────────────────────────────▶
                             checks the ID token ◀────────────────────────────────────
asks every second ─────────▶ "register": email, name
name, optional password ───▶ makes the account and a session
```

- The window holds a random **flow key**. Only its holder can collect the result, so the browser tab never gets a session, and two sign-ins at once don't mix.
- Each attempt has its own ID in the window from the moment you press the button. Cancelling, or trying again, ends it at once: a late answer opens no page and changes nothing, and the server ends the sign-in, with any session it had just made. `test/google-cancel.test.js` covers all four purposes.
- The state works once. A second copy of the same answer, a changed one, or one after 10 minutes is refused.
- The account is made by one SQL statement that does nothing if there is an account by then.
- The setup code stops another device or web page from claiming a new RunFex. The desktop app fills it in by itself.

`purpose` says what a finished sign-in may do:

| Purpose | Started by | Can do |
| --- | --- | --- |
| `register` | The welcome screen, with the setup code | Make the first account |
| `login` | The sign-in page | Sign in to the account this identity is linked to |
| `link` | Sign-in & security, after your password | Link or replace the Google account |
| `confirm` | Sign-in & security, for an account without a password | Mark this session as confirmed for 10 minutes. The server says how long is left, and the page asks again after that |

## Rules that must hold

1. Google is never needed. Local sign-in works with no client and no internet.
2. An identity is its issuer and `sub`. An email never matches, links or merges anything.
3. The last way to sign in can't be removed: without a password, Google can't be unlinked and its client can't be changed.
4. Google doesn't replace the second step.
5. Google's tokens are never stored or logged.
6. The built-in client's secret is public. Don't build anything that relies on it.
7. Google's page never opens inside an app window.
8. Signing in with Google copies nothing to the cloud. Cloud sync is separate, off by default, and has its own passphrase.

## Sessions

A session is a random token in an HttpOnly, SameSite=Strict cookie. The database has only its hash. It lasts 12 hours without use, or 30 days with **Keep me signed in**. Signing in makes a new one and ends the one this window had.

| What happens | Sessions that end |
| --- | --- |
| Sign out | This one |
| Sign out everywhere | All |
| Password changed or added | All others |
| Google unlinked or replaced | Others that Google opened |
| Everything deleted | All |

**Asking again.** Downloading data, turning on cloud sync, restoring, erasing, exporting your account and changing how you sign in ask for your password. An account without one signs in with Google again instead, which counts for 10 minutes in that session.

**Limits.** Ten password tries per address in 15 minutes, and 20 wrong ones lock the account for 15 minutes. Twenty Google sign-ins started per address in 15 minutes, and about 20 waiting at once. Wrong setup codes are limited too.

## What is stored

In `users`: username, password hash (or `none`), the name shown, times, two-step secret (encrypted) and recovery hashes, and for Google the issuer, account ID, email, picture address and the picture if you chose to use it. In `sessions`: the token's hash, times, method, browser, and when you last confirmed with Google. [data-flow.md](data-flow.md) has the full list. Backups and cloud copies hold none of this, nor alerts about the account, and no AI is shown those (`server/account-alerts.js`). Alerts never name an email: the page does. Recovery points do.

## Updating from 1.35.0 or earlier

The first start of the new version:

1. Sees that the database has an older schema number and keeps an exact copy as a **recovery point** (`backups` in the data folder).
2. Adds columns to `users`, `sessions` and `run_usage`. Accounts already linked to Google get the issuer filled in, and the folder paths kept with usage counts become [scrambled IDs](data-flow.md).
3. Sets the schema number to 4. (Development builds in between used 2 and 3.)

Running it again does nothing more. Passwords, two-step codes, linked Google accounts, your own client and open sessions keep working. A failed update stops the start with an explanation; the database is never reset.

### Going back

Install the older version again. It ignores the new columns and works with the same database; it was tried with 1.35.0. Three things to know first:

- **An account without a password** can sign in to an older version only with a linked Google account and your own Google client. Set a password before going back.
- Limits on a project count only runs made with the version you're using.
- A name or picture you added isn't shown there, and stays for when you update again.

To undo the data change as well, install the older version **first**, then open its **Settings → Backup** and go back to the recovery point. (The newer version would update it again as it starts.) Work done since then isn't in it, though RunFex keeps another recovery point of what was there.

## How it was checked

On 27 December 2026, for this change:

| What | How |
| --- | --- |
| Forged, expired, foreign or replayed answers; wrong state, nonce, audience, issuer or key; unverified email; two sign-ins at once; outages; cancelling; two people claiming the first account | `test/google-accounts.test.js`, with a stand-in for Google |
| First run, waiting, cancelling, coming back, restarting, signing out and in again, in the real Electron window | By hand-written script on Linux, with the same stand-in |
| Updating a 1.35.0 database, opening it in 1.35.0 again, and updating once more | Both versions run on the same data |
| Keyboard, names, contrast and small windows on the sign-in screens | `node scripts/check-accessibility.mjs` |
| Installing on Windows, and Google sign-in offered or switched off in the installed app | `.github/workflows/windows.yml` |
| **A real Google account** | **Not checked.** It needs the owner's client |

## Known limits

- One account per computer.
- Confirming with Google shows its account chooser. If the browser is signed in there, Google may not ask for a password again.
- Whoever controls your Windows account can read RunFex's data folder. Sign-in doesn't protect against that.
- The Windows installer isn't code-signed.
- The tests use a stand-in for Google. A live sign-in needs a real client: see the [setup guide](google-oauth-setup.md).

## Ideas for later

**None of these exists.** Each would need its own decision.

| Idea | What it would bring | What to work out first | Size |
| --- | --- | --- | --- |
| Recovery codes for the account | A way in without Google or a password | How they differ from two-step recovery codes; printing | Small |
| Account activity history | A lasting list of sign-ins and changes | Alerts already show them; how long to keep it | Small |
| Sign-in notifications in Windows | Noticing a sign-in at once | Alerts can already do it; needs a clear on/off | Small |
| Trusted devices | Skip the second step on your own computer | Weakens two-step; little use with one computer | Small, low value |
| Offline sign-in for Google accounts | Getting in without internet and without a password | A password already does this. Recommend setting one | Small |
| Portable encrypted backup file | Moving everything safely by USB | The cloud copy's encryption can be reused | Medium |
| Passkeys | Sign-in that can't be phished | Browsers tie passkeys to a domain, and `127.0.0.1` can't be one; `localhost` can | Medium |
| Windows Hello | Fingerprint or face | A native module, signing, a fallback | Medium |
| GitHub sign-in | Useful to developers | A second app to run and explain; a desktop flow with device codes | Medium |
| Self-hosted sync | Sync without Google | A server to write and secure | Large |
| Several local profiles | Separate people or work on one computer | Every table belongs to one owner today; backups, limits, the AI apps' own sign-ins and the Windows account are shared. Windows accounts already separate people safely | Large |
| Encrypted sync between computers | The same workspace everywhere | Merging changes, lost devices, key recovery, who pays for storage | Large |

Recommended first: account recovery codes, then the encrypted backup file.
