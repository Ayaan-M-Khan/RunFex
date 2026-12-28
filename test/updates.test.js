// Installing an update from Settings: its progress, stopping the download, one at a time, what a failure says, and what
// the app says after it restarted. The download is a local server standing in for GitHub's.
import assert from 'node:assert/strict';
import { test, after, afterEach } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-updates-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db, getRaw, notify, setRaw } = await import('../server/db.js');
const { checkForUpdate, downloadInstaller, installUpdate, noteStart, resultTold, updateView } = await import('../server/updates.js');
const { isUpdateInstalling, releaseUpdate, stopUpdate, updateProgress } = await import('../server/update-state.js');
const { startServer } = await import('../server/app.js');
const { createThread, sendMessage } = await import('../server/assistant.js');
const { APP_VERSION } = await import('../server/version.js');
const { demoState } = await import('../server/demo.js');
const { stillRunning } = await import('../electron/launch.js');

const srv = await startServer({ port: 0 });
let cookie = '';
const call = async (method, url, body, headers = { 'x-acc-request': '1' }) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};

const body = crypto.randomBytes(3000);
const asset = {
  name: 'RunFex-Setup-99.0.0.exe', tag: 'v99.0.0', via: 'web', size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'),
  url: 'https://github.com/Ayaan-M-Khan/RunFex/releases/download/v99.0.0/RunFex-Setup-99.0.0.exe',
};
const dir = path.join(tmp, 'downloads');
const prepare = () => setRaw('update_check', { latest: '99.0.0', asset });
afterEach(() => {
  releaseUpdate();
  delete globalThis.accInstallUpdate;
  for (const k of ['update_attempt', 'update_result', 'update_check']) setRaw(k, undefined);
});
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A download that sends its first part, then the rest when told to. It ends with an error when it's stopped. */
function slowDownload() {
  let rest;
  const started = new Promise((resolve) => {
    rest = { started: resolve };
  });
  const fetchImpl = async (_url, { signal }) => new Response(new ReadableStream({
    start(c) {
      signal.addEventListener('abort', () => c.error(signal.reason));
      c.enqueue(body.subarray(0, 1000));
      rest.send = () => { c.enqueue(body.subarray(1000)); c.close(); };
      rest.started();
    },
  }));
  return { started, send: () => rest.send(), download: (a, opts) => downloadInstaller(a, { ...opts, dir, fetchImpl }) };
}
const until = async (fn) => {
  for (let i = 0; i < 500 && !fn(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fn());
};

test('progress is what has really arrived, and only one update runs at a time', async () => {
  prepare();
  const phases = [];
  globalThis.accInstallUpdate = async () => phases.push(updateProgress().phase);
  assert.equal(updateView().progress, null);
  const d = slowDownload();
  const run = installUpdate({ download: d.download });
  assert.deepEqual(updateView().progress, { version: '99.0.0', phase: 'downloading', received: null, total: 3000, can_stop: true }, 'nothing has arrived yet, which isn’t the same as zero');
  await until(() => updateProgress().received === 1000);
  await assert.rejects(installUpdate({ download: async () => assert.fail('a second download') }), { status: 409, message: /already downloading/ });
  assert.equal(updateProgress().received, 1000, 'the first one goes on');
  d.send();
  assert.deepEqual(await run, { ok: true, version: '99.0.0' });
  assert.deepEqual(phases, ['handing-over']);
  assert.throws(() => stopUpdate(), { status: 409, message: /can’t be stopped now/ });
  await assert.rejects(installUpdate(), { status: 409, message: /already being installed/ });
});

test('stopping the download ends it, removes it, and lets the next one start', async () => {
  prepare();
  globalThis.accInstallUpdate = async () => assert.fail('must not install');
  assert.throws(() => stopUpdate(), { status: 409, message: /No update/ });
  const before = fs.readdirSync(dir);
  const d = slowDownload();
  const run = installUpdate({ download: d.download });
  await until(() => updateProgress().received === 1000);
  stopUpdate();
  assert.equal(updateProgress().can_stop, false);
  await assert.rejects(run, { status: 409, message: /was stopped. Nothing was installed/ });
  assert.equal(isUpdateInstalling(), false);
  assert.deepEqual(fs.readdirSync(dir), before, 'nothing of it is left');
  // Stopped in the instant it completed: still not installed.
  const late = installUpdate({ download: async (a, opts) => {
    const file = await downloadInstaller(a, { ...opts, dir, fetchImpl: async () => new Response(body), onProgress: () => {} });
    stopUpdate();
    return file;
  } });
  await assert.rejects(late, /was stopped/);
  assert.deepEqual(fs.readdirSync(dir), before);
  let installed = 0;
  globalThis.accInstallUpdate = async () => { installed++; };
  await installUpdate({ download: (a, opts) => downloadInstaller(a, { ...opts, dir, fetchImpl: async () => new Response(body) }) });
  assert.equal(installed, 1);
});

test('stopping works even when the connection has gone quiet and never ends by itself', async () => {
  const stop = new AbortController();
  let received = 0;
  const run = downloadInstaller(asset, {
    dir, signal: stop.signal, onProgress: (p) => { received = p.received ?? received; },
    fetchImpl: async () => new Response(new ReadableStream({ start: (c) => c.enqueue(body.subarray(0, 1000)) })),
  });
  await until(() => received === 1000);
  stop.abort();
  const result = await Promise.race([run.catch((err) => err.name), new Promise((r) => setTimeout(r, 5000, 'still downloading'))]);
  assert.equal(result, 'AbortError');
});

test('through the GitHub CLI: no made-up progress, and stopping it works too', async () => {
  prepare();
  setRaw('update_check', { latest: '99.0.0', asset: { ...asset, via: 'gh' } });
  globalThis.accInstallUpdate = async () => assert.fail('must not install');
  const run = installUpdate({ download: (a, opts) => downloadInstaller(a, { ...opts, dir, gh: (_args, _ms, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ code: null }))) }) });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(updateProgress().received, null);
  stopUpdate();
  await assert.rejects(run, /was stopped/);
});

test('a failure says what went wrong and what to do, without private details', async () => {
  prepare();
  globalThis.accInstallUpdate = async () => assert.fail('must not install');
  const cases = [
    [Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect 10.0.0.7'), { code: 'ECONNRESET' }) }), /connection to GitHub was lost/],
    [Object.assign(new Error('ENOSPC: C:\\Users\\me'), { code: 'ENOSPC' }), /disk is full/],
    [Object.assign(new Error('EPERM: C:\\Users\\me'), { code: 'EPERM' }), /temporary folder/],
    [new DOMException('timed out', 'TimeoutError'), /took too long/],
    [new Error('secret C:\\Users\\me'), /could not be completed/],
  ];
  for (const [err, said] of cases) {
    await assert.rejects(installUpdate({ download: async () => { throw err; } }), (e) => said.test(e.message) && !/Users|10\.0|secret/.test(e.message));
    assert.equal(isUpdateInstalling(), false);
    assert.equal(getRaw('update_attempt'), undefined, 'the next start doesn’t report an update that never started');
  }
  await assert.rejects(installUpdate({ download: (a, o) => downloadInstaller(a, { ...o, dir, fetchImpl: async () => new Response('', { status: 429 }) }) }), /limiting downloads/);
});

test('a reply in the chat is waited for, and no message starts while the app is about to close', async () => {
  prepare();
  globalThis.accInstallUpdate = async () => {};
  await assert.rejects(installUpdate({ replying: 1 }), { status: 409, message: /still answering/ });
  const t = createThread().id;
  await installUpdate({ download: async () => {
    await assert.rejects(sendMessage(t, 'Hello', () => {}), { status: 409 });
    return path.join(tmp, 'x.exe');
  } });
  assert.equal(stillRunning({}), null);
  assert.deepEqual(stillRunning({ tasks: 1 }), { message: '1 task is still running', many: false });
  assert.deepEqual(stillRunning({ replies: 1 }), { message: '1 reply in the chat is still running', many: false });
  assert.deepEqual(stillRunning({ tasks: 2, replies: 1 }), { message: '2 tasks and 1 reply in the chat are still running', many: true });
});

test('after the restart: the new version is confirmed once', async () => {
  setRaw('app_version', '1.0.0');
  setRaw('update_attempt', { from: '1.0.0', to: APP_VERSION, at: 'then' });
  assert.deepEqual(noteStart(), { ok: true, from: '1.0.0', to: APP_VERSION });
  assert.equal(updateView().result.told, false);
  assert.equal(getRaw('update_attempt'), undefined);
  resultTold();
  assert.equal(updateView().result.told, true);
  assert.equal(noteStart(), null, 'the next start says nothing new');
  assert.equal(updateView().result.told, true);
});

test('after the restart: an update that didn’t take is said, and one from before this was kept is still noticed', () => {
  setRaw('app_version', '9.9.8');
  setRaw('update_attempt', { from: '9.9.8', to: '9.9.9', at: 'then' });
  assert.deepEqual(noteStart('9.9.8'), { ok: false, from: '9.9.8', to: '9.9.9' });
  assert.equal(noteStart('9.9.8'), null);
  // The first start ever, and going back to an older version, aren't updates.
  setRaw('app_version', undefined);
  setRaw('update_result', undefined);
  assert.equal(noteStart('9.9.8'), null);
  assert.equal(noteStart('9.0.0'), null);
  assert.equal(getRaw('app_version'), '9.0.0');
  // 1.34 kept no version, but it told you about this one.
  setRaw('app_version', undefined);
  notify({ kind: 'update', severity: 'info', title: 'x', body: 'y', dedupe: 'update:9.9.9' });
  assert.deepEqual(noteStart('9.9.9'), { ok: true, from: null, to: '9.9.9' });
});

test('a check that failed is tried again within the hour, and a clock set back doesn’t stop checks', async () => {
  let asked = 0;
  const fetchImpl = async () => (asked++, new Response('{}', { status: 503 }));
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  for (const [last, again] of [[{ checked_at: ago(10), error: 'x' }, 0], [{ checked_at: ago(40), error: 'x' }, 1], [{ checked_at: ago(40) }, 0], [{ checked_at: ago(400) }, 1], [{ checked_at: ago(-400) }, 1]]) {
    setRaw('update_check', last);
    asked = 0;
    await checkForUpdate({ fetchImpl });
    assert.equal(asked, again, JSON.stringify(last));
  }
  await checkForUpdate({ force: true, fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.match(updateView().error, /Couldn’t reach GitHub/);
});

test('stopping and confirming need you to be signed in, and the page’s own header', async () => {
  for (const url of ['/api/update/stop', '/api/update/told', '/api/update/install']) {
    assert.equal((await call('POST', url)).status, 401);
    assert.equal((await call('POST', url, null, {})).status, 403);
  }
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  assert.equal((await call('POST', '/api/update/stop')).status, 409);
  setRaw('update_result', { ok: true, from: null, to: APP_VERSION, told: false });
  assert.equal((await call('POST', '/api/update/told')).status, 200);
  assert.equal((await call('GET', '/api/state')).json.update.result.told, true);
  assert.deepEqual([demoState().update.result, demoState().update.progress], [null, null], 'the demo says nothing about your own app');
});
