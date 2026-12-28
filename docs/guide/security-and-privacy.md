# Sign-in, security and privacy

How you sign in, what leaves your computer, and how RunFex protects it.

## Sign-in & security

The first time, RunFex offers **Continue with Google** or **Continue with a local account**. Both make an account on this computer only. You never need Google, and a local account works offline. Some copies have no Google sign-in and offer only a local account: those built from source, and releases whose notes say so.

- **With Google:** your browser opens Google's page, you choose an account, and RunFex comes back to the front. Check your name, add a password if you like (it lets you in offline, or if you lose your Google account), and you're in.
- **It isn't cloud sync.** Signing in with Google on another computer starts an empty workspace there. To bring your work along, use a [backup or cloud sync](backups-and-cloud.md).

After that, the sign-in page asks for your username and password, or offers **Continue with Google** if you've linked a Google account. After the first time it greets you by name, so you only type your password (**Not you?** shows the username box again). **Sign-in & security** in the icon bar has the rest:

- **Password.** Change it there (everyone else signed in is signed out). New passwords need 12+ characters, can't be a common password, and can't contain your username. A strength bar and rule ticks show as you type. Passwords are stored as scrypt hashes (N = 2^17); one saved by an older version is redone at that cost the next time you sign in.
- **Two-step verification.**
  - Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and others), or type in the key.
  - Signing in with your password then also needs the 6-digit code. Each code works once.
  - You get ten recovery codes (like `7KQ4-M2XP-R9TB`), each working once, for when you don't have your phone. They're shown once, and only salted scrypt hashes of them are kept. Making new ones asks for your password and a code.
  - The authenticator secret is encrypted on this computer.
- **Your account.** The name shown, your Google picture if you want it, when the account was made and when you last signed in. **Download account data** saves what's kept about it.
- **Google.** Link a Google account, change which one is linked, or unlink it with **Disconnect Google**. Each asks for your password.
  - Only the linked account can sign in. An account with the same email isn't enough: RunFex goes by Google's own account ID.
  - Without a password you can't unlink Google, because nothing else would let you in. Set one first.
  - After unlinking, Google may still list RunFex in [your Google Account](https://myaccount.google.com/connections). Remove it there too.
- **How Google sign-in works:**
  - Google's page opens in your normal browser, because Google doesn't allow sign-in inside app windows. The browser tab that finishes sign-in never holds a session.
  - RunFex gets your Google account's ID, email, name and picture address, and nothing else from your Google account. It keeps none of Google's tokens.
  - It uses the authorization code flow with PKCE, a one-time state and nonce, and a return address on this computer that exists only for that sign-in. It checks the ID token's signature, issuer, audience, expiry and verified email.
  - Without `ACC_PUBLIC_URL`, it can be started only on the computer RunFex runs on. With it, sign-in must finish in the browser that started it.
  - When two-step verification is on, signing in with Google asks for its code too.
  - **Forgot your password?** Right after signing in with Google (and its code, when two-step is on), you can set a new one without the old one. [Getting back in](../account-recovery.md) covers the rest.
- **An account without a password.** Where RunFex would ask for your password, it asks you to confirm with Google instead. That counts for 10 minutes.
- **Your own Google client.** If you'd rather not use the one in RunFex, or your copy has none, make one in Google Cloud ([steps 1 to 16](../google-oauth-setup.md)) and paste its ID and secret under **Use your own Google client instead**.
- **Signed-in sessions.** Every session is listed, with its device, how you signed in, when it started and when it was last active. Sign out any of them, everywhere else, or everywhere.
  - "Keep me signed in" lasts 30 days.
  - Without it, a session ends when the app closes, or after 12 hours without use.
- **Limits and alerts.**
  - Sign-in is limited to 10 tries per address per 15 minutes, and 20 wrong passwords lock the account for 15 minutes.
  - A wrong username takes as long to reject as a wrong password, and made-up usernames lock out the same way, so usernames can't be probed.
  - Wrong webhook (ingest) tokens are limited per address too.
  - Downloading your data, turning on cloud sync, restoring a backup and deleting everything each ask for your password again.
  - Running the server for other computers (`HOST=0.0.0.0`) over plain HTTP prints a warning: put it behind HTTPS and set `ACC_TRUST_PROXY=1` or `ACC_SECURE_COOKIE=1`, so the sign-in cookie is only sent over HTTPS.
  - Each new sign-in, password change and two-step change raises a **Sign-in and security** alert. These stay on this computer: no AI is shown them, and backups, cloud copies and the alerts CSV leave them out. They never name your Google account; Sign-in & security does.

## Privacy & data

RunFex is local-first. Your application database and workspace are stored on your computer by default. When you use connected AI services, the information required to complete your request is sent to the selected providers under their respective policies. Optional cloud features transmit the information described in their settings.

There's no analytics, tracking or advertising, and the project has no server that receives your data. API keys are encrypted; the rest of the database isn't. See the [privacy policy](../../PRIVACY.md) (a draft) and the [full list of what is stored and sent](../data-flow.md).

**Privacy & data** in the icon bar shows:

- **What's kept here:** counts of everything stored, the folder, and the database size. Only counts are shown, never the content.
- **Where data goes:**
  - To the AI you use, under your own account with that company, when you chat, run a task or an automation, or the AI writes the daily summary (every few hours by default; **Settings → Assistant** can build it from fixed rules instead). Ask all sends the same request to every connected AI, up to six. An AI given a folder can read the files in it.
  - To the usage APIs you connected with a key.
  - To your Cloud Runner, if you connect it: its access key; with cloud sync on, encrypted copies of your data that only your passphrase opens; and with usage stats on (the default once it's connected), a summary of counts and this computer's name for its Overview page, never prompts, answers, project names or files.
  - To Google, if you sign in with Google.
  - To GitHub for the update check and downloads. GitHub sees your IP address, as any site does.
  - Backups on this computer, recovery points and the diagnostics report go nowhere by themselves.
  - Electron, which the app is built on, downloads spellcheck dictionaries from Google by default.
  - The AI apps are separate programs: they keep their own logs and may send their own usage data.
- **Controls:**
  - **What leaves this computer** (in Settings) chooses which AIs may be used, for everything or for one project folder and the folders in it; a project can only narrow the general list. **Local-only mode** sends nothing to an AI or your Cloud Runner: work under way stops, scheduled automations are skipped, and the summary is built by fixed rules. Update checks, usage figures from accounts you connected with a key, and the AI apps' own checks still connect. RunFex checks these settings right before each request. They don't reach AI apps you use outside RunFex.
  - **The notice about what's sent** shows once: before your first request on a new install, or when you open RunFex if you already used it. No AI writes the daily summary until you press OK, and you can turn that off there. Automations you set up keep running meanwhile.
  - **Keep finished work for** deletes finished tasks and their results, conversations, alerts, activity and routing notes older than 30, 90 or 180 days or a year, once a day. It asks first, saying how much goes now. Running work, tasks and conversations you pinned, automations, tools and the daily usage numbers stay. The counts behind your limits go after 62 days whatever you choose, and hold no folder paths. Backups and recovery points made earlier aren't changed: delete those in Settings → Backup if they hold work you want gone.
  - **Sessions from AI apps** can be hidden, or listed without what you first typed in them.
  - **Ratings** are deleted with the task or conversation they rate. **Remove** on a rating in Statistics → See all deletes that one (**Undo** puts it back for 10 minutes, from memory only), **Clear all ratings** deletes them all, and **Let my ratings steer Automatic** in Settings turns off their effect.
- **Your copy:** download everything as a readable JSON file, without your password or keys. It asks for your password first.
- **Restoring a backup** can only make the settings for what leaves this computer stricter. It asks for your password, and treats the file as untrusted: every setting goes through the same checks as the Settings page (a value that fails keeps your current one), and automations come back switched off, with any folder checked, for you to look over and turn on. Standing instructions come back too and apply straight away; a project's is left out when its folder isn't on this computer.
- **Delete everything:** after your password and typing DELETE, erases your account, tools and keys, usage, tasks and results, conversations, alerts, automations, settings, the backups and recovery points on this computer, separate copies with any changes you haven't accepted, the app's working folders and what the window remembered, and compacts the database so deleted content isn't left in the file. Backup files you saved elsewhere stay. The app then starts over with a new setup code. The AI apps you connected keep their own history; manage that in each app. Copies and stats in your Cloud Runner aren't deleted, so delete those first.
- **About:**
  - AI-written content is labelled with the AI that wrote it (chat replies, task results, team work, merged answers, the summary), and can be wrong.
  - The app isn't affiliated with Anthropic, OpenAI, Google, GitHub, Microsoft, Anysphere, SpaceXSI or Perplexity. Their names identify the tools you connect, and the colored initials aren't their logos.
  - The open-source software it includes is listed with its licences.

The interface loads nothing from other sites. Its typefaces (Inter and Newsreader, both under the SIL Open Font License) ship with the app, so opening it never contacts a font service, and the Content Security Policy allows only the app's own origin.

**Accessibility:**
- **Keyboard:** a "Skip to content" link appears first when you press Tab, and every control works with the keyboard. Dialogs keep focus inside them and return it to where you were when they close, and a page that refreshes itself keeps focus on the control you were on.
- **Screen readers:** errors are announced right away, other messages politely, and the map has a table alternative.
- **Readability:** secondary text meets WCAG AA contrast in both themes.
- **Motion:** "Reduce motion" in Windows turns off the animations.

## Security notes

- Changes require the session cookie plus an `x-acc-request` header, which blocks cross-site requests.
- The ingest endpoint takes only its own bearer token, compared by hash. The MCP bridge endpoint takes only the random token of a run in progress, and stops working when the run ends.
- Content Security Policy allows scripts only from the app itself. All reported text is escaped before display.
- The server listens on localhost by default. Before exposing it beyond your machine, put it behind HTTPS. Listening on this computer only, it also answers only requests addressed to `127.0.0.1` or `localhost`, so a web page that points its own domain at your computer (DNS rebinding) is turned away.
- Passwords are stored as salted scrypt hashes; sign-in is rate-limited per address and per account; session cookies are HttpOnly and SameSite=Strict (and Secure over HTTPS). Changing the password, turning off two-step verification, unlinking Google and erasing all data each ask for the password again.
- Responses carry `Permissions-Policy` (no camera, microphone or location), `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, and API responses aren't cached.
- The interface makes no requests to other sites: fonts and the chart library ship with the app.
- Git tasks: the AI apps' own permission rules allow the everyday git commands (status, diff, add, commit, pull, push, branches, merge, stash, tags and the like) and nothing else, and refuse `git reset`, `git clean` and history rewrites; they match command names, not flags. The push check is a git hook set through the environment of that one run (`GIT_CONFIG_COUNT` → `core.hooksPath`, `server/local/git-guard.js`), so nothing in your repository or git settings changes. These limits stop mistakes, not a determined program: `git push --no-verify` skips hooks, so the task's instructions forbid it and Claude Code refuses it up front, but GitHub Copilot's rules can't tell it apart from a normal push.
- Prompt injection: text from other programs (task results, session titles, files) can try to steer an AI. Beyond telling the AIs to treat it as data, the riskiest action is blocked in code: the chat can start a task in a folder (which can change files or run git) only for a folder path you typed in that conversation yourself. Tested live with a planted "force-push this repository" instruction: nothing started.
- AI apps are started without a shell (prompts can't become commands) and without RunFex's own settings in their environment (`ACC_*`, such as `ACC_MASTER_KEY`). The app's functions reach them through a per-run bridge with a random token that stops working when the run ends.
- AI apps run as your Windows user, so whatever their own rules allow them to read, they can read; RunFex limits each run to the access the task needs (none, read, edit, or git) in the folder you chose. Keep API keys in RunFex (encrypted at rest) rather than in plain files in folders you give to AI tasks.
- Claude Code runs with your own settings only (`--setting-sources user`), never a folder's `.claude/settings.json`, which can hold commands to run. It's told to read the folder's `CLAUDE.md` itself. Cursor has no such option, so it isn't used in a folder that has a Cursor hooks file or Claude settings with hooks; another AI takes over. What a folder's Claude settings refuse (`permissions.deny`) still applies.
- Restoring a backup replaces everything, so it asks for your password again, like erasing. What the file holds is checked first: a restored task runs the goal it shows, restored messages never count as folder paths you typed, and network folders (`\\server\share`), impossible numbers and damaged rows are left out.
- **The AI team's check** is the one place RunFex runs a program in your folder, and only the command you typed for that folder: no AI can set or change it, an AI team the chat starts has no folder (so no check), and the command runs without a shell. It does run the project's code, including the AI's changes, so it's off until you choose a command, and when the AI changed a file that decides what the command runs, the team waits for your OK. The check's output goes to the AIs as data, with instructions to treat it that way.
- **What a task changed** is worked out by reading files, never by running git or anything else in the folder, so a repository's own settings (hooks, filters, `fsmonitor`) can't make RunFex run a program. Links and junctions are never followed out of the folder, and only the files' differences are kept, on this computer.
- **Put back** writes only files it recorded for that task, only inside the task's folder, and only when each file is still exactly as the task left it. Recorded paths that could lead out of the folder (`..`, links, junctions, drive or stream names) or into `.git` are refused, and a backup can't supply what Put back writes.
- **Ratings** are only ever set by you, in the interface: no AI, assistant tool or automation can rate work, so an AI can't vote for itself. A rating can only be given to work that AI really did on that task (or a reply it really wrote), and restoring a backup checks every rating again the same way. Downloaded ratings put an apostrophe before any title that starts like a spreadsheet formula, since titles can come from what an AI wrote.
- Task names, errors and results that come from other tools are passed to Claude as data, and its instructions say to treat them that way. Background tasks get only read access plus progress reporting, so text inside a reported task can't make one change your settings.
