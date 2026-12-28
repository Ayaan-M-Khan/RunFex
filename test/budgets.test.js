// Limits (server/budgets.js) and what they're counted from (server/run-usage.js): each scope and measure, what isn't
// reported, what happens at a limit, alerts once per level and period, backups, older databases and permissions. Real
// database, a fake Claude Code, no network.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-budgets-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

const { db, getRaw, getSettings, setRaw } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { LOCAL_ADAPTERS, claudeCode, codex } = await import('../server/adapters/local.js');
const { startServer } = await import('../server/app.js');
const { BudgetError, budgetView, checkBudgets, createBudget, evaluateBudgets, listBudgets, updateBudget, usedOf } = await import('../server/budgets.js');
const { noteRun, noteTask, usageOfTask } = await import('../server/run-usage.js');
const { deleteTask, retryClaudeTask, startClaudeTask } = await import('../server/runner.js');
const { resumePoint, retryTeamTask, setTeamTestHooks, startTeamTask } = await import('../server/team.js');
const { createAutomation, listAutomations, runAutomation, runDueAutomations } = await import('../server/automations.js');
const { previewAutomation } = await import('../server/automation-preview.js');
const { assistantIntegration } = await import('../server/claude.js');
const { ACTION_TOOLS } = await import('../server/assistant-tools.js');
const { makeBackup, previewBackup, restoreBackup } = await import('../server/backup.js');
const { applySettings } = await import('../server/settings-rules.js');
const { cleanUsage, utcDay } = await import('../server/util.js');

for (const a of LOCAL_ADAPTERS) a.resolve = () => null;
claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let cookie = '';
const call = async (method, url, body, extra = {}) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie, ...extra }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};
const now = new Date().toISOString();
const tool = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, last_sync_at, created_at) VALUES(?, ?, 'ok', ?, ?)").run(adapter, name, now, now).lastInsertRowid);
const cc = tool('claude-code', 'Claude Code');
const site = path.join(tmp, 'work', 'site');
const inner = path.join(site, 'packages', 'api');
const other = path.join(tmp, 'work', 'other');
for (const d of [inner, other]) fs.mkdirSync(d, { recursive: true });

const finished = async (id) => {
  for (let i = 0; i < 600; i++) {
    const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (t.status === 'completed' || t.status === 'failed') return t;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('It never finished.');
};
const alerts = () => db.prepare("SELECT title, body, dedupe_key FROM notifications WHERE dedupe_key LIKE 'budget%' ORDER BY id").all();
beforeEach(() => {
  setTeamTestHooks(null);
  for (const t of ['budgets', 'run_usage', 'notifications', 'usage_daily', 'automations']) db.prepare(`DELETE FROM ${t}`).run();
  setRaw('settings', {});
});
const ran = (key, { folder = null, automationId = null, engine = 'claude-code', tokens = null, at = new Date().toISOString() } = {}) => {
  noteTask({ key, folder, automationId, now: at });
  noteRun(key, engine, tokens == null ? null : cleanUsage({ input_tokens: tokens, output_tokens: 0 }));
};

test('all off by default, and a limit only takes what can really be counted', () => {
  assert.deepEqual(listBudgets(), []);
  assert.deepEqual(checkBudgets({ engines: ['claude-code'] }), []);
  const no = (b, why) => assert.throws(() => createBudget({ period: 'day', measure: 'runs', amount: 5, ...b }), why);
  no({ scope: 'everything' }, /what the limit covers/);
  no({ scope: 'overall', period: 'year' }, /a day or a month/);
  no({ scope: 'overall', measure: 'hours' }, /what the limit counts/);
  for (const amount of [0, -1, 1.5, 'abc', null, true, 1e13]) no({ scope: 'overall', amount }, /whole number above 0/);
  no({ scope: 'overall', action: 'explode' }, /what happens/);
  no({ scope: 'project' }, /project’s folder/);
  no({ scope: 'project', folder: '\\\\server\\share' }, /project’s folder/);
  no({ scope: 'project', folder: path.join(tmp, 'missing') }, /doesn’t exist/);
  no({ scope: 'automation', automation_id: 999 }, /one of your automations/);
  no({ scope: 'tool', integration_id: 999 }, /one of your tools/);
  // Nobody reports dollars for one project, automation or team, and a subscription has no price.
  no({ scope: 'project', folder: site, measure: 'usd' }, /can’t be counted in dollars/);
  no({ scope: 'team', measure: 'usd' }, /can’t be counted in dollars/);
  no({ scope: 'tool', integration_id: cc, measure: 'usd' }, /subscription, which has no price/);
  no({ scope: 'overall', measure: 'usd', period: 'month' }, /monthly dollar ceiling/);
  // A tool whose runs RunFex doesn't start, one that reports nothing, and actions that make no sense.
  const openai = tool('openai', 'OpenAI');
  const cursor = tool('cursor-cli', 'Cursor');
  no({ scope: 'tool', integration_id: openai }, /doesn’t start runs/);
  no({ scope: 'tool', integration_id: cursor, measure: 'tokens' }, /doesn’t report tokens/);
  no({ scope: 'tool', integration_id: openai, measure: 'usd', action: 'ask' }, /can’t be done/);
  no({ scope: 'tool', integration_id: cc, measure: 'tokens', action: 'pause' }, /can’t be done/);
  no({ scope: 'overall', action: 'stages' }, /can’t be done/);
  db.prepare('DELETE FROM integrations WHERE id IN (?, ?)').run(openai, cursor);
  const b = createBudget({ scope: 'overall', period: 'day', measure: 'runs', amount: 5 });
  assert.equal(b.action, 'tell');
  assert.throws(() => createBudget({ scope: 'overall', period: 'day', measure: 'runs', amount: 9 }), /already a limit like that/);
});

test('runs are counted exactly per project and automation, and deleting a task gives nothing back', () => {
  const a = createAutomation({ name: 'Nightly', prompt: 'x', mode: 'task', schedule: { every: 'day', at: '03:00' } });
  ran('task-aaaa1', { folder: site });
  ran('task-aaaa2', { folder: inner, automationId: a.id });
  ran('task-aaaa2', { folder: inner, automationId: a.id }); // a second AI run in the same task
  ran('task-aaaa3', { folder: other });
  const old = new Date();
  ran('task-old1', { folder: site, at: new Date(old.getFullYear(), old.getMonth() - 1, 15).toISOString() });
  const used = (b) => usedOf(createBudget({ period: 'month', measure: 'runs', amount: 100, ...b }));
  assert.deepEqual(used({ scope: 'project', folder: site }), { used: 2, quality: 'exact', why: null }, 'a folder inside it counts; last month doesn’t');
  assert.equal(used({ scope: 'automation', automation_id: a.id }).used, 1);
  assert.equal(used({ scope: 'overall' }).used, 3);
  assert.equal(used({ scope: 'tool', integration_id: cc }).used, 3);
  // A new month starts from nothing.
  const next = new Date(old.getFullYear(), old.getMonth() + 1, 2, 12);
  assert.equal(usedOf(db.prepare("SELECT * FROM budgets WHERE scope = 'project'").get(), next).used, 0);
});

test('tokens: exact when every AI reported, partial when some did, unavailable (not zero) when none did', () => {
  const b = createBudget({ scope: 'project', folder: site, period: 'month', measure: 'tokens', amount: 100, action: 'ask' });
  const row = () => db.prepare('SELECT * FROM budgets WHERE id = ?').get(b.id);
  assert.deepEqual(usedOf(row()), { used: 0, quality: 'exact', why: null }, 'nothing ran yet');
  ran('task-bbbb1', { folder: site, engine: 'copilot-cli' });
  const none = budgetView(row());
  assert.deepEqual([none.used, none.pct, none.reached, none.used_text], [null, null, false, null]);
  assert.match(none.why, /None of the AIs that ran reported/);
  assert.deepEqual(checkBudgets({ folder: site }), [], 'a figure nobody reports never holds anything back');
  evaluateBudgets();
  assert.deepEqual(alerts(), []);
  ran('task-bbbb2', { folder: site, tokens: 60 });
  const part = usedOf(row());
  assert.deepEqual([part.used, part.quality], [60, 'partial']);
  assert.match(part.why, /1 of 2 AI runs didn’t report/);
  db.prepare("DELETE FROM run_usage WHERE task_key = 'task-bbbb1'").run();
  assert.equal(usedOf(row()).quality, 'exact');
});

test('a tool and everything: what providers report, by UTC day, labeled for what it is', () => {
  const openai = tool('openai', 'OpenAI');
  const manual = db.prepare('SELECT id FROM integrations WHERE id = ?').get(tool('custom-agent', 'My agent')).id;
  const add = db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, output_tokens, cost_usd) VALUES(?, ?, 'm', ?, ?, ?, ?)");
  add.run(openai, utcDay(), 'api', 700, 300, 4.5);
  add.run(cc, utcDay(), 'local', 50, 50, null);
  add.run(manual, utcDay(), 'webhook', 10, null, 1);
  const used = (b) => usedOf(createBudget({ period: 'day', amount: 1000, ...b }));
  const usd = used({ scope: 'tool', integration_id: openai, measure: 'usd' });
  assert.deepEqual([usd.used, usd.quality], [4.5, 'exact']);
  const local = used({ scope: 'tool', integration_id: cc, measure: 'tokens' });
  assert.deepEqual([local.used, local.quality], [100, 'partial']);
  assert.match(local.why, /on this computer/);
  assert.equal(used({ scope: 'tool', integration_id: manual, measure: 'tokens' }).quality, 'info');
  const total = used({ scope: 'overall', measure: 'tokens' });
  assert.deepEqual([total.used, total.quality], [1110, 'partial']);
  const spend = used({ scope: 'overall', measure: 'usd' });
  assert.deepEqual([spend.used, spend.quality], [5.5, 'partial'], 'a subscription isn’t in it');
  db.prepare('UPDATE integrations SET enabled = 0 WHERE id = ?').run(openai);
  assert.equal(usedOf(db.prepare('SELECT * FROM budgets WHERE integration_id = ?').get(openai)).used, null);
  db.prepare('DELETE FROM integrations WHERE id IN (?, ?)').run(openai, manual);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budgets WHERE scope = ?').get('tool').n, 1, 'a removed tool takes its limits with it');
});

test('alerts: once per level and period, only the highest level passed, at the levels you chose', () => {
  createBudget({ scope: 'project', folder: site, period: 'month', measure: 'runs', amount: 4 });
  const run = (i) => {
    ran(`task-cccc${i}`, { folder: site });
    evaluateBudgets();
    evaluateBudgets();
  };
  run(1);
  run(2);
  assert.deepEqual(alerts(), [], '50% isn’t on by default');
  run(3);
  assert.deepEqual(alerts().map((a) => a.title), ['site is at 75% of its limit']);
  run(4);
  run(5);
  assert.deepEqual(alerts().map((a) => a.title), ['site is at 75% of its limit', 'Limit reached: site']);
  // Next month, and after changing the limit, it says so again.
  const b = db.prepare('SELECT * FROM budgets').get();
  updateBudget(b.id, { amount: 5 });
  assert.equal(alerts().length, 3);
  const s = getSettings();
  applySettings(s, { budget_warn: [90, 50, 50] });
  assert.deepEqual(s.budget_warn, [50, 90]);
  for (const bad of [[60], [100], 'x', [null]]) assert.throws(() => applySettings(s, { budget_warn: bad }), /can warn at/);
  setRaw('settings', { budget_warn: [] });
  updateBudget(b.id, { amount: 6 });
  assert.equal(alerts().length, 3, 'no early warnings');
});

test('ask: you’re asked and can go on; an AI can’t; nothing is created when it’s refused', async () => {
  createBudget({ scope: 'project', folder: site, period: 'day', measure: 'runs', amount: 1, action: 'ask' });
  const first = startClaudeTask({ name: 'One', instructions: 'Look around', folder: site });
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const before = count();
  // The first counts from the moment it's created, even while it waits.
  assert.throws(() => startClaudeTask({ name: 'Two', instructions: 'x', folder: inner }), (err) => err instanceof BudgetError && err.status === 409 && /limit of 1 run a day \(1 run so far\)/.test(err.message) && err.over_budget[0].covers === 'site');
  assert.throws(() => startTeamTask({ goal: 'x', folder: site }), BudgetError);
  assert.equal(count(), before);
  const elsewhere = startClaudeTask({ name: 'Elsewhere', instructions: 'x', folder: other });
  await finished(first.id);
  await finished(elsewhere.id);
  assert.throws(() => retryClaudeTask(first.id), BudgetError);
  const again = retryClaudeTask(first.id, { agreed: true });
  await finished(again.task_id);
  // An AI is told to leave it to you, and can't agree for you.
  const start = ACTION_TOOLS.find((t) => t.name === 'start_claude_task');
  assert.throws(() => start.run({ name: 'x', instructions: 'x', folder: site, agreed: true, over_budget: true }, 'claude-code'), /Only the person can start it now/);
  const redo = ACTION_TOOLS.find((t) => t.name === 'retry_claude_task');
  assert.throws(() => redo.run({ task_id: first.id }, 'claude-code'), /Only the person can start it now/);
  // What the runs used: the fake reports 10 in and 5 out.
  assert.deepEqual(usageOfTask(first.external_id), { tasks: 1, runs: 1, reported: 1, tokens: 15 });
  deleteTask(first.id);
  assert.equal(listBudgets()[0].used, 2, 'deleting a task doesn’t give its run back');
});

test('pause: the affected scheduled automations wait and stay on, others run, and yours still start', async () => {
  const mk = (name, folder) => createAutomation({ name, prompt: 'Look around', mode: 'task', folder, isolation: null, schedule: { every: 'hour', at: '00:00' } });
  const a = mk('In site', site);
  const b = mk('Elsewhere', other);
  createBudget({ scope: 'project', folder: site, period: 'month', measure: 'runs', amount: 1, action: 'pause' });
  const t1 = startClaudeTask({ name: 'Mine', instructions: 'x', folder: site });
  const due = () => db.prepare('UPDATE automations SET next_run_at = ?').run(new Date(Date.now() - 60_000).toISOString());
  due();
  runDueAutomations();
  due();
  runDueAutomations();
  const [va, vb] = [a, b].map((x) => listAutomations().find((y) => y.id === x.id));
  assert.equal(va.run_ids.length, 0);
  assert.equal(va.enabled, true);
  assert.ok(Date.parse(va.next_run_at) > Date.now());
  assert.match(va.last_error, /site has reached its limit of 1 run a month/);
  assert.equal(vb.run_ids.length, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM automation_log WHERE automation_id = ? AND kind = 'paused'").get(a.id).n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Automation waiting for a limit: In site'").get().n, 1, 'said once, not every hour');
  const pv = previewAutomation({ id: a.id, name: 'In site', prompt: 'x', mode: 'task', folder: site, isolation: null, schedule: { every: 'hour', at: '00:00' } });
  assert.equal(pv.ok, true);
  assert.ok(pv.warnings.some((w) => /site has reached its limit of 1 run a month\. Scheduled runs wait/.test(w)), pv.warnings.join());
  // A limit that pauses schedules never keeps you from starting something yourself.
  const own = runAutomation(a.id);
  assert.ok(own.task_id);
  assert.equal(db.prepare('SELECT automation_id FROM run_usage r JOIN tasks t ON t.external_id = r.task_key WHERE t.id = ? LIMIT 1').get(own.task_id).automation_id, a.id);
  for (const id of [t1.id, own.task_id, ...vb.run_ids]) await finished(id);
  // An automation's own limit, asking: its schedule waits, and Run now asks first.
  createBudget({ scope: 'automation', automation_id: b.id, period: 'day', measure: 'runs', amount: 2, action: 'ask' });
  assert.throws(() => runAutomation(b.id), BudgetError);
  assert.equal(runAutomation(b.id, { scheduled: true }).skipped, true);
  const yes = runAutomation(b.id, { agreed: true });
  await finished(yes.task_id);
});

const engines = [{ id: 'claude-code', label: 'Claude Code', ready: true, kind: 'cli' }];
const team = (replies, tokens = 100) => {
  const calls = [];
  setTeamTestHooks({ engines, async runStage(engine, { system, onUsage }) {
    const role = system.match(/You are the (\w+)/)[1];
    calls.push(role);
    onUsage(tokens == null ? null : cleanUsage({ input_tokens: tokens, output_tokens: 0 }));
    return replies[role]?.shift() ?? 'Done.';
  } });
  return calls;
};

test('stages: an AI team finishes the step under way, starts no other, and can be picked up again', async () => {
  createBudget({ scope: 'team', measure: 'tokens', amount: 150, action: 'stages' });
  const calls = team({ Reviewer: ['VERDICT: APPROVE'] });
  const t = startTeamTask({ goal: 'Write a page' });
  const done = await finished(t.id);
  assert.deepEqual(calls, ['Planner', 'Builder'], '100, then 200 tokens: the reviewer never started');
  assert.deepEqual([done.status, done.outcome], ['failed', 'cancelled']);
  assert.match(done.error, /limit of 150 tokens for an AI team task \(200 tokens so far\)/);
  const stages = JSON.parse(done.detail).stages;
  assert.deepEqual(stages.slice(0, 3).map((s) => s.status), ['done', 'done', 'skipped']);
  assert.equal(resumePoint(done).from, 'Review');
  assert.equal(alerts().filter((a) => a.title.startsWith('AI team stopped')).length, 1);
  assert.equal(alerts().filter((a) => a.title === 'Limit reached: Each AI team task').length, 1);
  // Picking it up is a new task with its own count, and the kept steps cost nothing.
  const more = retryTeamTask(t.id, { resume: true });
  assert.equal((await finished(more.task_id)).status, 'completed');
  assert.deepEqual(calls, ['Planner', 'Builder', 'Reviewer']);
});

test('stages: tokens nobody reports never stop a team; steps always can', async () => {
  createBudget({ scope: 'team', measure: 'tokens', amount: 1, action: 'stages' });
  const calls = team({ Reviewer: ['VERDICT: APPROVE'] }, null);
  assert.equal((await finished(startTeamTask({ goal: 'a' }).id)).status, 'completed');
  assert.equal(calls.length, 3);
  createBudget({ scope: 'team', measure: 'runs', amount: 1, action: 'stages' });
  assert.match((await finished(startTeamTask({ goal: 'b' }).id)).error, /limit of 1 AI step/);
  assert.equal(calls.length, 4);
});

test('stages, for a project: you’re asked before a team starts, and what you agreed to doesn’t stop it later', async () => {
  createBudget({ scope: 'project', folder: site, period: 'month', measure: 'tokens', amount: 50, action: 'stages' });
  const calls = team({ Reviewer: ['VERDICT: APPROVE', 'VERDICT: APPROVE'] });
  const first = await finished(startTeamTask({ goal: 'a', folder: site }).id);
  assert.equal(first.outcome, 'cancelled');
  assert.equal(calls.length, 1);
  assert.throws(() => startTeamTask({ goal: 'b', folder: site }), BudgetError);
  assert.equal((await finished(startTeamTask({ goal: 'b', folder: site, agreed: true }).id)).status, 'completed');
});

test('over the API: signed in only, the question comes with its reason, and yes starts it', async () => {
  assert.equal((await call('GET', '/api/budgets')).status, 401);
  assert.equal((await call('POST', '/api/budgets', { scope: 'overall' })).status, 401);
  const { issueSetupCode } = await import('../server/auth.js');
  assert.equal((await call('POST', '/api/auth/setup', { username: 'sam', password: 'correct horse battery', setupCode: issueSetupCode() })).status, 200);
  const made = await call('POST', '/api/budgets', { scope: 'overall', period: 'day', measure: 'runs', amount: 1, action: 'ask' });
  assert.equal(made.status, 201);
  assert.equal(made.json.limit_text, '1 run a day');
  const body = { name: 'A', instructions: 'Say hi' };
  const ok = await call('POST', '/api/claude-tasks', body);
  assert.equal(ok.status, 201);
  const asked = await call('POST', '/api/claude-tasks', { ...body, name: 'B' });
  assert.equal(asked.status, 409);
  assert.deepEqual([asked.json.over_budget[0].covers, asked.json.over_budget[0].used], ['All runs', '1 run']);
  assert.equal((await call('POST', '/api/claude-tasks', { ...body, name: 'B', over_budget: 'yes' })).status, 409);
  const yes = await call('POST', '/api/claude-tasks', { ...body, name: 'B', over_budget: true });
  assert.equal(yes.status, 201);
  for (const r of [ok, yes]) await finished(r.json.id);
  const list = (await call('GET', '/api/budgets')).json;
  assert.equal(list.budgets[0].reached, true);
  assert.ok(list.options.tools.find((t) => t.id === cc).no.usd);
  assert.equal((await call('GET', '/api/state')).json.budgets.length, 1);
  assert.equal((await call('PATCH', `/api/budgets/${made.json.id}`, { amount: 10, scope: 'tool' })).json.scope, 'overall');
  assert.equal((await call('PATCH', `/api/budgets/${made.json.id}`, { amount: 0 })).status, 400);
  assert.equal((await call('DELETE', `/api/budgets/${made.json.id}`)).status, 200);
  assert.equal((await call('DELETE', `/api/budgets/${made.json.id}`)).status, 404);
  assert.equal((await call('PATCH', '/api/budgets/1e3', { amount: 1 })).status, 404);
});

test('a restart keeps limits and counts, and a backup brings them back, checked', () => {
  const a = createAutomation({ name: 'Nightly', prompt: 'x', mode: 'task', schedule: { every: 'day', at: '03:00' } });
  createBudget({ scope: 'automation', automation_id: a.id, period: 'month', measure: 'runs', amount: 9, action: 'pause' });
  createBudget({ scope: 'project', folder: site, period: 'month', measure: 'tokens', amount: 1000, action: 'ask' });
  createBudget({ scope: 'tool', integration_id: cc, period: 'day', measure: 'tokens', amount: 500 });
  ran('task-dddd1', { folder: site, automationId: a.id, tokens: 40 });
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const { listBudgets } = await import(${JSON.stringify(new URL('../server/budgets.js', import.meta.url).href)}); console.log(JSON.stringify(listBudgets().map((b) => [b.covers, b.used])))`], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [['Nightly', 1], ['site', 40], ['Claude Code', 0]]);

  const file = JSON.parse(JSON.stringify(makeBackup()));
  assert.ok(previewBackup(file).notes.some((x) => /limits replace yours/.test(x)));
  db.prepare('DELETE FROM budgets').run();
  ran('task-dddd2', { folder: site, tokens: 5 }); // since the backup
  restoreBackup(file);
  assert.deepEqual(listBudgets().map((b) => [b.covers, b.used, b.action]), [['Nightly', 1, 'pause'], ['site', 45, 'ask'], ['Claude Code', null, 'tell']], 'runs since the backup still count');

  // Untrusted: broken limits and rows are left out one by one.
  const bad = { ...file, budgets: [{ scope: 'project', folder: '\\\\evil\\x', period: 'day', measure: 'runs', amount: 1 }, null, { scope: 'overall', period: 'day', measure: 'runs', amount: 'NaN' }, { scope: 'overall', period: 'day', measure: 'runs', amount: 3, action: 'ask' }, { scope: 'automation', automation_id: 4242, period: 'day', measure: 'runs', amount: 1 }],
    run_usage: [{ task_key: 'x', engine: '', at: now }, { task_key: 'task-eeee1', engine: '<b>', at: now }, { task_key: 'task-eeee2', engine: '', at: '2199-01-01T00:00:00Z' }, null, { task_key: 'task-eeee3', engine: '', at: now, runs: -5, folder: '\\\\evil\\x' }] };
  restoreBackup(bad);
  assert.deepEqual(listBudgets().map((b) => [b.scope, b.amount]), [['overall', 3]]);
  const e = db.prepare("SELECT * FROM run_usage WHERE task_key LIKE 'task-eeee%'").all();
  assert.deepEqual(e.map((r) => [r.task_key, r.runs, r.folder]), [['task-eeee3', 0, null]]);

  // A backup from before limits leaves yours.
  const { budgets, run_usage, ...before } = file;
  restoreBackup(before);
  assert.equal(listBudgets().length, 1);
});

test('an older database: tasks from before are counted as runs, their tokens as not reported', () => {
  const file = path.join(tmp, 'old.db');
  const mk = `process.env.ACC_DB_PATH = ${JSON.stringify(file)};`;
  const run = (code) => execFileSync(process.execPath, ['--input-type=module', '-e', mk + code], { encoding: 'utf8', env: { ...process.env, ACC_DATA_DIR: path.join(tmp, 'old-data') } });
  const at = (m) => JSON.stringify(new URL(`../server/${m}`, import.meta.url).href);
  run(`const { db } = await import(${at('db.js')}); db.exec('DROP TABLE run_usage; DROP TABLE budgets');`);
  const d = new DatabaseSync(file);
  d.prepare("INSERT INTO integrations(id, adapter, name, created_at) VALUES(1, 'claude-assistant', 'A', ?), (2, 'claude-code', 'C', ?)").run(now, now);
  const add = d.prepare("INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, created_at, updated_at) VALUES(?, ?, 'n', 'completed', ?, ?, ?, ?, ?)");
  add.run(1, 'task-1', 'claude-code', null, JSON.stringify({ folder: site }), now, now);
  add.run(1, 'task-2', null, null, 'not json', now, now);
  add.run(1, 'task-3', 'codex', null, null, '2020-01-01T00:00:00.000Z', now);
  add.run(2, 's1', null, 'session', null, now, now);
  d.close();
  const out = JSON.parse(run(`const b = await import(${at('budgets.js')}); const list = [b.createBudget({ scope: 'overall', period: 'month', measure: 'runs', amount: 9 }), b.createBudget({ scope: 'project', folder: ${JSON.stringify(site)}, period: 'month', measure: 'runs', amount: 9 }), b.createBudget({ scope: 'project', folder: ${JSON.stringify(site)}, period: 'month', measure: 'tokens', amount: 9 })]; console.log(JSON.stringify(list.map((x) => x.used)));`));
  assert.deepEqual(out, [2, 1, null]);
});

test('what each AI app reports is read the way it means it', () => {
  assert.deepEqual(cleanUsage({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 3 }), { input_tokens: 10, output_tokens: 5, cache_read_tokens: 100, cache_write_tokens: 3 });
  for (const bad of [null, {}, 'x', { input_tokens: 'many' }, { input_tokens: -1 }, { input_tokens: NaN }]) assert.equal(cleanUsage(bad), null);
  const p = codex.engine.parser(() => {});
  p.onLine(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hi' } }));
  assert.equal(p.usage(), null);
  p.onLine(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5 } }));
  assert.deepEqual(p.usage(), { input_tokens: 20, output_tokens: 5, cache_read_tokens: 80, cache_write_tokens: null });
  assert.equal(assistantIntegration().adapter, 'claude-assistant');
  assert.equal(getRaw('nothing'), undefined);
});
