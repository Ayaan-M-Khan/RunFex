# What RunFex stores and sends

An engineering inventory of RunFex 1.35.0, traced in the source on 26 December
2026, with accounts and Google sign-in as they are after it (27 December 2026). It describes what the code does; it is not legal advice or a claim of
legal compliance. When a change adds a stored field or a network request,
update this file, [PRIVACY.md](../PRIVACY.md) and `DATA_FLOWS` in
`server/privacy.js` together.

## In short

- RunFex keeps its data in one folder: `%APPDATA%\RunFex` for the Windows app
  (the database is in its `data` subfolder), or `./data` for the server version.
- The project runs no server that receives your data. There is no analytics,
  advertising or crash-report code in this repository. Downloads and update
  checks go to GitHub.
- Your content leaves the computer when an AI you connected works on it. That
  includes the daily summary, which an AI writes by itself every few hours
  unless you switch it to fixed rules, if an AI's sign-in covers that, and only once you have pressed OK or Continue on the
  notice about what is sent.
- The **Cloud Runner** is an optional app in your own Google AI Studio account.
  Once connected, usage stats (counts) are on by default; cloud sync (encrypted
  copies) is off until you turn it on.
- The AI apps RunFex starts (Claude Code, Codex and the others) are separate
  programs with their own network traffic, logs and settings.

## Words used in the tables

- **Database**: `acc.db`, a SQLite file. It isn't encrypted as a whole. Anyone
  who can read your Windows user's files can read it.
- **Encrypted**: AES-256-GCM with a key in `master.key` in the same folder, or
  in `ACC_MASTER_KEY` if you set that (`server/crypto.js`). This keeps secrets
  out of plain text in the database. It doesn't protect them from someone who
  has both files.
- **Backup**: the JSON file from Settings → Backup or Privacy & data
  (`server/backup.js`). The file itself isn't encrypted. A **cloud copy** holds
  the same contents, encrypted with your passphrase before it is uploaded.
- **Recovery point**: an exact copy of the whole database in the `backups` folder
  beside it (`server/recovery.js`). It holds everything in the tables below that
  says `users`, `sessions`, `tasks` and so on, including encrypted keys and the
  password hash.
- **Erase**: Privacy & data → Delete everything (`eraseEverything` in
  `server/privacy.js`). It empties every database table and deletes the working
  folders and the `backups` folder, and the window forgets what it remembered. See [what erasing doesn't reach](#what-erasing-doesnt-reach).
- **Retention setting**: "Keep finished work for". It is off by default, so
  finished work stays until you delete it or choose 30, 90, 180 or 365 days.

## Inventory: why, how, where, how long

| # | Data | Why | How it is collected | Where it is kept | Encrypted here? | How long |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Account name (username), and the name shown if you set one | To sign in, and to greet you | You type them; when you make the account with Google, RunFex suggests the ones Google sent | `users`; the app's browser storage remembers the last one to greet you | No | Until you erase |
| 2 | Email | To show which Google account is linked, and which account an AI app uses. It never decides who you are | From Google when you make the account with it, link it or sign in with it; from an AI app's own status command or sign-in file, where it reports one | `users.google_email`; `integrations.meta` | No | Until you unlink, remove the tool or erase |
| 3 | Sign-in records | To check your password, second step or Google account | You set them; Google sends its account ID and picture address | `users`: scrypt password hash (or a mark that there is none), authenticator secret, hashed recovery codes, Google's issuer and account ID, the address of your Google picture and, only if you choose it, the picture; when you last signed in | Password and recovery codes are hashed; the authenticator secret is encrypted | Until changed or erased |
| 4 | Provider information | To show each tool and its state | You connect it; RunFex runs the AI app's version and sign-in checks | `integrations`: name, status, last error, account name or email, plan, version, limits; `sync_log`: last 20 syncs of each tool | No | Until you remove the tool; replaced at each sync |
| 5 | API keys and client secrets | To call the services you connect | You paste them, or the Cloud Runner issues one when you sign in to it | `integrations.secret_enc` and `settings`. A short hint (the first 7 and last 4 characters) is kept beside each. Ingest tokens are kept only as a hash | Yes; the hint isn't | Until you replace or remove the key |
| 6 | Session data | To keep you signed in and let you end sessions | Made at sign-in | `sessions`: a hash of the token, times, method, browser user agent, and when you last confirmed with Google. The cookie is in the app's profile | Token hashed | 12 hours without use, or 30 days with "Keep me signed in" |
| 7 | Local activity | To show recent activity, alerts and routing choices, and tell RunFex's runs from yours | Written as things happen | `events`, `notifications`, `routing_log` (with up to the first 120 characters of the request), `app_runs` (AI app, folder, times), `automation_log` (scheduled times that didn't run, and why) | No | Last 1,000 events, 300 routing notes and 100 log entries per automation; `app_runs` 40 days, removed at each start and while RunFex runs; alerts until erased (a cleared alert is hidden, not removed) or the retention setting applies. Alerts about your account (kind `security`) name no email |
| 8 | AI app sessions | To list your sessions, projects and tokens | Read from the logs Claude Code, Codex, Gemini CLI and Copilot CLI keep on this computer | `tasks` with kind `session`: a title (often the start of your first message), folder, session ID, model, tokens. Full transcripts aren't copied | No | Up to 60 per app from the last 30 days, refreshed at each sync |
| 9 | Conversations | To show and continue chats | You chat | `assistant_threads` | No | The 50 last used plus pinned ones, or the retention setting |
| 10 | Prompts | To run, repeat and show work | You type them | `tasks.description` and `detail`, `assistant_threads`; the last 30 from the command bar in the app's browser storage | No | With the task or conversation; signing out clears the command bar's list |
| 11 | Responses and results | To show the work | Returned by the AI | `tasks.result` and `detail` (including each AI's part), `assistant_threads`, and the last daily summary in `settings` | No | With the task or conversation |
| 12 | Attachments | To give text files to an AI | You attach them (4 files, 40 KB each, 100 KB together) | Their full text, inside the conversation | No | With the conversation |
| 13 | Project names and paths | To group work and start runs in the right folder | You choose a folder; also from AI app logs | `tasks.detail`, `automations.folder`, standing instructions, check commands, project settings (preferred AI, model, way of changing files, roles, editor, folders left out) and `app_runs` | No | With the item; project settings until you remove them |
| 14 | File diffs | To show what a task changed, and to give an AI team's reviewer the real changes | RunFex reads the task's folder before and after | `task_changes.diff`, up to 2 MB a task. Text isn't kept for file names that suggest secrets, such as `.env` or private keys, but other files can contain secrets | No | With the task |
| 15 | Original contents, for undo | So Put back can restore a file exactly | The text of a changed or deleted file from before the task | `task_changes.before_text`, up to 8 MB a task (32 MB for changes accepted from a separate copy); not files whose names suggest secrets, binary files or files over 512 KB | No | 30 days after the task finishes, or after you last accepted some of its changes in a review, or until put back |
| 16 | Standing instructions | To apply your preferences to runs | You write them | `settings`, and a copy on each task that used them (`tasks.standing`) | No | Until you remove them; the copy stays with the task |
| 17 | Automation prompts | To run saved work | You write them | `automations`: prompt, folder, schedule, last fill-in values | No | Until you delete the automation |
| 18 | Task details | To show status, search, sort and remind | From runs, your scripts, the Cloud Runner feed and you | `tasks`, `task_progress`, `automation_runs`, `ratings`: name, status, times, error, tags, note, reminder, rating | No | With the task |
| 19 | Token counts | To show usage | From AI app logs, provider APIs, the runner's feed, API replies, your scripts or your entry | `usage_daily`: one row a day, tool and model | No | Until you remove the tool or erase; the retention setting doesn't touch it |
| 20 | Spending and budgets | To show cost and warn you | From provider cost APIs, your scripts or your entry | `usage_daily.cost_usd`, `integrations.budget_usd`, `settings` | No | As above |
| 20a | What you agreed to pay for | To ask before an AI billed per use is used | You answer the question, or use the switches | `settings` (`billing_ok`: which AIs, since when, and the daily summary), `automations.billed_ok`, and on a task the AIs agreed to for it | No | Until you turn it off or erase; on a task, with the task |
| 21 | Cloud copies | To restore on another computer | Made only with cloud sync on | In your Cloud Runner's Google Cloud project. Here: the key made from your passphrase (encrypted), salt, device name and status in `settings` | Yes, before upload. The passphrase isn't stored | The runner is designed to keep the newest five and one a day for the week before; its code isn't in this repository |
| 22 | Device name and ID | To tell your computers apart on the runner | A general name ("Windows PC") or one you type; the ID is derived from `master.key` | `settings` for the name; the ID isn't stored | No | Until cloud sync is turned off |
| 23 | Diagnostics | To find problems | Errors are printed to the process console. The Diagnostics page reads what is already stored, and checks a connection when you press the button (`server/diagnostics.js`) | No log file is written. The last error for a tool or task is kept in the database. The report is made when the page opens and isn't saved | No | Replaced or deleted with the item |
| 24 | Update checks | To find and install new versions | Asks GitHub for the latest release | Version, release notes and time in `settings`; the version that ran last and how the last update went; a downloaded installer in `%TEMP%\runfex-updates` | No | Replaced at the next check or update. A download you stop, or that fails, is deleted; old installer folders are removed at a later update download |
| 25 | Interface preferences | To restore the window as you left it | You use the app | The app's browser storage: theme, open tabs, filters, panel widths, projects you had open, and the names of the last 12 tasks and projects you viewed, with a project's path. The window's size and place are in `window.json` in the app's folder | No | Until changed or erased; the open projects and what you viewed are cleared when you sign out, and what you viewed also after a restore. Erase leaves `window.json` |
| 26 | Backups on this computer | To undo a mistake | You press the button, or choose every day or every week (off by default) | `backups/backup-….json`, with a small details file beside each (date, size, checksum, counts) | No. Keys and password aren't in them | Until you delete them; scheduled ones past the number you choose to keep, if you choose one |
| 27 | Recovery points | To go back after a restore or an update | Made by RunFex before a restore, before going back to an earlier point, and at the first start of a version that changes how data is stored. The first start of a version with a newer database schema makes one | `backups/recovery-….db`, with a details file | As in the live database: keys and the authenticator secret are encrypted, the rest isn't | Until you delete them or erase; never removed by themselves |
| 28 | Separate copies | To let you review a task's changes before they reach your folder | Made when a task, AI team or automation uses "Review before applying" or a separate branch (`server/workspaces.js`) | `workspaces/<id>/`: the files the AI works in, the same files as they were at the start, and what you rejected. In a Git repository also a worktree entry and a `runfex/…` branch there. The review's record is in `workspaces`, `workspace_files` and `reviews`. Files that may hold passwords and aren't tracked by Git are left out | No | Until every change is decided, then about a day. The record stays with the task |
| 29 | Limits and what counts toward them | To count work against limits you set | You set the limits. For each task RunFex starts it notes the AI, automation and time, IDs for the folder and the folders around it, how many AI runs there were, and the tokens the AI reported, if any | `budgets` (with the path of a project you set a limit on) and `run_usage`. `run_usage` holds no names, prompts, results or paths. A folder ID is an HMAC-SHA-256 of the path with a key made from `master.key`: it can't be read back, but someone with both files can test a guess | No | Limits until you remove them. Counts for up to 62 days, also after the task is deleted; the retention setting doesn't touch them. Older ones are removed at each start and every minute while RunFex runs. 1.35.0 kept the path; the first start of a later version replaces it |

## Inventory: who gets it, and your controls

"The AI" means the provider whose app or API does the work. "Backup: yes" means
it is in both the backup file and an encrypted cloud copy, and comes back when
you restore.

| # | Data | Does it leave the computer? | Who receives it | Export | Delete | Backup and restore |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Account name | No | No one | Sign-in & security → Download account data | Erase | Not included; a restore leaves your account alone |
| 2 | Email | Google already has it. RunFex leaves emails and account names out of what an AI can look up, alerts included | Google | Sign-in & security → Download account data | Unlink Google, remove the tool, or erase | Not included |
| 3 | Sign-in records | No. During Google sign-in, a one-time code and the Google client's ID and secret go to Google | Google, only if you use it | Whether they are set, dates and the Google account ID; never hashes or secrets | Change, turn off or erase | Not included |
| 4 | Provider information | Tool names, status and errors go to an AI that looks at your dashboard or writes the summary; one that looks up your tools also sees plan, limits and sign-in method. Your own Cloud Runner gets each app's name and status | The AI; your runner if usage stats are on | Tool names and budgets | Remove the tool | Name, budget and on/off; not account details, status or keys |
| 5 | Keys | Only to the service each key is for | Anthropic, OpenAI, Google or your runner | No | Remove the tool or key. Also revoke it at the provider | Not included, except in recovery points, still encrypted; you add keys again. A restore keeps the runner connection while cloud sync is on |
| 6 | Session data | No | No one | Shown in the app | Sign out, or end it in Sign-in & security | Not included |
| 7 | Local activity | Alerts can go to an AI that looks them up, except those about your account and sign-ins. The runner gets the number unread | The AI; your runner | Alerts as CSV, without those about your account | Retention setting or erase; an automation's log goes with the automation | The newest 500 alerts and the automations' logs; not alerts about your account (a restore leaves yours in place), activity, routing notes or `app_runs` |
| 8 | AI app sessions | Titles can go to an AI that lists your tasks. The runner gets only the number | The AI; your runner | No | Turn sessions off in Privacy & data. The AI app keeps its own logs | Not included; read again from the logs |
| 9 | Conversations | Yes, as much of the conversation as fits, with each message | The AI you're talking to. On Automatic, that can change within a conversation | Markdown, backup | Delete the conversation | Yes |
| 10 | Prompts | Yes, when run. Ask all sends the same prompt to up to six AIs. An AI team shares it with each AI taking part | The AI or AIs doing the work | Markdown, backup | Delete the task or conversation | Yes, except the command bar's list |
| 11 | Responses and results | A result can go to other AIs: in an AI team, in a combined answer, in a follow-up, or when an AI looks up a task | The AI or AIs doing the work | Markdown, backup | Delete the task or conversation | Yes |
| 12 | Attachments | Yes, with the message and, where they fit, with later ones | The AI answering | Backup | Delete the conversation | Yes |
| 13 | Project names and paths | The AI app runs in the folder, so it knows the path. A folder's path is also in a prompt when you type it there | The AI | Backup | Delete the item | Yes, except `app_runs` and check commands. A restored automation or project rule keeps a folder only if it exists |
| 14 | File diffs | An AI team's reviewer gets the changes RunFex measured, up to about 40,000 characters (`server/team-diff.js`). Files whose names suggest secrets are only named, values that look like keys are blanked, and files in a project that doesn't allow that AI are left out. Nothing else sends diffs, though AIs working in the folder can read the changed files themselves | The reviewing AI, and any AI for files it reads | Backup | Delete the task | Yes |
| 15 | Original contents | No | No one | No | Put back, delete the task, or wait 30 days | Not included, so a restored task can't be put back |
| 16 | Standing instructions | Yes, with each run they apply to, but not the daily summary | The AI doing the work | Backup | Clear the text. Delete tasks to remove their copies | Yes |
| 17 | Automation prompts | Yes, each time one runs | The AI or AIs doing the work | Backup | Delete the automation | Yes; every automation comes back switched off |
| 18 | Task details | Names, status, times and errors can go to an AI that looks at your tasks. RunFex leaves out your notes and tags. The runner gets counts | The AI; your runner | CSV, Markdown, backup | Delete the task | Yes; reminders aren't restored |
| 19 | Token counts | Totals can go to an AI that looks at usage. The runner gets daily and monthly totals | The AI; your runner | CSV | Remove the tool or erase | Only what you logged, your scripts sent or the Claude API assistant used. The rest is read again, as far back as a sync goes |
| 20 | Spending and budgets | Spend and budgets can go to an AI that writes the summary or looks at usage. Not sent to the runner | The AI | CSV | As above | Budgets and settings, and spending under the same rule as tokens |
| 20a | What you agreed to pay for | No | No one | No | The switches in Settings and on the automation, or erase | Not included: a file can't agree for you. A restored automation comes back without it |
| 21 | Cloud copies | Yes, already encrypted. The runner can see the device name, app version, time, size and checksum | Your runner, on Google's servers | Restore on any computer with the passphrase | "Delete all" in Settings → Cloud sync, or in the runner. Turning sync off doesn't delete copies | This is the backup |
| 22 | Device name and ID | Yes, if you use the runner | Your runner | Not separately | Turn off usage stats, revoke the key, and delete copies | Not included |
| 23 | Diagnostics | RunFex sends no crash or error reports. The Diagnostics report goes to your clipboard only when you press Copy. The last cloud sync error is part of usage stats | Whoever you give the report to; your runner, for that one error | Copy diagnostics | Erase | Errors on tasks are included |
| 24 | Update checks | Yes, see below | GitHub | No | Turn off "check for updates" in Settings → Desktop app | The on/off setting only |
| 25 | Interface preferences | No | No one | No | Erase, or delete the app's folder | Not included |
| 26 | Backups on this computer | No | No one | They are files you can copy | Settings → Backup, or erase | This is the backup |
| 27 | Recovery points | No | No one | No. Keep them on this computer | Settings → Backup, or erase | Not in backup files or cloud copies |
| 28 | Separate copies | Not by RunFex. An AI working in one can read its files and send them to its provider, as in your own folder. Which AIs are allowed is checked against your folder, not the copy | The AI doing the work | Accept the changes, keep them as a branch, or save a patch | Decide on every change, discard the copy, or erase. A branch you kept, or that has commits, stays in your repository | The copies aren't included. A record of the review (file names, decisions, diffs) is, to look at only |
| 29 | Limits and what counts toward them | No | No one | Backup | Remove the limit; erase for the counts | Yes, limits with their project's path, counts with IDs only. What's counted here already stays. On another computer, counts of a deleted task no longer count toward a project's limit |

"Backup" in the last column doesn't cover recovery points, which hold every row
kept in the database.

A restore replaces your tools, tasks, conversations, alerts, automations,
settings, standing instructions, project settings and limits. It checks the file's
values first and keeps your account and Claude API key. A recovery point is made first; if that fails,
nothing is replaced.

### Deleting something doesn't change older copies

Deleting a task, a conversation or a tool, and the retention setting, change the
live database only. The same work stays in backups and recovery points made
earlier until you delete those (Settings → Backup), and in cloud copies until the
runner replaces them. Original contents kept for undo (row 15) also stay in
recovery points past 30 days.

Copies are written to a file ending in `.part` and renamed once whole. If RunFex
or the computer stops part-way, that file can be left in `backups`, holding what
the copy would have held. The list in Settings doesn't show it. Erase deletes it
with the folder, or you can delete it yourself while RunFex is closed.

## Every place RunFex connects to

The receiver of any internet request sees your public IP address and the time.
Requests use HTTPS, except to your own computer.

| Destination | Code | What is sent | When | How to stop it |
| --- | --- | --- | --- | --- |
| `api.github.com` (latest release) | `latestRelease` in `server/updates.js` | A request for this repository's latest release, with the user agent `RunFex-updater`. GitHub sees the IP address, that user agent and the time. No account name, version number or device ID is sent | Desktop app: at start if six hours have passed, then about every six hours, or about 30 minutes after a check that failed. Also when you press Check now | Settings → Desktop app, turn off the automatic check |
| `github.com`, then a `*.githubusercontent.com` download host | `downloadInstaller` in `server/updates.js` | A request for the installer | When you choose to install an update, or try again | Don't install from the app. You can stop a download under way |
| GitHub through your GitHub CLI | `runGh` in `server/updates.js` | The same requests, under your GitHub CLI sign-in | Only when the direct check gets "not found" (a private repository) | As above |
| `api.anthropic.com` (Claude API) | `server/claude.js`, used by `assistant.js`, `runner.js`, `team.js`, `summary.js` | Your Claude API key, the prompt, conversation, attachments, standing instructions, dashboard data the AI looks up, and results so far. Anthropic's library adds its version, your operating system, processor type and Node.js version | When the Claude API does the work, including the daily summary | Settings → What leaves this computer: untick Claude API or turn on local-only mode. Or remove the key |
| `api.anthropic.com` (list of models) | `checkKey` in `server/diagnostics.js` | Your Claude API key and the library details above. No prompt or dashboard data | When you check the Claude API key on the Diagnostics page | Don't press the button. Refused in local-only mode |
| Web search by Anthropic | `web_search` in `assistant.js` and `runner.js` | Search terms Claude chooses, handled by Anthropic | Only with an API key and web search on (off by default) | Settings → Assistant |
| `api.anthropic.com` (usage and cost) | `server/adapters/anthropic.js` | Your Admin key, a date range, RunFex's name, version and repository address, and the library details above | At each sync, every 30 minutes by default, and when you check the tool on the Diagnostics page | Turn off or remove the tool |
| `api.openai.com` (usage and cost) | `server/adapters/openai.js` | Your Admin key and a date range | As above | As above |
| `accounts.google.com` | `startGoogleFlow` in `server/google-auth.js`; opened in your browser | The Google client's ID (the build's, a server's or your own), a return address on this computer and one-time values; your Google email too when it only confirms it's you. Asks for `openid email profile` | When you make the account, link, sign in or confirm it's you with Google | Don't use it, or set `ACC_GOOGLE_SIGNIN=off` |
| `oauth2.googleapis.com`, `www.googleapis.com` | `finishGoogleFlow`, `googleKeys` | The one-time code, the client's ID and secret; then a request for Google's public keys. Your ID, email, name and picture address come back. Google's tokens aren't kept | At the end of that sign-in | As above |
| `lh3.googleusercontent.com` (and its siblings) | `fetchGooglePicture` in `server/google-auth.js` | A request for your picture, once | Only when you choose to use your Google picture | Leave it off |
| Your Cloud Runner: `/connect` and token | `server/cloud-link.js` | Computer name, a local return address and one-time values | When you sign in to the runner | Don't connect it. Refused in local-only mode |
| Your Cloud Runner: feed | `server/adapters/cloud-runner.js` | The access key. Jobs, results and token counts come back | At each sync | Turn off or remove the tool, or turn on local-only mode |
| Your Cloud Runner: `/stats` | `server/cloud-stats.js` | Computer name and ID, app version, and a summary: tokens, requests, runs and success rates, kinds of request, ratings, app names and status, numbers of projects, sessions, automations and unread alerts, next automation time, cloud sync status and last error. No prompts, answers, task, project or folder names, or files | Checked every 10 minutes, sent on change and at least about every 20 minutes. **On by default once a runner is connected** | Settings → Cloud sync, turn off usage stats; this also asks the runner to remove them. Local-only mode pauses them without removing any |
| Your Cloud Runner: `/backups` | `server/cloud-sync.js` | The access key, an encrypted copy, computer name, app version, time and checksum | Only with cloud sync on: soon after a change, at most hourly otherwise, and when quitting. After a failure it tries again within the hour. Once a day it checks that its copy is still there. Also when you list, restore or delete copies | Settings → Cloud sync, turn it off. Local-only mode pauses it |
| Links you click | `electron/navigation.js` | Your browser opens the page | When you click | Don't click |
| `127.0.0.1` | `server/app.js`, `server/local/mcp-bridge.cjs` | Traffic between the window, the AI apps' bridge and RunFex | Always | Stays on this computer |

### Settings that stop sending

Settings → What leaves this computer (`server/sending.js`, `server/disclosure.js`):

| Setting | What it does | Where it is checked |
| --- | --- | --- |
| Allowed AIs | An AI that isn't ticked gets nothing. A project folder can have its own, narrower list; the nearest folder with one counts | `runCliEngine` in `server/engines.js` for every AI app, `claudeClient` in `server/claude.js` for every Claude API request, and `resumeSession` in `server/projects.js` |
| Local-only mode | Nothing goes to an AI or the Cloud Runner, and requests under way are stopped. Scheduled automations are skipped, not failed | The same places, and `runnerEndpoint`, `readFeed` and the runner sign-in |
| Ask before sending to several AIs | Names the companies and waits for your OK. Scheduled runs don't ask, and an AI in the chat can't start such a run | The page (`public/features/disclosure.js`) and `server/assistant-tools.js` |
| Stay with the same company | Automatic doesn't move work, a chat, a retry or a follow-up to another company's AI | `runner.js`, `team.js`, `assistant.js` |

A step an AI is already working on when you untick it finishes; local-only mode
stops it. What was already sent can't be called back. A task in a folder can read
the folders inside it, whatever list those have. If a chat already holds details
of a project, they go along when another AI answers in that chat. Local-only mode
doesn't cover update checks, the Admin-key usage requests, Google sign-in,
Electron's dictionaries, or the AI apps' version and sign-in checks. Restoring a
backup can make these settings stricter, never wider.

If you run RunFex as a server with `HOST=0.0.0.0`, other devices on your network
can reach it. The desktop app always listens only on `127.0.0.1`.

`ANTHROPIC_BASE_URL`, if you set it in your environment, sends Claude API
requests, with your key, to that address instead of `api.anthropic.com`.

### What GitHub sees in an update check

The IP address, the time, the user agent `RunFex-updater`, and which repository
was asked about. RunFex sends no cookie, token or identifier. GitHub handles the
request under the
[GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

### What an AI can read during a run

RunFex starts an AI app with the access a task needs: none, read, edit or git
(`invocation` in `server/adapters/local.js`). With a folder, the app can read
files in it and send their contents to its provider. The list of files whose
names suggest secrets only controls what RunFex keeps; **it doesn't stop an AI
app from reading those files**. AI apps run as your Windows user.

The AI in the chat, and in background tasks, can also look up your dashboard:
tools and how each is signed in (method and plan, never the email or user name),
tasks and results, usage, spending and alerts
(`READ_TOOLS` in `server/assistant-tools.js`). Antigravity gets a
snapshot of it instead.

The daily summary sends tool names, status, errors and budgets, the names of
running, upcoming and failed tasks, and spending (`buildFacts` in
`server/summary.js`). By default an AI writes it every six hours while the app
runs, if one's sign-in covers work that runs by itself
(`server/provider-rules.js`), but not before you have pressed OK or Continue on the notice about what is sent
(`mayAct` in `server/disclosure.js`). Automations don't wait for that notice.
Settings → Assistant can build it from fixed rules, which sends nothing.

### The Diagnostics report

It holds RunFex's version, the operating system and its version, the versions of
Node.js, Electron, Chromium and SQLite, how long RunFex has run, the database's
size, counts of tasks, sessions, conversations and automations, times of the last
sync, cloud backup and update check, and for each AI its state, version, check
times, runs in the last 7 days, the kind of the last failure and any current problem. It leaves out prompts, results, the
names of tasks, projects and tools, accounts, keys and folders. Text written by
other programs goes through `redact`, which removes folders, addresses, emails and
keys it recognises. That can miss something, so read it before sharing it.

Seeing where a request would go before you send it (`server/route-preview.js`)
is worked out on this computer and contacts no one.

## Electron and Chromium

- **Spellchecker.** RunFex doesn't change Electron's default, which is on. On
  Windows and Linux, Electron downloads the dictionary for your system language
  from a Google content delivery network, so Google can see the IP address and
  which dictionary was asked for. Electron says it doesn't send what you type to
  Google
  ([Electron: SpellChecker](https://www.electronjs.org/docs/tutorial/spellchecker)).
  This is from Electron's documentation; it hasn't been measured on a RunFex
  install.
- **Crash reporter.** RunFex never starts Electron's `crashReporter`, so the app
  sends no crash reports. Windows' own error reporting is separate and follows
  your Windows settings.
- **The page.** Its Content Security Policy allows only RunFex's own address.
  Fonts and the chart library ship with the app. Links open in your browser.
- **Permissions.** Requests for camera, microphone, location and the like are
  refused; only copying to the clipboard is allowed.
- **Profile.** Electron keeps cookies, browser storage and caches in
  `%APPDATA%\RunFex`, beside the `data` folder.

## The AI apps' own traffic

Claude Code, Codex, Gemini CLI, Antigravity, GitHub Copilot CLI and the Cursor
CLI are other companies' programs that you install and sign in to. RunFex starts
them; it doesn't see or control everything they send.

- They contact their providers to answer prompts, and may do so to check your
  sign-in. RunFex runs version and sign-in checks when it looks for installed
  apps, and about every two minutes for connected ones.
- They keep their own logs, which can hold full prompts, replies and file
  contents. RunFex's delete, retention and erase controls don't touch them.
- Some send usage or error data by default. For example,
  [Claude Code's data usage page](https://code.claude.com/docs/en/data-usage)
  describes its metrics and error reports, and
  [GitHub CLI's telemetry page](https://docs.github.com/en/github-cli/github-cli/github-cli-telemetry)
  describes its own. RunFex passes your environment through (without its own
  `ACC_*` settings), so opt-out variables you set still reach them.
- For the runs it starts, RunFex sets `DISABLE_AUTOUPDATER` and
  `COPILOT_AUTO_UPDATE=false`. It sets no telemetry option.
- **Install** and **Sign in** buttons open a console with the provider's own
  command. Installing contacts npm, or `antigravity.google` or `cursor.com`.
- Git tasks contact the remotes set in your repository. An AI team's check runs
  the command you chose, which can connect to anything it likes.

## What erasing doesn't reach

"Delete everything" empties RunFex's database on this computer, compacts it, and
deletes the backups, recovery points and separate copies in its folder, with any
changes you haven't accepted. If another program holds one of those folders open,
RunFex says which to delete by hand. It also clears what the
window you did it in kept in browser storage. It doesn't remove:

- backup files, exports and copied reports you saved elsewhere;
- cloud copies and usage stats in your Cloud Runner: delete those **first**,
  while RunFex is still connected, or delete them in the runner;
- `master.key`, small helper files, and the app's cookies and caches; and, if you
  opened RunFex in another browser, what that browser remembers. To remove all of
  it and be sure no copy is left, quit RunFex and delete `%APPDATA%\RunFex`;
- the AI apps' own logs and accounts, and anything a provider has received;
- files that tasks changed in your folders, and `runfex/…` branches you kept or that
  have commits;
- keys at the provider: revoke those there.

Uninstalling RunFex leaves `%APPDATA%\RunFex` in place by default.

## Copies made earlier

RunFex doesn't change or delete older copies by itself, so a fix to what is
stored doesn't reach them. Two things to know:

- **Folder paths.** Backups, cloud copies and recovery points made by 1.35.0 hold
  the folder path of each counted task, also of deleted ones, in `run_usage`.
- **The linked Google address.** Development builds made from `main` on 27 and 28
  December 2026 wrote it into the alert about linking an account. **No published
  version did.** If you ran one and linked or changed a Google account, these may
  hold the address: backups and cloud copies from then, recovery points, the
  Windows notification, and an AI you asked about alerts in that time. The first
  start of a later build cleans the alert and what an AI looked up in a
  conversation. It doesn't change your own words, or results and replies written
  without that lookup.

To look: a backup is a text file, so search it for `can now sign in to RunFex on
this computer` or for the folder's name. Delete old backups and recovery points in
**Settings → Backup**, and cloud copies in **Settings → Cloud sync**. What a
provider received is under its own policy.
