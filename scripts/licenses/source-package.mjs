// Collects the source of the LGPL parts for one Electron version into one zip, to go beside the installers that use it.
//   node scripts/licenses/source-package.mjs 45.8.2 --files <folder> --out <folder>
// It checks every download against licenses/release-sources.json and publishes nothing. --files holds downloads made by
// hand: the NSIS wiki refuses programs, so Nsis7z_19.00.7z has to come from a browser. Needs git and 7z.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON_FILES = ['LICENSE', 'DEPS', 'build/args/all.gn', 'build/args/release.gn', 'docs/development/build-instructions-gn.md', 'docs/development/build-instructions-windows.md'];

const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at < 0 ? null : args.splice(at, 2)[1]; };
const have = option('--files'), out = path.resolve(option('--out') ?? 'dist-sources');
const [electron] = args;
const record = JSON.parse(fs.readFileSync(path.join(repo, 'licenses/release-sources.json'), 'utf8'));
const { 'StdUtils.dll': stdutils, 'nsis7z.dll': nsis7z, [`ffmpeg.dll@${electron}`]: ffmpeg } = record.components;
if (!ffmpeg) { console.error(`No source is recorded for Electron ${electron}.`); process.exit(2); }

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}.`);
  return Buffer.from(await res.arrayBuffer());
}
async function checked({ url, sha256: expected }) {
  const local = have && path.join(have, path.basename(url));
  const data = local && fs.existsSync(local) ? fs.readFileSync(local) : await download(url);
  if (sha256(data) !== expected) throw new Error(`${url} is not the file that was reviewed.`);
  return data;
}

const name = `RunFex-LGPL-sources-electron-${electron}`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-sources-'));
try {
  const root = path.join(work, name);
  const put = (file, data) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), data); };
  for (const c of [stdutils.source, nsis7z.source, nsis7z.source.also_needed]) put(`${c === stdutils.source ? 'stdutils' : 'nsis7z'}/${path.basename(c.url)}`, await checked(c));

  // FFmpeg: the commit, then Electron's patches in their order. Git's tree IDs prove both.
  const [, gitUrl, commit] = /^(.*)\/\+\/([0-9a-f]{40})$/.exec(ffmpeg.source.url);
  const git = (...a) => execFileSync('git', ['-c', 'core.autocrlf=false', '-C', path.join(work, 'ffmpeg'), ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
  fs.mkdirSync(path.join(work, 'ffmpeg'));
  git('init', '-q');
  git('fetch', '-q', '--depth', '1', gitUrl, commit);
  git('checkout', '-q', 'FETCH_HEAD');
  if (git('rev-parse', 'HEAD^{tree}') !== ffmpeg.source.git_tree) throw new Error('FFmpeg’s source is not the one that was reviewed.');
  fs.mkdirSync(path.join(root, 'ffmpeg'), { recursive: true });
  git('archive', '--format=tar.gz', `--prefix=ffmpeg-${commit}/`, '-o', path.join(root, 'ffmpeg', `ffmpeg-${commit}.tar.gz`), 'HEAD');
  const raw = `https://raw.githubusercontent.com/electron/electron/v${electron}`;
  const order = (await download(`${raw}/patches/ffmpeg/.patches`)).toString();
  if (order.trim().split(/\s+/).join() !== ffmpeg.source.patches.join()) throw new Error('Electron’s list of patches is not the one that was reviewed.');
  put('ffmpeg/patches/.patches', order);
  for (const p of ffmpeg.source.patches) {
    put(`ffmpeg/patches/${p}`, await download(`${raw}/patches/ffmpeg/${p}`));
    git('apply', '--index', path.join(root, 'ffmpeg/patches', p));
  }
  if (git('write-tree') !== ffmpeg.source.git_tree_with_patches) throw new Error('FFmpeg with Electron’s patches is not the source that was reviewed.');
  for (const f of ELECTRON_FILES) put(`ffmpeg/electron-v${electron}/${f}`, await download(`${raw}/${f}`));

  put('LGPL-2.1.txt', fs.readFileSync(path.join(repo, 'scripts/licenses/texts/lgpl-2.1.txt')));
  put('README.md', readme());
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => fs.statSync(path.join(root, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();
  put('SHA256SUMS.txt', files.map((f) => `${sha256(fs.readFileSync(path.join(root, f)))}  ${f}\n`).join(''));
  fs.mkdirSync(out, { recursive: true });
  const zip = path.join(out, `${name}.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('7z', ['a', '-tzip', '-mx=5', zip, root], { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log(`${sha256(fs.readFileSync(zip))}  ${zip}`);
} finally { fs.rmSync(work, { recursive: true, force: true }); }

function readme() {
  const versions = [...record.releases, ...record.earlier_releases.installers].filter((r) => (r.electron ?? record.earlier_releases.electron) === electron).map((r) => r.version);
  return `# Source of the LGPL parts in RunFex

This goes with these RunFex installers for Windows, which use Electron ${electron}:

${versions.join(', ')}

RunFex passes these files on unchanged, as separate DLLs. They are under the GNU Lesser General Public License, version 2.1 or later (LGPL-2.1.txt). RunFex's own code is under the MIT License: https://github.com/Ayaan-M-Khan/RunFex

| File in RunFex | SHA-256 | Its source here |
| --- | --- | --- |
| StdUtils.dll (installer and uninstaller) | \`${stdutils.sha256}\` | \`stdutils/\` |
| nsis7z.dll (installer) | \`${nsis7z.sha256}\` | \`nsis7z/\` |
| ffmpeg.dll (beside Meridian.exe) | \`${ffmpeg.sha256}\` | \`ffmpeg/\` |

## StdUtils 1.14

The source is \`${stdutils.source.inside}\` inside the zip, which is the author's own release and also holds this exact DLL. Open \`Contrib/StdUtils/StdUtils.sln\` in Visual Studio and build "Release_Unicode" for Win32.

## Nsis7z 19.00

\`${path.basename(nsis7z.source.url)}\` is the author's own download, with this exact DLL and the plug-in's source. It builds inside 7-Zip 19.00's source:

1. Unpack \`${path.basename(nsis7z.source.url)}\`.
2. Copy the \`C\` and \`CPP\` folders of \`${path.basename(nsis7z.source.also_needed.url)}\` into \`Contrib/nsis7z\`, keeping the plug-in's files where both have one.
3. Open \`CPP/7zip/Bundles/Nsis7z/Nsis7z.sln\` in Visual Studio 2017 and build "Release Unicode" for Win32.

## FFmpeg, from Electron ${electron}

\`ffmpeg-${commitOf()}.tar.gz\` is Chromium's copy of FFmpeg at the commit Electron ${electron} uses. Apply the files in \`patches/\` in the order of \`patches/.patches\`. FFmpeg's settings for Windows are in \`chromium/config/Chrome/win/x64\`.

Electron builds the DLL as part of Electron, with Chromium's build system:

1. Follow \`electron-v${electron}/docs/development/build-instructions-windows.md\` and \`build-instructions-gn.md\` to fetch Electron at tag v${electron}. \`DEPS\` names the Chromium version; fetching applies the patches.
2. \`gn gen out/Release --args="import(\\"//electron/build/args/release.gn\\")"\`
3. \`ninja -C out/Release third_party/ffmpeg\`, which gives \`out/Release/ffmpeg.dll\`

Chromium's build files, compiler and Opus (BSD licence) are fetched in step 1 and are not in this package.

## What was checked

The hashes of all three DLLs, FFmpeg's commit, and that Electron's patches apply to it. None was built again to compare its bytes: a new build differs in dates and compiler versions. These steps come from each project's own instructions.

## Using your own version

Close RunFex and replace \`ffmpeg.dll\` in its folder with one you built. StdUtils and Nsis7z are used only by the installer and uninstaller, which can be built again from RunFex's source with your DLLs.
`;
}
function commitOf() { return ffmpeg.source.url.split('/').at(-1); }
