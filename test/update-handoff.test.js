import assert from 'node:assert/strict';
import { test, after, afterEach } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { startInstaller } from '../electron/launch.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-handoff-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { HttpError } = await import('../server/util.js');
const { db, setRaw } = await import('../server/db.js');
const { installUpdate, downloadInstaller, verifyInstaller, handOffInstaller } = await import('../server/updates.js');
const { isUpdateInstalling, releaseUpdate } = await import('../server/update-state.js');
const { startClaudeTask } = await import('../server/runner.js');
const { startTeamTask } = await import('../server/team.js');
const { runDueAutomations } = await import('../server/automations.js');
const asset = {
  name: 'RunFex-Setup-99.0.0.exe', tag: 'v99.0.0', via: 'web',
  url: 'https://github.com/Ayaan-M-Khan/RunFex/releases/download/v99.0.0/RunFex-Setup-99.0.0.exe',
  size: 3, sha256: crypto.createHash('sha256').update('abc').digest('hex'),
};
const download = (a) => downloadInstaller(a, { dir: path.join(tmp, 'downloads'), fetchImpl: async () => new Response('abc') });
function prepare() { setRaw('update_check', { latest: '99.0.0', asset }); }
afterEach(() => { releaseUpdate(); delete globalThis.accInstallUpdate; });
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('download and spawn windows block task starts; blocked Setup releases the gate for retry', async () => {
  prepare();
  let starts = 0;
  globalThis.accInstallUpdate = async (file, metadata) => {
    await verifyInstaller(file, metadata);
    await handOffInstaller({ busyCount: () => 0, launch: () => startInstaller(file, {
      settleMs: 5,
      spawnImpl: () => {
        starts++;
        assert.equal(isUpdateInstalling(), true);
        assert.throws(() => startClaudeTask({}), { status: 409 });
        assert.throws(() => startTeamTask({}), { status: 409 });
        const child = new EventEmitter();
        child.pid = 123;
        child.unref = () => {};
        setImmediate(() => starts === 1
          ? child.emit('error', Object.assign(new Error('private path'), { code: 'EPERM' }))
          : child.emit('spawn'));
        return child;
      },
    }) });
  };
  const guardedDownload = async (a) => {
    assert.equal(isUpdateInstalling(), true);
    assert.throws(() => startClaudeTask({}), { status: 409 });
    return download(a);
  };
  await assert.rejects(installUpdate({ download: guardedDownload }), (e) => e.status === 422 && /Windows may have blocked/.test(e.message) && !e.message.includes('private path'));
  assert.equal(isUpdateInstalling(), false);
  assert.throws(() => startTeamTask({}), { status: 400 }, 'normal validation resumes after failure');
  assert.deepEqual(await installUpdate({ download: guardedDownload }), { ok: true, version: '99.0.0' });
  assert.equal(starts, 2);
  assert.equal(isUpdateInstalling(), true, 'gate remains closed until the successful app exit');
});

test('activity appearing during preparation prevents spawn and releases the gate', async () => {
  prepare();
  let busy = 0;
  let spawned = false;
  globalThis.accInstallUpdate = async (file, metadata) => {
    await verifyInstaller(file, metadata);
    busy = 1;
    await handOffInstaller({ busyCount: () => busy, launch: async () => { spawned = true; } });
  };
  await assert.rejects(installUpdate({ download }), { status: 409 });
  assert.equal(spawned, false);
  assert.equal(isUpdateInstalling(), false);
});

test('integrity failures are actionable; unexpected network details stay private', async () => {
  prepare();
  globalThis.accInstallUpdate = async () => assert.fail('must not launch');
  await assert.rejects(installUpdate({ download: (a) => downloadInstaller(a, {
    dir: path.join(tmp, 'corrupt'), fetchImpl: async () => new Response('xyz'),
  }) }), (e) => e.status === 422 && /match the release/.test(e.message));
  assert.equal(isUpdateInstalling(), false);
  await assert.rejects(installUpdate({ download: async () => { throw new Error('secret network credential'); } }),
    (e) => e.status === 502 && !e.message.includes('secret'));
  assert.equal(isUpdateInstalling(), false);
  await assert.rejects(installUpdate({ download: async () => { throw new HttpError(422, 'private backend detail'); } }),
    (e) => e.status === 502 && !e.message.includes('private backend'));
});

test('scheduler leaves a due one-time automation unchanged during download', async () => {
  prepare();
  db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, next_run_at, created_at)
    VALUES('pending', 'work', 'task', ?, 1, ?, ?)`).run(JSON.stringify({ every: 'once', date: '2099-01-01', at: '09:00' }), '2026-12-01T00:00:00Z', '2026-12-01');
  const before = db.prepare('SELECT * FROM automations').all();
  globalThis.accInstallUpdate = async () => {};
  await installUpdate({ download: async () => {
    runDueAutomations();
    assert.deepEqual(db.prepare('SELECT * FROM automations').all(), before);
    throw new Error('stop before launch');
  } }).catch((e) => assert.equal(e.status, 502));
});
