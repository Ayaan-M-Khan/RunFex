# Files in the Windows installer that need their source or their terms settled

Compared on 28 December 2026. **This isn't legal advice and doesn't say that any licence is met.** The [licence audit](licensing-audit.md) covers everything else. The hashes, patches and links are in [`licenses/release-sources.json`](../licenses/release-sources.json).

RunFex's own code is MIT. **Not every file in the installer is open source**: `d3dcompiler_47.dll` is Microsoft's, and WinShell has no clear licence.

## What was compared

The published installers of 1.35.0, 1.34.0 and 1.33.4 were downloaded, checked against GitHub's SHA-256, and unpacked, with 1.35.0's uninstaller.

| File | Same bytes in all three | Also in the uninstaller | Matches |
| --- | --- | --- | --- |
| `StdUtils.dll` 1.14 | Yes | Yes | The author's 1.14 release |
| `nsis7z.dll` 19.00 | Yes | No | electron-builder's download |
| `WinShell.dll` 20121005 | Yes | Yes | electron-builder's download |
| `ffmpeg.dll` | 1.35.0 and 1.34.0 share one, 1.33.4 has another | No | Electron 45.8.2 and 45.3.4 |
| `d3dcompiler_47.dll` | Yes | No | Electron 45.8.2 and 45.3.4 |

The 61 releases before 1.33.4 lock the same Electron and electron-builder as 1.33.4, so they should hold the same files. They weren't unpacked.

## Where each one stands

| File | Source or terms | Still needed |
| --- | --- | --- |
| **StdUtils** (LGPL) | **Source found.** The author's release holds this exact DLL and its source | Put that file beside each affected download |
| **FFmpeg** (LGPL) | **Source identified.** One Chromium commit, plus Electron's patches: 9 for 45.8.2 and 4 for 45.3.4. All were downloaded and apply cleanly, and the Windows settings there leave out FFmpeg's GPL parts. The plain Chromium or FFmpeg source isn't the matching one. The DLL wasn't built again to compare | Put the commit, patches and build files beside each affected download |
| **Nsis7z** (LGPL) | **Matching source not found.** 7-Zip 19.00's source is available, but not the plug-in's own code for this build | Open [the author's 19.00 download](https://nsis.sourceforge.io/mediawiki/images/6/69/Nsis7z_19.00.7z) in a browser; the site refuses automated downloads. If it has no source, ask the author, or replace the plug-in before the next build |
| **WinShell** ("Freeware") | **No written permission found.** The word alone proves neither permission nor a breach | Open [the author's download](https://nsis.sourceforge.io/mediawiki/images/5/54/WinShell.zip) the same way, look for a licence, ask the author for written permission covering the installer and uninstaller, or replace it |
| **d3dcompiler_47.dll** (Microsoft) | Lower priority. [Microsoft's guidance](https://learn.microsoft.com/en-us/windows/win32/directx-sdk--august-2009-) lets apps carry the SDK's copy | Confirm that Electron's copy is the SDK's, and which SDK terms cover it |

## Choices for the owner

Nothing here has been done to a published release.

1. **A source file beside each download.** One archive per Electron version, with StdUtils' source, FFmpeg's commit, patches and build files, the LGPL text and hashes. Attach it to 1.35.0 and to the earlier releases that stay up. LGPL 2.1 sections 4 and 6 speak of "equivalent access" from the same place; whether this meets them is a question for a lawyer.
2. **Earlier downloads.** 1.34.0 and older miss notices that 1.35.0 has. A new version doesn't repair them. Either attach notices that match each version and link them from its release notes, or take those installers down. Never replace an installer quietly: its hash is public.
3. **Replacing WinShell.** The installer uses it for one thing: giving the shortcuts RunFex's app ID, and removing them when it's uninstalled. NSIS's own `System.dll` can call the same Windows functions, but electron-builder's scripts would have to be changed, and pinned shortcuts and updates tested again on Windows.
4. **Replacing Nsis7z.** electron-builder can make an installer that doesn't use it (`nsis.useZip` with `differentialPackage: false`). The installer would be larger, updates would download all of it, and whatever unpacks the zip needs the same check. Updates would need testing on Windows.

Until Nsis7z and WinShell are settled, building another installer passes on the same open questions.

## For each release

1. Unpack the installer and compare these files with `release-sources.json`.
2. Add the version there. If Electron changed, find the new Chromium version in Electron's `DEPS`, then `ffmpeg_revision` in Chromium's, and list Electron's patches again.
3. Attach the matching source with the installer, not later.
