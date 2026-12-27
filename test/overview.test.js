// Overview: what needs you (server/attention.js), arranging its sections (public/features/home.js, settings-rules.js)
// and what just finished. Runs in its own process.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-overview-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db, getSettings, setRaw, getRaw } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { buildState } = await import('../server/state.js');
const { demoState } = await import('../server/demo.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { notifyMine } = await import('../server/ingest.js');
const { assistantIntegration } = await import('../server/claude.js');
const { APP_VERSION } = await import('../server/version.js');
const { OVERVIEW_SECTIONS } = await import('../server/settings-rules.js');
const { SECTIONS, arranged, blocks, moved } = await import('../public/features/home.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const h = { 'Content-Type': 'application/json', 'X-ACC-Request': '1' };
const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: h, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const put = async (body, signedIn = true) => {
  const r = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { ...h, ...(signedIn ? { cookie } : {}) }, body: JSON.stringify(body) });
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
function add(name, o = {}) {
  const at = o.finished_at === undefined ? ago(5) : o.finished_at;
  const row = { integration_id: here, external_id: `o${++seq}`, name, status: 'failed', runner: 'claude-code', error: 'It broke.', started_at: ago(10), finished_at: at, created_at: ago(10), updated_at: at ?? ago(5), ...o };
  if (row.detail && typeof row.detail !== 'string') row.detail = JSON.stringify(row.detail);
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO tasks(${keys.join(', ')}) VALUES(${keys.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
}
beforeEach(() => db.exec("DELETE FROM tasks; DELETE FROM notifications; DELETE FROM budgets; DELETE FROM workspaces; DELETE FROM integrations WHERE adapter != 'claude-assistant'"));
const lines = () => buildState().attention;
const only = (kind) => lines().find((l) => l.kind === kind);

test('nothing needs you when nothing does', () => {
  add('Fine', { status: 'completed', error: null });
  assert.deepEqual(lines(), []);
});

test('failed work: one opens itself, several are all counted, whatever the page lists', () => {
  const id = add('Fix login');
  assert.deepEqual([only('failed').title, only('failed').text, only('failed').link], ['“Fix login” failed', 'It broke.', { type: 'task', id }]);
  for (let i = 0; i < 620; i++) add(`Job ${i}`);
  assert.equal(only('failed').count, 621);
  assert.match(only('failed').text, / and 619 more$/);
  assert.deepEqual(only('failed').link, { type: 'tasks', filter: 'failed' });
});

test('a failure goes once you looked at it, ran it again, cancelled it, or it is old', () => {
  const t = { name: 'Seen', status: 'failed', error: 'x', finished_at: ago(5) };
  const id = add('Seen', { finished_at: t.finished_at });
  notifyMine(id, t, 'Task');
  assert.equal(only('failed').count, 1);
  db.prepare('UPDATE notifications SET snoozed_until = ?').run(ago(-60));
  assert.equal(only('failed'), undefined, 'snoozed');
  db.prepare('UPDATE notifications SET snoozed_until = NULL, read = 1').run();
  assert.equal(only('failed'), undefined, 'read');
  add('Again');
  add('Again', { status: 'completed', error: null });
  assert.equal(only('failed'), undefined, 'a later run worked');
  add('Cancelled', { outcome: 'cancelled' });
  add('Old', { finished_at: ago(4 * 1440) });
  assert.equal(only('failed'), undefined);
  add('Cut off', { outcome: 'interrupted' });
  assert.equal(only('interrupted').title, '“Cut off” was interrupted');
});

test('questions, reviews, connections, backups, limits and updates each have a line', () => {
  const asks = add('Team', { status: 'running', kind: 'team', runner: 'team', finished_at: null, error: null, detail: { stages: [{ key: 'c', role: 'check', status: 'waiting' }] } });
  add('Busy team', { status: 'running', kind: 'team', runner: 'team', finished_at: null, error: null, detail: { stages: [{ key: 'c', role: 'check', status: 'running' }] } });
  add('Damaged', { status: 'running', kind: 'team', runner: 'team', finished_at: null, error: null, detail: '{not json' });
  const ws = db.prepare("INSERT INTO workspaces(id, task_id, folder, mode, kind, state, pending, data, created_at, updated_at) VALUES(?, ?, '/x', 'review', 'copy', 'open', ?, ?, ?, ?)");
  const done = add('Refactor', { status: 'completed', error: null });
  ws.run('w1', done, 3, '{}', ago(5), ago(5));
  ws.run('w2', null, 0, '{"name":"Decided"}', ago(5), ago(5));
  db.prepare("INSERT INTO integrations(adapter, name, status, last_error, created_at) VALUES('openai', 'OpenAI', 'error', 'The key was refused.', ?)").run(ago(1));
  db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('codex', 'Codex', 'signin', ?)").run(ago(1));
  db.prepare("INSERT INTO integrations(adapter, name, status, enabled, created_at) VALUES('gemini-cli', 'Off', 'error', 0, ?)").run(ago(1));
  setRaw('local_backups', { every: 'day', keep: 0, last_error: 'The disk is full.' });
  db.prepare("INSERT INTO budgets(scope, period, measure, amount, action, created_at) VALUES('overall', 'day', 'runs', 1, 'tell', ?)").run(ago(1));
  setRaw('update_check', { latest: '99.0.0' });
  try {
    const s = buildState();
    assert.deepEqual(s.attention.map((l) => [l.kind, l.count]), [['question', 1], ['review', 1], ['connection', 2], ['backup', 1], ['update', 1]]);
    assert.deepEqual(only('question').link, { type: 'task', id: asks });
    assert.deepEqual(only('review').link, { type: 'task', id: done });
    assert.match(only('review').text, /^3 files/);
    assert.equal(only('connection').text, 'OpenAI, Codex');
    assert.equal(s.stats.needs_attention, 2, 'the same count as the status bar');
    assert.equal(only('backup').text, 'The disk is full.');
    assert.equal(only('update').text, `You have ${APP_VERSION}.`);
    setRaw('local_backups', { every: 'off', keep: 0, last_error: 'The disk is full.' });
    assert.equal(only('backup'), undefined, 'a schedule you switched off has nothing to fix');
  } finally {
    setRaw('local_backups', undefined);
    setRaw('update_check', undefined);
  }
});

test('a reached limit has a line, and an unknown figure isn’t one', () => {
  const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, budget_usd, created_at) VALUES('custom-agent', 'Agent', 'tracked', 10, ?)").run(ago(1)).lastInsertRowid);
  assert.equal(only('limit'), undefined);
  db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, cost_usd) VALUES(?, ?, '', 'manual', 12)").run(tool, new Date().toISOString().slice(0, 10));
  assert.deepEqual([only('limit').text, only('limit').link], ['Agent’s monthly budget', { type: 'tool', id: tool }]);
});

test('recently finished is the latest work, without sessions', () => {
  for (let i = 0; i < 7; i++) add(`Done ${i}`, { status: 'completed', error: null, finished_at: ago(100 - i) });
  add('Session', { status: 'completed', kind: 'session', runner: null, finished_at: ago(1) });
  assert.deepEqual(buildState().recent.map((t) => t.name), ['Done 6', 'Done 5', 'Done 4', 'Done 3', 'Done 2']);
});

test('the demo has the same lines', () => {
  for (const l of demoState().attention) assert.ok(l.title && l.text && l.link && l.count);
  assert.ok(demoState().recent.length);
});

// ── Arranging ──
test('the page and the server know the same sections', () => {
  assert.deepEqual(SECTIONS.map((s) => s.id), OVERVIEW_SECTIONS);
});

test('an arrangement is checked, kept and put back', async () => {
  for (const bad of [5, 'x', [], {}, { order: 'numbers', hidden: [] }, { order: [1], hidden: [] }, { order: Array(101).fill('x'), hidden: [] }]) assert.equal((await put({ overview: bad })).status, 400, JSON.stringify(bad));
  assert.equal((await put({ overview: null }, false)).status, 401);
  assert.equal((await put({ overview: { order: ['tools', 'nope', 'tools', 'numbers'], hidden: ['summary', 'nope'] } })).status, 200);
  assert.deepEqual(getSettings().overview, { order: ['tools', 'numbers'], hidden: ['summary'] });
  // After a restart, from the same database. Not waited for in a way that would hold up the server above.
  const again = await promisify(execFile)(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const m = await import(${JSON.stringify(new URL('../server/db.js', import.meta.url).href)}); process.stdout.write(JSON.stringify(m.getSettings().overview))`], { env: process.env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(again.stdout), { order: ['tools', 'numbers'], hidden: ['summary'] });
  // Through a backup, where a damaged one leaves yours alone.
  const b = structuredClone(makeBackup());
  await put({ overview: null });
  assert.equal(getSettings().overview, null);
  restoreBackup(b);
  assert.deepEqual(getSettings().overview.hidden, ['summary']);
  restoreBackup({ ...b, settings: { ...b.settings, overview: { order: 7 } } });
  assert.deepEqual(getSettings().overview.hidden, ['summary']);
  const { overview: _gone, ...older } = getRaw('settings');
  setRaw('settings', older);
  assert.equal(getSettings().overview, null, 'settings from before this had none');
});

test('a section added later shows in its usual place', () => {
  const ids = (l) => l.map((s) => s.id);
  assert.deepEqual(ids(arranged(null)), OVERVIEW_SECTIONS);
  const before = { order: ['limits', 'tools', 'running', 'numbers', 'summary', 'activity'], hidden: ['tools', 'gone'] };
  const now = arranged(before);
  assert.deepEqual([...ids(now)].sort(), [...OVERVIEW_SECTIONS].sort(), 'each once');
  assert.equal(ids(now).indexOf('recent'), ids(now).indexOf('running') + 1);
  assert.deepEqual(now.filter((s) => s.hidden).map((s) => s.id), ['tools'], 'and it isn’t hidden');
});

test('every move changes what you see, and the ends stop', () => {
  const layout = (l) => JSON.stringify(blocks(l.filter((s) => !s.hidden)));
  const l = arranged({ order: OVERVIEW_SECTIONS, hidden: ['running'] });
  for (const s of l.filter((x) => !x.hidden)) {
    for (const by of [-1, 1]) {
      const next = moved(l, s.id, by);
      if (next) assert.notEqual(layout(next), layout(l), `${s.id} ${by}`);
    }
  }
  assert.equal(moved(l, 'numbers', -1), null);
  assert.equal(moved(l, 'limits', 1), null);
  assert.equal(moved(l, 'nope', 1), null);
  const up = moved(l, 'recent', -1).map((s) => s.id);
  assert.ok(up.indexOf('recent') < up.indexOf('attention'), 'past the hidden one, to the next it can be seen to pass');
});

test('the count of connected tools leaves out the built-in assistant', () => {
  const s = buildState();
  const builtin = s.tools.filter((t) => t.kind === 'builtin' && t.enabled !== false).length;
  assert.ok(builtin >= 1);
  assert.equal(s.stats.connected, s.tools.filter((t) => t.enabled !== false).length - builtin);
});
