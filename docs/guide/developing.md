# Developing RunFex

Building it, running it as a server, reporting tasks from your scripts, and where things are in the code.

## Build from source

Everything the app is made of is in this repository. You can try the interface without any AI account: after setup, turn on **Show demo data** in **Settings → Appearance, demo and account**. AI work uses a provider you connect, under its own terms and prices. The optional Cloud Runner is a separate app; only RunFex's side of it is here.

Use Node.js 24.15 or later in the 24.x line (or a supported 22.22.2+/26+ release)
for the build tools. The server's runtime requirement remains Node.js 22.13+.

```bash
git clone https://github.com/Ayaan-M-Khan/RunFex.git
cd RunFex
npm ci
npm test
npm run dist -- --publish never
```

The app and installer use the version from [package.json](../../package.json). Published installer versions appear on the [Releases page](https://github.com/Ayaan-M-Khan/RunFex/releases).

The installer is written to `dist/`. Use `npm run app` to open the desktop app without packaging it, and `npm run icons` to regenerate the icons from `assets/icon.svg`.

## Run it as a server

Requires Node.js 22.13 or later (it uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Open http://127.0.0.1:4317. On first run the server console prints a one-time **setup code**; enter it in the browser to create the single account. Server mode keeps its own data in `./data`, separate from the desktop app.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4317` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` to open it from your phone on the same network, ideally behind HTTPS. |
| `ACC_MASTER_KEY` | generated into `data/master.key` | 32-byte key (64 hex chars or base64) that encrypts stored API keys. Back it up. |
| `ACC_DATA_DIR` | `./data` | Where the SQLite database lives |
| `ACC_TRUST_PROXY` | off | Set to `1` behind a reverse proxy so secure cookies work |

Run the tests with `npm test`. They are offline; provider APIs are mocked.

## Reporting tasks and usage from your scripts

Each tool has an ingest token, shown once when you add the tool and replaceable from its detail panel.

```bash
curl -X POST http://127.0.0.1:4317/api/ingest/<tool-id> \
  -H "Authorization: Bearer <ingest-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "tasks": [
      {"id": "run-42", "name": "Nightly report", "status": "running", "progress": 40,
       "started_at": "2026-11-17T21:00:00Z", "eta": "2026-11-17T21:20:00Z"}
    ],
    "usage": [
      {"day": "2026-11-17", "model": "claude-opus-5-5", "input_tokens": 120000, "output_tokens": 30000, "requests": 42, "cost_usd": 1.85}
    ]
  }'
```

- `status` is one of `running`, `queued`, `scheduled`, `completed`, `failed`. Send `scheduled_for` with scheduled tasks and `error` with failed ones.
- Send `progress` (0–100) with each update of a running task so the app can estimate when it will finish and notice if it stalls. `eta`, `step` (what it's doing now) and `result` (text output, up to 20,000 characters) are optional.
- Re-sending the same task `id` updates it. A usage row sets that day's totals for that model. Rows don't add up.
- A single task can also be sent as `{"task": {...}}`.

## Adding an integration

Add a module in `server/adapters/` and list it in `server/adapters/index.js`. The comment at the top of that file describes the shape: metadata, a `capabilities` map that states honestly what the service exposes, plain-language `notes`, and optional `test()` and `sync()` functions that return daily rows. The UI, alerts and summary pick it up without other changes.

## What each file does

[How RunFex fits together](../architecture.md) is the short map, with the path a request takes.

- `electron/main.js`: the desktop shell. It starts the server inside the app, opens the window, and passes the first-run setup code straight to the window.
- `server/app.js`: Express server, security headers, routing. `server/index.js` runs it from the command line.
- `server/auth.js`: single account, scrypt passwords, HttpOnly SameSite=Strict session cookies, login throttling.
- `server/crypto.js`: AES-256-GCM encryption for stored keys. Keys are never sent back to the browser, only a short hint.
- `server/sync.js`: every minute, syncs API tools that are due (every 30 minutes by default), runs alerts, and refreshes the summary.
- `server/alerts.js`: budget warnings and limits, total-spend ceiling, spending spikes, upcoming scheduled tasks. Each alert is created only once.
- `server/summary.js`: the daily summary. With a Claude API key in Settings it is written by Claude Opus 5.5 (refusal fallback enabled). Without one, it is built from your data by fixed rules.
- `server/adapters/local.js`: Claude Code, Codex and Gemini CLI: sign-in checks, log reading, and how to run a prompt through each one.
- `server/adapters/cloud-runner.js`: the Cloud Runner connection: reads your AI Studio runner's feed (jobs and daily tokens) with the access key you created there.
- `server/projects.js`: Projects: sessions and folder tasks grouped by folder, and Resume, which opens a session in its own app and folder with that app's resume command.
- `server/cloud-link.js`: connecting the Cloud Runner by signing in: opens the runner's /connect page, takes the browser back on this app's own address, and swaps the one-time code for an access key with PKCE.
- `server/cloud-sync.js`: cloud sync: encrypts a backup with a key made from your passphrase (scrypt, AES-256-GCM), uploads it to the runner's backup storage next to its feed a couple of minutes after you change something, hourly otherwise and before the app quits, tries again after failures that may pass, and lists and restores copies.
- `server/cloud-stats.js`: usage stats for the runner's Overview page: a summary of counts and RunFex's own labels, sent with the Cloud Runner connection's key when it changes.
- `server/local/cli.js`: finds and runs those apps without a shell (npm's `.cmd` launchers are unwrapped), and opens sign-in and install windows.
- `server/local/logs.js`: readers for their session logs. Each file is parsed once and cached until it changes.
- `server/local/mcp-bridge.cjs`: the MCP server a CLI starts to reach the app's functions during a run.
- `server/engine-list.js`, `server/engines.js`: which AI the assistant uses, and running a prompt through a CLI with the bridge.
- `server/assistant.js`: the chat. It runs the tool-use loop (API key) or a CLI run, and streams replies to the browser as newline-delimited JSON.
- `server/attachments.js`: text files attached to chat messages: what's accepted, how an AI gets them, and how long they carry on in a conversation. `public/features/chat.js` is its side of the chat, with Ask another AI.
- `server/assistant-tools.js`: the app functions the assistant can call. Read-only tools are available everywhere; actions are available only in the chat.
- `server/runner.js`: background tasks the assistant carries out, with a queue, cancel/retry and follow-ups.
- `server/updates.js`: checks GitHub for a newer release, and downloads and verifies the installer for the desktop app to run.
- `server/auth.js`: your account, sign-in (password, two-step codes, Google), sessions and the Sign-in & security routes.
- `server/totp.js`: authenticator codes (RFC 6238) and recovery codes. `server/google-auth.js`: Sign in with Google (OpenID Connect with PKCE; `jose` checks the ID token). [How accounts work](../authentication.md) has the whole picture.
- `server/privacy.js`: what the app keeps and where data goes, retention clean-up, session privacy, and erasing everything.
- `public/map.js`: the interactive map: its model (places, routes, regions, hand-offs) and the pan, zoom and search.
- `server/team.js`: AI team tasks (who does each role, the plan → build → review → debug → fix → final check stages, the check runs between them, hand-overs when an AI fails, picking up a stopped task) and Ask all (parallel answers without waiting on a slow one, then a combined one).
- `server/standing.js`: standing instructions: which apply to a run, how they go into its system prompt, and the copy kept on a task. `public/features/instructions.js` is their interface.
- `server/checks.js`: the AI team's check: reading the command you typed (no shell), running it in the folder with a time limit, and which changed files mean it asks you first.
- `server/ratings.js`: your Good / Not good ratings (results, Ask all answers and combined answers, each AI's part in a team, chat replies) with the reasons you gave, what can be rated on a task, and how they lean smart routing for each kind of work.
- `server/search.js`: search inside everything for Ctrl+P: results, AI team and Ask all outputs, conversations, changed files and automations.
- `server/folders.js`: which folders have work running in them, so tasks run side by side but never two in the same folder.
- `server/backup.js`: backups as a JSON file (tools, tasks, conversations, alerts, automations and settings), without secrets, and restoring them.
- `server/automations.js`: saved prompts that run on a schedule, once, or when you start them, and pausing them all; the scheduler in `server/sync.js` starts the ones that are due every minute. `server/blanks.js`: the fill-in blanks in their prompts. `server/coming-up.js`: the next 7 days of runs. `public/features/automations.js`: the form, dialog and list for these.
- `server/provider-rules.js`: what each sign-in may be used for, and asking before an AI billed per use.
- `public/features/billing.js`: how an AI app is signed in, whether that's a plan or billed per use, and the question before one that is. `public/features/stored.js`: what the window remembers, and forgetting it.
- `server/local-backups.js`: backups on this computer, their schedule and checks. `server/recovery.js`: recovery points, and going back to one at the next start.
- `server/sending.js`: what may leave this computer (allowed AIs, local-only mode), checked before each request. `server/disclosure.js`: those settings and the one-time notice.
- `server/diagnostics.js`: the Diagnostics page and its report. `server/route-preview.js`: where a request would go, worked out without sending it.
- `server/legal.js`: serves the license and policies to the app. `public/licenses/` holds the third-party licenses that `scripts/licenses/` generates.
- `server/changes.js`: what a task changed in its folder: reads the folder before and after the run (files only, no programs), keeps each changed file with a line diff, and puts the changes back when you ask.
- `server/router.js`: smart routing: what kind of task a request is, and which ready AI suits it best, weighed for plan headroom, cost, recent failures, your ratings and spread.
- `server/local/git-guard.js`: the push check for git tasks: a hook, set only in that run's environment, that refuses pushes which would overwrite or delete history on the remote, then runs the repository's own hook.
- `server/blocked.js`: AI apps that are signed in but whose account can't use them (Gemini CLI with a personal Google account): marked not ready, with the reason, until the sign-in changes or you press Check again.
- `server/stats.js`: the Statistics page's figures, including what your ratings taught Automatic, every rating a page at a time, and one AI's ratings for its page.
- `server/eta.js`: progress history, finish estimates, and stall and overdue detection.
- `server/claude.js`: the shared Claude API client, the built-in assistant tool, and token recording.
- `build/installer.nsh` and `scripts/installer-parts.mjs`: replace a plug-in without a license in electron-builder’s installer script. This runs before every Windows build and changes files in `node_modules`.
- `scripts/dev-fake-claude.js`: development only. It runs the server against a scripted stand-in for Claude, so you can click through the chat without an API key.
- `test/fixtures/fake-claude.mjs`: a stand-in for the Claude Code CLI that the tests run the whole sign-in path against, MCP bridge included.
- `server/state.js`: builds the single payload the UI renders. `server/demo.js` returns sample data in the same shape, flagged `demo: true`.
- `public/`: the frontend, plain JavaScript with Chart.js. Desktop gets an editor-style workbench (icon bar, explorer, tabs, status bar, command palette, chat panel); phones get a bottom tab bar.
