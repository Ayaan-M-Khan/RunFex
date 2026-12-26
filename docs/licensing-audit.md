# Third-party licence audit

Reviewed on 26 December 2026 against RunFex 1.34.0. This is an engineering review, not legal advice, and it does not promise that RunFex meets every licence. Questions a lawyer should settle are listed at the end.

RunFex itself is under the [MIT License](../LICENSE).

## What is covered

- Every npm package in `package-lock.json`, with nested copies: 78 that ship in the app and 252 used only to build and test it.
- What Electron brings: Electron, Chromium, Node.js, FFmpeg (`ffmpeg.dll`) and Microsoft's `d3dcompiler_47.dll`.
- Both typefaces, Inter and Newsreader.
- What electron-builder adds to the Windows installer: NSIS, its plug-ins, the installer script and `elevate.exe`.
- Code copied inside packages, and `vendor/temp`.

Not covered: the programs RunFex starts but does not ship (Claude Code, Codex, Antigravity and others), online services, trademarks, and the RunFex icon and name. The providers' own terms are in [provider-compliance.md](provider-compliance.md), and Sign in with Google in [google-oauth.md](google-oauth.md).

## How it was done

1. The generator reads the lock file and the installed packages, and collects every licence and notice file in them.
2. Facts that metadata gets wrong or leaves out are in `scripts/licenses/overrides.json`. Each has a source, a reason, a date and one exact version.
3. The published 1.34.0 installer was unpacked. Its installer DLLs and `elevate.exe` were compared by SHA-256 with the files electron-builder downloads (`nsis-3.0.4.1.7z` and `nsis-resources-3.4.1.7z`). All eight match.
4. The name tables of all 60 font files were read.
5. An unpacked Windows app was built from this branch and passed `licenses:verify-package`. The published 1.34.0 fails it for the reasons under Findings.

## The files

| File | What it is |
| --- | --- |
| `THIRD_PARTY_NOTICES.md` | Names, versions, copyright lines and texts, for people. Ships in the app. |
| `public/licenses/` | The same, for the About page. Ships in the app. |
| `licenses/inventory.json` | Everything known about each component, with build tools. |
| `licenses/sbom.cdx.json` | Bill of materials in CycloneDX 1.6. |
| `scripts/licenses/overrides.json` | Facts checked by hand. |

None of them holds RunFex's own version or a date of generation, so a version bump leaves them current.

## Counts

What ships (90 components):

| Licence | Count |
| --- | --- |
| MIT | 72 |
| ISC | 4 |
| Apache-2.0 | 2 |
| BSD-3-Clause | 2 |
| OFL-1.1 | 2 |
| Zlib | 2 |
| LGPL-2.1-or-later | 2 |
| LGPL-2.1-or-later AND BSD-3-Clause | 1 |
| Unlicense | 1 |
| Microsoft, proprietary | 1 |
| "Freeware", no text | 1 |

Build and test only (252 packages): MIT 182, ISC 20, MPL-2.0 13, BlueOak-1.0.0 11, BSD-3-Clause 9, Apache-2.0 6, BSD-2-Clause 5, and one each of 0BSD, Python-2.0, WTFPL, `WTFPL OR ISC`, `(WTFPL OR MIT)` and `(MIT OR CC0-1.0)`.

No npm package that ships is under a copyleft licence, and none has a NOTICE file.

## Findings

Confirmed in 1.34.0:

1. **The Anthropic SDK is Apache-2.0**, not MIT as the About page said. It has been since 1.0.0; its older MIT text ships too. It also holds changed copies of neoqs (BSD-3-Clause, text included) and partial-json-parser (MIT, text left out).
2. **Newsreader was not listed** on the About page.
3. **Inter's copyright line was wrong.** Fontsource's file says "Google Inc.". The fonts themselves say "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)".
4. **`standardwebhooks` shipped with no licence text.** Its npm package leaves it out. The text now comes from the project's repository at tag v1.3.0 and names Svix.
5. **RunFex's own LICENSE was not in the app.**
6. **The installer's parts were credited nowhere**: NSIS, StdUtils, Nsis7z, UAC, WinShell and `elevate.exe`.
7. **`qrcode-svg` holds code from two other projects**, qrcodejs and QRCode for JavaScript (both MIT), and gives only its own licence.

This branch adds the missing texts and notices. The About page and README are changed separately.

Known, but not a fault: `partial-json-parser` says ISC in its metadata and MIT in its licence file. The file is used.

## Fonts

Both fonts are under the SIL Open Font License 1.1. Neither the font files nor the projects' own licences declare a Reserved Font Name.

The files are WOFF2 subsets. The [OFL FAQ](https://openfontlicense.org/ofl-faq/) (1.1-update8, questions 2.2 to 2.8) says subsetting counts as modification and that a modified font may not use a reserved name. Google Fonts and Fontsource made the subsets; RunFex changes nothing. With no reserved name, keeping "Inter" and "Newsreader" does not break that rule. The fonts must still travel with their copyright line and licence, and must not be sold by themselves.

## Installer and LGPL

The installer and uninstaller are NSIS 3.0.4.1. Both use Deflate, so the zlib licence applies. NSIS's COPYING also describes bzip2 and LZMA modules, the latter under the Common Public License; neither is in use.

| File | From | Licence | Stays on the PC |
| --- | --- | --- | --- |
| `System.dll`, `nsDialogs.dll`, `nsExec.dll` | NSIS | Zlib | Inside the uninstaller |
| `StdUtils.dll` 1.14 | LoRd_MuldeR | LGPL-2.1-or-later | Inside the uninstaller |
| `nsis7z.dll` 19.00 | Nsis7z, based on 7-Zip | LGPL-2.1-or-later, part BSD-3-Clause | No |
| `UAC.dll` 0.2.4c | Anders, NSIS wiki | Zlib, stated on its page | Inside the uninstaller |
| `WinShell.dll` 20121005 | Anders, NSIS wiki | "Freeware", no text | Inside the uninstaller |
| `elevate.exe` | Johannes Passing | MIT, stated on his page | In `resources` |

**StdUtils.** The DLL is byte for byte the Unicode build in the author's [1.14 release](https://github.com/lordmulder/stdutils/releases/tag/1.14), which holds the matching source. The installer unpacks it to a temporary folder and calls it as a separate file. The author's `LGPL_CLARIFICATION.txt` says such an installer is a "work that uses the Library" and may have any licence, while the DLL stays under LGPL 2.1.

What [LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt) asks for here:

- A clear notice that the library is used and is under the LGPL, with its copyright line. Done in the notices.
- A copy of the licence. Done.
- Terms that let people change the library and reverse engineer to debug that change. MIT does.
- The library's source, by one of the ways in sections 4 and 6. For a download, that is "equivalent access" to the source from the same place. RunFex currently links to the author's own release page. Attaching `StdUtils.2018-10-27.zip` to each RunFex release would follow the wording more closely. That is a decision for the owner.

**Nsis7z.** The same duties apply. Its page says it follows the 7-Zip licence. The exact source for this build was not found, because the plug-in's download could not be opened during the review. No RAR code was seen in the DLL's strings, so 7-Zip's unRAR restriction does not appear to matter, but that was not proved.

**FFmpeg.** `ffmpeg.dll` comes from Electron, unchanged, as a separate file that can be replaced. `LICENSES.chromium.html` states LGPL 2.1 or later. The same source question applies.

## Licences that needed a closer look

| Licence | Where | Ships | What follows |
| --- | --- | --- | --- |
| MPL-2.0 | `@resvg/resvg-js` and its platform packages | No | It draws the app icons at build time. Its files are not in the app, so no source duty arises. Shipping it would mean keeping its notice and saying where its source is. |
| `WTFPL OR ISC`, `(WTFPL OR MIT)`, `(MIT OR CC0-1.0)` | `sanitize-filename`, `utf8-byte-length`, `type-fest` | No | One permissive choice is enough: ISC, MIT and MIT. |
| WTFPL | `truncate-utf8-bytes` | No | Warning only. It would need a review before shipping, and its package has no licence text. |
| BlueOak-1.0.0 | 11 build packages | No | Permissive. Would only need its text or a link if shipped. |
| CC0-1.0 | Only as a choice for `type-fest` | No | Nothing. |
| Python-2.0 | `argparse` | No | Permissive. Would need its text and a summary of changes if shipped changed. |
| Unlicense | `fast-sha256` | Yes | Asks for nothing. The text is kept anyway. |
| No licence file | `standardwebhooks` | Yes | Fixed, see above. |
| No licence file | 15 build packages | No | Their metadata names a licence. Nothing is passed on. |
| MIT, changed | `vendor/temp` | No | The original licence and a list of changes are kept in the folder. |

## Keeping it current

```
npm ci
npm run licenses:generate      # write the files again
npm run licenses:check         # compare them and apply the rules
npm run dist -- --dir          # build the unpacked app
npm run licenses:verify-package
```

Add `-- --report report.json` to the check for a report that keeps confirmed violations apart from items for a person to decide. CI runs both checks on every pull request.

### When a dependency is added or upgraded

1. Run `npm run licenses:generate` and read what it prints.
2. If it passes, look at the change in `THIRD_PARTY_NOTICES.md` and commit the generated files.
3. If a package that ships has an unknown, missing or copyleft licence, it fails. Read the licence at that exact version. Replace the package, or add an entry to `overrides.json` with `source`, `reason`, `reviewed`, `license` and a `review` that says why it is acceptable. Put anything unsettled in `review.open`.
4. Never fill in a copyright holder that no source names. Set `unresolved` instead.
5. An entry fits one version only. After an upgrade the check asks for it to be looked at again.

After an Electron upgrade, read `chromium_version` and `node_version` in that version's `DEPS` file, update `toolchain`, and fetch the Chromium and Node.js licences again into `scripts/licenses/texts`. After an electron-builder upgrade, check which NSIS files it downloads and compare the DLLs again.

## Needs professional legal review

1. Whether linking to the authors' own source meets LGPL sections 4 and 6 for StdUtils, or the source should sit beside each release.
2. What is needed for Nsis7z, whose exact source was not found.
3. What is needed for `ffmpeg.dll`, and whether its video and audio decoders need patent licences.
4. Whether "Freeware" with no text lets RunFex pass on `WinShell.dll`.
5. Which Microsoft terms cover `d3dcompiler_47.dll`. Its own details call it "for Redistribution". Electron's notices do not mention it.
6. Whether the statements on their authors' pages are enough for `UAC.dll` (zlib) and `elevate.exe` (MIT), which came with no licence file.

## Sources

All read on 26 December 2026. Pages marked * were read through a page summary, not as raw text.

- [Electron 45.8.2 DEPS](https://raw.githubusercontent.com/electron/electron/v45.8.2/DEPS) and [LICENSE](https://raw.githubusercontent.com/electron/electron/v45.8.2/LICENSE)
- [Chromium LICENSE](https://raw.githubusercontent.com/chromium/chromium/156.0.8078.159/LICENSE) and [Node.js LICENSE](https://raw.githubusercontent.com/nodejs/node/v24.24.0/LICENSE)
- [Standard Webhooks libraries/LICENSE, v1.3.0](https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/v1.3.0/libraries/LICENSE)
- [Inter LICENSE.txt, v4.1](https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt) and [Newsreader OFL.txt](https://raw.githubusercontent.com/productiontype/Newsreader/master/OFL.txt)
- [OFL FAQ](https://openfontlicense.org/ofl-faq/)* and [LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt)* (the full LGPL text was read from the StdUtils release)
- [StdUtils 1.14 LGPL.txt](https://raw.githubusercontent.com/lordmulder/stdutils/1.14/LGPL.txt) and [LGPL_CLARIFICATION.txt](https://raw.githubusercontent.com/lordmulder/stdutils/1.14/LGPL_CLARIFICATION.txt)
- NSIS wiki pages for [Nsis7z](https://nsis.sourceforge.io/Nsis7z_plug-in)*, [UAC](https://nsis.sourceforge.io/UAC_plug-in)* and [WinShell](https://nsis.sourceforge.io/WinShell_plug-in)*
- [7-Zip 19.00 License.txt](https://raw.githubusercontent.com/kornelski/7z/19.00/DOC/License.txt), a mirror; 7-zip.org could not be reached
- [Launch elevated processes from the command line](https://jpassing.com/2007/12/08/launch-elevated-processes-from-the-command-line)*, by Johannes Passing
