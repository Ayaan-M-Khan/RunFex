// Figures that must stay right however much there is to count: medians, the dashboard past 500 live or pinned tasks,
// cancelled work, usage reported twice, and figures nobody reported. Runs in its own process.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.TZ = 'America/Chicago'; // a day here isn't a UTC day
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-accuracy-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db, tx } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { buildStats } = await import('../server/stats.js');
const { listAutomations } = await import('../server/automations.js');
const { recordUsage } = await import('../server/claude.js');
const { mapCostRow, mapUsageRow } = await import('../server/adapters/anthropic.js');
const { mapCostBuckets, mapUsageBuckets } = await import('../server/adapters/openai.js');
const util = await import('../server/util.js');
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const NOW = new Date('2026-10-05T18:00:00.000Z');
const at = (min) => new Date(NOW.getTime() - min * 60_000).toISOString();
const addTool = (adapter, enabled = 1) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at, enabled) VALUES(?, ?, 'ok', ?, ?)").run(adapter, adapter, at(0), enabled).lastInsertRowid);
let seq = 0;
const addTask = (tool, status, f = {}) => {
  const row = { integration_id: tool, external_id: `t${++seq}`, name: f.name ?? 'Test', status, created_at: at(60), updated_at: at(60), finished_at: ['completed', 'failed'].includes(status) ? at(60) : null, ...f };
  return Number(db.prepare(`INSERT INTO tasks(${Object.keys(row).join(', ')}) VALUES(${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
};
const addUsage = (tool, day, f, source = 'api') => db.prepare(`INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, cost_usd)
  VALUES(?, ?, 'm', ?, ?, ?, ?, ?, ?, ?)`).run(tool, day, source, f.input ?? null, f.output ?? null, f.read ?? null, f.write ?? null, f.requests ?? null, f.cost ?? null);

beforeEach(() => {
  for (const t of ['automations', 'integrations', 'usage_daily', 'tasks']) db.exec(`DELETE FROM ${t}`);
});

test('median: the middle value, the average of two, null for none, and it leaves its input alone', () => {
  const { median } = util;
  assert.equal(median([]), null);
  assert.equal(median([7]), 7);
  assert.equal(median([30, 10]), 20);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([0, 0, 10, 10]), 5, 'a zero is a value');
  assert.equal(median([10, null, undefined, NaN, Infinity, 'x', 30]), 20, 'only real numbers count');
  assert.equal(median([null, NaN]), null);
  const xs = [3, 1, 2];
  median(xs);
  assert.deepEqual(xs, [3, 1, 2]);
});

test('runMs: how long a run took, or null when its times can’t say', () => {
  const { runMs } = util;
  assert.equal(runMs({ started_at: at(10), finished_at: at(9) }), 60_000);
  assert.equal(runMs({ started_at: at(9), finished_at: at(9) }), null, 'a tool that reports one time for both didn’t time it');
  assert.equal(runMs({ started_at: at(9), finished_at: at(10) }), null);
  assert.equal(runMs({ started_at: null, finished_at: at(10) }), null);
  assert.equal(runMs({ started_at: 'soon', finished_at: at(10) }), null);
});

test('automation runs and syncs of 10 and 30 seconds usually take 20', () => {
  const tool = addTool('claude-assistant');
  const auto = Number(db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('A', 'x', 'task', '{\"every\":\"manual\"}', ?)").run(at(0)).lastInsertRowid);
  for (const s of [10, 30]) {
    const id = addTask(tool, 'completed', { runner: 'codex', started_at: at(60), finished_at: new Date(Date.parse(at(60)) + s * 1000).toISOString() });
    db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(auto, id);
  }
  assert.equal(listAutomations()[0].run_record.typical_ms, 20_000);
  const local = addTool('codex');
  for (const ms of [10_000, 30_000]) db.prepare('INSERT INTO sync_log(integration_id, at, ok, ms) VALUES(?, ?, 1, ?)').run(local, at(1), ms);
  assert.equal(buildState(NOW).tools.find((t) => t.id === local).sync_record.typical_ms, 20_000);
});

test('hundreds of running tasks don’t hide what’s queued, scheduled soonest or pinned', () => {
  const a = addTool('custom-agent');
  const quiet = addTool('custom-agent');
  const old = { updated_at: at(9000), created_at: at(9000) };
  let pinned, queued, soon, live;
  tx(() => {
    pinned = addTask(a, 'completed', { ...old, pinned: 1, finished_at: at(9000) });
    queued = addTask(a, 'queued', old);
    soon = addTask(a, 'scheduled', { ...old, scheduled_for: at(-5) });
    live = addTask(quiet, 'running', { ...old, name: 'Quiet work' });
    for (let i = 0; i < 700; i++) addTask(a, 'running', { updated_at: at(1) });
    for (let i = 0; i < 700; i++) addTask(a, 'scheduled', { updated_at: at(2), scheduled_for: at(-600 - i) });
    for (let i = 0; i < 600; i++) addTask(a, 'completed', { updated_at: at(0) });
  });
  const s = buildState(NOW);
  const ids = new Set(s.tasks.map((t) => t.id));
  assert.equal(ids.size, s.tasks.length, 'nothing is listed twice');
  assert.deepEqual([s.stats.running, s.stats.queued, s.stats.scheduled], [701, 1, 701]);
  for (const [name, id] of Object.entries({ pinned, queued, soon })) assert.ok(ids.has(id), `${name} is listed`);
  assert.ok(s.tasks.length <= 1500, `the list stays bounded (${s.tasks.length})`);
  assert.equal(s.upcoming[0].id, soon, 'the soonest comes first');
  const tool = s.tools.find((t) => t.id === quiet);
  assert.deepEqual([tool.active, tool.current_activity, tool.last_activity_at], [true, 'Quiet work', at(9000)], 'a tool’s activity doesn’t depend on which tasks are listed');
  assert.ok(live);
});

test('Completed and failed today follow this computer’s day, and stopping a task isn’t a failure', () => {
  const a = addTool('claude-assistant');
  const night = new Date('2026-10-06T02:00:00.000Z'); // 9 pm on the 5th in Chicago
  addTask(a, 'completed', { runner: 'codex', finished_at: '2026-10-05T15:00:00.000Z' });
  addTask(a, 'completed', { runner: 'codex', finished_at: '2026-10-06T01:00:00.000Z' });
  addTask(a, 'completed', { runner: 'codex', finished_at: '2026-10-05T03:00:00.000Z' }); // the evening before
  addTask(a, 'failed', { runner: 'codex', finished_at: '2026-10-05T16:00:00.000Z', error: 'Broke.' });
  addTask(a, 'failed', { runner: 'codex', finished_at: '2026-10-05T16:00:00.000Z', error: 'Cancelled from RunFex.', outcome: 'cancelled' });
  const s = buildState(night).stats;
  assert.deepEqual([s.completed_today, s.failed_today], [2, 1]);
  const st = buildStats(night);
  assert.equal(st.week.failed, 1);
  assert.equal(st.activity.reduce((n, d) => n + d.failed, 0), 1);
  assert.equal(st.totals.runs_mtd, 4);
  assert.equal(st.totals.success_pct, 75);
  assert.equal(st.performance[0].runs, 4, 'the same runs the total counts');
});

test('on the 31st, runs from the 1st still count this month', () => {
  const a = addTool('claude-assistant');
  addTask(a, 'completed', { runner: 'codex', finished_at: '2026-10-01T15:00:00.000Z' });
  addTask(a, 'completed', { runner: 'codex', finished_at: '2026-10-31T15:00:00.000Z' });
  assert.equal(buildStats(new Date('2026-10-31T18:00:00.000Z')).totals.runs_mtd, 2);
});

test('Statistics counts the assistant’s Claude requests once, leaves out tools that are off, and agrees with the dashboard', () => {
  const day = '2026-10-05';
  addUsage(addTool('anthropic'), day, { input: 1000, requests: 10 });
  addUsage(addTool('claude-assistant'), day, { input: 400, requests: 4 }, 'app');
  addUsage(addTool('openai', 0), day, { input: 9999, requests: 99 });
  const st = buildStats(NOW);
  const s = buildState(NOW).stats;
  assert.deepEqual([s.tokens_mtd, s.requests_mtd], [1000, 10]);
  assert.deepEqual([st.totals.tokens_mtd, st.totals.requests_mtd], [1000, 10]);
  assert.deepEqual([st.daily.at(-1).tokens, st.daily.at(-1).requests], [1000, 10]);
  assert.equal(st.totals.busiest_day.tokens, 1000);
  assert.equal(st.week.tokens, 1000);
  assert.deepEqual(st.share.map((x) => [x.adapter, x.share]), [['anthropic', 100]]);
});

test('a figure nobody reported stays missing; a reported zero is zero', () => {
  recordUsage({ input_tokens: 10, output_tokens: 2 }, 'x');
  recordUsage({ input_tokens: 10, output_tokens: 2 }, 'x');
  const r = db.prepare("SELECT * FROM usage_daily WHERE source = 'app'").get();
  assert.deepEqual([r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens, r.requests], [20, 4, null, null, 2]);
  recordUsage({ input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 5 }, 'x');
  assert.equal(db.prepare("SELECT cache_read_tokens AS n FROM usage_daily WHERE source = 'app'").get().n, 5);

  const t = Date.parse('2026-10-05T00:00:00Z') / 1000;
  assert.deepEqual(mapUsageBuckets([{ start_time: t, results: [{ input_tokens: 5 }] }]),
    [{ day: '2026-10-05', model: '(all models)', input_tokens: 5, cache_read_tokens: null, output_tokens: null, requests: null }]);
  assert.equal(mapCostBuckets([{ start_time: t, results: [] }])[0].cost_usd, 0, 'a day with no spend is a reported zero');
  assert.equal(mapCostBuckets([{ start_time: t, results: [{}] }])[0].cost_usd, null);
  assert.equal(mapCostRow({ starting_at: '2026-10-05T00:00:00Z' }).cost_usd, null);
  assert.equal(mapCostRow({ starting_at: '2026-10-05T00:00:00Z', cost: { amount: '250' } }).cost_usd, 2.5);
  assert.ok(mapUsageRow);
});

test('steps a resumed AI team kept from its first attempt count once', () => {
  const a = addTool('claude-assistant');
  const stage = (key, role, f) => ({ key, role, engine: 'codex', status: 'done', started_at: at(60), finished_at: at(55), ...f });
  const team = (status, stages) => addTask(a, status, { kind: 'team', runner: 'team', detail: JSON.stringify({ mode: 'team', stages }) });
  team('failed', [stage('plan', 'planner'), stage('build', 'builder', { status: 'failed' })]);
  team('completed', [stage('plan', 'planner', { kept: true }), stage('build', 'builder')]);
  const p = buildStats(NOW).performance[0];
  assert.deepEqual([p.runs, p.ok, p.failed], [3, 2, 1]);
});
