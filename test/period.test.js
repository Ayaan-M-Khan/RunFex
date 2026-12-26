// "Over time" on Statistics: the period, the one before it, each split, and the CSV files. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-period-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db } = await import('../server/db.js');
const { PERIODS, VIEWS, buildPeriod, cleanPeriod, historyCsv, periodCsv } = await import('../server/period.js');
const { demoSource } = await import('../server/demo-period.js');
const { demoStats } = await import('../server/demo.js');
const demoPeriod = (q, now) => buildPeriod(q, now, demoSource(now));
const { csvCell } = await import('../server/stats.js');
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const NOW = new Date('2026-10-20T18:00:00.000Z');
const on = (day, min = 0) => new Date(Date.parse(`${day}T12:00:00.000Z`) + min * 60_000).toISOString();
const get = (days = 30, project = null) => buildPeriod({ days, project }, NOW);
let own;

test('with nothing yet: zero runs, missing figures and an empty table each, never made-up numbers', () => {
  const p = get();
  assert.deepEqual([p.totals.runs, p.totals.success_pct, p.totals.median_ms, p.totals.mean_ms, p.totals.tokens, p.totals.cost_usd], [0, null, null, null, null, null]);
  assert.equal(p.comparable, false);
  assert.equal(p.history_from, null);
  for (const v of VIEWS) assert.equal(p[v].length, v === 'months' ? 1 : 0, v);
  assert.equal(p.trend.points.length, 30);
});

test('counts the period, the one before it, and each split', () => {
  const tool = db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)");
  own = Number(tool.run('claude-assistant', 'Assistant', on('2026-08-01')).lastInsertRowid);
  const api = Number(tool.run('anthropic', '=Claude API', on('2026-08-01')).lastInsertRowid);
  const cli = Number(tool.run('codex', 'Codex', on('2026-08-01')).lastInsertRowid);
  const add = (day, min, f = {}) => {
    const row = { integration_id: own, external_id: crypto.randomUUID(), name: 'Work', status: 'completed', runner: 'codex', started_at: on(day), finished_at: on(day, min), created_at: on(day), updated_at: on(day, min), ...f };
    return Number(db.prepare(`INSERT INTO tasks(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row)).lastInsertRowid);
  };
  const site = JSON.stringify({ folder: 'C:\\Work\\Site' });
  const a = add('2026-10-20', 10, { detail: site, description: 'SECRET PROMPT', result: 'SECRET RESULT', note: 'SECRET NOTE', name: '=cmd() sk-ant-api03-abcdefghijklmnop', tags: '["alpha"]' });
  const b = add('2026-10-19', 30, { detail: JSON.stringify({ folder: 'c:\\work\\site\\' }) });
  add('2026-10-18', 5, { status: 'failed', error: 'SECRET ERROR' });
  add('2026-10-18', 1, { status: 'failed', outcome: 'cancelled', error: 'Cancelled from RunFex.' });
  add('2026-10-10', 60, { runner: 'team', kind: 'team', detail: JSON.stringify({ mode: 'team', folder: '/home/me/api', stages: [
    { key: 'build', label: 'Build', role: 'builder', engine: 'claude-code', status: 'done', started_at: on('2026-10-10'), finished_at: on('2026-10-10', 20) },
    { key: 'review', label: 'Review', role: 'reviewer', engine: 'codex', status: 'done', verdict: 'approve', started_at: on('2026-10-10', 20), finished_at: on('2026-10-10', 30) }] }) });
  add('2026-09-05', 10); // in the 30 days before
  add('2026-08-02', 10); // older than both
  add('2026-10-15', 0, { integration_id: cli, runner: null, kind: 'session', external_id: 'session:1', name: 'SECRET FIRST MESSAGE', detail: JSON.stringify({ folder: 'C:\\Work\\Site', tokens: 500 }) });
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('Nightly', 'x', 'task', '{\"every\":\"manual\"}', ?)").run(on('2026-08-01')).lastInsertRowid);
  for (const t of [a, b]) db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(auto, t);
  db.prepare("INSERT INTO ratings(task_id, part, engine, category, value, at) VALUES(?, 'result', 'codex', 'code', 1, ?)").run(a, on('2026-10-20'));
  const use = db.prepare('INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, requests, cost_usd) VALUES(?, ?, \'m\', ?, ?, ?, ?)');
  use.run(api, '2026-10-18', 'api', 1000, 10, 2.5);
  use.run(api, '2026-09-10', 'api', 800, null, null);
  use.run(api, '2026-08-05', 'api', 5, 1, 0);
  use.run(own, '2026-10-18', 'app', 300, 3, null);

  const route = db.prepare("INSERT INTO routing_log(at, kind, category, engine, why, preview) VALUES(?, 'chat', ?, ?, 'why', 'SECRET PREVIEW')");
  for (const [day, category, engine] of [['2026-10-20', 'code', 'codex'], ['2026-10-19', 'code', 'codex'], ['2026-10-01', 'code', 'claude-code'], ['2026-10-01', 'quick', 'codex'], ['2026-09-01', 'code', 'codex']]) route.run(on(day), category, engine);

  const p = get();
  assert.deepEqual([p.from, p.to, p.previous.from, p.previous.to], ['2026-09-21', '2026-10-20', '2026-08-22', '2026-09-20']);
  assert.deepEqual([p.totals.runs, p.totals.ok, p.totals.failed, p.totals.stopped, p.totals.success_pct], [4, 3, 1, 1, 75]);
  assert.equal(p.totals.median_ms, 30 * 60_000);
  assert.equal(p.totals.mean_ms, 2_000_000);
  assert.deepEqual([p.totals.tokens, p.totals.requests, p.totals.cost_usd], [1000, 10, 2.5], 'the assistant’s own requests are in the Claude API’s');
  assert.deepEqual([p.before.runs, p.before.tokens, p.before.requests, p.before.cost_usd], [1, 800, null, null]);
  assert.equal(p.comparable, true);
  assert.equal(p.trend.points.reduce((n, x) => n + x.completed + x.failed, 0), 4);

  assert.deepEqual(p.ais.map((x) => [x.name, x.runs, x.failed]), [['Codex', 4, 1], ['Claude Code', 1, 0]]);
  assert.deepEqual(p.projects.map((x) => [x.name, x.runs, x.sessions, x.session_tokens]), [['Site', 2, 1, 500], ['api', 1, 0, null]], 'a Windows folder is one project however it’s written');
  assert.deepEqual(p.automations.map((x) => [x.name, x.runs, x.median_ms, x.rated_good]), [['Nightly', 2, 20 * 60_000, 1]]);
  assert.deepEqual(p.teams.map((x) => [x.name, x.runs, x.passed, x.reviewed]), [['AI team', 1, 1, 1]]);
  assert.deepEqual(p.tools.map((x) => [x.name, x.tokens, x.counted_elsewhere]), [['=Claude API', 1000, false], ['Assistant', 300, true]]);
  assert.deepEqual(p.tools.map((x) => x.origin), [['api'], ['app']], 'who counted each figure');
  assert.deepEqual(p.routing.map((x) => [x.kind, x.name, x.requests, Math.round(x.share_pct)]), [['Coding', 'Codex', 2, 67], ['Coding', 'Claude Code', 1, 33], ['Quick question', 'Codex', 1, 100]]);
  assert.equal(p.routing_from, null);
  const day = (d) => p.trend.points.find((x) => x.from === d);
  assert.deepEqual([day('2026-10-18').tokens, day('2026-10-18').cost_usd, day('2026-10-17').tokens, day('2026-10-17').cost_usd], [1000, 2.5, null, null], 'a day nothing reported is missing, not zero');
  assert.equal(p.ais.find((x) => x.name === 'Codex').median_ms, 10 * 60_000, 'times are of work that succeeded, as in every other split');
  assert.deepEqual(p.months.map((m) => [m.month, m.runs, m.runs_change]), [['2026-10', 4, 3], ['2026-09', 1, null], ['2026-08', 1, null]], 'no change from a month that isn’t all on record');
});

test('longer periods are cut into weeks and months that cover every day once', () => {
  for (const [days, unit] of [[7, 'day'], [30, 'day'], [90, 'week'], [365, 'month']]) {
    const { trend, from, to, totals } = get(days);
    assert.equal(trend.unit, unit);
    assert.equal(trend.points[0].from, from);
    assert.equal(trend.points.at(-1).to, to);
    trend.points.slice(1).forEach((x, i) => assert.equal(Date.parse(x.from) - Date.parse(trend.points[i].to), 86_400_000));
    assert.equal(trend.points.reduce((n, x) => n + x.completed + x.failed, 0), totals.runs);
  }
  assert.equal(get(365).comparable, false, 'there isn’t a year before to compare with');
});

test('one project: its own work, and no usage, which isn’t split by project', () => {
  const p = get(30, 'C:\\WORK\\site');
  assert.deepEqual([p.totals.runs, p.totals.tokens, p.tools.length, p.months[0].tokens], [2, null, 0, null]);
  assert.deepEqual([p.routing.length, p.trend.points.some((x) => x.tokens != null)], [0, false]);
  assert.deepEqual(p.projects.map((x) => x.name), ['Site']);
  assert.equal(p.projects_list.length, 2, 'the others can still be chosen');
});

test('the task history file leaves out what you asked, results, errors, notes, sessions, paths and keys', () => {
  const csv = historyCsv({ days: 30, project: null }, NOW);
  const rows = csv.trim().split('\r\n');
  assert.equal(rows.length, 6);
  assert.doesNotMatch(csv, /SECRET|sk-ant|C:\\/);
  assert.match(rows[1], /,'=cmd\(\) \[key removed\],completed,Assistant,Codex,/, 'a name that looks like a formula can’t run');
  assert.match(rows[1], /,Site,Nightly,.*,600,,alpha,Good$/);
  assert.match(csv, /,stopped,/);
  assert.equal(historyCsv({ days: 30, project: '/home/me/api' }, NOW).trim().split('\r\n').length, 2);
});

test('a name that is only your request is left out of the task history file, and so is a follow-up’s', () => {
  const add = (f) => {
    const row = { integration_id: own, external_id: crypto.randomUUID(), status: 'completed', kind: 'team', runner: 'team', started_at: on('2026-10-20'), finished_at: on('2026-10-20', 5), created_at: on('2026-10-20'), updated_at: on('2026-10-20', 5), ...f };
    return Number(db.prepare(`INSERT INTO tasks(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row)).lastInsertRowid);
  };
  const long = `PRIVATE ${'word '.repeat(40)}`;
  const ids = [add({ name: long.slice(0, 80), description: `${long}\nmore` }), add({ name: 'PRIVATE short ask', description: 'PRIVATE   short ask\n\nFolder: /x' }), add({ name: 'My own name', description: 'Do it' })];
  const then = (previous, name) => add({ name, description: 'shorter', detail: JSON.stringify({ mode: 'team', previous: { task_id: previous, name: 'x', request: 'x' } }) });
  ids.push(then(ids[1], 'Follow-up: PRIVATE short ask'));
  ids.push(then(ids[3], 'Follow-up: PRIVATE short ask'), then(999_999, 'Follow-up: PRIVATE gone'), then(ids[2], 'Follow-up: My own name'));
  const csv = historyCsv({ days: 7, project: null }, NOW);
  db.prepare(`DELETE FROM tasks WHERE id IN (${ids})`).run();
  assert.doesNotMatch(csv, /PRIVATE/);
  assert.equal(csv.match(/\(your request, left out\)/g).length, 5);
  assert.match(csv, /,Follow-up: My own name,/);
});

test('each table as CSV: same rows, an empty cell for a missing figure, no formulas', () => {
  const p = get();
  for (const v of VIEWS) assert.equal(periodCsv(p, v).trim().split('\r\n').length, p[v].length + 1, v);
  assert.match(periodCsv(p, 'tools'), /\r\n2026-09-21,2026-10-20,'=Claude API,its provider,1000,10,2.5,yes\r\n/);
  assert.match(periodCsv(p, 'tools'), /Assistant,"?RunFex, from each reply"?,300,3,,in the Claude API’s\r\n/);
  assert.doesNotMatch(periodCsv(p, 'projects'), /C:\\/);
  assert.equal(csvCell(-5), '-5', 'a negative number is a number');
  assert.equal(csvCell('-5+cmd'), "'-5+cmd");
  for (const bad of ['=1', '+1', '@SUM(1)', '\t=1', '  =1', '＝1', '\n=1']) assert.match(csvCell(bad), /^"?'/, JSON.stringify(bad));
  assert.equal(csvCell('a;=1'), '"a;=1"', 'quoted, so a spreadsheet that splits on semicolons keeps one cell');
  const key = { ...p, automations: [{ ...p.automations[0], name: 'Use sk-ant-api03-abcdefghijklmnop' }] };
  assert.match(periodCsv(key, 'automations'), /Use \[key removed\]/);
});

test('only known periods are accepted, and the demo has the same shape', () => {
  assert.throws(() => cleanPeriod({ days: '31' }), /Choose a period/);
  assert.throws(() => cleanPeriod({ project: ['x'] }), /Choose one/);
  assert.deepEqual(cleanPeriod({}), { days: 30, project: null });
  assert.deepEqual(cleanPeriod({ project: '' }), { days: 30, project: null });
  const keys = (o) => Object.keys(o).sort();
  for (const days of PERIODS) {
    const demo = demoPeriod({ days, project: null }, NOW);
    const real = get(days);
    assert.deepEqual(keys(demo).filter((k) => k !== 'demo'), keys(real));
    assert.deepEqual(keys(demo.totals), keys(real.totals));
    assert.equal(demo.trend.unit, real.trend.unit);
    assert.equal(demo.trend.points.length, real.trend.points.length);
    for (const v of VIEWS) assert.equal(periodCsv(demo, v).trim().split('\r\n').length, demo[v].length + 1);
  }
});

test('the demo’s figures agree with each other, on any day', () => {
  for (const at of ['2026-10-20T18:00:00.000Z', '2026-12-26T00:03:00.000Z', '2026-03-01T12:00:00.000Z', '2026-07-31T23:59:00.000Z']) {
    const now = new Date(at);
    const s = demoStats(now);
    const total = (list, k) => list.reduce((a, x) => a + x[k], 0);
    for (const days of PERIODS) {
      const d = demoPeriod({ days, project: null }, now);
      const teams = Object.fromEntries(d.teams.map((t) => [t.mode, t]));
      const single = d.totals.runs - total(d.teams, 'runs');
      // Ask all is three answers and one that combines them; an AI team is a plan, a build and, once built, a review.
      assert.equal(total(d.ais, 'runs'), single + 4 * (teams.compare?.runs ?? 0) + 3 * (teams.team?.runs ?? 0) - (teams.team?.failed ?? 0));
      assert.equal(total(d.ais, 'failed'), d.totals.failed);
      assert.equal(d.trend.points.reduce((n, p) => n + p.completed + p.failed, 0), d.totals.runs);
      for (const v of ['projects', 'automations']) assert.ok(total(d[v], 'runs') <= d.totals.runs, v);
      assert.equal(total(d.tools, 'tokens'), d.totals.tokens);
      if (d.projects[0]) assert.equal(demoPeriod({ days, project: d.projects[0].folder }, now).totals.runs, d.projects[0].runs);
      if (days === 7) assert.deepEqual([s.week.completed, s.week.failed, s.week.tokens, s.week.automation_runs], [d.totals.ok, d.totals.failed, d.totals.tokens, total(d.automations, 'runs')]);
      if (days === 30) {
        assert.deepEqual(s.performance.map((x) => [x.id, x.runs, x.ok]), d.ais.map((x) => [x.id, x.runs, x.ok]));
        assert.equal(s.asks.total, total(d.routing, 'requests'));
        assert.deepEqual([s.totals.runs_mtd, s.totals.tokens_mtd], [d.months[0].runs, d.months[0].tokens]);
      }
      const newest = demoSource(now).work('2000-01-01', '9999-01-01').map((t) => t.finished_at).sort().at(-1);
      assert.ok(newest <= at, 'nothing finished in the future');
    }
  }
});

test('over the web: signed in only, tables and files answer, and a wrong choice is explained', async () => {
  const { startServer } = await import('../server/app.js');
  const srv = await startServer({ port: 0 });
  try {
    let cookie = '';
    const get = (url) => fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { 'x-acc-request': '1', cookie } });
    for (const url of ['/api/stats/period', '/api/stats/period/csv?by=ais', '/api/stats/history/csv', '/api/demo/stats/period']) assert.equal((await get(url)).status, 401, url);
    const made = await fetch(`http://127.0.0.1:${srv.port}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-acc-request': '1' }, body: JSON.stringify({ username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode }) });
    assert.equal(made.status, 200);
    cookie = made.headers.get('set-cookie').split(';')[0];
    const real = await (await get('/api/stats/period?days=7')).json();
    assert.deepEqual([real.days, real.demo], [7, undefined]);
    assert.equal((await (await get('/api/demo/stats/period?days=90')).json()).demo, true);
    for (const [url, name] of [...VIEWS.map((v) => [`/api/stats/period/csv?days=365&by=${v}`, `RunFex-statistics-${v}-`]), ['/api/stats/history/csv?days=365', 'RunFex-tasks-']]) {
      const r = await get(url);
      assert.equal(r.status, 200, url);
      assert.match(r.headers.get('content-type'), /^text\/csv/);
      assert.ok(r.headers.get('content-disposition').includes(`filename="${name}`), url);
    }
    for (const url of ['/api/stats/period?days=31', '/api/stats/period/csv?by=constructor', '/api/stats/period?project=a&project=b', '/api/stats/history/csv?days=x']) {
      const r = await get(url);
      assert.equal(r.status, 400, url);
      assert.match((await r.json()).error, /^Choose/);
    }
  } finally {
    srv.close();
  }
});
