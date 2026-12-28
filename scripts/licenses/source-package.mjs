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
const ELECTRON_FILES = ['LICENSE', 'DEPS', 'build/args/all.gn', 'build/args/release.gn', 'build/args/ffmpeg.gn', 'docs/development/build-instructions-gn.md', 'docs/development/build-instructions-windows.md'];

const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at < 0 ? null : args.splice(at, 2)[1]; };
const have = option('--files'), out = path.resolve(option('--out') ?? 'dist-sources');
const [electron] = args;
const record = JSON.parse(fs.readFileSync(path.join(repo, 'licenses/release-sources.json'), 'utf8'));
const { 'StdUtils.dll': stdutils, 'nsis7z.dll': nsis7z } = record.components;
// One Electron version can have two builds of FFmpeg, with and without H.264 and AAC. Their source is the same.
const ffmpegs = Object.values(record.components).filter((c) => c.file === 'ffmpeg.dll' && c.electron === electron);
const [ffmpeg] = ffmpegs;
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
  await chromiumBuild(work, put);
  put('ffmpeg/build-linux.sh', fs.readFileSync(path.join(repo, 'scripts/licenses/ffmpeg-build/build-linux.sh')));
  fs.chmodSync(path.join(root, 'ffmpeg/build-linux.sh'), 0o755);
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

/** The part of Chromium that FFmpeg's build reads, in one archive, and Electron's changes to it. */
async function chromiumBuild(work, put) {
  const at = path.join(work, 'chromium');
  const src = path.join(at, `chromium-build-${ffmpeg.source.chromium}`);
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'core.autocrlf=false', '-C', cwd, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
  const google = 'https://chromium.googlesource.com/chromium/src';
  const { chromium, chromium_files: files, others } = record.ffmpeg_build;
  const folder = async (to, url, tree) => {
    const dir = path.join(src, to), tar = path.join(work, 'folder.tar.gz');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tar, await download(url));
    execFileSync('tar', ['xzf', tar, '-C', dir]);
    git(dir, 'init', '-q');
    git(dir, 'add', '-Af', '.');
    if (git(dir, 'write-tree') !== tree) throw new Error(`${url} is not the source that was reviewed.`);
    fs.rmSync(path.join(dir, '.git'), { recursive: true });
  };
  for (const [dir, tree] of Object.entries(chromium)) await folder(dir, `${google}/+archive/refs/tags/${ffmpeg.source.chromium}/${dir}.tar.gz`, tree);
  for (const o of others) await folder(o.path, `${o.url}/+archive/${o.commit}${o.inside ? `/${o.inside}` : ''}.tar.gz`, o.tree);
  const file = async (name) => Buffer.from((await download(`${google}/+/refs/tags/${ffmpeg.source.chromium}/${name}?format=TEXT`)).toString(), 'base64');
  for (const [name, blob] of Object.entries({ ...files, DEPS: null })) {
    const to = path.join(src, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, await file(name));
    if (blob && git(at, 'hash-object', '--no-filters', to) !== blob) throw new Error(`Chromium’s ${name} is not the file that was reviewed.`);
  }
  // DEPS differs between versions; the commits it names are what counts.
  const deps = fs.readFileSync(path.join(src, 'DEPS'), 'utf8');
  for (const commit of [commitOf(), ...others.map((o) => o.commit)]) if (!deps.includes(commit)) throw new Error(`Chromium ${ffmpeg.source.chromium} does not use ${commit}.`);
  const tar = path.join(work, 'chromium-build.tar.gz');
  execFileSync('tar', ['czf', tar, '-C', at, path.basename(src)]);
  put(`ffmpeg/chromium-build-${ffmpeg.source.chromium}.tar.gz`, fs.readFileSync(tar));

  // Electron changes all of Chromium. These are the changes that reach the files above.
  const raw = `https://raw.githubusercontent.com/electron/electron/v${electron}/patches/chromium`;
  const names = (await download(`${raw}/.patches`)).toString().trim().split(/\s+/);
  const inside = (f) => Object.keys(chromium).some((d) => f.startsWith(`${d}/`)) || others.some((o) => f.startsWith(`${o.path}/`)) || f in files;
  const kept = [];
  for (let i = 0; i < names.length; i += 20) {
    const texts = await Promise.all(names.slice(i, i + 20).map((n) => download(`${raw}/${n}`)));
    texts.forEach((text, j) => {
      if (![...text.toString().matchAll(/^diff --git a\/(\S+)/gm)].some(([, f]) => inside(f))) return;
      kept.push(names[i + j]);
      put(`ffmpeg/chromium-patches/${names[i + j]}`, text);
    });
  }
  put('ffmpeg/chromium-patches/.patches', `${kept.join('\n')}\n`);
}

function readme() {
  const versions = [...record.releases, ...record.earlier_releases.installers].filter((r) => (r.electron ?? record.earlier_releases.electron) === electron).map((r) => r.version);
  // The release being made has no entry yet: its installer's hash is only known once it is built.
  const next = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
  if (!record.releases.some((r) => r.version === next) && record.components[`ffmpeg.dll@${electron}+no-h264-aac`]) versions.unshift(next);
  return `# Source of the LGPL parts in RunFex

This goes with these RunFex installers for Windows, which use Electron ${electron}:

${versions.join(', ')}

RunFex passes these files on unchanged, as separate DLLs. They are under the GNU Lesser General Public License, version 2.1 or later (LGPL-2.1.txt). RunFex's own code is under the MIT License, in every version: https://github.com/Ayaan-M-Khan/RunFex/blob/main/docs/historical-licensing.md

| File in RunFex | SHA-256 | Its source here |
| --- | --- | --- |
| StdUtils.dll (installer and uninstaller) | \`${stdutils.sha256}\` | \`stdutils/\` |
| nsis7z.dll (installer) | \`${nsis7z.sha256}\` | \`nsis7z/\` |
${ffmpegs.map((f) => `| ffmpeg.dll (beside Meridian.exe), ${f.not_after ? `up to ${f.not_after}` : `after ${ffmpegs.find((o) => o.not_after).not_after}, without H.264 and AAC`} | \`${f.sha256}\` | \`ffmpeg/\` |`).join('\n')}

## StdUtils 1.14

The source is \`${stdutils.source.inside}\` inside the zip, which is the author's own release and also holds this exact DLL. Open \`Contrib/StdUtils/StdUtils.sln\` in Visual Studio and build "Release_Unicode" for Win32.

## Nsis7z 19.00

\`${path.basename(nsis7z.source.url)}\` is the author's own download, with this exact DLL and the plug-in's source. It builds inside 7-Zip 19.00's source:

1. Unpack \`${path.basename(nsis7z.source.url)}\`.
2. Copy the \`C\` and \`CPP\` folders of \`${path.basename(nsis7z.source.also_needed.url)}\` into \`Contrib/nsis7z\`, keeping the plug-in's files where both have one.
3. Open \`CPP/7zip/Bundles/Nsis7z/Nsis7z.sln\` in Visual Studio 2017 and build "Release Unicode" for Win32.

## FFmpeg, from Electron ${electron}

- \`ffmpeg-${commitOf()}.tar.gz\` is Chromium's copy of FFmpeg at the commit Electron ${electron} uses.
- \`patches/\` holds Electron's changes to it. Apply them in the order of \`patches/.patches\`.
- \`chromium-build-${ffmpeg.source.chromium}.tar.gz\` holds what FFmpeg's build reads from Chromium ${ffmpeg.source.chromium}: its build scripts, the Opus decoder that is compiled into the DLL (BSD licence), the NASM assembler (BSD licence) and small LLVM runtime functions (Apache-2.0 with LLVM exceptions). \`DEPS\` in it names the commits.
- \`chromium-patches/\` holds Electron's changes that touch those files. Some also change parts of Chromium that aren't here; \`git apply --include\` picks the rest.
- \`electron-v${electron}/\` holds Electron's build settings and instructions.

FFmpeg's settings for Windows are in \`chromium/config/Chrome/win/x64\` for the DLL with H.264 and AAC, and in \`chromium/config/Chromium/win/x64\` for the one without.

**To make the Windows DLL as Electron does:**

1. Follow \`electron-v${electron}/docs/development/build-instructions-windows.md\` and \`build-instructions-gn.md\` to fetch Electron at tag v${electron}. That needs Visual Studio and the Windows SDK, and also fetches Chromium's compiler.
2. \`gn gen out/Release --args="import(\\"//electron/build/args/release.gn\\")"\`, or \`ffmpeg.gn\` in place of \`release.gn\` for the DLL without H.264 and AAC
3. \`ninja -C out/Release third_party/ffmpeg\`, which gives \`out/Release/ffmpeg.dll\`

**To build it from this package alone,** run \`build-linux.sh\`. It makes a Linux library from the same source with an ordinary Clang.

The compiler, Visual Studio, the Windows SDK, Python, GN and Ninja are not in this package.

## What was checked

- The hashes of the DLLs, FFmpeg's commit, that Electron's patches apply to it, and the Git tree of each Chromium folder.
- \`build-linux.sh\` was run with Clang 18, with this package's files only. Its library has the same decoders and demuxers as the one Electron publishes for Linux.
- The Windows DLLs were not built again. A new build would differ in dates and compiler versions, so its bytes would not show much.
- Nsis7z was compiled with another compiler (MinGW), and the result unpacked its author's test archive. StdUtils was not compiled.

## Using your own version

Close RunFex and replace \`ffmpeg.dll\` in its folder with one you built. StdUtils and Nsis7z are used only by the installer and uninstaller, which can be built again from RunFex's source with your DLLs.
`;
}
function commitOf() { return ffmpeg.source.url.split('/').at(-1); }
