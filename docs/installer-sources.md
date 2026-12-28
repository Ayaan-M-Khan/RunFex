# Files in the Windows installer that need their source or their terms settled

Compared on 28 December 2026. **This isn't legal advice and doesn't say that any licence is met.** The [licence audit](licensing-audit.md) covers everything else. The hashes, patches and links are in [`licenses/release-sources.json`](../licenses/release-sources.json).

RunFex's own code is MIT. **Not every file in the installer is open source**: `d3dcompiler_47.dll` is Microsoft's. WinShell, in 1.35.0 and earlier, has no clear licence.

## What was compared

The published installers of 1.35.0, 1.34.0 and 1.33.4 were downloaded, checked against GitHub's SHA-256, and unpacked, with 1.35.0's uninstaller.

| File | Same bytes in all three | Also in the uninstaller | Matches |
| --- | --- | --- | --- |
| `StdUtils.dll` 1.14 | Yes | Yes | The author's 1.14 release |
| `nsis7z.dll` 19.00 | Yes | No | The author's 19.00 download |
| `WinShell.dll` 20121005 | Yes | Yes | The author's download |
| `ffmpeg.dll` | 1.35.0 and 1.34.0 share one, 1.33.4 has another | No | Electron 45.8.2 and 45.3.4 |
| `d3dcompiler_47.dll` | Yes | No | Electron 45.8.2 and 45.3.4 |

The 61 releases before 1.33.4 lock the same Electron and electron-builder as 1.33.4, so they should hold the same files. They weren't unpacked.

## Where each one stands

| File | Source or terms | Still needed |
| --- | --- | --- |
| **StdUtils** (LGPL) | **Source found.** The author's release holds this exact DLL and its source | Put that file beside each affected download |
| **FFmpeg** (LGPL) | **Source identified.** One Chromium commit, plus Electron's patches: 9 for 45.8.2 and 4 for 45.3.4. All were downloaded and apply cleanly, and the Windows settings there leave out FFmpeg's GPL parts. The plain Chromium or FFmpeg source isn't the matching one. The DLL wasn't built again to compare | Put the commit, patches and build files beside each affected download |
| **Nsis7z** (LGPL) | **Source found.** The author's 19.00 download holds this exact DLL and the plug-in's source. It's built inside 7-Zip 19.00's own source, which is also available | Put both files beside each affected download |
| **WinShell** ("Freeware") | **No written permission found**, and replaced after 1.35.0. The author's download holds the exact DLL that 1.35.0 and earlier have, but no licence, readme or source. "Freeware" alone proves neither permission nor a breach | Decide what to do about the published installers that hold it |
| **d3dcompiler_47.dll** (Microsoft) | Lower priority. [Microsoft's guidance](https://learn.microsoft.com/en-us/windows/win32/directx-sdk--august-2009-) lets apps carry the SDK's copy | Confirm that Electron's copy is the SDK's, and which SDK terms cover it |

## Choices for the owner

Nothing here has been done to a published release.

1. **A source file beside each download.** One archive per Electron version, with StdUtils' source, Nsis7z's and 7-Zip 19.00's, FFmpeg's commit, patches and build files, the LGPL text and hashes. Attach it to 1.35.0 and to the earlier releases that stay up. LGPL 2.1 sections 4 and 6 speak of "equivalent access" from the same place; whether this meets them is a question for a lawyer.
2. **Earlier downloads.** 1.34.0 and older miss notices that 1.35.0 has. A new version doesn't repair them. Either attach notices that match each version and link them from its release notes, or take those installers down. Never replace an installer quietly: its hash is public.
3. **WinShell in published installers.** New builds don't use it: [`build/installer.nsh`](../build/installer.nsh) does its job with NSIS's own `System.dll`, and [`scripts/installer-parts.mjs`](../scripts/installer-parts.mjs) puts that in electron-builder's script before each build. 1.35.0 and earlier still hold it. Ask the author for written permission, or take those installers down.
4. **Replacing Nsis7z.** No longer needed for its source, but possible. electron-builder can make an installer that doesn't use it (`nsis.useZip` with `differentialPackage: false`). The installer would be larger, updates would download all of it, and whatever unpacks the zip needs the same check. Updates would need testing on Windows.

A new installer has no file without a licence from the NSIS side. The LGPL sources can go beside it from its first day.

## For each release

1. Unpack the installer and compare these files with `release-sources.json`.
2. Add the version there. If Electron changed, find the new Chromium version in Electron's `DEPS`, then `ffmpeg_revision` in Chromium's, and list Electron's patches again.
3. Attach the matching source with the installer, not later.
