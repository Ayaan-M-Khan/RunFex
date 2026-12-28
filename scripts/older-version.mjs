/**
 * Builds an older version's Windows installer from its tag, for the upgrade checks in .github/workflows/windows.yml.
 * They used to download the published installers, which hold the WinShell plug-in (docs/installer-sources.md) and may be
 * withdrawn one day. This one has the same program, builder and installer script, with RunFex's macros in place of
 * WinShell. It stays on GitHub's runners and is never published.
 *
 *   node scripts/older-version.mjs <version> <a checkout of its tag, after npm ci> <output folder>
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replaceWinShell } from './installer-parts.mjs';

/** The versions the checks upgrade from: the last Meridian, and the newest published RunFex. Tags can move, commits can't. */
export const OLDER = {
  '1.33.0': { commit: 'c71ea0e6609cd1cd814aa0eb980f74434626dfce', installer: 'Meridian-Setup-1.33.0.exe' },
  '1.35.0': { commit: '6d578a27631856e6ba3f322dbf2081d0368bc466', installer: 'RunFex-Setup-1.35.0.exe' },
};

export function buildOlder(version, source, out, run = execFileSync) {
  const older = OLDER[version];
  if (!older) throw new Error(`No older version ${version} is recorded in scripts/older-version.mjs.`);
  const src = path.resolve(source);
  const head = String(run('git', ['rev-parse', 'HEAD'], { cwd: src })).trim();
  if (head !== older.commit) throw new Error(`${source} is at ${head}, not at the commit of ${version} (${older.commit}).`);
  const changed = replaceWinShell(path.join(src, 'node_modules', 'app-builder-lib', 'templates', 'nsis'));
  fs.copyFileSync(fileURLToPath(new URL('../build/installer.nsh', import.meta.url)), path.join(src, 'build', 'installer.nsh'));
  run(process.execPath, [path.join(src, 'node_modules', 'electron-builder', 'cli.js'), '--win', '--x64', '--publish', 'never'], { cwd: src, stdio: 'inherit' });
  fs.mkdirSync(out, { recursive: true });
  const to = path.join(out, older.installer);
  fs.copyFileSync(path.join(src, 'dist', older.installer), to);
  return { to, changed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, source, out] = process.argv.slice(2);
  if (!out) { console.error('Usage: node scripts/older-version.mjs <version> <source folder> <output folder>'); process.exit(2); }
  const { to, changed } = buildOlder(version, source, out);
  console.log(`Built ${to}. WinShell calls replaced in ${changed.join(', ') || 'no file'}.`);
}
