import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { guardNavigation } from '../electron/navigation.js';
import { startInstalledCopy } from '../electron/launch.js';

test('navigation and redirects stay on the exact server origin; popups never create windows', async () => {
  const contents = new EventEmitter();
  contents.setWindowOpenHandler = (handler) => { contents.open = handler; };
  const opened = [];
  guardNavigation(contents, 'http://127.0.0.1:4317', (url) => {
    opened.push(url);
    return Promise.reject(new Error('browser unavailable'));
  });
  for (const eventName of ['will-navigate', 'will-redirect']) {
    for (const [url, blocked] of [
      ['http://127.0.0.1:4317/#tasks', false],
      ['http://127.0.0.1:43170/', true],
      ['https://example.com/', true],
      ['file:///C:/private.txt', true],
      ['javascript:alert(1)', true],
      ['invalid', true],
    ]) {
      let prevented = false;
      contents.emit(eventName, { preventDefault: () => { prevented = true; } }, url);
      assert.equal(prevented, blocked, `${eventName}: ${url}`);
    }
  }
  assert.deepEqual(opened, ['http://127.0.0.1:43170/', 'https://example.com/'], 'redirects do not automatically launch a browser');
  for (const url of ['https://example.com/', 'file:///C:/bad.exe', 'ms-settings:privacy', 'invalid']) {
    assert.deepEqual(contents.open({ url }), { action: 'deny' });
  }
  assert.equal(opened.length, 3, 'only HTTP(S) links reach the OS');
  await new Promise(setImmediate); // rejected shell promises must be handled
});

test('installed-copy handoff waits for spawn, handles asynchronous failure, and preserves arguments', async () => {
  const child = new EventEmitter();
  let unrefs = 0;
  child.unref = () => { unrefs++; };
  const args = ['--hidden'];
  const env = { MERIDIAN_HANDED_OFF: '1' };
  const result = startInstalledCopy('C:\\installed\\Meridian.exe', args, {
    env,
    spawnImpl: (file, actualArgs, options) => {
      assert.equal(file, 'C:\\installed\\Meridian.exe');
      assert.deepEqual(actualArgs, args);
      assert.deepEqual(options, { detached: true, stdio: 'ignore', env });
      return child;
    },
  });
  let resolved = false;
  result.then(() => { resolved = true; });
  await Promise.resolve();
  assert.equal(resolved, false);
  child.emit('spawn');
  assert.equal(await result, true);
  assert.equal(unrefs, 1);
  const failed = new EventEmitter();
  const failure = startInstalledCopy('missing.exe', [], { spawnImpl: () => failed });
  failed.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' }));
  assert.equal(await failure, false, 'current copy can continue');
  assert.equal(await startInstalledCopy('blocked.exe', [], { spawnImpl: () => { throw new Error('blocked'); } }), false);
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-desktop-review-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
const { db } = await import('../server/db.js');
const { downloadInstaller, verifyInstaller } = await import('../server/updates.js');
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const asset = {
  name: 'RunFex-Setup-99.exe', tag: 'v99', via: 'web', size: 3,
  url: 'https://github.com/Ayaan-M-Khan/RunFex/releases/download/v99/RunFex-Setup-99.exe',
  sha256: crypto.createHash('sha256').update('abc').digest('hex'),
};

test('staging attempts are separate; corruption is rejected again before handoff', async () => {
  const dir = path.join(tmp, 'downloads');
  const fetchImpl = async () => new Response('abc');
  const files = await Promise.all([1, 2].map(() => downloadInstaller(asset, { dir, fetchImpl })));
  assert.notEqual(path.dirname(files[0]), path.dirname(files[1]));
  fs.writeFileSync(files[0], 'xyz');
  await assert.rejects(verifyInstaller(files[0], asset), /match the release/);
  await verifyInstaller(files[1], asset);
  const stages = fs.readdirSync(dir).sort();
  await assert.rejects(downloadInstaller(asset, { dir, fetchImpl: async () => new Response('abcd') }), /exceeds the published size/);
  assert.deepEqual(fs.readdirSync(dir).sort(), stages, 'failed attempt cleans only its own stage');
});
