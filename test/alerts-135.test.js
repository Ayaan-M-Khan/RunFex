// Alerts since 1.35: the same problem again, what each one is about, trying again, reading and snoozing, history, the
// newer kinds, and what an AI may read. Runs in its own process.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-alerts135-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db, notify, setRaw, getRaw, getSettings, taskOfAlert } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { buildState } = await import('../server/state.js');
const { demoState } = await import('../server/demo.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { createLocalBackup } = await import('../server/local-backups.js');
const { remindReviews } = await import('../server/reminders.js');
const { assistantIntegration } = await import('../server/claude.js');
const { mayRead } = await import('../server/disclosure.js');
const { clickTarget } = await import('../electron/notify.js');
const { grouped } = await import('../public/features/alerts.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const h = { 'Content-Type': 'application/json', 'X-ACC-Request': '1' };
const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: h, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const call = async (method, url, body, signedIn = true) => {
  const r = await fetch(base + url, { method, headers: { ...h, ...(signedIn ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const here = assistantIntegration().id;
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
let seq = 0;
const task = (name, o = {}) => {
  const row = { integration_id: here, external_id: `a${++seq}`, name, status: 'failed', runner: 'claude-code', error: 'x', started_at: ago(9), finished_at: ago(5), created_at: ago(9), updated_at: ago(5), ...o };
  return Number(db.prepare(`INSERT INTO tasks(${Object.keys(row).join(', ')}) VALUES(${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
};
const tool = (adapter, name, status = 'error', enabled = 1) => Number(db.prepare('INSERT INTO integrations(adapter, name, status, enabled, created_at) VALUES(?, ?, ?, ?, ?)').run(adapter, name, status, enabled, ago(9)).lastInsertRowid);
const raise = (dedupe, o = {}) => notify({ kind: 'connection', severity: 'err', title: dedupe ?? 'none', body: 'b', dedupe, ...o });
const alert = (title) => buildState().notifications.find((n) => n.title === title);
beforeEach(() => {
  db.exec("DELETE FROM notifications; DELETE FROM tasks; DELETE FROM automations; DELETE FROM workspaces; DELETE FROM budgets; DELETE FROM integrations WHERE adapter != 'claude-assistant'");
  setRaw('settings', undefined);
  setRaw('local_backups', undefined);
  setRaw('disclosure', undefined);
});

test('the same problem again is one entry under the newest, and information never is', () => {
  const id = tool('openai', 'OpenAI');
  for (const day of ['2026-12-24', '2026-12-25', '2026-12-26']) raise(`conn:${id}:${day}`);
  raise('conn:999:2026-12-26'); // another tool
  raise('signin:aa', { kind: 'security', severity: 'info' });
  raise('signin:bb', { kind: 'security', severity: 'info' });
  raise(undefined, { title: 'No key' });
  const list = grouped(buildState().notifications);
  assert.equal(list.length, 5);
  const one = list.find((n) => n.title === `conn:${id}:2026-12-26`);
  assert.deepEqual(one.earlier.map((e) => e.title), [`conn:${id}:2026-12-25`, `conn:${id}:2026-12-24`]);
  db.prepare("UPDATE notifications SET read = 1 WHERE title LIKE '%12-26'").run();
  assert.equal(grouped(buildState().notifications).find((n) => n.id === one.id).read, 0, 'unread while an earlier one is');
});

test('a task that keeps failing is one problem by its automation or name; finished ones stay apart', () => {
  const add = (name, o) => {
    const id = task(name, o);
    raise(`mine:${id}:${seq}`, { kind: 'my_task_done', severity: o?.status === 'completed' ? 'ok' : 'err', title: `${name} ${id}` });
    return id;
  };
  add('Report'); add('Report'); add('Other');
  add('Fine', { status: 'completed' }); add('Fine', { status: 'completed' });
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('A', 'p', 'task', '{}', 1, ?)").run(ago(1)).lastInsertRowid);
  for (const n of ['Mon', 'Tue']) db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(auto, add(n));
  assert.deepEqual(grouped(buildState().notifications).map((n) => n.earlier.length).sort(), [0, 0, 0, 1, 1]);
});

test('each alert opens what it is about, if that is still here', () => {
  const id = tool('openai', 'OpenAI');
  const t = task('Work');
  const want = {
    [`conn:${id}:d`]: { type: 'tool', id }, [`warn:${id}:2026-12`]: { type: 'tool', id }, 'conn:999:d': null, [`mine:${t}:x`]: { type: 'task', id: t }, 'mine:999:x': null,
    [`stall:${t}:x`]: { type: 'task', id: t }, [`budget-stop:${t}`]: { type: 'task', id: t }, 'budget:3:2026-12:runs:5:100': { type: 'setting', id: 'set-limits' },
    'ceiling-warn:2026-12': { type: 'setting', id: 'set-budgets' }, 'auto-off:4:9': { type: 'automations' }, 'local-backup:d': { type: 'setting', id: 'set-backup' },
    'cloud-sync:d': { type: 'setting', id: 'set-backup' }, 'update:9.9.9': { type: 'update' }, 'pw:123': { type: 'security' }, 'digest:d': { type: 'stats' }, 'interrupted:x': { type: 'tasks', filter: 'stopped' }, 'made up': null, '<b>:1:': null,
  };
  for (const k of Object.keys(want)) raise(k);
  for (const [k, link] of Object.entries(want)) assert.deepEqual(alert(k).link, link, k);
  assert.ok(buildState().notifications.every((n) => !('dedupe_key' in n)), 'the key itself stays here');
});

test('trying again is offered only while it makes sense', () => {
  const bad = tool('openai', 'OpenAI');
  const fine = tool('anthropic', 'Claude', 'ok');
  const off = tool('codex', 'Codex', 'error', 0);
  for (const id of [bad, fine, off]) raise(`conn:${id}:d`);
  assert.deepEqual([bad, fine, off].map((id) => alert(`conn:${id}:d`).retry), [{ type: 'sync', id: bad }, null, null]);
  raise('local-backup:d');
  assert.equal(alert('local-backup:d').retry, null);
  setRaw('local_backups', { every: 'day', keep: 0, last_error: 'Full.' });
  assert.deepEqual(alert('local-backup:d').retry, { type: 'backup' });
  const first = task('Work');
  const cases = { first, team: task('Team', { runner: 'team', kind: 'team' }), cancelled: task('No', { outcome: 'cancelled' }), theirs: task('Theirs', { runner: null }) };
  for (const id of Object.values(cases)) raise(`mine:${id}:x`);
  assert.deepEqual(Object.values(cases).map((id) => alert(`mine:${id}:x`).retry), [{ type: 'task', id: first }, null, null, null]);
  task('Work', { status: 'running', finished_at: null });
  assert.equal(alert(`mine:${first}:x`).retry, null, 'a later run took its place');
});

test('a backup you make after the scheduled one failed settles it', () => {
  setRaw('local_backups', { every: 'day', keep: 0, last_error: 'Full.', tried_at: ago(1) });
  createLocalBackup();
  const c = getRaw('local_backups');
  assert.deepEqual([c.last_error, c.tried_at, c.every], [null, null, 'day']);
  assert.ok(c.last_id && c.last_hash && Date.parse(c.last_at) > Date.now() - 60_000);
});

test('read and unread, one, several or all about a task', async () => {
  const t = task('Work');
  raise(`mine:${t}:a`); raise(`stall:${t}:b`); raise(`mine:${t}1:a`); raise('conn:5:x');
  const ids = buildState().notifications.map((n) => n.id);
  assert.equal((await call('POST', '/api/notifications/mark', { task: t, read: true })).body.changed, 2, 'not task ' + t + '1’s');
  assert.equal(buildState().unread, 2);
  assert.equal((await call('POST', '/api/notifications/mark', { ids, read: true })).body.changed, 2);
  assert.equal((await call('POST', '/api/notifications/mark', { ids: [ids[0]], read: false })).body.changed, 1);
  assert.equal(buildState().unread, 1);
  assert.equal((await call('POST', '/api/notifications/mark', { task: 424242, read: true })).body.changed, 0);
  for (const bad of [{}, { ids: [], read: true }, { ids: ['1'], read: true }, { ids: [1.5], read: true }, { ids: [1] }, { ids: [1], read: 1 }, { task: 'x', read: true }, { ids: Array(501).fill(1), read: true }]) assert.equal((await call('POST', '/api/notifications/mark', bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await call('POST', '/api/notifications/mark', { ids, read: true }, false)).status, 401);
  assert.equal((await call('GET', '/api/notifications/history', undefined, false)).status, 401);
});

test('snoozing the same problem snoozes its earlier ones, and reading leaves them alone', async () => {
  for (const d of [1, 2, 3]) raise(`conn:7:${d}`);
  const ids = buildState().notifications.map((n) => n.id);
  const r = await call('POST', `/api/notifications/${ids[0]}/snooze`, { until: 'hour', ids });
  assert.equal(r.body.snoozed, 3);
  let s = buildState();
  assert.deepEqual([s.notifications.length, s.unread, s.snoozed, s.alerts.total], [0, 0, 3, 0]);
  assert.equal((await call('POST', '/api/notifications/mark', { ids, read: true })).body.changed, 0);
  assert.equal((await call('POST', `/api/notifications/${ids[0]}/snooze`, { until: 'never', ids })).status, 400);
  assert.equal((await call('POST', '/api/notifications/999999/snooze', { until: 'hour' })).status, 404);
  await call('POST', '/api/notifications/wake');
  s = buildState();
  assert.deepEqual([s.notifications.length, s.unread], [3, 3], 'back unread');
});

test('counts are over every alert, and history has each one, also cleared and snoozed', async () => {
  for (let i = 0; i < 130; i++) raise(`conn:7:${i}`);
  let s = buildState();
  assert.equal(s.notifications.length, 100);
  assert.deepEqual([s.unread, s.alerts.total, s.alerts.problems], [130, 130, 130]);
  const ids = s.notifications.map((n) => n.id);
  await call('POST', '/api/notifications/mark', { ids: ids.slice(0, 2), read: true });
  await call('DELETE', '/api/notifications/read');
  await call('POST', `/api/notifications/${ids[5]}/snooze`, { until: 'tomorrow' });
  s = buildState();
  assert.deepEqual([s.alerts.total, s.snoozed, s.alerts.history], [127, 1, 130]);
  const seen = [];
  let before;
  do {
    const { body } = await call('GET', `/api/notifications/history?limit=60${before ? `&before=${before}` : ''}`);
    seen.push(...body.alerts);
    before = body.next;
  } while (before);
  assert.equal(new Set(seen.map((n) => n.id)).size, 130);
  assert.equal(seen.filter((n) => n.cleared).length, 2);
  assert.deepEqual(seen.filter((n) => n.snoozed_until).map((n) => n.id), [ids[5]]);
  assert.ok(seen.every((n) => !('dedupe_key' in n)));
  // Newest first by when they were raised, also when a clock was set back in between.
  db.prepare('UPDATE notifications SET created_at = ? WHERE id = ?').run(ago(-5), ids[50]);
  assert.equal((await call('GET', '/api/notifications/history?limit=1')).body.alerts[0].id, ids[50]);
  assert.equal((await call('GET', '/api/notifications/history?before=x')).status, 400);
  db.exec('DELETE FROM notifications');
  assert.deepEqual((await call('GET', '/api/notifications/history')).body, { alerts: [], next: null });
});

test('changes that waited a day for review are told once, with no more than the task’s name', () => {
  const now = new Date();
  const add = (id, taskId, pending, min, state = 'open') => db.prepare("INSERT INTO workspaces(id, task_id, folder, mode, kind, state, pending, data, created_at, updated_at) VALUES(?, ?, '/secret/place', 'review', 'copy', ?, ?, '{}', ?, ?)").run(id, taskId, state, pending, ago(min), ago(min));
  const t = task('Refactor', { status: 'completed' });
  add('w1', t, 2, 25 * 60); add('w2', task('New'), 2, 60); add('w3', task('Decided'), 0, 9999); add('w4', task('Gone'), 3, 9999, 'gone'); add('w5', null, 3, 9999);
  const shown = [];
  globalThis.accDesktopNotify = (n) => shown.push(n);
  try {
    assert.equal(remindReviews(now), 1);
    assert.equal(remindReviews(now), 0, 'once');
  } finally {
    delete globalThis.accDesktopNotify;
  }
  assert.equal(shown.length, 1);
  assert.deepEqual([shown[0].title, clickTarget(shown[0])], ['Waiting for your review: Refactor', { hash: '#tasks', task: t }]);
  assert.doesNotMatch(JSON.stringify(shown), /secret/);
  db.exec('DELETE FROM notifications');
  setRaw('settings', { notify: { review: false } });
  assert.equal(remindReviews(now), 0, 'switched off');
});

test('backup problems have their own switch, off for whoever had connection problems off', async () => {
  assert.equal(getSettings().notify.backup, true);
  setRaw('settings', { notify: { connection: false } });
  assert.equal(getSettings().notify.backup, false);
  setRaw('settings', { notify: { connection: false, backup: true } });
  assert.equal(getSettings().notify.backup, true);
  setRaw('settings', undefined);
  assert.equal((await call('PUT', '/api/settings', { notify: { backup: false, review: false } })).status, 200);
  assert.deepEqual([getSettings().notify.backup, getSettings().notify.review, getSettings().notify.connection], [false, false, true]);
  const b = makeBackup();
  b.settings.notify = { connection: false };
  setRaw('settings', undefined);
  restoreBackup(b);
  assert.equal(getSettings().notify.backup, false, 'also from an older backup');
});

test('an AI a project doesn’t allow reads no alert that names its work', () => {
  const dir = path.join(tmp, 'project');
  fs.mkdirSync(dir, { recursive: true });
  setRaw('disclosure', { projects: [{ folder: dir, engines: ['claude-code'] }] });
  const t = task('Secret work', { detail: JSON.stringify({ folder: dir }) });
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, folder, schedule, enabled, created_at) VALUES('A', 'p', 'task', ?, '{}', 1, ?)").run(dir, ago(1)).lastInsertRowid);
  const limit = (scope, folder, automation) => Number(db.prepare("INSERT INTO budgets(scope, folder, automation_id, period, measure, amount, action, created_at) VALUES(?, ?, ?, 'day', 'runs', 5, 'tell', ?)").run(scope, folder, automation, ago(1)).lastInsertRowid);
  const p = limit('project', dir, null);
  const a = limit('automation', null, auto);
  const all = limit('overall', null, null);
  assert.equal(taskOfAlert(`budget-stop:${t}`), t);
  for (const key of [`budget-stop:${t}`, `review:${t}:w1`, `budget-held:${auto}:1@x`, `budget:${p}:d`, `budget:${a}:d`, 'budget:0:9:d']) {
    assert.equal(mayRead('codex', key), false, key);
    if (key !== 'budget:0:9:d') assert.equal(mayRead('claude-code', key), true, key);
  }
  assert.equal(mayRead('codex', `budget:${all}:d`), true);
  assert.equal(mayRead('codex', 'conn:1:d'), true);
});

test('restored alerts never point at another automation or limit', () => {
  const auto = (name) => Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES(?, 'p', 'task', '{"every":"day","at":"09:00"}', 0, ?)`).run(name, ago(1)).lastInsertRowid);
  auto('Deleted');
  const id = auto('Kept');
  db.prepare("DELETE FROM automations WHERE name = 'Deleted'").run();
  raise(`auto-off:${id}:5`); raise(`auto:${id + 50}:x`); raise('budget:1:2026-12:runs:5:100'); raise('conn:3:d');
  const b = makeBackup();
  db.exec('DELETE FROM automations');
  auto('In the way'); auto('Also');
  restoreBackup(b);
  const now = db.prepare("SELECT id FROM automations WHERE name = 'Kept'").get().id;
  assert.deepEqual(db.prepare('SELECT dedupe_key AS k FROM notifications ORDER BY id').all().map((r) => r.k), [`auto-off:${now}:5`, `auto:0:${id + 50}:x`, 'budget:0:1:2026-12:runs:5:100', 'conn:3:d']);
});

test('the demo has the same fields', () => {
  const real = buildState();
  const demo = demoState();
  assert.deepEqual(Object.keys(demo.alerts).sort(), Object.keys(real.alerts).sort());
  for (const n of demo.notifications) assert.ok(n.link && 'group' in n && n.retry === null);
});
