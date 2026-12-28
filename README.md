<p align="center">
  <img src="public/icon-512.png" width="112" height="112" alt="RunFex">
</p>

<h1 align="center">RunFex</h1>

<p align="center"><b>Run the right AI. See what it changed.</b><br>A Windows workbench for routing AI jobs, tracking usage, and reviewing or undoing file changes.</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Download the latest release" src="https://img.shields.io/badge/download-latest%20release-2ea44f"></a>
  <img alt="For Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="../../releases/latest"><b>Download for Windows</b></a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#guide">Guide</a> ·
  <a href="#privacy--data">Privacy &amp; data</a>
</p>

---

One dashboard for your AI tools: what's running, what's next, what you've spent, and what needs attention. It shows only data a tool actually reports. Anything a provider doesn't expose is marked as unavailable, never filled in.

**What it does**

- **Uses the AI apps you already have.** Connect Claude Code, Codex, Gemini, GitHub Copilot and Cursor, each with its own sign-in, or a Claude API key.
- **Picks the AI for each request.** Smart routing goes by the kind of work, your plans' limits and how you rated earlier results, and says why. You can always choose yourself.
- **Runs AI teams.** One plans, one builds, another reviews and fixes, and your own tests can check the work. **Ask all** compares every AI's answer.
- **Shows what an AI changed, before or after.** Review the changes in a separate copy and accept them file by file, or let a task work directly and put its changes back with one click.
- **Automates.** Prompts run on a schedule, once, or when you start them. History says how each run went, and why one didn't happen.
- **Keeps count.** Usage, reported costs, budgets, limits and statistics, from what your tools really report.
- **Stays on your computer.** No analytics or tracking. What an AI needs for a request goes to the provider you use, and you choose which AIs may be used, for everything or for one project ([details](#privacy--data)).
- **Backs up.** On this computer, to a file, or encrypted to your own Google AI Studio app.

> RunFex is the new name for Meridian. Existing installs keep their data and settings. See [upgrading from Meridian](#upgrading-from-meridian).

## Screenshots

| Overview | Review before applying |
| --- | --- |
| ![Overview: what needs you, running work, today's numbers and the daily summary](docs/screenshots/dashboard.png) | ![A finished task's panel: three files wait for review, with their changed lines, and buttons to accept or reject them](docs/screenshots/review.png) |
| **Tasks** | **Statistics** |
| ![Tasks with live progress and estimated finish times](docs/screenshots/tasks.png) | ![Statistics: this month's totals, the week, and work over time](docs/screenshots/stats.png) |
| **AI Tools** | **Projects** |
| ![AI Tools: each connection with its usage, status and how its recent syncs went](docs/screenshots/tools.png) | ![Projects: the folders your AI apps worked in, with their sessions and Resume](docs/screenshots/projects.png) |
| **The map** | **The map, light theme** |
| ![The map: the command center in the middle, AI tools grouped by company, and the routes requests take](docs/screenshots/map.png) | ![The same map in the light theme](docs/screenshots/map-light.png) |

<p align="center"><sub>Taken in the app with sample data, not real accounts. In the review, a script stands in for the AI.</sub></p>

## Install

Download `RunFex-Setup-<version>.exe` from [GitHub Releases](../../releases/latest) and run it on Windows 10 or 11. The installer is unsigned, so check its SHA-256 against the release notes first.

RunFex keeps its data in `%APPDATA%\RunFex\data`. Versions before 1.33.5 used `%APPDATA%\Meridian`; the first start of a later version renames that folder in one step, or leaves it where it is if Windows won't allow it.

It updates itself from **Settings → Updates**, and keeps your data. [More about installing and updating](docs/guide/installing.md).

### Upgrading from Meridian

Meridian v1.33.0 can still locate the release page, but its built-in updater
cannot download from the renamed repository. For this one-time manual upgrade,
close Meridian, download `RunFex-Setup-1.33.1.exe` from the
[RunFex 1.33.1 release](https://github.com/Ayaan-M-Khan/RunFex/releases/tag/v1.33.1) and run it over the existing
installation. **Do not uninstall first.** The in-place upgrade keeps the
existing profile, settings and sessions. The release notes list the checksum
and explain what to do if a taskbar pin still shows the old name.

## Get started

1. **Create your account.** Open RunFex and choose a username and password. They exist only on your computer.
2. **Connect an AI.** Choose **Connect a tool**. RunFex finds the AI apps on your computer, and each one signs in on its provider's own page. To look around first, turn on **Show demo data** in Settings.
3. **Ask something.** Type it on Overview. Give a task a folder when it should work with files, and choose **Review before applying** to see the changes first.
4. **Set your limits.** In **Settings**, choose which AIs may be used, a budget if you want one, and where backups go.

## Guide

| I want to | Read |
| --- | --- |
| Install, update, or learn the shortcuts | [Installing, updating and the window](docs/guide/installing.md) |
| Connect Claude, Codex, Gemini, Copilot, Cursor or an API key | [Connecting your AIs and tools](docs/guide/connecting-ais.md) |
| Chat, start tasks, and see how an AI is picked | [The assistant and smart routing](docs/guide/assistant-and-routing.md) |
| Have several AIs build something, or compare them | [AI teams and Ask all](docs/guide/ai-teams.md) |
| Set up a project, review file changes, or undo them | [Tasks, projects and file changes](docs/guide/tasks-and-files.md) |
| Run prompts on a schedule | [Automations](docs/guide/automations.md) |
| See usage and costs, or set a budget | [Usage, costs, limits and statistics](docs/guide/usage-and-limits.md) |
| Back up, restore, or use another computer | [Backups, cloud sync and moving your data](docs/guide/backups-and-cloud.md) |
| Make an account, sign in with Google or two steps, or control what's sent | [Sign-in, security and privacy](docs/guide/security-and-privacy.md) |
| Get back in after losing a password or phone | [Getting back into RunFex](docs/account-recovery.md) |
| Fix something that doesn't work | [Troubleshooting](docs/guide/troubleshooting.md) |
| Build or change RunFex, or report tasks from a script | [Developing RunFex](docs/guide/developing.md) and [how it fits together](docs/architecture.md) |

[CHANGELOG.md](CHANGELOG.md) says what changed in each version.

## Privacy & data

RunFex is local-first. Your application database and workspace are stored on your computer by default. When you use connected AI services, the information required to complete your request is sent to the selected providers under their respective policies. Optional cloud features transmit the information described in their settings.

There's no analytics, tracking or advertising, and the project has no server that receives your data. API keys are encrypted; the rest of the database isn't. See the [privacy policy](PRIVACY.md) (a draft) and the [full list of what is stored and sent](docs/data-flow.md).

RunFex is an independent project. It isn't made, endorsed or sponsored by the companies whose AIs it works with, and each one's terms decide what your account may be used for ([what we found in them](docs/provider-compliance.md)).

## For developers

RunFex is plain JavaScript: Electron, Express and Node's built-in SQLite, with no build step for the page. With Node.js 24.15 or later in the 24.x line:

```bash
git clone https://github.com/Ayaan-M-Khan/RunFex.git
cd RunFex
npm ci
npm test
npm run app
```

`npm start` runs it as a local server instead. A build from source has local accounts only; [adding a Google client](docs/google-oauth-setup.md) is optional. [Developing RunFex](docs/guide/developing.md) has the rest.

## License

RunFex is open source under the [MIT License](LICENSE): you can use, change, share and sell it, as long as the copyright and license notice stay with it. [Contributions](CONTRIBUTING.md) are welcome under the same license. The first versions named no license; [they are under MIT too](docs/historical-licensing.md). The MIT License covers the code. It doesn't grant rights to the RunFex name or logo, or to any provider's name or logo, including Google's "G" on the sign-in button.

It includes software and fonts made by others under their own licenses, among them MIT, Apache-2.0, BSD, ISC and the SIL Open Font License 1.1 (Inter and Newsreader). Electron also carries Chromium and Node.js, which include parts under many more licenses. They're listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The AI apps you connect aren't part of RunFex and have their own terms; [docs/provider-compliance.md](docs/provider-compliance.md) goes through them, and [docs/google-oauth.md](docs/google-oauth.md) covers Sign in with Google.

- [PRIVACY.md](PRIVACY.md): what RunFex keeps and sends (draft)
- [TERMS.md](TERMS.md): notes on using it with AI providers (draft); the MIT License comes first
- [SECURITY.md](SECURITY.md): how to report a security problem
- [docs/compliance-report.md](docs/compliance-report.md): the licensing, privacy and provider review, and [what is still open](docs/legal-review-questions.md). Neither is legal advice
