# How RunFex fits together

A short map for finding your way. [Developing RunFex](guide/developing.md#what-each-file-does) has a line on almost every server file, and most files start with a comment that says what they do.

## The three parts

| Part | What it is |
| --- | --- |
| `electron/` | The desktop window. `main.js` starts the server in the same process on 127.0.0.1 and opens the page on it. |
| `server/` | Express and `node:sqlite`. It holds the data, runs the AI apps and answers the page. It also runs without Electron (`npm start`). |
| `public/` | The page: plain ES modules and CSS, served as they are. There's no build step and no framework. |

## How a request flows

You type "review this folder" in the command bar and press Enter:

1. **Page.** `onSubmit` in `public/app.js` passes the text to `features/assistant.js`, or to `features/new-task.js` and `/api/team-tasks` for a team.
2. **Before it's sent.** `api()` in `app.js` lets `features/disclosure.js` show what goes to which company, if you haven't seen it. A run past a limit you set asks first (`features/budgets.js`), and so does one on an AI billed per use (`features/billing.js`).
3. **Server.** `server/app.js` checks the request's header and your session, then `server/routes.js` handles it.
4. **Who does it.** `assistant.js` (chat), `runner.js` (background task) or `team.js` (several AIs) asks `router.js` which AI suits it, among those `sending.js` allows.
5. **Running it.** `engines.js` starts the AI app through `local/cli.js`, without a shell. `claude.js` is used with an API key. The AI can call RunFex's own functions (`assistant-tools.js`) through `local/mcp-bridge.cjs`.
6. **What changed.** For work in a folder, `changes.js` compares before and after. `workspaces.js` keeps the work in a separate copy until you review it.
7. **Back to the page.** A chat reply streams in. Everything else is in the next `/api/state` (`state.js`), read every 30 seconds, or 10 while something runs.

## The server, by area

| Area | Files |
| --- | --- |
| Starting, sign-in, security headers | `index.js`, `app.js`, `auth.js`, `totp.js`, `google-auth.js`, `crypto.js` |
| The API and what the page shows | `routes.js`, `state.js`, `unchanged.js`, `demo.js` and the other `demo-*.js` |
| Data | `db.js` (the schema), `settings-rules.js`, `backup.js`, `local-backups.js`, `recovery.js` |
| Work | `assistant.js`, `runner.js`, `team.js`, `automations.js`, `outcome.js`, `history.js`, `search.js` |
| Choosing and running AIs | `router.js`, `route-preview.js`, `engine-list.js`, `engines.js`, `local/` |
| Folders | `changes.js`, `hunks.js`, `workspaces.js`, `workspace-review.js`, `projects.js`, `profiles.js` |
| Figures | `usage.js`, `run-usage.js`, `stats.js`, `period.js`, `months.js`, `ratings.js`, `budgets.js` |
| Tools you connect | `adapters/` (one file per kind), `sync.js` (once a minute: syncs, alerts, automations) |
| What sign-ins may be used for, and paid use | `provider-rules.js` |
| What leaves the computer | `sending.js`, `disclosure.js`, `privacy.js`, `cloud-sync.js`, `cloud-stats.js` |

`server/db.js` opens the database when it's imported, so tests set `ACC_DATA_DIR` first and import server files after.

## The page

`public/app.js` puts the page together:

- `S` is everything the page knows. It's made once in `app.js` and passed to each part. `S.data` is the last answer from `/api/state`, or `/api/demo` for demo data.
- `load()` reads the state, `renderPage()` draws the current page, and `core/patch.js` changes only what differs in a background refresh.
- Four tables hold what each page and control does, by name: `VIEWS` (a page's HTML), `AFTER` (once it's drawn), `ACTIONS` (`data-action`) and `FORMS` (`data-form`). One listener each for clicks, forms and changes looks them up.
- "The parts of the page" makes every part in order and passes in what it needs.

`public/core/` has what any part can use. Nothing there knows about a page:

| File | What's in it |
| --- | --- |
| `format.js` | `esc`, money, counts, times, dates, CSV cells |
| `dom.js` | `$`, the message at the bottom, keyboard focus, saving a file |
| `icons.js`, `logos.js`, `pages.js` | Icons, the tiles with initials, and the list of pages |
| `store.js` | What this browser remembers |
| `markdown.js`, `patch.js`, `refresh.js` | Safe Markdown, changing only what differs, reading the state in order |

`public/features/` has the parts:

| Area | Files |
| --- | --- |
| Around every page | `frame.js` (menu, tabs, explorer, status bar), `shell.js` (back, panel widths), `dialogs.js`, `command-palette.js` |
| Used by several pages | `parts.js`, `ratings.js`, `charts.js`, `billing.js` |
| Overview | `overview.js`, `home.js`, `prompts.js`, `routing-preview.js` |
| Assistant | `assistant.js` (chat page and side panel), `chat.js` (attached files, Ask another AI) |
| Tasks | `task-list.js` (the page), `tasks.js` (reading them), `task-panel.js`, `task-report.js`, `new-task.js`, `team.js`, `changes.js`, `review.js` |
| Projects | `projects-page.js`, `projects.js` (a project's settings), `instructions.js` |
| Automations | `automations-page.js`, `automations.js` (schedule, blanks, history) |
| Usage and Statistics | `usage-page.js`, `months.js`, `stats-page.js`, `statistics.js` |
| Tools, Map, Alerts | `tools-page.js`, `map-page.js` with `public/map.js`, `alerts.js` |
| Settings | `settings-page.js`, `budgets.js`, `cloud-sync.js`, `backups.js`, `updates.js`, `diagnostics.js` |
| Account and privacy | `sign-in.js`, `security.js`, `privacy-page.js`, `disclosure.js`, `stored.js`, `about.js` |

### Adding to the page

- A part exports `createX({ … })`, which names everything it needs from outside. It returns what others call, and any of `views`, `after`, `actions` and `forms`.
- What needs nothing from outside is a plain export above it, so tests can import it without a browser.
- Parts are made once, in order. If one needs a function of a part made later, `app.js` has a one-line stand-in for it above the list. An object has to come from a part made earlier.
- Import from `core/` or from another part's plain exports. Never import `app.js`, and don't let two files import each other.
- Put its styles in `features/<area>.css`, linked in `index.html`. The rules for how things look are in [design.md](design.md).
- Escape everything that isn't yours with `esc()`.

## Tests

`npm test` runs `test/*.test.js` offline against real temporary databases and stand-in AIs. Tests that check what's written in the page's code read all of it through `test/fixtures/page-source.js`. `node scripts/check-accessibility.mjs` goes through every page in a real browser and needs Playwright.

## More

[design.md](design.md) for the interface, [authentication.md](authentication.md) for accounts and sign-in, [data-flow.md](data-flow.md) for what leaves the computer, [workspaces.md](workspaces.md) for separate copies, [backups.md](backups.md), [performance.md](performance.md), and [runfex-compatibility.md](runfex-compatibility.md) for the old names that must stay.
