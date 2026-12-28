# Files in the Windows installer that need their source or their terms settled

Compared on 28 December 2026. **This isn't legal advice and doesn't say that any licence is met.** The [licence audit](licensing-audit.md) covers everything else. The hashes, patches and links are in [`licenses/release-sources.json`](../licenses/release-sources.json).

RunFex's own code is MIT. **Not every file in the installer is open source**: `d3dcompiler_47.dll` is Microsoft's. WinShell, in 1.35.0 and earlier, has no clear licence.

`Meridian.exe` is Electron's program, built from open source with a few parts that carry patent or extra terms, listed [below](#ffmpeg-without-patented-formats).

## What was compared

**All 64 published installers** (0.1.0 to 1.35.0) were downloaded, checked against GitHub's SHA-256, and unpacked with their uninstallers on 28 December 2026.

| File | Same bytes in all 64 | Also in the uninstaller | Matches |
| --- | --- | --- | --- |
| `StdUtils.dll` 1.14 | Yes | Yes | The author's 1.14 release |
| `nsis7z.dll` 19.00 | Yes | No | The author's 19.00 download |
| `WinShell.dll` 20121005 | Yes | Yes | The author's download |
| `ffmpeg.dll` | One in 1.34.0 and 1.35.0, another in the 62 before. Newer builds have a third, without H.264 and AAC | No | Electron 45.8.2 and 45.3.4 |
| `d3dcompiler_47.dll` | Yes | No | Electron 45.8.2 and 45.3.4 |

So two source packages cover every release. **Only 1.35.0 holds RunFex's own licence and a list of notices.** The other 63 have the licence files npm packages came with, Electron's and Chromium's, but no licence for RunFex, no word about the installer's parts, and some wrong names on the About page.

## Where each one stands

| File | Source or terms | Still needed |
| --- | --- | --- |
| **StdUtils** (LGPL) | **Source found.** The author's release holds this exact DLL and its source | Put the source package beside each affected download |
| **FFmpeg** (LGPL) | **Source identified.** One Chromium commit, plus Electron's patches: 9 for 45.8.2 and 4 for 45.3.4. All were downloaded and apply cleanly, and the Windows settings there leave out FFmpeg's GPL parts. The plain Chromium or FFmpeg source isn't the matching one. The package also holds the Chromium build files FFmpeg needs and Opus, which is compiled in; a Linux library was built from each package alone. The Windows DLL wasn't built again to compare | The same |
| **Nsis7z** (LGPL) | **Source found.** The author's 19.00 download holds this exact DLL and the plug-in's source. It's built inside 7-Zip 19.00's own source. As a check that nothing is missing, both were compiled with another compiler (MinGW), and the result unpacked the author's test archive | The same |
| **WinShell** ("Freeware") | **No written permission found**, and replaced after 1.35.0. The author's download holds the exact DLL that 1.35.0 and earlier have, but no licence, readme or source. "Freeware" alone proves neither permission nor a breach | Decide what to do about the published installers that hold it |
| **d3dcompiler_47.dll** (Microsoft, not open source) | **Terms found.** It is the Windows SDK's redistributable copy: see [below](#microsofts-d3dcompiler_47dll) | A lawyer's view on what those terms ask of RunFex |

## Choices for the owner

Nothing here has been done to a published release.

1. **A source package beside each download.** `node scripts/licenses/source-package.mjs 45.8.2 --files <folder>` makes one zip for 1.34.0 and 1.35.0, and `45.3.4` one for the 62 before. Each has the source, patches, build steps, LGPL text and hashes, and is checked against `release-sources.json`. The compiler, the Windows SDK, GN and Ninja are named, not included. LGPL 2.1 sections 4 and 6 speak of "equivalent access" from the same place; whether this meets them is a question for a lawyer.
2. **Earlier downloads.** 1.34.0 and older miss notices that 1.35.0 has. A new version doesn't repair them. Either attach notices that match each version and link them from its release notes, or take those installers down. Never replace an installer quietly: its hash is public.
3. **WinShell in published installers.** New builds don't use it: [`build/installer.nsh`](../build/installer.nsh) does its job with NSIS's own `System.dll`, and [`scripts/installer-parts.mjs`](../scripts/installer-parts.mjs) puts that in electron-builder's script before each build. 1.35.0 and earlier still hold it. Ask the author for written permission, or take those installers down.
4. **Replacing Nsis7z.** No longer needed for its source, but possible. electron-builder can make an installer that doesn't use it (`nsis.useZip` with `differentialPackage: false`). The installer would be larger, updates would download all of it, and whatever unpacks the zip needs the same check. Updates would need testing on Windows.

A new installer has no file without a licence from the NSIS side. The LGPL sources can go beside it from its first day.

## FFmpeg without patented formats

**Builds after 1.35.0 use the `ffmpeg.dll` that Electron publishes without H.264 and AAC** (`ffmpeg-v45.8.2-win32-x64.zip`), through electron-builder's `downloadAlternateFFmpeg`. electron-builder checks the download against Electron's hashes, and CI checks the DLL again.

| | Decoders | Containers |
| --- | --- | --- |
| Without H.264 and AAC, used now | FLAC, MP3, Vorbis, Opus, PCM | FLAC, Matroska and WebM, MP4, MP3, Ogg, WAV |
| 1.35.0 and earlier | The same, plus **H.264 and AAC** | The same, plus AAC |

The lists were read from Electron's Linux libraries of the same version, by asking the library itself. The Windows settings in FFmpeg's source name the same ones. RunFex plays no video or sound, and looks and works the same with it.

**This doesn't remove every such part.** `Meridian.exe` is Electron's program as published, built with Chromium's proprietary formats switched on:

- It holds the OpenH264 encoder (BSD licence; H.264 patents are a separate matter), and Chromium's notices also name the FDK AAC library, which has its own licence.
- It can ask Windows to decode H.264 and AAC, and still tells web pages that it knows these formats.

Only a build of Electron without them would change that. RunFex uses none of it.

## Microsoft's d3dcompiler_47.dll

- **What it is.** Its own details say "Direct3D HLSL Compiler for Redistribution", version 10.0.28000.2270, with Microsoft's signature.
- **Where it comes from.** Chromium's build [copies it](https://chromium.googlesource.com/angle/angle/+/2a315502958c6e7ec3027e57f3d9b395ffa37f2a/BUILD.gn#434) from the Windows SDK's `Redist\D3D\x64` folder. The Chromium that Electron 45.8.2 uses names SDK 10.0.28000.2270, the same version as the file.
- **Which terms.** The [Windows SDK licence](https://learn.microsoft.com/en-us/legal/windows-sdk/license), section 2a, "Distributable Code". Microsoft's [list](https://learn.microsoft.com/en-us/legal/windows-sdk/redist) names `Redist\D3D\x64\d3dcompiler_47.dll` for classic Windows apps.
- **What they ask.** Among other things: an app that adds "significant primary functionality", the file unchanged, no Microsoft trademarks in the app's name, only for Windows, and that end users "agree to terms that protect it at least as much as this agreement". They also ask the distributor to indemnify Microsoft.

RunFex passes the file on unchanged, for Windows only, and says in its notices that it is Microsoft's and not under MIT. **Not settled:** whether RunFex takes on these terms itself or relies on Electron's right to pass the file on, and whether the notice is enough for the end user clause. The licence page was read through a tool that summarises, and still names the SDK for Windows 10.

An alternative, not tried: Windows 10 and 11 have their own copy of this DLL, so the app might work without the bundled one.

## For each release

CI runs `npm run licenses:verify-installer -- <installer>` on every pull request. It unpacks the installer and uninstaller, and fails on a program file nobody recorded, one that changed, or WinShell.

1. Add the version to `release-sources.json` with its installer's hash.
2. If Electron changed, find the new Chromium version in Electron's `DEPS`, then `ffmpeg_revision` in Chromium's, and record the new `ffmpeg.dll` (from Electron's `ffmpeg-v…-win32-x64.zip`), its commit, Electron's patches and the Git trees under `ffmpeg_build`. CI fails until that is done. Then run `build-linux.sh` from the new source package.
3. Make the source package and attach it with the installer, not later.
