# RunFex Windows release check

Use a disposable GitHub-hosted Windows runner for the automated checks and an
interactive disposable Windows VM for taskbar and notification checks. Use a
throwaway account and sample data.

## Automated checks

The [Windows verification workflow](../.github/workflows/windows.yml) runs on
pull requests and on pushes to `main`.

1. Run `npm ci`, `npm test` and `npm run dist -- --publish never`. Verify the
   installer name, blockmap and the installer digest in `latest.yml`. The
   workflow keeps a report with the file hashes, not the installer itself: see
   [build artifacts](build-artifacts.md).
2. Install the candidate at the default per-user location. Check the product
   metadata and confirm that the Start menu and desktop shortcuts both open
   the first-run account setup.
3. Upgrade Meridian 1.33.0, [built from its tag](#the-older-versions), at the default and a custom legacy location. Seed a sign-in session, a
   setting and a saved conversation. Confirm the installer relaunches RunFex,
   the whole profile moves from `%APPDATA%\Meridian` to `%APPDATA%\RunFex`, and each RunFex shortcut opens the
   same signed-in installation. A copy of the old Start menu shortcut in the
   folder where Windows keeps taskbar pins must still open RunFex and carry its
   app ID. Then uninstall, and check that the program, its registration and its
   shortcuts are gone and every data file is unchanged. Steps 4 and 7 end the
   same way.
4. In the `upgrade-interrupted` scenario, start the update the way the app
   does, with the old version still running, and stop that installer part-way.
   Confirm the profile database and browser session data are still together
   in one folder (`%APPDATA%\Meridian`, or `%APPDATA%\RunFex` if the new
   version already started and moved it), then retry with the same `/S --updated --force-run`
   flags and run the step 3 checks.
5. Run `node scripts/verify-published-update.mjs` to exercise the RunFex updater
   against the latest public release. It verifies the canonical download URL,
   installer name, size and SHA-256 using an isolated database and download
   directory. This check does not start the downloaded installer.

6. The `public-update` scenario builds a lower-version RunFex fixture from the
   candidate code and keeps it on its disposable worker. It uses the same
   update endpoints as Settings to install the latest public release. The check
   waits for automatic relaunch and verifies sign-in, settings, a saved
   conversation, and both Windows shortcuts. The fixture moves its profile to
   `%APPDATA%\RunFex`; while the latest public release is older than 1.33.5 it
   only knows `%APPDATA%\Meridian`, so the check instead confirms that release
   installed and started and that the moved profile is untouched. Full checks
   resume once a release with the move is published.

7. The `runfex-upgrade` scenario installs RunFex 1.35.0, built from
   its tag, and starts it in the tray before running the candidate installer. It checks
   automatic relaunch and confirms the existing install location, sign-in,
   setting, conversation, and shortcuts carry over.

8. The `reinstall` scenario installs the candidate in a folder whose path has
   spaces, seeds the same data, and uninstalls it with the command Windows'
   Installed apps list uses. The program, its registration and its shortcuts
   must be gone and every data file unchanged. It then installs the candidate
   there again and runs the step 3 sign-in, setting, conversation and shortcut
   checks.

### The older versions

The upgrade checks don't download published installers, which hold a file without
a licence ([installer sources](installer-sources.md)) and may be withdrawn one
day. `scripts/older-version.mjs` builds the version from its exact commit, with
the same Electron and electron-builder, and replaces only the WinShell calls in
the installer script. The result stays on GitHub's runners.

On 28 December 2026 the 1.35.0 made this way was compared with the published one:
all 4,662 other files, inside the app and the installer, were identical. Only
`WinShell.dll` was gone, and the uninstaller differed because it no longer holds
it. For Meridian 1.33.0, 4,420 other files were compared: 50 of RunFex's own files
differ only in their line endings, and `Meridian.exe` and `app-update.yml`, which
are made in each build, differ too.

What this no longer covers: the old uninstaller running WinShell itself during an
upgrade. The published installers passed these same upgrade checks on that day
(`main` at e61ab8b), before the change.

`verify-published-update.mjs` and `public-update` still download the **latest**
release, whichever it is, because they check what users get. They need one
published release with an installer, and no older one.

## Interactive check

1. In the disposable VM, pin Meridian v1.33.0 to the taskbar. Run the fresh
   install on a clean snapshot and the in-place upgrade on the pinned snapshot
   using the [published RunFex installer](https://github.com/Ayaan-M-Khan/RunFex/releases/latest).
2. Open RunFex from the existing pin and check that its window groups under
   that pin. Confirm the displayed name and icon and verify a Windows
   notification from RunFex. Record the Windows version and any legacy label.
3. On a RunFex version older than the latest published version, use
   **Settings → Updates** to download and install the release. Check that the
   app restarts in place and the test sign-in, setting and conversation survive.

See the [compatibility and cutover notes](runfex-compatibility.md) for the
one-time manual upgrade from Meridian and the identifiers that remain in use.
