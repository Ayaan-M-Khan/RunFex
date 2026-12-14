# API, branding and update review — 2026-12-14

## Confirmed authentication issues

A pending two-factor challenge previously remained usable after the account's
password or authenticator changed. Challenges now record the credential state
at creation and reject changed credentials before consuming a recovery code or
issuing a session. Regression coverage also checks challenges issued after
legacy password-hash migration.

Google unlink called the password verifier without the throttling and account
lockout applied to other password confirmations. The shared verifier now
enforces both protections for every caller. A signed-in session is required
to reach this route; this finding does not establish an unauthenticated bypass.

The isolated HTTP tests exercise Host validation against DNS rebinding,
missing and forged sessions, cookie versus bearer authorization, CSRF headers,
CORS preflight, session expiration, logout, stale two-factor proof and password
confirmation lockout. This is targeted regression coverage, not a claim that
every API route or provider integration is vulnerability-free.

## Branding and compatibility

The app and map now reuse the canonical RunFex logo geometry. Browser manifest
theme metadata matches the entry page. Visible branding remains RunFex.
Retain the identifiers documented in [the compatibility inventory](runfex-compatibility.md):
removing the physical executable name, profile path or installer identity
would require a separately verified migration.

## Downloads and update checks

The latest public release inspected was v1.33.1; main is 1.33.2. A version in
source is not discoverable as an update until a release is published.
`node scripts/verify-published-update.mjs` downloaded and verified the official
125,999,481-byte installer using Settings' download implementation:
`5706620925ab0c1b5c36e8f5cf364a787746dfa71facec87bf8d79d689236eba`.
The installer was not executed.

Main already requires published size and SHA-256, restricts redirect hosts,
uses separate staging directories, verifies the file again at handoff and
waits 500 ms for early Setup exits before scheduling quit 150 ms later.
Those changes are retained. An actual installation or RunFex version transition
was not performed on the user's computer during this review.

Updates now block new background/team tasks while downloading and handing off
to Setup, recheck activity after backup and file verification, and leave due
automations pending. Failure releases the guard for a retry. Fixed installer
and integrity errors use actionable API responses; unexpected network and
filesystem details remain private. Tests cover download-time task starts,
late activity, blocked launch, retry and scheduler preservation.

The installed executable identifies as RunFex 1.33.1 and its extracted icon
visually matches the peach/plum RunFex mark. Desktop and Start menu links target
the compatible executable. No RunFex shortcut was found in the standard
taskbar pin directory, so a pre-existing pin transition remains unverified.

## Release limits

Local linked-checkout builds lacked `latest.yml` when the release destination
was inferred. The build now declares its GitHub owner and RunFex repository
explicitly. All verification builds use `--publish never`.

The npm audit initially reported one critical and one high build dependency.
Overrides select `cross-spawn` 7.1.1 and `tar` 8.0.2, with `node-gyp` 13.2.0
under `@electron/rebuild` to retain compatibility with tar 8. Electron-builder
stays at the locked 26.18.0. Building now requires Node 22.22.2+, 24.15+, or
26+ in the corresponding supported major line; CI uses Node 24. Runtime Node
requirements are unchanged. Final npm audit reports no high or critical issues
and eleven moderate build-tool findings. The production dependency audit
reports zero known vulnerabilities. Moderate archive/glob/build-tool advisories
still require an upstream-compatible packaging upgrade; the audit's suggested
electron-builder downgrade was not applied.

No live installation, profile migration, release publication or merge is part
of this review. Signing still requires an approved publisher certificate.
Interactive taskbar-pin and notification-label checks remain Windows desktop
verification steps.
