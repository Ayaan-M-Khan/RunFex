// What RunFex keeps to itself: the address of a linked Google account, and the folders of work counted for limits. Neither
// may reach an AI, a backup file or a cloud copy. Google and the Cloud Runner are stand-ins and every name is made up.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { ALEX, TEST_CLIENT, fakeGoogle } from './fixtures/fake-google.mjs';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-private-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
for (const k of ['ACC_PUBLIC_URL', 'ACC_GOOGLE_CLIENT_ID', 'ACC_GOOGLE_CLIENT_SECRET', 'ACC_GOOGLE_SIGNIN']) delete process.env[k];

const { db, notify, setRaw } = await import('../server/db.js');
const { encrypt } = await import('../server/crypto.js');
const { startServer } = await import('../server/app.js');
const { issueSetupCode, resetThrottleForTests } = await import('../server/auth.js');
const { endGoogleFlows, setBuiltInClientForTests, setGoogleFetchForTests } = await import('../server/google-auth.js');
const { cleanAccountAlerts, withoutLinkedAddress } = await import('../server/account-alerts.js');
const { ACTION_TOOLS, READ_TOOLS } = await import('../server/assistant-tools.js');
const { dashboardSnapshot } = await import('../server/assistant.js');
const { makeBackup, previewBackup, restoreBackup } = await import('../server/backup.js');
const { createBudget, listBudgets } = await import('../server/budgets.js');
const { maybePrune } = await import('../server/privacy.js');
const { KEEP_DAYS, folderIds, forgetPaths, noteRun, noteTask } = await import('../server/run-usage.js');
const cs = await import('../server/cloud-sync.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const PASSWORD = 'Correct-Horse-Battery-42';
const ONE = { ...ALEX, sub: '900000000000000000001', email: 'one.k7qx2@example.invalid', name: 'Pat Example' };
const TWO = { ...ALEX, sub: '900000000000000000002', email: 'two.m4zt9@example.invalid', name: 'Pat Example' };
const ADDRESS = /one\.k7qx2|two\.m4zt9/;
const DAY = 86_400_000;
let google;

const runner = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  runner.seen.push(raw);
  const put = req.method === 'PUT' ? JSON.parse(raw) : null;
  res.writeHead(put ? 201 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(put ? { id: 'abcdef0123456789', device: put.device, created_at: put.created_at, uploaded_at: put.created_at, size: Buffer.from(put.data, 'base64').length, sha256: put.sha256, app_version: put.app_version } : { backups: [] }));
});
runner.seen = [];
await new Promise((r) => runner.listen(0, '127.0.0.1', r));

after(() => {
  endGoogleFlows();
  srv.close();
  runner.close();
  setGoogleFetchForTests(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  endGoogleFlows();
  resetThrottleForTests();
  for (const t of ['sessions', 'users', 'notifications', 'assistant_threads', 'tasks', 'budgets', 'run_usage', 'app_runs', 'integrations']) db.prepare(`DELETE FROM ${t}`).run();
  google = fakeGoogle();
  setGoogleFetchForTests(google.fetch);
  setBuiltInClientForTests(TEST_CLIENT);
});

async function owner() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: issueSetupCode() })).status, 200);
  const link = async (person) => {
    const start = await call('POST', '/api/security/google/link', { password: PASSWORD });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    assert.equal((await fetch(google.choose(start.body.url, person))).status, 200);
    return (await call('POST', '/api/auth/google/poll', { flow: start.body.flow })).body;
  };
  return { call, link };
}
const read = (name, input = {}) => READ_TOOLS.find((t) => t.name === name).run(input, 'claude-code');
const act = (name, input = {}) => ACTION_TOOLS.find((t) => t.name === name).run(input, 'claude-code');
/** Everything an AI can look up or is given, and everything a backup or a cloud copy is made from. */
const outgoing = () => JSON.stringify([dashboardSnapshot('claude-code'), dashboardSnapshot(), ...['list_alerts', 'get_overview', 'list_tools', 'list_tasks', 'get_usage'].map((t) => read(t)), makeBackup()]);
const accountAlerts = () => db.prepare("SELECT * FROM notifications WHERE kind = 'security' ORDER BY id").all();

// ── The linked Google address ──
test('linking, replacing, clearing and unlinking: the address reaches no alert, AI or backup, and you still see it', async () => {
  const { call, link } = await owner();
  notify({ kind: 'connection', severity: 'err', title: 'A tool could not sync', body: 'An ordinary alert', dedupe: 'conn:77:2026-12-28' });
  const clean = (when) => {
    assert.doesNotMatch(outgoing(), ADDRESS, when);
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM notifications').all()), ADDRESS, when);
    assert.deepEqual(read('list_alerts').alerts.map((a) => a.title), ['A tool could not sync'], `${when}: other alerts still reach the AI`);
    assert.deepEqual(makeBackup().notifications.map((a) => a.title), ['A tool could not sync'], `${when}: and the backup`);
  };
  assert.deepEqual(await link(ONE), { status: 'linked', email: ONE.email });
  assert.match(accountAlerts().at(-1).title, /^A Google account was linked$/);
  assert.match(accountAlerts().at(-1).body, /Sign-in & security.*change your password/, 'the warning still says what to do');
  clean('after linking');

  // Your own pages still show which account it is.
  assert.equal((await call('GET', '/api/security')).body.google.email, ONE.email);
  assert.equal((await call('POST', '/api/account/export', { password: PASSWORD })).body.google.email, ONE.email);
  const page = (await call('GET', '/api/state')).body.notifications.find((n) => /linked/.test(n.title));
  assert.deepEqual(page.link, { type: 'security' }, 'the alert opens Sign-in & security');

  assert.equal((await link(TWO)).email, TWO.email);
  assert.match(accountAlerts().at(-1).title, /was changed$/);
  clean('after replacing it');

  // An AI asked to mark alerts read can't quietly clear a warning it isn't shown.
  act('mark_alerts_read');
  act('mark_alerts_read', { alert_ids: accountAlerts().map((n) => n.id) });
  assert.ok(accountAlerts().every((n) => n.read === 0));
  assert.equal(db.prepare("SELECT read FROM notifications WHERE kind = 'connection'").get().read, 1);

  assert.equal((await call('POST', '/api/security/google/unlink', { password: PASSWORD })).status, 200);
  clean('after unlinking');
  db.prepare('UPDATE notifications SET read = 1, cleared = 1 WHERE kind = ?').run('security');
  clean('after clearing');
  assert.doesNotMatch(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).join(''), ADDRESS, 'once unlinked, no table has it');
});

test('a cloud copy, opened, has neither the address nor the alerts about the account', async () => {
  const { link } = await owner();
  await link(ONE);
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', 'Runner', 'ok', '2026-12-01T00:00:00Z')").run().lastInsertRowid);
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`http://127.0.0.1:${runner.address().port}/api/meridian/feed mcr_${'a'.repeat(43)}`, id), id);
  noteTask({ key: 'task-cloud1', folder: path.join(tmp, 'Client Kestrel') });
  await cs.enableCloudSync({ passphrase: 'a passphrase for the tests' });
  const sent = runner.seen.filter((b) => b.includes('"data"')).at(-1);
  const bytes = Buffer.from(JSON.parse(sent).data, 'base64');
  const { salt, kdf } = cs.readHeader(bytes);
  const copy = zlib.gunzipSync(cs.unseal(bytes, await cs.deriveKey('a passphrase for the tests', salt, kdf))).toString('utf8');
  assert.equal(JSON.parse(copy).format, 'ai-command-center-backup');
  assert.doesNotMatch(copy, ADDRESS);
  assert.doesNotMatch(copy, /Kestrel/);
  assert.equal(JSON.parse(copy).notifications.some((n) => n.kind === 'security'), false);
  cs.disableCloudSync();
});

const oldBody = (email) => `${email} can now sign in to RunFex on this computer. If this wasn’t you, unlink it in Sign-in & security and change your password.`;
const talk = (email) => [
  { role: 'user', content: `Any alerts? My address is ${email}.` },
  { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'list_alerts', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ alerts: [{ id: 1, kind: 'security', body: oldBody(email) }] }) }] },
  { role: 'assistant', content: [{ type: 'text', text: `Yes: ${email} was linked.` }] },
];
const addTalk = (messages) => Number(db.prepare("INSERT INTO assistant_threads(title, messages, created_at, updated_at) VALUES('Alerts', ?, '2026-12-27T00:00:00Z', '2026-12-27T00:00:00Z')").run(JSON.stringify(messages)).lastInsertRowid);
const messagesOf = (id) => JSON.parse(db.prepare('SELECT messages FROM assistant_threads WHERE id = ?').get(id).messages);

test('an address stored by an earlier build is taken out of its alert and of what an AI looked up, once', () => {
  db.prepare("INSERT INTO notifications(kind, severity, title, body, dedupe_key, read, cleared, created_at) VALUES('security', 'warn', 'A Google account was linked', ?, 'glink:1798400000000', 1, 1, '2026-12-27T00:00:00Z')").run(oldBody(ONE.email));
  const id = addTalk(talk(ONE.email));
  const plain = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'text', text: `Write to ${TWO.email}.` }] }];
  const other = addTalk(plain);
  cleanAccountAlerts();
  const n = accountAlerts()[0];
  assert.doesNotMatch(n.body, ADDRESS);
  assert.deepEqual([n.read, n.cleared, n.created_at], [1, 1, '2026-12-27T00:00:00Z'], 'the rest of the alert is as it was');
  const m = messagesOf(id);
  assert.doesNotMatch(JSON.stringify(m.slice(1)), ADDRESS);
  assert.equal(JSON.parse(m[2].content[0].content).alerts[0].body.startsWith('A Google account can now sign in'), true, 'still readable');
  assert.equal(m[0].content, talk(ONE.email)[0].content, 'what you typed yourself stays');
  assert.deepEqual(messagesOf(other), plain, 'an address from anywhere else isn’t touched');
  const once = db.prepare('SELECT * FROM assistant_threads').all();
  cleanAccountAlerts();
  assert.deepEqual(db.prepare('SELECT * FROM assistant_threads').all(), once);
  assert.deepEqual(withoutLinkedAddress(plain), plain);
});

test('restoring an earlier backup: its account alerts stay out, its conversations are cleaned, and yours stay', async () => {
  const { link } = await owner();
  await link(TWO);
  const mine = accountAlerts();
  assert.ok(mine.length >= 2);
  const alert = (id, kind, key, body) => ({ id, kind, severity: 'warn', title: `From the file ${id}`, body, dedupe_key: key, read: 0, created_at: '2026-12-26T00:00:00Z' });
  const file = { ...JSON.parse(JSON.stringify(makeBackup())), assistant_threads: [{ id: 5, title: 'Alerts', messages: JSON.stringify(talk(ONE.email).slice(1)), created_at: '2026-12-26T00:00:00Z', updated_at: '2026-12-26T00:00:00Z' }],
    notifications: [alert(mine[0].id, 'connection', 'conn:1:2026-12-26', 'ordinary'), alert(901, 'security', 'glink:1', oldBody(ONE.email)), alert(902, 'update', 'glink:2', oldBody(ONE.email)), alert(903, 'security', null, 'Password changed')] };
  assert.ok(previewBackup(file).notes.some((x) => /alerts about an account.*left out/.test(x)));
  restoreBackup(file);
  assert.deepEqual(db.prepare("SELECT title FROM notifications WHERE kind != 'security'").all().map((n) => n.title), [`From the file ${mine[0].id}`]);
  assert.deepEqual(accountAlerts().map((n) => n.dedupe_key).sort(), mine.map((n) => n.dedupe_key).sort(), 'yours are all here, also where the file used the same number');
  assert.doesNotMatch(outgoing(), ADDRESS);
});

// ── Folders of work counted for limits ──
const site = path.join(tmp, 'Client Kestrel', 'site');
fs.mkdirSync(site, { recursive: true });
const ran = (key, folder, at = new Date()) => {
  noteTask({ key, folder, now: at.toISOString() });
  noteRun(key, 'claude-code', { input_tokens: 7 });
};
const rows = () => db.prepare('SELECT * FROM run_usage ORDER BY task_key, engine').all();

test('counts outlive their task without saying where it ran, and limits on the folder and around it still count them', () => {
  const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, created_at) VALUES('claude-assistant', 'A', '2026-12-01T00:00:00Z')").run().lastInsertRowid);
  const at = new Date().toISOString();
  db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, detail, created_at, updated_at) VALUES(?, 'task-aaaa1', 'n', 'completed', ?, ?, ?)").run(tool, JSON.stringify({ folder: site }), at, at);
  ran('task-aaaa1', site);
  ran('task-aaaa2', path.join(tmp, 'Client Kestrel 2'));
  ran('task-aaaa3', null);
  db.prepare("DELETE FROM tasks WHERE external_id = 'task-aaaa1'").run();
  assert.equal(rows().length, 6);
  assert.ok(rows().every((r) => r.folder === null));
  assert.doesNotMatch(JSON.stringify(rows()) + JSON.stringify(makeBackup().run_usage), /Kestrel|acc-test-private/);
  assert.equal(JSON.stringify(makeBackup().run_usage).includes('"folder"'), false);
  for (const folder of [site, path.dirname(site)]) createBudget({ scope: 'project', folder, period: 'month', measure: 'runs', amount: 5 });
  assert.deepEqual(listBudgets().map((b) => b.used), [1, 1], 'a folder with a similar name doesn’t count');
});

test('counts go after 62 days, and where AI apps ran after 40, also when no task starts', () => {
  const now = Date.now();
  ran('task-bbbb1', site, new Date(now - (KEEP_DAYS + 1) * DAY));
  db.prepare("UPDATE run_usage SET at = ? WHERE task_key = 'task-bbbb1'").run(new Date(now - (KEEP_DAYS - 1) * DAY).toISOString());
  for (const [folder, days] of [['old', 41], ['new', 39]]) db.prepare("INSERT INTO app_runs(engine, folder, started_at) VALUES('claude-code', ?, ?)").run(folder, new Date(now - days * DAY).toISOString());
  maybePrune(now);
  assert.equal(rows().length, 2, 'still within 62 days');
  assert.deepEqual(db.prepare('SELECT folder FROM app_runs').all().map((r) => r.folder), ['new']);
  assert.equal(makeBackup().run_usage.length, 2);
  maybePrune(now + 2 * DAY);
  assert.equal(rows().length, 0);
});

test('backups: one from 1.35 with paths, one from another computer, and one that makes things up', () => {
  const at = new Date().toISOString();
  const row = (task_key, more) => ({ task_key, engine: '', automation_id: null, at, runs: 0, reported: 0, ...more });
  const strange = JSON.stringify([`${'x'.repeat(22)}`]);
  createBudget({ scope: 'project', folder: site, period: 'month', measure: 'runs', amount: 9 });
  const file = { ...JSON.parse(JSON.stringify(makeBackup())), integrations: [{ id: 1, adapter: 'claude-assistant', name: 'A' }],
    tasks: [{ id: 1, integration_id: 1, external_id: 'task-cccc2', name: 'n', status: 'completed', detail: JSON.stringify({ folder: site }), created_at: at, updated_at: at }],
    run_usage: [row('task-cccc1', { folder: site }), row('task-cccc2', { folder_ids: strange }), row('task-cccc3', { folder_ids: strange }), row('task-cccc4', { folder_ids: '["<b>"]' }), row('task-cccc5', { folder_ids: { a: 1 } })] };
  restoreBackup(file);
  assert.deepEqual(rows().map((r) => [r.task_key, r.folder, r.folder_ids]), [['task-cccc1', null, folderIds(site)], ['task-cccc2', null, folderIds(site)], ['task-cccc3', null, strange], ['task-cccc4', null, null], ['task-cccc5', null, null]]);
  assert.equal(listBudgets()[0].used, 2);
  const again = JSON.parse(JSON.stringify(makeBackup()));
  db.prepare('DELETE FROM run_usage').run();
  restoreBackup(again);
  assert.equal(listBudgets()[0].used, 2, 'a backup from here counts the same after restoring');
});

test('a database from 1.35: paths become IDs at the first start, an exact copy is kept, and an older version’s rows are caught later', () => {
  ran('task-dddd1', null);
  db.prepare("UPDATE run_usage SET folder = ? WHERE task_key = 'task-dddd1'").run(site); // as 1.35 writes it
  forgetPaths();
  assert.ok(rows().every((r) => r.folder === null && r.folder_ids === folderIds(site)));

  const dir = path.join(tmp, 'old');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'acc.db');
  const run = (js) => execFileSync(process.execPath, ['--input-type=module', '-e', js], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, ACC_DATA_DIR: dir, ACC_DB_PATH: file } });
  run("await import('./server/db.js')");
  let d = new DatabaseSync(file);
  d.exec('ALTER TABLE run_usage DROP COLUMN folder_ids; PRAGMA user_version = 2');
  const add = d.prepare("INSERT INTO run_usage(task_key, engine, folder, at, runs) VALUES(?, '', ?, ?, 0)");
  add.run('task-eeee1', site, new Date().toISOString());
  add.run('task-eeee2', site, new Date(Date.now() - 100 * DAY).toISOString());
  d.close();
  for (let i = 0; i < 2; i += 1) run("await import('./server/budgets.js')");
  d = new DatabaseSync(file);
  assert.deepEqual(d.prepare('SELECT task_key, folder, folder_ids FROM run_usage').all().map((r) => ({ ...r })), [{ task_key: 'task-eeee1', folder: null, folder_ids: folderIds(site) }]);
  d.close();
  const points = fs.readdirSync(path.join(dir, 'backups')).filter((f) => /^recovery-.*\.db$/.test(f));
  assert.equal(points.length, 1, 'one exact copy from before');
  setRaw('settings', {});
});
