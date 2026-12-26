# Security review, 2026-12-26

Covers the server's APIs, sign-in, the Electron window, AI app runs, backups,
cloud sync, usage sync, log reading and dependencies. Each fix below has a
regression test, mostly in `test/security-review-2026-12-26.test.js`. This is a
review of the code at this date, not a claim that no other problem exists.

## Fixed

**Folder tasks.** Claude Code no longer loads a folder's own settings. Cursor
isn't used in folders that define hooks. Git tasks allow a list of everyday git
commands instead of all of git. The chat can rerun a task in a folder only when
you wrote that folder's path yourself. Programs RunFex starts are found by full
path, never in the folder.

**Sign-in.** A sign-in under way when the password or authenticator changes is
refused. New recovery codes need the second step. Google sign-in is tied to the
computer or browser that started it, and ends when sign-in settings change.
Turning on cloud sync asks for the password. Restoring needs a session before
the file is read.

**Restoring a backup.** Values are checked against their column. Tasks run the
goal they show, restored messages don't count as typed by you, network folders
are dropped, and damaged steps, messages and statuses can't break a page.

**Usage and logs.** Reported counts have a maximum (10^12 tokens or requests a
row). Only wrong webhook and bridge tokens are rate-limited. Provider replies
and pagination have limits. One damaged session log no longer hides the rest.

**Window and files.** Web permissions are denied except copying text. The data
folder and database are private to the user on macOS and Linux.

## Dependencies

`npm audit` reports no known vulnerabilities. Electron moved from 45.3.4 to
45.8.2 within the existing version range.

## Unchanged on purpose

`Meridian.exe`, the app ID, the registry key, the update feed, the
`/api/meridian/*` routes and the backup format names. No data is migrated.
