# Security policy

## Supported versions

Fixes go into the newest release. Older versions aren't patched, so update first
and check whether the problem is still there.

| Version | Supported |
| --- | --- |
| [Latest release](https://github.com/Ayaan-M-Khan/RunFex/releases/latest) | Yes |
| Anything older | No |

## Reporting a problem

**Don't post details of a security problem in a public issue, pull request or
discussion.**

1. Open the repository's
   [Security page](https://github.com/Ayaan-M-Khan/RunFex/security). If there is
   a **Report a vulnerability** button, use it. The report is private between
   you and the maintainer.
2. If there is no button, private reporting isn't switched on yet. Open an
   [issue](https://github.com/Ayaan-M-Khan/RunFex/issues) that says only that
   you have a security report and need a private way to send it. Leave out what
   the problem is, where it is and how to use it. Wait for a private channel
   before sending more.

In the private report, say which version you used, what you did, what happened
and what someone could do with it. Use test data. Leave out real keys,
passwords, backups and other people's information.

This is a volunteer project, so there is no promised reply time and no bug
bounty. Please allow time for a fix before you publish.

## In scope

- the desktop app and its local server;
- sign-in, stored keys, backups, cloud sync and the update installer;
- limits on what an AI run may do, including prompt injection that gets past a
  limit enforced in code;
- the build and release files in this repository.

## Out of scope

- the providers' own apps and services (Claude Code, Codex, Gemini, Antigravity,
  Copilot, Cursor, Google, GitHub): report those to the provider;
- wrong or poor AI answers with no security effect;
- someone who already controls your Windows account;
- problems that need a changed copy of RunFex.

Test only on your own computer and accounts.

## Short facts

- The desktop app's server listens only on this computer.
- Google sign-in opens in your browser, never inside the app, and RunFex keeps none
  of Google's tokens. The Google client in an official build is public by design:
  finding its ID or secret in the app isn't a vulnerability. A way to get someone
  else's sign-in with it is. See [docs/authentication.md](docs/authentication.md).
- API keys and the two-step secret are encrypted (AES-256-GCM). The rest of the
  database isn't. See [docs/data-flow.md](docs/data-flow.md).
- Updates are checked against the size and SHA-256 that GitHub publishes. The
  Windows installer isn't code-signed.
- Recovery points are copies of the whole database, kept in RunFex's folder. Never
  attach one, or a backup, to a report.
- Earlier reviews are in [docs/](docs/). They describe the code at their date
  and don't prove that no other problem exists.
