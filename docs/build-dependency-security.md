# Build dependency remediation

The 11 moderate npm findings were propagation from affected glob and
minimatch versions, not eleven separate defects. The complete dependency audit
now reports zero findings without exclusions or advisory suppression.

Electron-builder remains 26.18.0. Installer identity, NSIS options, executable
name, profile path and release naming stay unchanged.

| Consumer | Remediation and compatibility evidence |
| --- | --- |
| Archive creation/extraction | Pin `@electron/asar` 4.3.4 with glob 14.0.6 and minimatch 11.0.13. Tests exercise ESM imports, CommonJS extraction used by winstaller, create/list/extract, private-file exclusions and braces-containing paths. |
| Universal archive tooling | Pair `@electron/universal` 3.0.6 with ASAR 4 rather than breaking the older CommonJS default-import assumption. Archive integrity APIs are tested; this does not constitute a native macOS universal build. |
| Builder matching | Resolve minimatch 11.0.13 under app-builder-lib. Tests exercise the actual class/function APIs and escaped wildcard, bracket, leading `!` and leading `#` literals. |
| Optional Squirrel temporary files | Override temp with a private, MIT-licensed derivative of 0.9.4, using native Node directory creation and literal-path cleanup. This removes rimraf 2/glob 7 while retaining callback, Promise, tracking and exit cleanup. See `vendor/temp/README.md`. |

A global glob 14 override under ASAR 3 would break its callback-based crawl.
A global rimraf 6 override under temp 0.9.4 would break cleanup. Neither unsafe
override is used. The temp derivative is a small maintenance obligation until
upstream replaces that legacy dependency; its original license is retained.
It is build-only and is not shipped in the application archive.

Validation includes clean dependency installation, a fresh build from a path
containing spaces, archive/cleanup API regressions, the full app suite, NSIS
packaging and update metadata integrity. CI additionally tests dependency APIs
on the minimum documented build Node version (22.22.2) on Windows and Node 24
on Linux. Windows installation/update scenarios remain disposable-runner-only.
No live installation or release publication is performed by these checks.
