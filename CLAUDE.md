# RunFex

A free, open-source desktop app (Electron, mainly Windows) that sends work to the AI tools already signed in on the computer (Claude Code, Codex, Gemini, Antigravity, Copilot, Cursor) or to the Claude API, and tracks tasks, usage, cost and changed files. Plain JavaScript ES modules, Express 5 and the built-in `node:sqlite`. No TypeScript, bundler, frontend framework or linter.

**[docs/architecture.md](docs/architecture.md) is the map**: the three parts, how a request flows, which file does what, and how to add to the page. Read it first. Don't repeat it here.

This repository is public. Keep personal details, account names, keys, private URLs and details of unfixed security problems out of code, docs, screenshots, commits, issues and pull requests.

## Commands

Node 22.13+ runs the app. Building needs 22.22.2+, 24.15+ or 26+; CI uses 22.22.2 and 24.

| Command | What it does |
| --- | --- |
| `npm ci` | Install |
| `npm test` | All tests, offline, about a minute |
| `node --test test/identity.test.js` | One test file |
| `npm run app` | Desktop app from source. See "Running a test copy" first |
| `npm start` | Server only, http://127.0.0.1:4317, data in `./data`. Prints a one-time setup code |
| `npm run dev` | Same, restarting when server files change |
| `node scripts/dev-fake-claude.js` | Server with a scripted fake Claude: no API key, no requests to Claude |
| `npm run licenses:generate` | Writes the notices, inventory and SBOM again |
| `npm run licenses:check` | Checks them and the licence policy, as CI does |
| `npm run licenses:verify-installer -- <installer>` | Unpacks an installer and checks every program file in it |
| `npm run icons` | Redraws the PNG icons from `assets/icon.svg` |
| `npm run dist -- --publish never` | Windows installer in `dist/` |
| `node scripts/verify-published-update.mjs` | Checks the updater against the latest public release (downloads the installer) |

If git tests fail in a cloud session, unset the `GIT_CONFIG_*` variables it sets.

## Rules

### Compatibility

- **Don't finish the rename.** RunFex was AI Command Center, then Meridian. `Meridian.exe`, the app ID `com.aicommandcenter.desktop`, the installer registry key, `/api/meridian/*`, backup format names, the `meridian:` key-derivation text and `ACC_*` variables keep updates, old backups and shortcuts working. Read [docs/runfex-compatibility.md](docs/runfex-compatibility.md) before touching any of them.
- **Schema changes** must work on existing databases. New columns go through `addColumns` in `server/db.js`. When stored data changes shape, raise `SCHEMA_VERSION`, so the first start keeps a recovery point. Never reset a database or silently delete a user's backups.
- **`server/db.js` opens the database on import.** Tests set `ACC_DATA_DIR` or `ACC_DB_PATH` first, then import server files dynamically.

### Running AIs

- **Every AI run goes through `runCliEngine` or `claudeClient`.** They enforce the allowed AIs and local-only mode (`server/sending.js`).
- **CLIs run without a shell** through `server/local/cli.js`. Keep it that way for anything carrying user text.
- **Don't loosen the limits on a run**: the allowlist of git commands, Claude Code with user settings only, and no Cursor in folders with hooks.
- **Routing defaults are a choice.** Keep `STRENGTHS` in `server/router.js` unless asked to change it.
- **What a sign-in may be used for** is in `server/provider-rules.js`: work that runs by itself (`uses: ['scheduled']`) and AI teams (`['team']`) need a sign-in that covers it, and an AI billed per use needs a yes. Pass `uses` and `billed` along with new kinds of run, and never hand work from a plan to a paid AI.
- **Provider terms** are in [docs/provider-compliance.md](docs/provider-compliance.md). Several uses are still unclear. Never work around a provider's restriction, and never call one of those uses approved.

### Accounts and sign-in

[docs/authentication.md](docs/authentication.md) has the full rules. The ones most easily broken:

- Google is optional. Local accounts always work, offline and without a Google client.
- An identity is its issuer and `sub`. An email never matches, links or merges accounts.
- The last way to sign in can't be removed, and Google doesn't replace the second step.
- Google's tokens are never stored or logged, and its page never opens inside an app window.
- Never commit a Google client (`server/google-client.json`, `.env*`).

### Privacy

- **When a change stores or sends something new**, update [docs/data-flow.md](docs/data-flow.md), [PRIVACY.md](PRIVACY.md) and `DATA_FLOWS` in `server/privacy.js` in the same pull request.
- **Alerts about the account** (`server/account-alerts.js`) and the linked Google address never reach an AI, a backup or a cloud copy.
- **Usage counts** (`run_usage`) hold folder IDs, never paths. `test/private-records.test.js` checks this and the rule above.
- **A restored backup is untrusted input.** New fields and statuses must be allowed in `server/backup.js`.
- Say what the app does, not more: no absolute privacy or security claims, in the app or the docs.
- Don't add an age gate, a birth date or an age signal unless the owner asks.

### Licensing

- RunFex's own code is MIT. Don't change the license.
- **After any dependency change**, review its licence, run `npm run licenses:generate`, and check `scripts/licenses/overrides.json`: its facts are tied to exact versions.
- **Copied code, fonts, icons and binaries** need a licence that allows it, and their notices kept. Name the source in the pull request ([CONTRIBUTING.md](CONTRIBUTING.md)).
- **What is in the installer**, and what is still open about it: [docs/installer-sources.md](docs/installer-sources.md) and `licenses/release-sources.json`.
- The automated checks aren't legal clearance. Never write that RunFex is compliant or that its name is cleared. `PRIVACY.md` and `TERMS.md` are drafts until the owner says otherwise.
- **`overrides` in `package.json` are deliberate** security pins. Read [docs/build-dependency-security.md](docs/build-dependency-security.md) first.

### Interface

Follow [docs/design.md](docs/design.md): use its tokens, not raw colors; put new visual rules in the files it names, not `public/styles.css`; check dark and light. Escape anything that isn't yours with `esc()`.

## Running a test copy

The installed app is often running on the same PC, with real data.

- Give each test copy its own data: set `ACC_DATA_DIR` to a scratch folder, and for the desktop app also pass `--user-data-dir`: `npm run app -- --user-data-dir=<folder>`. For the server, set `PORT` too.
- These settings also stop a packaged copy from repairing the real shortcuts or moving the real profile. Never open `dist/win-unpacked/Meridian.exe` without them, and delete `dist/win-unpacked` when finished.
- Never run `scripts/verify-windows-install.ps1` locally. It tests the real installer identity and is for GitHub's disposable runners only.
- The page stops refreshing while its window is hidden, so reload it before checking for tasks created through the API.
- Server changes need a restart. `public/` changes only need a page reload.

## Pull requests and releases

Never merge a pull request or publish a release unless the owner asks for that one. Merge only when every check is green: "Windows verification" tests, builds, installs, upgrades and reinstalls, and "Licence compliance" checks the notices and the packaged app.

For a release:

1. Check the [releases](https://github.com/Ayaan-M-Khan/RunFex/releases) and open pull requests, since other sessions may have taken the next number. Use a version that was never published.
2. Settle what [docs/installer-sources.md](docs/installer-sources.md) lists under "For each release", and add the version to `licenses/release-sources.json`. Don't release with a redistribution, privacy or sign-in problem still open.
3. A build with a Google client also needs every line of [docs/google-oauth-production.md](docs/google-oauth-production.md). Without a client it has local accounts only.
4. Bump `package.json` and `package-lock.json`, update `CHANGELOG.md`, and point the `runfex-upgrade` scenario at the newest published release: its commit in `scripts/older-version.mjs`, and its version in `scripts/verify-windows-install.ps1` and the workflow. Refresh the README and `docs/screenshots` if the interface changed.
5. Merge, then get the three files: build them from that commit, or have the workflow put the ones it checked in a draft release ([docs/build-artifacts.md](docs/build-artifacts.md)). Publish `vX.Y.Z` with all three files from `dist/`: `RunFex-Setup-X.Y.Z.exe`, its `.blockmap` and `latest.yml`. The in-app updater needs the exact installer name. Attach the matching source files at the same time.
6. Run `node scripts/verify-published-update.mjs`.

Never upload an installer as a workflow artifact: anyone signed in to GitHub can download those. Never replace or delete a published file: installer hashes are public. Corrections to an older release need the owner's approval.

## Don't edit

- Generated: `THIRD_PARTY_NOTICES.md`, `public/licenses/`, `licenses/inventory.json` and `licenses/sbom.cdx.json` (run `npm run licenses:generate`), and the PNG icons in `build/` and `public/` (edit `assets/icon.svg`, then run `npm run icons`).
- Ignored: `node_modules/`, `dist/`, `dist-site/`, `data/`, `tmp-dev/`.
- `vendor/temp/`: a patched build-only copy of the `temp` package. Its README says why.
