# RunFex privacy policy

> **Draft, pending review by the owner and a lawyer.** Written from the source
> code of RunFex 1.34.0 on 26 December 2026. It isn't legal advice and doesn't
> claim compliance with any particular law.

RunFex is a free, open-source app for running AI tools from one place. This page
says what it keeps, what leaves your computer and what you can do about it. The
technical detail, field by field, is in
[docs/data-flow.md](docs/data-flow.md).

## The short version

- RunFex is local-first. Its database and working files are stored on your
  computer by default.
- The project has no server that receives your data. It has no analytics,
  tracking or advertising, and it doesn't sell data.
- When you use an AI service you connected, what it needs to do the work is sent
  to that provider, under your account and its own policies.
- Optional cloud features send data to an app in **your own** Google AI Studio
  account, not to the project.
- RunFex asks GitHub whether there is a new version. You can turn that off.

This policy covers the RunFex app from this repository. It doesn't cover the AI
apps and services you connect, or changed copies of RunFex made by others.

## What stays on your computer

RunFex keeps these in its own folder (`%APPDATA%\RunFex` on Windows):

- your username, a hash of your password, and two-step sign-in details;
- the tools you connect, account details they report (such as your email), and
  your API keys;
- conversations, prompts, attached files, results, automations and standing
  instructions;
- project folders, and for folder tasks, what changed in each file plus a copy
  of earlier text for 30 days so you can undo it;
- names and token counts of sessions from AI apps on this computer, read from
  their logs. You can turn session listing off;
- usage, spending, alerts, activity and settings.

API keys and the two-step secret are encrypted. **The rest of the database
isn't**, so protect your Windows account and consider disk encryption. The
encryption key is in the same folder unless you set your own.

## What leaves your computer

**To AI providers.** When you chat, start a task or an automation runs, RunFex
sends the AI your request and what goes with it: earlier messages, attached
files, standing instructions, and dashboard details the AI looks up, such as
tool and account names, tasks and their results, usage and spending. If you give a task a
folder, the AI can read files there and send their contents to its provider.
**Ask all** and **AI team** send your request to several providers. On
**Automatic**, RunFex chooses which connected provider gets it.

RunFex shows a notice about this once, before your first request, or when you
open it if you used an earlier version. In **Settings → What leaves this
computer** you can choose which AIs may be used, for everything or for one
project; be asked before a request goes to several AIs; stop work from moving to
another company by itself; or turn on **local-only mode**, which sends nothing
to an AI or your Cloud Runner. What was already sent can't be called back.

**The daily summary** is written by a connected AI every few hours by default,
once you have pressed OK on that notice. Until then it is built on your computer.
It sends tool names, task names, errors and spending. You can switch it to fixed
rules in the notice or in Settings → Assistant, and then nothing is sent for it.

**To usage services.** If you add an Anthropic or OpenAI Admin key, RunFex uses
it to read your organization's usage and costs.

**To your Cloud Runner, if you connect one.** It is an app in your own Google AI
Studio account, running on Google's servers.

- *Usage stats* are **on by default** once it's connected: counts, AI app names
  and status, and this computer's name. No prompts, answers, project names or
  files. You can turn them off in Settings → Cloud sync.
- *Cloud sync* is **off by default**. It uploads a copy of your data, encrypted
  on this computer with your passphrase. The project can't recover the
  passphrase.

**To Google,** if you set up Sign in with Google. RunFex receives your Google
account ID and email.

**To GitHub,** to check for updates and download them. GitHub sees your IP
address, the time and that the request came from RunFex's updater. Turn the
check off in Settings → Desktop app.

**The spellchecker.** The app is built on Electron, which by default downloads
spelling dictionaries from Google on Windows and Linux. Electron says what you
type isn't sent.

Any service you connect to can see your IP address.

## The AI apps are separate

Claude Code, Codex, Gemini CLI, Antigravity, GitHub Copilot and Cursor are other
companies' programs. They keep their own logs on your computer and may send
usage data or error reports of their own. RunFex doesn't control that. Read
their policies and settings:

| Provider | Policy |
| --- | --- |
| Anthropic (Claude) | [Privacy policy](https://www.anthropic.com/legal/privacy) · [Claude Code data usage](https://code.claude.com/docs/en/data-usage) |
| OpenAI (Codex, ChatGPT) | [US privacy policy](https://openai.com/policies/privacy-policy/) · [EEA, UK and Switzerland](https://openai.com/policies/eu-privacy-policy/) |
| Google (Gemini, Antigravity, AI Studio, sign-in) | [Privacy policy](https://policies.google.com/privacy) · [Antigravity terms](https://antigravity.google/terms/) · [Gemini API terms](https://ai.google.dev/gemini-api/terms) |
| GitHub (Copilot, updates) | [General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) |
| Anysphere (Cursor, now branded Grok Build) | [Privacy policy](https://cursor.com/privacy) |

Business accounts are often covered by a separate agreement with the provider.

## How long it is kept

Finished work stays until you delete it, unless you choose a limit (30, 90, 180
or 365 days) in Privacy & data. Pinned items and daily usage totals stay either
way. RunFex keeps the 50 conversations you used last, plus pinned ones. Copies
kept for undo go after 30 days. Providers keep what they receive for as long as
their own policies say.

## Your choices

- **Limit what is sent:** Settings → What leaves this computer. Local-only mode
  doesn't stop update checks, usage figures from accounts you connected with a
  key, spelling dictionaries, the AI apps' own sign-in checks, or anything you
  do in those apps outside RunFex.
- **See it:** Privacy & data shows counts of what is stored and opens the folder.
- **Take a copy:** download a JSON backup. It leaves out your password and keys,
  but **the file isn't encrypted** and holds your prompts, results and file
  diffs. Keep it somewhere safe.
- **Delete some of it:** delete a task, conversation, automation or tool.
- **Delete everything:** Privacy & data → Delete everything clears RunFex's
  database on this computer. If you use the Cloud Runner, delete its copies and
  turn off usage stats first. To remove the remaining app files too, quit RunFex
  and delete its folder.

These don't delete backups you saved, the AI apps' own logs, or anything a
provider already has. Ask the provider about that. The project can't see, send
or delete your data for you, because it never receives it.

## Things to be careful with

Don't give an AI passwords, keys, or other people's private information unless
you're allowed to and the provider's terms fit. RunFex avoids keeping the text
of files whose names suggest secrets, but that doesn't stop an AI from reading
them.

## If you contact the project

GitHub issues are **public** and are handled by GitHub under its own policy.
Whatever you post there, the project and everyone else can see.

## Children

RunFex is a general tool for people who work with AI and code. It isn't directed
to children under 13. The project doesn't receive account information, so it
can't know who uses the app. AI providers set their own age limits, and some are
higher.

## Changes

Changes to this page appear in the repository's history. If RunFex starts
sending something new, this page should change in the same release.

## Contact

Ask questions on the
[GitHub issues page](https://github.com/Ayaan-M-Khan/RunFex/issues). **Issues
are public: don't post private data, keys, backups or logs.** To report a
security problem, follow [SECURITY.md](SECURITY.md).

## For the owner to decide before this stops being a draft

- Who is named as responsible for the project, and whether to give a private
  contact.
- Whether any privacy law requires more than this. See
  [docs/privacy-regulations.md](docs/privacy-regulations.md).
- An effective date, once reviewed.
