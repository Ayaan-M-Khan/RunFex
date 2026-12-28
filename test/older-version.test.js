// The Windows checks build the versions they upgrade from, and hand no installer to the public (docs/build-artifacts.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OLDER, buildOlder } from '../scripts/older-version.mjs';
import { templatesDir } from '../scripts/installer-parts.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const flow = read('.github/workflows/windows.yml');
const script = read('scripts/verify-windows-install.ps1');

test('an older version is built only from its own commit, without WinShell and without publishing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-older-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const nsis = path.join(dir, 'src/node_modules/app-builder-lib/templates/nsis');
  fs.cpSync(templatesDir(), nsis, { recursive: true });
  fs.appendFileSync(path.join(nsis, 'installer.nsi'), '\nWinShell::SetLnkAUMI "$a" "b"\n');
  for (const d of ['build', 'dist']) fs.mkdirSync(path.join(dir, 'src', d));
  const { commit, installer } = OLDER['1.33.0'];
  let head = 'another';
  const calls = [];
  const run = (cmd, args) => {
    if (cmd === 'git') return `${head}\n`;
    calls.push(args);
    fs.writeFileSync(path.join(dir, 'src/dist', installer), 'installer');
  };
  assert.throws(() => buildOlder('1.33.0', path.join(dir, 'src'), path.join(dir, 'out'), run), /not at the commit/);
  assert.throws(() => buildOlder('1.2.0', path.join(dir, 'src'), path.join(dir, 'out'), run), /No older version/);
  assert.deepEqual(calls, []);
  head = commit;
  buildOlder('1.33.0', path.join(dir, 'src'), path.join(dir, 'out'), run);
  assert.deepEqual(calls[0].slice(1), ['--win', '--x64', '--publish', 'never']);
  assert.equal(fs.readFileSync(path.join(dir, 'out', installer), 'utf8'), 'installer');
  assert.equal(fs.readFileSync(path.join(dir, 'src/build/installer.nsh'), 'utf8').replaceAll('\r\n', '\n'), read('build/installer.nsh'));
  const nsi = fs.readdirSync(nsis, { recursive: true }).filter((f) => /\.ns[hi]$/.test(f)).map((f) => fs.readFileSync(path.join(nsis, f), 'utf8')).join('\n');
  assert.doesNotMatch(nsi, /WinShell::/);
});

test('the upgrade checks use the recorded versions, and download no published installer by its number', () => {
  const built = /version: \[([^\]]+)\]/.exec(flow)[1].replace(/[' ]/g, '').split(',');
  assert.deepEqual(built.sort(), Object.keys(OLDER).sort());
  for (const [, from] of flow.matchAll(/from: '([^']+)'/g)) assert.ok(OLDER[from], from);
  for (const v of Object.keys(OLDER)) assert.ok(script.includes(`$sourceVersion = '${v}'`), v);
  assert.ok(!/releases\/download/.test(script + flow), 'a published installer is downloaded by its address');
});

test('no workflow uploads an installer, and each action is pinned to a commit', () => {
  for (const f of fs.readdirSync(new URL('../.github/workflows/', import.meta.url))) {
    const text = read(`.github/workflows/${f}`);
    for (const [step] of text.matchAll(/uses: actions\/upload-artifact@[\s\S]*?(?=\n {6}(?:- |#)|\n {2}\S|$)/g)) assert.doesNotMatch(step, /\.exe|\.blockmap|dist\/|older-/, f);
    for (const [, action] of text.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/, `${f}: ${action}`);
  }
  assert.match(flow, /draft-release:\n {4}if: github\.event_name == 'workflow_dispatch' && inputs\.draft_release && github\.ref == 'refs\/heads\/main'/);
  assert.match(flow, /gh release create \$tag --draft /);
  assert.equal(flow.match(/contents: write/g).length, 1);
});
