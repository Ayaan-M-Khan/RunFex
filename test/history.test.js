// Every task, a page at a time (server/history.js), any task by its id, and searching (server/query.js, server/search.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-history-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db, setRaw, tx } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { historyChoices, historyCounts, listHistory, taskById } = await import('../server/history.js');
const { parseQuery } = await import('../server/query.js');
const { searchEverything } = await import('../server/search.js');
const { buildState } = await import('../server/state.js');
const { READ_TOOLS } = await import('../server/assistant-tools.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const h = { 'Content-Type': 'application/json', 'X-ACC-Request': '1' };
const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: h, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
assert.ok(setup.ok);
const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const get = async (url) => {
  const r = await fetch(base + url, { headers: { ...h, cookie } });
  return { status: r.status, body: await r.json() };
};
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const tool = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)").run(adapter, name, new Date().toISOString()).lastInsertRowid);
const { assistantIntegration } = await import('../server/claude.js');
const here = assistantIntegration().id; // work RunFex runs is on its own tool
const cc = tool('claude-code', 'Claude Code');
const codex = tool('codex', 'Codex CLI');
const T0 = Date.parse('2026-06-01T12:00:00Z');
let seq = 0;
/** Adds a task that finished `ago` minutes before T0. */
function add(name, ago = 0, o = {}) {
  const end = new Date(T0 - ago * 60_000).toISOString();
  const start = new Date(T0 - (ago + (o.took ?? 5)) * 60_000).toISOString();
  const row = { integration_id: o.runner === null ? cc : here, external_id: `h${++seq}`, name, status: 'completed', runner: 'claude-code', started_at: start, finished_at: end, created_at: start, updated_at: end, ...o };
  delete row.took;
  for (const k of ['detail', 'tags', 'changes']) if (row[k] && typeof row[k] !== 'string') row[k] = JSON.stringify(row[k]);
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO tasks(${keys.join(', ')}) VALUES(${keys.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
}
const clear = () => db.exec('DELETE FROM ratings; DELETE FROM tasks; DELETE FROM automations; DELETE FROM assistant_threads');
const names = (q) => listHistory(q).tasks.map((t) => t.name);
/** Every page in turn. */
function walk(q) {
  const ids = [];
  let cursor;
  do {
    const r = listHistory({ ...q, cursor });
    ids.push(...r.tasks.map((t) => t.id));
    cursor = r.next;
  } while (cursor);
  return ids;
}

test('pages: none, one, and more than the dashboard carries, each task once and in order', () => {
  clear();
  assert.deepEqual(listHistory({}), { tasks: [], pinned: [], terms: [], next: null, total: 0 });
  add('Only one');
  assert.deepEqual([names({}), listHistory({}).next, listHistory({}).total], [['Only one'], null, 1]);
  clear();
  tx(() => {
    for (let i = 0; i < 1203; i++) add(`Task ${i}`, Math.floor(i / 7)); // seven share each time
  });
  const first = listHistory({});
  assert.equal(first.tasks.length, 50);
  assert.equal(first.total, 1203);
  assert.ok(first.next);
  for (const sort of ['updated', 'newest', 'oldest', 'duration', 'tokens']) {
    const ids = walk({ sort, limit: '100' });
    assert.equal(ids.length, 1203, sort);
    assert.equal(new Set(ids).size, 1203, `${sort}: no repeats where many share a time`);
  }
  assert.equal(listHistory({ limit: '50' }).tasks.length, 50);
  assert.equal(walk({ limit: '401' }).length, 1203, 'a limit past the most is cut, not refused');
  // An exact last page doesn't promise another.
  assert.equal(listHistory({ q: 'status:completed "Task 120"', limit: '4' }).tasks.length, 4);
  assert.equal(listHistory({ q: '"Task 120"', limit: '4' }).next, null, '120, 1200, 1201, 1202');
});

test('work that arrives or moves while you read neither repeats nor hides a task', () => {
  clear();
  const ids = Array.from({ length: 30 }, (_, i) => add(`T${i}`, i));
  const a = listHistory({ limit: '10' });
  add('New at the top', -5);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(new Date(T0 + 60_000).toISOString(), ids[3]); // already seen: moves up
  const b = listHistory({ limit: '10', cursor: a.next });
  assert.deepEqual(b.tasks.map((t) => t.id), ids.slice(10, 20));
});

test('pinned tasks come first however old, once, and count', () => {
  clear();
  tx(() => { for (let i = 0; i < 60; i++) add(`P${i}`, i); });
  const old = add('Old but pinned', 100_000, { pinned: 1 });
  const a = listHistory({});
  assert.deepEqual(a.pinned.map((t) => t.id), [old]);
  assert.equal(a.total, 61);
  const b = listHistory({ cursor: a.next });
  assert.deepEqual(b.pinned, []);
  assert.ok(![...a.tasks, ...b.tasks].some((t) => t.id === old));
  assert.deepEqual(listHistory({ group: 'pinned' }).tasks.map((t) => t.id), [old]);
  assert.deepEqual(listHistory({ q: 'nothing-like-it' }).pinned, [], 'a pinned task that doesn’t match isn’t listed');
});

test('filters and orders', () => {
  clear();
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('Digest', 'x', 'task', '{\"every\":\"manual\"}', ?)").run(new Date().toISOString()).lastInsertRowid);
  const a = add('Alpha', 0, { took: 50, detail: { folder: '/work/site' }, tags: ['Client-A'], changes: { files: 3, added: 1, removed: 0 } });
  const b = add('Beta', 10, { runner: 'codex', took: 5, detail: { folder: '/work/api' }, status: 'failed', error: 'Out of memory' });
  const c = add('Gamma', 20, { status: 'failed', outcome: 'cancelled', error: 'Cancelled.', took: 90 });
  const d = add('Delta', 30, { status: 'failed', outcome: 'interrupted', error: 'Closed.' });
  const e = add('Some session', 40, { runner: null, integration_id: codex, kind: 'session', detail: { folder: '/work/api', tokens: 900 } });
  const team = add('Team', 50, { runner: 'team', kind: 'team', detail: { mode: 'team', goal: 'x', lineup: {}, stages: [] } });
  const all = add('Ask', 60, { runner: 'team', kind: 'team', detail: 'not json' });
  const s2 = add('Other session', 70, { runner: null, kind: 'session', detail: { tokens: 5000 } });
  db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(auto, a);
  db.prepare("INSERT INTO ratings(task_id, part, engine, value, reason, category, at) VALUES(?, 'result', 'codex', -1, 'slow', 'build', ?)").run(b, new Date().toISOString());
  const ids = (q) => walk(q);
  assert.deepEqual(ids({ group: 'failed' }), [b]);
  assert.deepEqual(ids({ group: 'stopped' }), [c, d]);
  assert.deepEqual([ids({ status: 'cancelled' }), ids({ status: 'interrupted' }), ids({ status: 'failed' })], [[c], [d], [b]]);
  assert.deepEqual(ids({ group: 'sessions' }), [e, s2]);
  assert.deepEqual(ids({ group: 'completed' }), [a, team, all]);
  assert.deepEqual(ids({ group: 'team' }), [team, all]);
  assert.deepEqual(ids({ group: 'notgood' }), [b]);
  assert.deepEqual(ids({ group: 'torate' }), buildState().tasks.filter((t) => t.to_rate).map((t) => t.id), 'as the dashboard counts them');
  assert.deepEqual(ids({ ai: 'codex' }), [b, e], 'ran here, and its own session');
  assert.deepEqual(ids({ ai: 'team' }), [team, all]);
  assert.deepEqual(ids({ folder: '/work/api' }), [b, e]);
  assert.deepEqual(ids({ tag: 'client-a' }), [a]);
  assert.deepEqual(ids({ rated: 'poor' }), [b]);
  assert.deepEqual(ids({ changed: '1' }), [a]);
  assert.deepEqual(ids({ automation: String(auto) }), [a]);
  assert.deepEqual(ids({ from: new Date(T0 - 25 * 60_000).toISOString(), to: new Date(T0 - 5 * 60_000).toISOString() }), [b, c]);
  assert.deepEqual(ids({ ai: 'codex', group: 'failed', folder: '/work/api' }), [b], 'together');
  assert.deepEqual(ids({ sort: 'duration' }).slice(0, 2), [c, a]);
  assert.deepEqual(ids({ sort: 'tokens' }).slice(0, 2), [s2, e], 'those with a figure first');
  assert.equal(ids({ sort: 'oldest' })[0], c, 'by when it started');
  const n = historyCounts();
  assert.deepEqual([n.all, n.failed, n.stopped, n.sessions, n.completed, n.team, n.notgood], [8, 1, 2, 2, 3, 2, 1]);
  const ch = historyChoices();
  assert.deepEqual(ch.folders.map((f) => [f.folder, f.n]), [['/work/api', 2], ['/work/site', 1]]);
  assert.deepEqual(ch.tags, [{ tag: 'Client-A', n: 1 }]);
  assert.deepEqual(ch.automations.map((x) => [x.id, x.name]), [[auto, 'Digest']]);
  assert.ok(ch.ais.some((x) => x.id === 'codex' && x.n === 2));
});

test('what isn’t a filter is refused, and nobody signed out reads anything', async () => {
  clear();
  add('x');
  for (const q of ['group=nope', 'group=constructor', 'sort=random', 'ai=__proto__', 'ai=nope', 'automation=1;drop', 'from=yesterday', 'rated=5', 'cursor=abc', 'cursor=W10', 'folder=a&folder=b', 'tool=-1']) {
    assert.equal((await get(`/api/tasks?${q}`)).status, 400, q);
  }
  const other = Buffer.from(JSON.stringify(['oldest', 'x', 1])).toString('base64url');
  assert.equal((await get(`/api/tasks?cursor=${other}`)).status, 400, 'a cursor from another order');
  assert.equal((await get('/api/tasks?limit=abc&q=%25%27%22')).status, 200);
  assert.equal((await fetch(`${base}/api/tasks`, { headers: h })).status, 401);
  const r = await get('/api/tasks?about=1');
  assert.equal(r.body.counts.all, 1);
  assert.ok(Array.isArray(r.body.choices.ais));
});

test('any task opens by its id, however old, with the same shape as in the list', async () => {
  clear();
  const old = add('The oldest', 1_000_000, { result: 'Its result', detail: { folder: '/work/site', access: 'edit' } });
  tx(() => { for (let i = 0; i < 1100; i++) add(`N${i}`, i); });
  assert.ok(!buildState().tasks.some((t) => t.id === old), 'older than the dashboard carries');
  const r = await get(`/api/tasks/${old}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.task.name, 'The oldest');
  assert.equal(r.body.task.has_result, true);
  assert.equal(r.body.task.folder, '/work/site');
  assert.deepEqual(Object.keys(r.body.task).sort(), Object.keys(buildState().tasks[0]).sort());
  assert.equal(taskById(999_999), null);
  assert.equal((await get('/api/tasks/999999')).status, 404);
});

test('a search box’s words, phrases, exclusions and operators', () => {
  const p = (s) => { const { terms, not, fields } = parseQuery(s); return { terms, not, fields }; };
  assert.deepEqual(p('fix "log in" -draft'), { terms: ['fix', 'log in'], not: ['draft'], fields: {} });
  assert.deepEqual(p('tag:"client a" is:pinned'), { terms: [], not: [], fields: { tag: ['client a'], is: ['pinned'] } });
  assert.deepEqual(p('C:\\work https://x.y status:nope before:soon'), { terms: ['C:\\work', 'https://x.y', 'status:nope', 'before:soon'], not: [], fields: {} }, 'not operators: searched as typed');
  assert.deepEqual(p('constructor:x'), { terms: ['constructor:x'], not: [], fields: {} });
  assert.deepEqual(p('"open'), { terms: ['"open'], not: [], fields: {} });
  assert.deepEqual(p(null), { terms: [], not: [], fields: {} });
  assert.ok(p('a '.repeat(100)).terms.length <= 8);

  clear();
  const a = add('Invoice export', 0, { result: 'Wrote the CSV writer.', tags: ['billing'], detail: { folder: '/work/shop' }, changes: { files: 1 } });
  const b = add('Invoice draft', 10, { runner: 'codex', status: 'failed', error: 'The CSV broke.' });
  const c = add('Old invoice', 60 * 24 * 60, { note: 'client-b asked' });
  db.prepare("INSERT INTO task_changes(task_id, path, change, diff) VALUES(?, 'src/csv-writer.js', 'added', '@@ -0,0 +1,2 @@\n+const quoteCells = true;\n+export {};')").run(a);
  const ids = (q) => listHistory({ q }).tasks.map((t) => t.id);
  assert.deepEqual(ids('invoice csv'), [a, b], 'both words, in different places');
  assert.deepEqual(ids('invoice -draft'), [a, c]);
  assert.deepEqual(ids('"invoice draft"'), [b]);
  assert.deepEqual(ids('tag:billing'), [a]);
  assert.deepEqual(ids('ai:codex'), [b]);
  assert.deepEqual(ids('status:failed'), [b]);
  assert.deepEqual(ids('folder:shop'), [a]);
  assert.deepEqual(ids('file:csv-writer'), [a]);
  assert.deepEqual(ids('is:changed'), [a]);
  assert.deepEqual(ids('invoice before:2026-05-01'), [c]);
  assert.deepEqual(ids('after:2026-05-01 status:completed'), [a]);
  const m = listHistory({ q: 'csv' });
  assert.deepEqual(m.terms, ['csv']);
  assert.deepEqual(m.tasks[0].match, { where: 'Result', snippet: 'Wrote the CSV writer.' });
  assert.equal(m.total, null, 'not counted');

  const find = (q) => searchEverything(q).results.map((r) => [r.kind, r.id, r.where]);
  assert.deepEqual(find('invoice csv -broke'), [['task', a, 'Name']]);
  assert.deepEqual(find('quoteCells'), [['file', a, 'Change by “Invoice export”']], 'a line a task wrote');
  assert.equal(searchEverything('quotecells').results[0].snippet, '+const quoteCells = true;');
  assert.deepEqual(find('tag:billing'), [['task', a, 'Task']]);
  assert.deepEqual(find('file:csv-writer').map((r) => r[0]), ['task', 'file']);
  setRaw('standing', { general: 'Always answer in Danish.', projects: [{ folder: '/work/shop', text: 'Use tabs, never spaces.' }] });
  assert.deepEqual(find('danish'), [['standing', null, 'For every AI']]);
  assert.deepEqual(find('tabs never'), [['standing', '/work/shop', 'Project instructions']]);
  assert.deepEqual(searchEverything('danish').terms, ['danish']);
});

test('search finds projects, AIs by name, and why an automation didn’t run', () => {
  clear();
  setRaw('standing', { general: '', projects: [] });
  add('A', 0, { runner: 'codex', detail: { folder: '/work/heron-site' } });
  add('B', 5, { runner: 'codex', detail: { folder: '/work/heron-site' } });
  add('C', 9, { detail: { folder: 'C:\\Code\\Otter\\' } });
  add('D', 12);
  const now = new Date().toISOString();
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('Digest', 'x', 'task', '{\"every\":\"manual\"}', ?)").run(now).lastInsertRowid);
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO automation_log(automation_id, at, kind, reason) VALUES(?, ?, 'missed', 'The computer was asleep.')").run(auto, now);
  const find = (q) => searchEverything(q).results.map((r) => [r.kind, r.id, r.where]);
  assert.deepEqual(find('heron'), [['project', '/work/heron-site', 'Project, 2 tasks']]);
  assert.deepEqual(find('otter'), [['project', 'C:\\Code\\Otter\\', 'Project, 1 task']]);
  assert.deepEqual(find('work'), [], 'not every project under a folder of that name');
  assert.deepEqual(find('codex'), [['ai', 'codex', '2 tasks']]);
  assert.deepEqual(find('asleep'), [['automation-history', auto, 'Automation history']], 'once per automation');
  assert.deepEqual(find('heron -site'), []);
});

test('how many tasks a clean-up would delete is counted over all of them', async () => {
  clear();
  tx(() => { for (let i = 0; i < 700; i++) add(`N${i}`, i); });
  add('Pinned', 0, { pinned: 1 });
  add('Session', 0, { kind: 'session', runner: null });
  db.prepare("UPDATE tasks SET finished_at = '2020-01-01T00:00:00.000Z'").run();
  assert.deepEqual(await get('/api/privacy/old-work?days=90'), { status: 200, body: { tasks: 700 } });
  assert.equal((await get('/api/privacy/old-work?days=0')).status, 400);
  assert.equal((await get('/api/privacy/old-work?days=x')).status, 400);
});

test('a kind with many matches leaves room for the others', () => {
  clear();
  const now = new Date().toISOString();
  tx(() => {
    for (let i = 0; i < 40; i++) add(`Walrus ${i}`, i);
    for (let i = 0; i < 40; i++) db.prepare("INSERT INTO assistant_threads(title, messages, created_at, updated_at) VALUES('Walrus chat', '[]', ?, ?)").run(now, now);
  });
  db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('Walrus watch', 'x', 'task', '{\"every\":\"manual\"}', ?)").run(now);
  assert.ok(searchEverything('walrus').results.some((r) => r.kind === 'automation'));
});

test('the assistant’s tools see every task too', () => {
  clear();
  const old = add('Ancient', 1_000_000, { status: 'failed', error: 'x' });
  tx(() => { for (let i = 0; i < 1100; i++) add(`N${i}`, i); });
  const run = (name, input) => READ_TOOLS.find((t) => t.name === name).run(input);
  assert.equal(run('get_task', { task_id: old }).name, 'Ancient');
  const failed = run('list_tasks', { status: 'failed' });
  assert.deepEqual([failed.total, failed.tasks.map((t) => t.id)], [1, [old]]);
  assert.equal(run('list_tasks', { status: 'all', limit: 5 }).tasks.length, 5);
});

test('Overview counts everything to rate, not only the tasks the state lists', () => {
  clear();
  tx(() => { for (let i = 0; i < 620; i++) add(`Old ${i}`, i); });
  const at = new Date(Date.now() - 86_400_000).toISOString();
  add('Recent', 0, { finished_at: at, updated_at: at });
  add('Recent team with nothing to rate', 0, { runner: 'team', kind: 'team', finished_at: at, updated_at: at, detail: { mode: 'team', stages: [] } });
  const s = buildState();
  assert.ok(s.tasks.length < 600);
  assert.equal(s.stats.to_rate, 621);
  assert.equal(s.stats.to_rate, historyCounts().torate);
  assert.equal(s.stats.to_rate_recent, 1);
  assert.equal(s.stats.not_good, 0);
  const id = s.tasks.find((t) => t.name === 'Recent').id;
  db.prepare("INSERT INTO ratings(task_id, part, engine, category, value, at) VALUES(?, 'result', 'claude-code', 'general', -1, ?)").run(id, at);
  const after = buildState().stats;
  assert.deepEqual([after.to_rate, after.to_rate_recent, after.not_good], [620, 0, 1], 'and a rating shows at once');
});
