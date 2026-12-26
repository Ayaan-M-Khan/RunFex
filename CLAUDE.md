# RunFex

A private desktop app (Electron, mainly Windows) that sends work to the AI tools already signed in on the computer (Claude Code, Codex, Gemini, Antigravity, Copilot, Cursor) and tracks tasks, usage, cost and changed files. Plain JavaScript ES modules, Express 5 and the built-in `node:sqlite`. No TypeScript, bundler, frontend framework or linter.

It was called Meridian, and before that AI Command Center. The old names still in the code are mostly deliberate (see Rules).

This repository is public. Keep personal details, account names, keys and private URLs out of code, docs, screenshots and commits.

## Commands

Node 22.13+ runs the app; CI builds on 22.22.2 and 24.

| Command | What it does |
| --- | --- |
| `npm ci` | Install |
| `npm test` | All tests, offline, about 30 seconds |
| `node --test test/identity.test.js` | One test file |
| `npm run app` | Desktop app from source. See "Running a test copy" first. |
| `npm start` | Server only, http://127.0.0.1:4317, data in `./data`. Prints a one-time setup code. |
| `npm run dev` | Same, restarting when server files change |
| `node scripts/dev-fake-claude.js` | Server with a scripted fake Claude: no API key, no requests to Claude |
| `npm run icons` | Redraws the PNG icons from `assets/icon.svg` |
| `npm run dist -- --publish never` | Windows installer in `dist/` |
| `node scripts/verify-published-update.mjs` | Checks the updater against the latest public release (downloads about 125 MB) |

## Map

- `electron/main.js`: desktop shell. Starts the server in-process on 127.0.0.1:4317 (or a free port), then opens the window on it. `identity.js`, `launch.js` and `migrate.js` handle shortcuts, installer hand-off and the profile move.
- `server/app.js`: Express setup and auth gate. `routes.js` has most of the API, `db.js` the schema, `state.js` the one payload the UI renders (`demo.js` returns the same shape).
- `server/adapters/`: one file per kind of integration, listed in `index.js`, whose top comment describes the shape. `server/local/` finds and runs the CLIs and reads their logs.
- A request goes `assistant.js` (chat), `runner.js` (background task) or `team.js` (several AIs) → `router.js` picks an AI → `engines.js` runs it, with `local/mcp-bridge.cjs` giving the CLI access to the app's functions.
- `server/sync.js`: the once-a-minute scheduler for syncs, alerts and automations.
- `public/`: the frontend, served as is. `app.js` is over 6,500 lines, so search it instead of reading it whole.
- `test/`: `node:test` files. `test/fixtures/fake-claude.mjs` stands in for the Claude Code CLI.
- `docs/`: `design.md` (UI rules), `runfex-compatibility.md` (old names), `runfex-windows-release-check.md` (release checks), `build-dependency-security.md` (pinned packages).

README.md is very long. "How it fits together" near its end has a line on almost every server file.

## Rules

- **Don't finish the rename.** `Meridian.exe`, the app ID `com.aicommandcenter.desktop`, the installer registry key, `/api/meridian/*`, backup format names, the `meridian:` key-derivation text and `ACC_*` variables keep updates, old backups and shortcuts working. Read `docs/runfex-compatibility.md` before touching any of them.
- **UI changes** follow `docs/design.md`: use its tokens, not raw colors; put new visual rules in `public/design/*.css`, not `styles.css`; check dark and light.
- **Schema changes** must work on existing databases. New columns go through `addColumns` in `server/db.js`.
- **`server/db.js` opens the database on import.** Tests set `ACC_DATA_DIR` or `ACC_DB_PATH` first, then import server files dynamically.
- **Routing defaults are a choice.** `STRENGTHS` in `server/router.js` favors Claude Code for building, Codex and Gemini for debugging, and Copilot for git. Keep that unless asked to change it.
- **CLIs run without a shell** through `server/local/cli.js`. Keep it that way for anything carrying user text.
- **`overrides` in `package.json` are deliberate** security pins. Read `docs/build-dependency-security.md` first.

## Running a test copy

The installed app is often running on the same PC, with real data.

- Give each test copy its own data: set `ACC_DATA_DIR` to a scratch folder, and for the desktop app also pass `--user-data-dir`: `npm run app -- --user-data-dir=<folder>`. For the server, set `PORT` too.
- These settings also stop a packaged copy from repairing the real shortcuts or moving the real profile. Never open `dist/win-unpacked/Meridian.exe` without them, and delete `dist/win-unpacked` when finished.
- Never run `scripts/verify-windows-install.ps1` locally. It tests the real installer identity and is for GitHub's disposable runners only.
- The page stops refreshing while its window is hidden, so reload it before checking for tasks created through the API.
- Server changes need a restart. `public/` changes only need a page reload.

## Releasing

Only when asked, with one release for the whole batch of work.

1. Check `gh release list -L 3` and `gh pr list`, since other sessions may have taken the next version number.
2. Bump the version in `package.json` and `package-lock.json`. Refresh the README and `docs/screenshots` if the UI changed.
3. Merge through a pull request once the "Windows verification" workflow passes. It tests, builds, installs and upgrades.
4. Build, then publish GitHub release `vX.Y.Z` with all three files from `dist/`: `RunFex-Setup-X.Y.Z.exe`, its `.blockmap` and `latest.yml`. The in-app updater needs the exact installer name.
5. Run `node scripts/verify-published-update.mjs`.

## Don't edit

- Generated or ignored: `node_modules/`, `dist/`, `data/`, `tmp-dev/`, and the PNG icons in `build/` and `public/` (edit `assets/icon.svg`, then run `npm run icons`).
- `vendor/temp/`: a patched build-only copy of the `temp` package. Its README says why.
