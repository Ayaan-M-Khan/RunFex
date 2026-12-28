// Unpacks a built Windows installer and fails on a program file nobody has recorded, or one that changed.
//   node scripts/licenses/verify-installer.mjs dist/RunFex-Setup-1.36.0.exe
// Needs 7-Zip's command line (7z), which GitHub's runners have. What is expected is in licenses/release-sources.json.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROGRAM = /\.(dll|exe|sys|ocx|node)$/i;
// Supplied by Electron with the notices in LICENSES.chromium.html, and signed or renamed in each build.
const ELECTRON = new Set(['Meridian.exe', 'dxcompiler.dll', 'electron_wer.dll', 'vk_swiftshader.dll', 'vulkan-1.dll']);

/** What is wrong with these files: [{ where: 'installer' | 'uninstaller' | 'app', file, sha256 }]. */
export function checkFiles(files, record, electron) {
  const failures = [];
  const expected = new Map(Object.entries(record.other_files).map(([file, f]) => [file, f.sha256]));
  for (const c of Object.values(record.components)) if (!c.electron && !c.not_after) expected.set(c.file, c.sha256);
  const ffmpeg = Object.values(record.components).find((c) => c.file === 'ffmpeg.dll' && c.electron === electron && !c.not_after);
  if (ffmpeg) expected.set('ffmpeg.dll', ffmpeg.sha256);
  else failures.push(`Nobody has recorded the source of ffmpeg.dll for Electron ${electron}. See docs/installer-sources.md, "For each release".`);
  for (const { where, file, sha256: found } of files) {
    const name = file.split('/').at(-1);
    if (where === 'app' && ELECTRON.has(name)) continue;
    if (where === 'installer' && /^Uninstall .*\.exe$/.test(name)) continue;
    if (name === 'ffmpeg.dll' && !ffmpeg) continue;
    const old = Object.values(record.components).find((c) => c.file === name && c.not_after && (c.sha256 === found || !expected.has(name)));
    if (old) failures.push(`The ${where} holds ${file} (${old.name}), which may not be in versions after ${old.not_after}.`);
    else if (!expected.has(name)) failures.push(`The ${where} holds ${file}, and nobody has recorded its licence.`);
    else if (expected.get(name) !== found) failures.push(`${file} in the ${where} is not the file that was reviewed (SHA-256 ${found}).`);
  }
  for (const name of ['nsis7z.dll', 'StdUtils.dll', 'ffmpeg.dll']) if (!files.some((f) => f.file.split('/').at(-1) === name)) failures.push(`${name} was not found, so the installer was not read properly.`);
  return failures;
}

/** Every program file in an installer, its uninstaller and the app, with its hash. */
export function readInstaller(exe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-installer-'));
  const unpack = (from, to) => execFileSync('7z', ['x', '-y', `-o${to}`, from], { stdio: ['ignore', 'ignore', 'inherit'] });
  const programs = (where, at) => fs.readdirSync(at, { recursive: true }).map((f) => f.split(path.sep).join('/')).filter((f) => PROGRAM.test(f))
    .map((file) => ({ where, file, sha256: sha256(fs.readFileSync(path.join(at, file))) }));
  try {
    const installer = path.join(dir, 'installer'), uninstaller = path.join(dir, 'uninstaller'), app = path.join(dir, 'app');
    unpack(exe, installer);
    const files = programs('installer', installer);
    const un = files.find((f) => /(^|\/)Uninstall [^/]*\.exe$/.test(f.file));
    if (!un) throw new Error('The installer holds no uninstaller.');
    unpack(path.join(installer, un.file), uninstaller);
    unpack(path.join(installer, '$PLUGINSDIR', 'app-64.7z'), app);
    return [...files, ...programs('uninstaller', uninstaller), ...programs('app', app)];
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(repo, f), 'utf8'));
  if (!process.argv[2]) { console.error('Which installer? Give its path.'); process.exit(2); }
  const files = readInstaller(path.resolve(process.argv[2]));
  const failures = checkFiles(files, read('licenses/release-sources.json'), read('package-lock.json').packages['node_modules/electron'].version);
  for (const f of failures) console.error(`Failed: ${f}`);
  console.log(`${files.length} program files looked at in the installer, uninstaller and app. ${failures.length} failed.`);
  process.exitCode = failures.length ? 1 : 0;
}
