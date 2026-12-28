# RunFex privacy policy

> **Draft. Not in effect yet.** It describes the version after 1.35.0. It takes
> effect on the day it is published without this note, and that date will stand
> here. Until then it waits for review by the owner and a lawyer. It doesn't claim
> compliance with any particular law.

**Responsible for the project:** Ayaan Khan, who maintains RunFex.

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
- You can use RunFex without a Google account. If you sign in with Google, the
  project doesn't receive anything: Google answers the app on your computer.
- Optional cloud features send data to an app in **your own** Google AI Studio
  account, not to the project.
- RunFex asks GitHub whether there is a new version. You can turn that off.

This policy covers the RunFex app from this repository. It doesn't cover the AI
apps and services you connect, or changed copies of RunFex made by others.

## What stays on your computer

RunFex keeps these in its own folder (`%APPDATA%\RunFex` on Windows):

- your username, the name you want shown, a hash of your password if you set
  one, and two-step sign-in details;
- if you use Google sign-in: your Google account's ID, email and picture
  address, and the picture itself only if you choose it;
- where and when you signed in;
- the tools you connect, account details they report (such as your email), and
  your API keys;
- conversations, prompts, attached files, results, automations and standing
  instructions;
- project folders, and for folder tasks, what changed in each file plus a copy
  of earlier text for 30 days so you can undo it;
- separate copies of a project folder, when you choose to review a task's changes
  before they are applied. Files that may hold passwords and aren't in Git stay
  out;
- names and token counts of sessions from AI apps on this computer, read from
  their logs. You can turn session listing off;
- usage, spending, alerts, activity and settings, including settings and limits
  you give a project, and which AIs you agreed may be billed by use, and when.
  Those agreements aren't in backups;
- for each task RunFex starts, a count of AI runs and the tokens they reported,
  with the time and a scrambled ID in place of the folder's path, to measure
  against your limits;
- in the window's own storage, the names of the last 12 tasks and projects you
  viewed;
- backups you make or schedule on this computer, and **recovery points**: exact
  copies of the whole database, made before a restore and before some updates.

API keys and the two-step secret are encrypted. **The rest of the database
isn't**, so protect your Windows account and consider disk encryption. The
encryption key is in the same folder unless you set your own.

## What leaves your computer

**To AI providers.** When you chat, start a task or an automation runs, RunFex
sends the AI:

- your request, earlier messages in the chat, attached files and standing
  instructions;
- dashboard details the AI looks up, such as tool names, how each is signed in
  (not whose account), tasks and their results, alerts (not those about your
  account and sign-ins), usage and spending;
- if you give it a folder, whatever it reads there. It can send the contents of
  those files to its provider.

Who gets it depends on what you choose:

- **Ask all** and **AI team** send your request to several providers. In an AI
  team each AI also gets what the others wrote, and the reviewer gets the changes
  made in the folder, up to about 40,000 characters. RunFex leaves out the
  contents of files whose names suggest secrets and blanks values that look like
  keys, but it can miss some.
- On **Automatic**, RunFex chooses which connected provider gets it.
- GitHub Copilot and Cursor pass it on to the company whose model they use.

RunFex shows a notice about this once, before your first request, or when you
open it if you used an earlier version. In **Settings → What leaves this
computer** you can choose which AIs may be used, for everything or for one
project; be asked before a request goes to several AIs; stop work from moving to
another company by itself; or turn on **local-only mode**, which sends nothing
to an AI or your Cloud Runner. What was already sent can't be called back.

**When you aren't there.** Automations you switch on send their saved prompt,
and what goes with it, each time they run, without asking again. They run while
RunFex is open or in the system tray. RunFex doesn't use a Claude plan, a ChatGPT
plan, a Google account in Gemini CLI, a Cursor account or Antigravity for work that
starts by itself; it skips the run and tells you. An AI billed by use runs in one
only if you allowed that for it. **Pause all** on the Automations page stops the
scheduled ones.

**The daily summary** can be written by a connected AI every few hours, once you
have pressed OK or Continue on that notice and, for an AI billed by use, allowed
it. Until then, or when no AI you connected may be used for it, it is built on
your computer. An AI that writes it gets tool names, task names, errors and
spending. You can switch it to fixed rules in the notice or in Settings →
Assistant, and then nothing is sent for it.

**To usage services.** If you add an Anthropic or OpenAI Admin key, RunFex uses
it to read your organization's usage and costs. If you saved a Claude API key,
checking it on the Diagnostics page asks Anthropic which models it can use.

**To your Cloud Runner, if you connect one.** It is an app in your own Google AI
Studio account, running on Google's servers.

- *Usage stats* are **on by default** once it's connected: counts, AI app names
  and status, and this computer's name. No prompts, answers, project names or
  files. You can turn them off in Settings → Cloud sync.
- *Cloud sync* is **off by default**. It uploads a copy of your data, encrypted
  on this computer with your passphrase. The project can't recover the
  passphrase.

**To Google,** if you sign in with Google. See
[Signing in with Google](#signing-in-with-google).

**To GitHub,** to check for updates and download them. GitHub sees your IP
address, the time and that the request came from RunFex's updater. Turn the
check off in Settings → Desktop app.

**The spellchecker.** The app is built on Electron, which by default downloads
spelling dictionaries from Google on Windows and Linux. Electron says what you
type isn't sent.

Any service you connect to can see your IP address.

## Signing in with Google

This is optional. A local account works without Google and without the internet.

- **What RunFex asks Google for:** your Google account's ID, email address, name
  and picture address. It can't see your Gmail, Drive, contacts, calendar or
  password.
- **What it is used for:** the ID recognises you when you sign in. The email shows
  which account is linked. The name and email suggest a name and username when you
  make the account, and you can change them. The picture is downloaded only if you
  choose it. Nothing else.
- **Where it is kept:** in RunFex's database on your computer. Google's access
  tokens are used once and not kept.
- **Who gets it:** nobody. RunFex doesn't sell it, use it for ads, or send it to
  the project or to an AI. It isn't in RunFex's backup files or cloud copies, and
  neither are alerts about your account. Recovery points, which stay on your computer, do
  hold it. If you write your email into a message or a task yourself, it is treated
  like the rest of what you write.
- **What Google learns:** that you signed in to RunFex, when, and your IP address,
  under Google's own policy.
- **It isn't cloud sync.** Signing in doesn't copy your work to Google. Signing in
  on another computer starts an empty workspace there.
- **Stopping:** unlink Google in Sign-in & security (set a password first, so you
  can still get in). RunFex then removes the ID, email and picture from its
  database. Recovery points made while it was linked keep them until you delete
  those in Settings → Backup. Remove RunFex from your Google Account too, at
  [myaccount.google.com/connections](https://myaccount.google.com/connections).

RunFex's use of information received from Google APIs is meant to follow the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including its Limited Use requirements.

## Passwords and keys

- Your password is kept only as a hash, which can't be turned back into it.
  Recovery codes are hashed too.
- API keys, the Cloud Runner's key, the two-step secret and the secret of a Google
  client you add yourself are encrypted. The first 7 and last 4 characters of a
  key are kept readable, so you can tell keys apart.
- A key goes only to the service it is for. RunFex doesn't show your saved keys
  to an AI or put them in a backup file.
- You sign in to AI apps such as Claude Code or Codex in those apps. RunFex
  doesn't ask for, collect or keep their passwords or sign-in tokens. To show the
  account name, it reads settings files of the GitHub CLIs, which can also hold a
  token; it doesn't keep or send it.
- The encryption key is in RunFex's folder. Anyone who can use your Windows
  account can read both. If a key may have leaked, revoke it at the provider.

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

**Finished work** stays until you delete it, unless you choose a limit (30, 90,
180 or 365 days) in Privacy & data. Pinned items and daily usage totals stay
either way. RunFex keeps the 50 conversations you used last, plus pinned ones.
Copies kept for undo go 30 days after the task finished, or after you last
accepted some of its changes in a review.

**Counts for limits** are kept for up to 62 days, also after you delete the task.
Older ones go while RunFex runs, or when it next starts. They hold no names,
prompts, results or folder paths: a folder is kept as IDs scrambled with this
computer's key, so someone with both your database and that key could check a
folder name they guess. Up to version 1.35.0 the path itself was kept, and could
contain your name or a project's. Updating replaces it, but backups, cloud copies
and recovery points made before that still hold it.

**Where RunFex ran an AI app** (the app, the folder's path and the times) is kept
for 40 days, to tell its runs from yours. It isn't in backups.

**What you viewed last** is forgotten when you sign out, restore or erase.

**A separate copy** stays until you have decided on every change in it, however
long that takes, and keeps its task too. After that it goes within about a day.

**Backups and recovery points on this computer are separate.** Deleting a task
or choosing a limit doesn't change them, so older work, including copies kept for
undo, stays in them until you delete them in Settings → Backup. Recovery points
are never removed by themselves, and they also hold your password's hash and your
encrypted keys. If you schedule backups, you can choose how many to keep.

**Older copies aren't cleaned by an update.** RunFex doesn't change or delete
backups, cloud copies or recovery points by itself when a new version stores less.
Those made by 1.35.0 or earlier can hold folder paths, as above. To remove what they
hold, delete them in Settings → Backup and Settings → Cloud sync, and delete any
backup files you saved elsewhere. Make a new backup first if you need one.

**Cloud copies** stay in your Cloud Runner. It is designed to keep the newest five
and one a day for the week before. Turning cloud sync off doesn't delete them:
use **Delete all** in Settings → Cloud sync, or delete them in the runner.

**Providers** keep what they receive for as long as their own policies say.

## Your choices

- **Limit what is sent:** Settings → What leaves this computer. Local-only mode
  doesn't stop update checks, usage figures from accounts you connected with a
  key, spelling dictionaries, the AI apps' own sign-in checks, or anything you
  do in those apps outside RunFex.
- **See it:** Privacy & data shows counts of what is stored and opens the folder.
- **See your account data:** Sign-in & security → Download account data saves what
  is kept about your account, without password hashes or secrets.
- **Take a copy:** download a JSON backup. It leaves out your password, keys
  and alerts about your account, but **the file isn't encrypted** and holds your
  prompts, results and file diffs. Keep it somewhere safe. Statistics and task history also save as CSV
  files, with names of tasks and projects but not what you asked or the results.
- **Delete some of it:** delete a task, conversation, automation or tool. Delete
  older backups and recovery points too if they hold it.
- **Delete your account and everything else:** Privacy & data → Delete everything
  clears RunFex's database with your account in it, the backups, recovery points
  and separate copies in its folder (with changes you haven't accepted), and what
  the window remembered. Branches you kept stay in your repository. If you use the
  Cloud Runner, delete its copies and turn off usage stats first. To remove the
  remaining app files too, quit RunFex and delete its folder. If you signed in with
  Google, also remove RunFex from your Google Account.

These don't delete backups you saved, the AI apps' own logs, or anything a
provider already has. Ask the provider about that. The project can't see, send
or delete your data for you, because it never receives it. If you can't sign in,
see [getting back in](docs/account-recovery.md).

## Things to be careful with

Don't give an AI passwords, keys, or other people's private information unless
you're allowed to and the provider's terms fit. RunFex avoids keeping the text
of files whose names suggest secrets, but that doesn't stop an AI from reading
them.

## If you contact the project

The report on the Diagnostics page is made on your computer and only copied when
you press the button. It holds versions, counts, connection states and errors.
RunFex takes out names, folders, addresses and keys it recognises, but it can miss
some, so read the report before you share it.

GitHub issues are **public** and are handled by GitHub under its own policy.
Whatever you post there, the project and everyone else can see.

## Children

RunFex is a general tool for people who work with AI and code. It isn't directed
to children under 13. The project doesn't receive account information, so it
can't know who uses the app. RunFex doesn't ask for your age or date of birth,
and doesn't ask Windows for an age range.

AI providers set their own age limits. In December 2026 Anthropic's consumer
terms and Google's Gemini API terms asked for 18 or over, and OpenAI's terms for
13 or over, with a parent's permission under 18. Check the current terms of each
service you connect.

## Changes

Changes to this page appear in the repository's history. If RunFex starts
storing or sending something new, this page changes in the same release.

## Contact

**Private contact:** [support address to be confirmed].

For anything that can be public, use the
[GitHub issues page](https://github.com/Ayaan-M-Khan/RunFex/issues). **Issues
are public: don't post private data, keys, backups or logs.** What you send to
either is used only to answer you and fix the problem. To report a
security problem, follow [SECURITY.md](SECURITY.md).
