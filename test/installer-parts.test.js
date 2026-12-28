import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { replaceWinShell, templatesDir, withoutWinShell } from '../scripts/installer-parts.mjs';

const root = new URL('../', import.meta.url);

test('every WinShell call in electron-builder’s installer script becomes one of RunFex’s macros', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-nsis-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(templatesDir(), dir, { recursive: true });
  replaceWinShell(dir);
  const all = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.ns[hi]$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.doesNotMatch(all, /WinShell/i);
  const macros = fs.readFileSync(new URL('build/installer.nsh', root), 'utf8');
  for (const [name, args] of [['shortcutSetAppId', 2], ['shortcutUnpin', 1], ['appIdForget', 1]]) {
    const calls = all.match(new RegExp(`!insertmacro ${name}\\b.*`, 'g'));
    assert.ok(calls, `${name} is used`);
    for (const c of calls) assert.equal(c.match(/"[^"]*"/g).length, args, c);
    assert.equal(macros.match(new RegExp(`^!macro ${name}((?: \\w+)*)$`, 'm'))[1].trim().split(' ').length, args);
  }
  assert.deepEqual(replaceWinShell(dir), [], 'a second build changes nothing');
});

test('a WinShell call RunFex doesn’t know stops the build', () => {
  assert.equal(withoutWinShell('  WinShell::UninstShortcut "$a"\r\n'), '  !insertmacro shortcutUnpin "$a"\r\n');
  assert.throws(() => withoutWinShell('WinShell::SomethingNew "$a"', 'new.nsh'), /new\.nsh calls WinShell/);
});

test('electron-builder runs the replacement before each build, and the app ID is unchanged', () => {
  const { build } = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(build.beforePack, './scripts/installer-parts.mjs');
  assert.equal(build.appId, 'com.aicommandcenter.desktop');
  assert.equal(build.nsis.include, undefined, 'build/installer.nsh is found by its name');
});
