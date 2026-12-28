# Connecting your AIs and tools

What you can connect, what each connection can see, and how to check one.

## Connect your AI apps

These connect through the provider's own command-line app on your computer and the sign-in you set up in it, usually a plan you already have. Once one is installed and signed in, it shows under **Connected** in the sidebar with a **Connect** button; one click connects it. Entries tracked by hand from early versions are labelled **manual** there.

| Connection | Account | Command-line app | What the app reads from its logs |
| --- | --- | --- | --- |
| Claude Code | A Claude plan, an API key or a cloud provider | `claude` | Tokens by day and model, sessions (including the Claude desktop app's) |
| Codex | A ChatGPT plan or an API key | `codex` | Tokens by day and model, sessions, and your plan's usage limits |
| Gemini (Antigravity) | Google (personal, Google AI Pro and Ultra) | `agy` | Nothing: Antigravity doesn't save usage on disk |
| Gemini CLI | Google (Gemini Code Assist Standard or Enterprise) | `gemini` | Tokens by day and model, sessions |
| GitHub Copilot | GitHub (Copilot plan) | `copilot` | Sessions, and tokens where its logs record them |
| Cursor (now Grok Build) | Cursor | `agent` | Nothing: the Cursor CLI doesn't save usage on disk |

Choose **Connect a tool** (the **+** at the top of the Explorer, or Ctrl+P → Connect a tool). The app looks for each one on this computer and shows whether it's installed and signed in. Once you connect one, it appears in the Explorer with a status dot, and its own page opens. If it still needs installing or signing in, that page walks you through it: **Install** and **Open Claude Code's sign-in** (or whichever app it is) open a console window that runs the provider's own installer or sign-in (`npm install -g …`, the official install script, `claude auth login`, `codex login`, `copilot login`, `agent login`, or a first run of `gemini` or `agy`). Signing in happens in your browser, on the provider's own page. The app never sees your password.

Usage figures come from each app's own session logs, so token counts are the ones each app recorded. Those log formats can change when the app updates. Cost isn't shown because plan usage isn't priced per token. Local apps are re-read every 2 minutes. Sessions active in the last 3 minutes show as running tasks. Codex's plan limits are as of its last session.

Notes:

- **Gemini:** since June 2026, Google serves free, Google AI Pro and Ultra accounts through Antigravity CLI, not Gemini CLI. Gemini CLI now refuses those accounts with a message saying to move to Antigravity, and the app passes that on. Organisations with Gemini Code Assist Standard or Enterprise can still use Gemini CLI.
- **GitHub Copilot:** VS Code's `copilot` command installs Copilot CLI when it first runs, so the app skips it and only uses a real install (from npm or WinGet). It treats you as signed in if Copilot CLI has a stored sign-in, a GitHub token is set, or the GitHub CLI (`gh`) is signed in, which Copilot CLI also uses.
- **Antigravity** changes MCP permissions only in your global settings, which the app leaves alone. So in the chat it gets a read-only snapshot of your dashboard instead of the app's functions: it answers questions but can't change anything. It takes part in the AI team fully.
- **Cursor** was renamed Grok Build in November 2026. RunFex works with the original Cursor CLI (`cursor-agent`), and hasn't been tested with the new one (`grok`).
- **Perplexity:** RunFex doesn't connect to it, so it stays tracked by hand. The old "track by hand" entries for Claude, ChatGPT, Gemini, Cursor and Copilot still work for tools you added before; their pages offer the sign-in version.

Each connected tool's card on **AI Tools** shows how its recent syncs went (for example "19 of the last 20 syncs worked · usually 1.4 s"), from its last 20. It turns amber when any of them failed, so a flaky connection shows before it stops working.

RunFex doesn't sign in to claude.ai, chatgpt.com or gemini.google.com itself, and never asks for those passwords. It starts each provider's own command-line app, which you install and sign in to yourself, on your computer and for your own use. RunFex is an independent project. It isn't made, endorsed or sponsored by these companies, they haven't reviewed or approved it, and each one's terms decide what your account may be used for, which can limit scheduled, unattended or heavy use. Check the terms for your plan. Anthropic and OpenAI point to API keys for automation, so RunFex doesn't use their plans for schedules or AI teams ([which sign-in is used for what](../provider-compliance.md#what-runfex-uses-each-sign-in-for)).

**Provider terms.** RunFex's MIT license covers RunFex only. Claude Code, Codex and the other apps are separate products under their own terms, aren't included with RunFex, and are installed and signed in to by you. RunFex doesn't read or store your Claude Code or Codex sign-in tokens, and doesn't change those apps. [What we found in each provider's terms](../provider-compliance.md).

## What each integration can see

| Tool | Usage | Cost | Limits | Tasks |
| --- | --- | --- | --- | --- |
| Claude Code (your Claude account) | Its logs, by model | Not shown (plan) | Not available | Its sessions |
| Codex (your ChatGPT account) | Its logs, by model | Not shown (plan) | Plan limits from its logs | Its sessions |
| Gemini CLI (your Google account) | Its logs, by model | Not shown (plan) | Not available | Its sessions |
| Gemini (Antigravity) (your Google account) | Not available | Not shown (plan) | Not available | Not available |
| GitHub Copilot (your GitHub account) | Its logs, where recorded | Not shown (plan) | Not available | Its sessions |
| Cursor (your Cursor account) | Not available | Not shown (plan) | Not available | Not available |
| Claude API (Admin key) | API, by model | API, by model | Your budget | Your scripts |
| OpenAI API (Admin key) | API, by model | API, daily total | Your budget | Your scripts |
| Cloud Runner (your AI Studio app) | Its feed, by model | Not reported | Your budget | Its jobs |
| Custom agent / automation | Your scripts | Your scripts | Your budget | Your scripts |
| Perplexity, and tools added by hand in earlier versions | You log it | You log it | Your budget | Your scripts |

- **Plan limits** (ChatGPT, Claude.ai, Cursor, Copilot) are not available through these providers' APIs, so they are not shown. The exception is Codex, which writes your ChatGPT plan's usage limits to its own logs.
- **Anthropic** data comes from the Usage and Cost Analytics API. It usually arrives within 4 hours and can take up to 24, so today's figures often look low. The app shows how recent the data is.
- **Tasks** are not exposed by any provider's usage API. They come from your own agents through the ingest endpoint below.
- **Task controls** (pause, resume, cancel, restart) are not supported by any integration yet. The UI shows them as unavailable.

## Checking a connection

- **Diagnostics** (from **AI Tools**) shows what RunFex could check about each AI and about itself, without asking an AI anything. **Copy diagnostics** puts a report on your clipboard for a support request. It leaves out your prompts, results, names, accounts, keys and folders, but read it before you share it.
- **Health says only what was checked.** An app that's installed isn't necessarily signed in, and a check that failed shows as unknown.
