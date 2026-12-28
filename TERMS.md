# RunFex terms and usage notes

> **Draft. Not in effect yet.** It describes the version after 1.35.0. It takes
> effect on the day it is published without this note, and that date will stand
> here. Until then it waits for review by the owner and a lawyer.

**Responsible for the project:** Ayaan Khan, who maintains RunFex.

## The MIT License comes first

RunFex is open source under the [MIT License](LICENSE). **That license governs
the software**: using, copying, changing, sharing and selling it. Nothing here
adds a condition to it or takes away a right it gives you. Where this page and
the MIT License differ, the MIT License wins.

These are notes about using the app safely and about the other companies'
services it works with. You don't have to accept this page to use RunFex.

## Ownership

- **The software:** the copyright holders keep their copyright and license
  RunFex to everyone under MIT.
- **Other software inside it:** parts made by others have their own licenses,
  listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Your content:** the project claims no rights over your prompts, files,
  results or other content, and doesn't receive them. Your rights in what an AI
  writes depend on the law and on that provider's terms.
- **Names:** product names such as Claude, ChatGPT, Gemini, GitHub and Cursor
  belong to their owners. RunFex isn't made or endorsed by them.

## Your accounts with AI providers

- You need your own account, plan or key for each service. Your agreement for
  that service is with the provider, not with RunFex.
- Read the provider's terms, including limits on automated use, age and
  business use. RunFex can't promise that a particular use is allowed. For some
  plans the provider's text doesn't settle whether another app may start its app,
  above all on a schedule or in a team
  ([what we found](docs/provider-compliance.md)).
- RunFex uses only some sign-ins for work that starts by itself, for AI teams and
  for Ask all. A Claude plan, a ChatGPT plan, a Google account in Gemini CLI and a
  Cursor account aren't used for these, and Antigravity isn't used for work that
  starts by itself. An API key from the provider is, where one is offered. This is
  the project's own careful choice. It doesn't mean that a provider approved the
  uses that are left.
- RunFex starts the provider's own app, which you installed and signed in to.
  Sign in only with accounts you're allowed to use, and don't use RunFex to
  share or resell someone's access.
- Signing in to RunFex with Google is optional and uses your Google account under
  Google's terms. The project can't recover a RunFex account or a Google account
  for you, so set a password too ([getting back in](docs/account-recovery.md)).
- Keep your password, keys, passphrase and recovery codes safe. If a key may
  have leaked, revoke it at the provider. A lost cloud sync passphrase can't be
  recovered.

## What you give an AI

Give an AI only files, code and information you have the right to use and to send
to that provider. That can include other people's personal data, your employer's
code and anything under a confidentiality agreement. See
[PRIVACY.md](PRIVACY.md) for what is sent.

## What comes back

AI output can be wrong, out of date, insecure or similar to someone else's work.
A review by a second AI, a passing check or a **Good** rating doesn't prove it
is right. Check it yourself before you rely on it, publish it or run it. Don't
use it in place of advice from a qualified person.

## Charges

RunFex is free. Providers may charge you, or count runs against your plan. Ask
all, AI teams, automations, retries and the daily summary each use more. RunFex
asks before it uses an AI billed by use. You can tell it not to ask again for
single requests, and you allow an automation or the daily summary once, in
advance. When you update from 1.35.0 or earlier, an automation whose last run
used only AIs billed by use may go on using them until you switch that off.
RunFex doesn't move work by itself from a plan to an AI billed by use. Figures
in RunFex come from what tools report and can be late or missing. Budgets,
limits and ceilings can warn you, ask first, pause automations or skip an AI
team's later steps; **they aren't spending caps**. A limit is checked before a
task starts and between an AI team's steps, so work under way can pass it, and
it can't count what an AI doesn't report. Set hard limits with the provider.
Your bill is what the provider says it is.

## Automated runs

Automations run on their schedule while RunFex is open, without asking each
time. That includes the time it sits in the system tray while you are away. A
run that no permitted sign-in covers is skipped, and RunFex tells you. A run can
send data to a provider, use up a plan or cost money, and change files in the
folder you gave it. A check command you set runs your project's code, including
code an AI just wrote.

Look over prompts, folders and commands before turning an automation on, and
review what it did. **Review before applying** keeps its changes in a separate
copy until you accept them. **Pause all** stops scheduled runs.

## File changes and undo

A task with a folder can change or delete files in it, and a git task can commit
and push. Use a folder with a copy elsewhere, such as a git repository. **Put
back** helps, but it isn't a backup: it doesn't cover every file, git tasks or
changes older than 30 days.

## Backups and cloud sync

Keep your own backups and check that they restore. Backups and recovery points in
RunFex's own folder don't help if that disk fails or is lost. A backup file isn't
encrypted and leaves out keys. Cloud sync depends on your own Google account,
project and Cloud Runner. You're responsible for its settings, any Google charges
and the passphrase.

## Availability and other companies' changes

RunFex is a volunteer open-source project. It doesn't promise support, fixes,
updates or that a feature will stay. Your data is on your computer, so support
can't look at it, reset your password or delete it for you. Providers can change
or end their apps, models, prices, limits and terms at any time, and that can
break a connection without notice.

## Warranty and liability

The MIT License provides the software "as is", without warranty, and limits the
authors' liability. Read its text for the exact wording. Some laws don't allow
certain warranties or liability to be excluded, and nothing here says they do.
Rights you have under those laws stay yours.

## Age

Some providers ask that you are 18 or over, others that you are 13 or over with a
parent's permission. Those limits are the provider's, for its service. The MIT
License has no age condition.

## Stopping and deleting

You can stop using RunFex at any time. Before you uninstall:

1. Save a backup if you want one.
2. If you use the Cloud Runner, delete its copies and turn off usage stats.
3. Use Privacy & data → Delete everything, then uninstall. It also deletes the
   backups, recovery points and separate copies in RunFex's folder, with changes
   you haven't accepted, but not files you saved elsewhere.
4. Delete `%APPDATA%\RunFex` to remove what is left.
5. Revoke keys, sign out of the AI apps if you no longer want them, and remove
   RunFex from your [Google Account](https://myaccount.google.com/connections) if
   you signed in with it.

Copies you already received stay under the MIT License. If you can't sign in, see
[getting back in](docs/account-recovery.md).

## Changes and questions

Changes appear in the repository's history.

**Private contact:** [support address to be confirmed]. Otherwise ask on the
[GitHub issues page](https://github.com/Ayaan-M-Khan/RunFex/issues), which is
**public**, so don't post private information.
