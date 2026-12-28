// Cloud sync when things go wrong: failures around quitting, restarts, turning it off or setting it up again while a
// copy is going up, several computers on one runner, copies near the size limit, and restoring while work runs.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-cloudrel-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getRaw, setRaw } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { encrypt } = await import('../server/crypto.js');
const cs = await import('../server/cloud-sync.js');

const KEY = `mcr_${'d'.repeat(43)}`;
const PASS = 'one passphrase for the tests';
const MIN = 60_000;
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let store = [];
let puts = 0;
let failNext = 0; // how many requests answer 503
let delay = 0; // how long a PUT takes to be answered
const srv = http.createServer(async (req, res) => {
  const send = (status, body) => {
    if (res.destroyed) return;
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  let raw = '';
  try {
    for await (const chunk of req) raw += chunk;
  } catch {
    return; // the app gave the request up
  }
  if (failNext > 0 && req.url.startsWith('/api/meridian/backups')) {
    failNext -= 1;
    return send(503, { error: 'Unavailable.' });
  }
  if (!req.url.startsWith('/api/meridian/backups')) return send(404, {});
  const id = req.url.split('/')[4];
  if (req.method === 'PUT') {
    puts += 1;
    const b = JSON.parse(raw);
    if (delay) await sleep(delay);
    if (res.destroyed) return;
    const meta = { id: crypto.randomBytes(8).toString('hex'), device: b.device, app_version: b.app_version, created_at: b.created_at, uploaded_at: iso(Date.now() + puts), size: Buffer.from(b.data, 'base64').length, sha256: b.sha256 };
    store.unshift({ ...meta, data: b.data });
    store.splice(5);
    return send(201, meta);
  }
  if (req.method === 'GET' && !id) return send(200, { backups: store.map(({ data, ...m }) => m) });
  if (req.method === 'GET') {
    const b = store.find((x) => x.id === id);
    return b ? send(200, b) : send(404, {});
  }
  if (req.method === 'DELETE') {
    const n = store.length;
    store = [];
    return send(200, { deleted: n });
  }
  send(404, {});
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const rowId = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', 'Cloud Runner', 'ok', ?)").run(iso()).lastInsertRowid);
db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed ${KEY}`, rowId), rowId);
after(() => {
  srv.close();
  srv.closeAllConnections();
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* in the temp folder either way */
  }
});

let n = 0;
const change = () => db.prepare("INSERT INTO notifications(kind, severity, title, body, created_at) VALUES('update', 'info', ?, 'b', ?)").run(`Change ${++n}`, iso());
/** Cloud sync as a fresh start of the app has it: the same data, nothing kept in memory. */
const restarted = () => import(`../server/cloud-sync.js?start=${++n}`);

beforeEach(async () => {
  failNext = 0;
  delay = 0;
  cs.disableCloudSync();
  await sleep(5); // each time it's set up has its own start time
  await cs.enableCloudSync({ passphrase: PASS, device: 'Desk PC', newPassphrase: true });
  assert.equal(cs.cloudSyncView().last_error, null);
});

test('quitting after the upload in progress fails still tries to send what you changed', async () => {
  change();
  delay = 0;
  failNext = 1;
  const first = cs.backUpNow().catch((err) => err);
  change();
  const before = puts;
  assert.equal(await cs.backUpBeforeExit({ ms: 3000 }), 'uploaded');
  await first;
  assert.equal(puts, before + 1);
  assert.equal(cs.hasChanges(), false);
});

test('the wait for an upload in progress and the last copy share one deadline', async () => {
  delay = 250;
  change();
  const first = cs.backUpNow();
  change();
  const t0 = Date.now();
  assert.equal(await cs.backUpBeforeExit({ ms: 400 }), 'timeout');
  assert.ok(Date.now() - t0 < 700, `took ${Date.now() - t0} ms`);
  await first;
  await cs.backUpNow().catch(() => {});
});

test('a change that didn’t get up before quitting goes up within minutes of the next start, not an hour later', async () => {
  delay = 300;
  change();
  assert.equal(await cs.backUpBeforeExit({ ms: 40 }), 'timeout');
  await cs.backUpNow().catch(() => {}); // let the stand-in finish, then put things back as the closed app left them
  setRaw('cloud_sync', { ...getRaw('cloud_sync'), last_hash: 'older', last_attempt_at: iso(Date.now() - 6 * MIN), pending_since: iso(Date.now() - 6 * MIN) });
  delay = 0;
  const next = await restarted();
  assert.equal(next.cloudSyncView().pending, true, 'the card still says it’s waiting');
  const before = puts;
  assert.equal((await next.maybeCloudSync())?.uploaded, true);
  assert.equal(puts, before + 1);
  assert.equal(next.cloudSyncView().pending, false);
});

test('quitting with a change unsent, or changing something, is remembered across a restart', async () => {
  failNext = 9;
  change();
  assert.equal(await cs.backUpBeforeExit({ ms: 2000 }), 'failed');
  assert.ok(getRaw('cloud_sync').pending_since);
  const next = await restarted();
  assert.equal(next.cloudSyncView().pending, true);
  assert.equal(next.cloudSyncView().retrying, true);
  assert.equal(next.maybeCloudSync(), null, 'the wait after a failure carries over');
  failNext = 0;
  assert.equal((await next.maybeCloudSync(Date.now() + 5 * MIN)).uploaded, true, 'then it’s tried again');
  cs.noteChange();
  assert.ok(getRaw('cloud_sync').pending_since, 'an edit is remembered even if the app is ended before it quits');
});

test('a failed upload leaves the change waiting instead of forgetting it', async () => {
  change();
  cs.noteChange();
  failNext = 1;
  await assert.rejects(cs.backUpNow());
  assert.equal(cs.cloudSyncView().pending, true);
  await cs.backUpNow();
  assert.equal(cs.cloudSyncView().pending, false);
});

test('setting it up again while a copy is going up sends a copy with the new passphrase', async () => {
  delay = 200;
  change();
  const old = cs.backUpNow().catch(() => null);
  await sleep(30);
  cs.disableCloudSync();
  await sleep(5);
  const v = await cs.enableCloudSync({ passphrase: 'another passphrase here', device: 'Desk PC', newPassphrase: true });
  await old;
  assert.ok(v.last_upload_at, 'the first copy went up');
  const copy = Buffer.from(store[0].data, 'base64');
  const { salt, kdf } = cs.readHeader(copy);
  const key = await cs.deriveKey('another passphrase here', salt, kdf);
  assert.doesNotThrow(() => cs.unseal(copy, key), 'and the new passphrase opens it');
});

test('turning it off stops the copy that’s going up', async () => {
  delay = 200;
  change();
  const had = store.length;
  const p = cs.backUpNow().then(() => 'sent', () => 'stopped');
  await sleep(50);
  cs.disableCloudSync();
  assert.equal(await p, 'stopped');
  await sleep(250);
  assert.equal(store.length, had);
  assert.equal(cs.cloudSyncView().last_error, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE message LIKE '%couldn’t back up: %stopped%'").get().n, 0);
});

test('quitting while it was set up again sends a copy with the new setup', async () => {
  delay = 150;
  change();
  cs.backUpNow().catch(() => null);
  const exit = cs.backUpBeforeExit({ ms: 3000 });
  await sleep(20);
  const on = cs.enableCloudSync({ passphrase: 'another passphrase here', device: 'Desk PC', newPassphrase: true });
  assert.notEqual(await exit, 'off');
  await on;
  assert.equal(cs.hasChanges(), false);
});

test('Back up now during an upload sends what you changed since that upload started', async () => {
  delay = 100;
  change();
  const first = cs.backUpNow();
  change();
  const before = puts;
  const [a, b] = await Promise.all([cs.backUpNow({ force: true }), cs.backUpNow({ force: true })]);
  await first;
  assert.equal(a.uploaded && b.uploaded, true);
  assert.ok(puts <= before + 2, 'both presses share one more copy');
  assert.equal(cs.hasChanges(), false);
});

test('deleting the cloud copies waits for one going up, so none is left and the next copy still goes up', async () => {
  delay = 120;
  change();
  const p = cs.backUpNow();
  await sleep(20);
  await cs.deleteCloudBackups();
  await p;
  assert.equal(store.length, 0);
  assert.equal(cs.hasChanges(), true, 'the cloud has nothing, so everything here is new to it');
});

test('a copy pushed out by another computer’s is replaced within a day, even if nothing changed here', async () => {
  assert.equal((await cs.backUpNow()).uploaded, false);
  store = [{ id: 'aaaa', device: 'Laptop', uploaded_at: iso(), size: 1, data: '' }];
  assert.equal((await cs.backUpNow()).uploaded, false, 'not asked on every check');
  setRaw('cloud_sync', { ...getRaw('cloud_sync'), checked_at: iso(Date.now() - 25 * 60 * MIN) });
  assert.equal((await cs.backUpNow()).uploaded, true);
  assert.equal(store.some((b) => b.device === 'Desk PC'), true);
});

test('a computer clock set back doesn’t stop backups', async () => {
  setRaw('cloud_sync', { ...getRaw('cloud_sync'), last_attempt_at: iso(Date.now() + 300 * 24 * 60 * MIN) });
  change();
  const next = await restarted();
  assert.equal((await next.maybeCloudSync())?.uploaded, true);
});

test('the view says how it stands, what’s pending and what to do', async () => {
  let s = cs.cloudSyncView().status;
  assert.equal(s.state, 'ok');
  assert.equal(s.action, null);
  assert.ok(s.last_success_at && s.last_attempt_at);
  change(); // not a change you made through the app: still something the cloud doesn't have
  s = cs.cloudSyncView().status;
  assert.equal(s.changes, true);
  assert.equal(s.state, 'pending');
  failNext = 1;
  await assert.rejects(cs.backUpNow());
  s = cs.cloudSyncView().status;
  assert.equal(s.state, 'retrying');
  assert.equal(s.failed, true);
  assert.ok(s.next_at);
  assert.equal(s.action, null, 'nothing to do: it tries again by itself');
  const old = db.prepare('SELECT secret_enc FROM integrations WHERE id = ?').get(rowId).secret_enc;
  db.prepare('UPDATE integrations SET secret_enc = NULL WHERE id = ?').run(rowId);
  await assert.rejects(cs.backUpNow());
  s = cs.cloudSyncView().status;
  assert.equal(s.state, 'needs_you');
  assert.match(s.action, /Cloud Runner/);
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(old, rowId);
  await cs.backUpNow();
  assert.ok(cs.cloudSyncView().status.size > 0);
  assert.equal(cs.cloudSyncView().status.max_size, 16 * 1024 * 1024);
});

test('a copy over the limit is refused here with what to do, without sending it', async () => {
  const noise = crypto.randomBytes(17 * 1024 * 1024).toString('base64');
  const id = Number(db.prepare("INSERT INTO assistant_threads(title, messages, created_at, updated_at) VALUES('big', ?, ?, ?)").run(JSON.stringify([{ role: 'user', content: noise }]), iso(), iso()).lastInsertRowid);
  const before = puts;
  await assert.rejects(cs.backUpNow(), /too large/);
  assert.equal(puts, before);
  const s = cs.cloudSyncView().status;
  assert.equal(s.state, 'needs_you');
  assert.match(s.action, /finished work|local backup/i);
  db.prepare('DELETE FROM assistant_threads WHERE id = ?').run(id);
  await cs.backUpNow();
  assert.equal(cs.cloudSyncView().status.state, 'ok');
});

test('over HTTP: restoring is refused while work runs, since a running task could write into a restored one', async (t) => {
  const { startServer } = await import('../server/app.js');
  const { setClaudeClientForTests } = await import('../server/claude.js');
  const { startClaudeTask, cancelClaudeTask } = await import('../server/runner.js');
  const app = await startServer({ port: 0 });
  t.after(() => app.close());
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${p}`, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const password = 'a long test password';
  assert.equal((await call('POST', '/api/auth/setup', { username: 'tester', password, setupCode: app.setupCode })).status, 200);
  const backup = (await call('POST', '/api/backup', { password })).body;
  // A scripted Claude that doesn't answer until it's stopped.
  setClaudeClientForTests({ messages: { stream: (_, { signal }) => ({ on() { return this; }, finalMessage: () => new Promise((_ok, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('Aborted'), { name: 'AbortError' })))) }) } });
  const task = startClaudeTask({ name: 'Held', instructions: 'Wait', engine: 'claude-api' });
  const busy = await call('POST', '/api/restore', { password, backup });
  assert.equal(busy.status, 409);
  assert.match(busy.body.error, /running/);
  const copy = (await call('GET', '/api/cloud-sync/backups')).body.backups[0];
  assert.equal((await call('POST', '/api/cloud-sync/restore', { password, id: copy.id, passphrase: PASS })).status, 409);
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(task.id).status, 'running', 'nothing was replaced');
  cancelClaudeTask(task.id);
  while (db.prepare('SELECT status FROM tasks WHERE id = ?').get(task.id).status === 'running') await sleep(10);
  assert.equal((await call('POST', '/api/restore', { password, backup })).status, 200, 'nothing running: goes ahead');
});
