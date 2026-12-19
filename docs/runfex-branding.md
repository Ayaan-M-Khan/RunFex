# RunFex visible branding review

Reviewed current main at `3e67666`; this is not a port of the earlier snapshot.
Page title, loading text, navigation and manifest already name RunFex. The
inline mark now uses the exact path from `assets/icon.svg`, scaled from 512
to 16 units. The map's command-center detail card shares that mark rather
than the generic spark. Manifest theme color matches the HTML metadata.

The two remaining Meridian references in public JavaScript are intentional:
the legacy provider color key and the matcher that removes retry promises
from old error messages. Keep them so historical data continues to work.

README documents the profile folder and the one-time manual upgrade from
Meridian v1.33.0 to RunFex v1.33.1. Since 1.33.5 the profile lives in
`%APPDATA%\RunFex`: the app renames `%APPDATA%\Meridian` once, whole, at its
first start (`electron/migrate.js` `moveProfile`), and keeps using the old
folder if the rename can't happen. `Meridian.exe`, the application and
installer identities, protocol formats and old repository aliases must remain
compatible; see [the compatibility inventory](runfex-compatibility.md).

The current `docs/screenshots/dashboard.png` was visually inspected and shows
the RunFex name and mark. The earlier snapshot's screenshot showed Meridian;
that observation does not apply to this worktree. Other screenshots were not
individually verified, and none were replaced or declared freshly captured.

Branding tests cover visible names, compatibility identities, canonical inline
geometry, map mark reuse, icon dimensions, theme metadata and retained upgrade
guidance. All six branding tests and JavaScript syntax checks passed on the
reviewed worktree. Run them with `node --test test/branding.test.js`.

The source icon now uses a white mark on a near-black rounded square, as
requested by the owner. `npm run icons` regenerates all desktop/browser PNG
sizes from that SVG. The installed 1.33.1 executable was inspected separately
and still has its release's peach/plum mark; updating source assets does not
alter an installed application or Windows' cached shortcut icons. A future
approved installation is needed to deliver the monochrome icon to that app.
