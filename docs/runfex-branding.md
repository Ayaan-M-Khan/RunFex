# RunFex visible branding review

Reviewed current main at `3e67666`; this is not a port of the earlier snapshot.
Page title, loading text, navigation and manifest already name RunFex. The
inline mark now uses the exact path from `assets/icon.svg`, scaled from 512
to 16 units. The map's command-center detail card shares that mark rather
than the generic spark. Manifest theme color matches the HTML metadata.

The two remaining Meridian references in public JavaScript are intentional:
the legacy provider color key and the matcher that removes retry promises
from old error messages. Keep them so historical data continues to work.

README already documents `%APPDATA%\Meridian\data` correctly and preserves
the one-time manual upgrade from Meridian v1.33.0 to RunFex v1.33.1. That
guidance remains unchanged. `Meridian.exe`, the application and installer
identities, profile paths, protocol formats and old repository aliases must
remain compatible; see [the compatibility inventory](runfex-compatibility.md).
Do not infer a new `%APPDATA%\RunFex` profile from the display-name change.

The current `docs/screenshots/dashboard.png` was visually inspected and shows
the RunFex name and mark. The earlier snapshot's screenshot showed Meridian;
that observation does not apply to this worktree. Other screenshots were not
individually verified, and none were replaced or declared freshly captured.

Branding tests cover visible names, compatibility identities, canonical inline
geometry, map mark reuse, icon dimensions, theme metadata and retained upgrade
guidance. All six branding tests and JavaScript syntax checks passed on the
reviewed worktree. Run them with `node --test test/branding.test.js`.

The user separately extracted and viewed the actual installed executable's
icon and confirmed the correct peach/plum RunFex mark. The user also reported
successful baseline packaging of version 1.33.2. The final rebuild remains
pending the dependency agent's changes; the baseline package does not verify
that final build. This branding review did not exercise an installed app,
migration or update, perform a live installation, or mutate GitHub.
