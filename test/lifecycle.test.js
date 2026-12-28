// How a task ends: cancelled and interrupted work told apart from failed, cancelling confirmed before it's shown, and
// nothing started twice or handed on after it may have changed something.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-lifecycle-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const { db } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { runCli } = await import('../server/local/cli.js');
const { claudeCode } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { cancelClaudeTask, recoverRuns, runningCount, startClaudeTask } = await import('../server/runner.js');
const { cancelTeamTask, setTeamTestHooks, startTeamTask, teamRunningCount } = await import('../server/team.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { weekReview, activityDays, tagStats } = await import('../server/review.js');
const { buildStats } = await import('../server/stats.js');
const { finishedHooks } = await import('../server/ingest.js');

claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const res = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1' }, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
assert.ok(res.ok, await res.clone().text());
const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-code', 'Claude Code', 'pending', ?)").run(new Date().toISOString()).lastInsertRowid);
await syncIntegration(integ);

after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
afterEach(async () => {
  setTeamTestHooks(null);
  delete process.env.FAKE_CLAUDE_PLAN;
  await waitFor(() => !runningCount() && !teamRunningCount());
});
const waitFor = async (fn, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const node = { command: process.execPath, prefix: [], env: {}, path: process.execPath };
const folder = (name) => {
  const p = path.join(tmp, name);
  fs.mkdirSync(p, { recursive: true });
  return p;
};

test('cancelling ends a run whose child programs keep its output open', { timeout: 30_000 }, async () => {
  const pidFile = path.join(tmp, 'child.pid');
  const child = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
  const parent = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;
  const ctrl = new AbortController();
  const run = runCli(node, ['-e', parent], { signal: ctrl.signal, timeoutMs: 60_000 });
  const pid = Number(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8')));
  ctrl.abort();
  const out = await Promise.race([run, new Promise((r) => setTimeout(() => r('hung'), 12_000))]);
  if (out === 'hung') process.kill(pid, 'SIGKILL');
  assert.notEqual(out, 'hung');
  assert.equal(out.aborted, true);
  await waitFor(() => !alive(pid), 3000);
});

test('a run that ignores being asked to stop is ended', { timeout: 30_000, skip: process.platform === 'win32' }, async () => {
  const ready = path.join(tmp, 'stubborn.pid');
  const out = runCli(node, ['-e', `process.on('SIGTERM', () => {}); require('fs').writeFileSync(${JSON.stringify(ready)}, String(process.pid)); setInterval(() => {}, 1000)`], { timeoutMs: 1000 });
  const r = await Promise.race([out, new Promise((x) => setTimeout(() => x('hung'), 12_000))]);
  if (r === 'hung') process.kill(Number(fs.readFileSync(ready, 'utf8')), 'SIGKILL');
  assert.notEqual(r, 'hung');
  assert.equal(r.timedOut, true);
});

test('work cancelled before its program starts never starts it', async () => {
  const mark = path.join(tmp, 'started');
  const ctrl = new AbortController();
  ctrl.abort();
  const r = await runCli(node, ['-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, '1')`], { signal: ctrl.signal });
  assert.equal(r.aborted, true);
  await new Promise((x) => setTimeout(x, 200));
  assert.equal(fs.existsSync(mark), false);
});

test('a cancelled task says it’s stopping until the AI has stopped, then Cancelled, and isn’t counted as failed', async () => {
  let letGo;
  setTeamTestHooks({ runStage: () => new Promise((resolve, reject) => { letGo = () => reject(Object.assign(new Error('Stopped.'), { name: 'AbortError' })); }) });
  const t = startTeamTask({ goal: 'Write a haiku', mode: 'team' });
  await waitFor(() => letGo);
  assert.equal((await api('POST', `/api/tasks/${t.id}/cancel`)).status, 200);
  const during = buildState().tasks.find((x) => x.id === t.id);
  assert.equal(during.status, 'running');
  assert.equal(during.stopping, true);
  assert.deepEqual(during.controls, []);
  letGo();
  await waitFor(() => row(t.id).status === 'failed');
  const s = buildState();
  const v = s.tasks.find((x) => x.id === t.id);
  assert.equal(v.outcome, 'cancelled');
  assert.equal(v.stopping, false);
  assert.equal(s.stats.failed_today, 0);
  assert.equal(weekReview().failed, 0);
  assert.equal(activityDays().at(-1).failed, 0);
  assert.equal(buildStats().totals.runs_mtd, 0);
});

test('a team doesn’t hand a cancelled step to another AI', async () => {
  let fail;
  const asked = [];
  setTeamTestHooks({ runStage: (engine) => new Promise((_, reject) => { asked.push(engine); fail = () => reject(new Error('exited with code 1')); }) });
  const t = startTeamTask({ goal: 'Write a limerick', mode: 'team' });
  await waitFor(() => fail);
  cancelTeamTask(t.id);
  fail(); // the program's own error arrives after Cancel was pressed
  await waitFor(() => row(t.id).status === 'failed');
  assert.equal(row(t.id).outcome, 'cancelled');
  assert.equal(asked.length, 1);
});

test('a step that fails after changing files isn’t repeated by another AI', async () => {
  const dir = folder('half-done');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  const { listEngines } = await import('../server/engine-list.js');
  const { antigravityCli } = await import('../server/adapters/local.js');
  db.prepare("INSERT INTO integrations(adapter, name, status, meta, created_at) VALUES('antigravity-cli', 'Antigravity', 'ok', '{}', ?)").run(new Date().toISOString());
  antigravityCli.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
  assert.ok(listEngines().filter((e) => e.ready && e.kind === 'cli').length >= 2, JSON.stringify(listEngines().map((e) => [e.id, e.ready, e.reason])));
  const builds = [];
  setTeamTestHooks({ async runStage(engine, { access }) {
    if (access !== 'edit') return 'VERDICT: APPROVE';
    builds.push(engine);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'half\n');
    throw new Error('lost its connection');
  } });
  const t = startTeamTask({ goal: 'Change a.txt', folder: dir });
  await waitFor(() => row(t.id).status === 'failed');
  assert.equal(builds.length, 1);
  assert.match(row(t.id).error, /changed 1 file/);
  assert.equal(JSON.parse(row(t.id).changes).files, 1);
  assert.equal(buildState().tasks.find((x) => x.id === t.id).resume_from.from, 'Build');
  db.prepare("DELETE FROM integrations WHERE adapter = 'antigravity-cli'").run();
});

test('closing the app interrupts work: it isn’t a failure of the AI, and it never runs again on its own', async () => {
  const { assistantIntegration } = await import('../server/claude.js');
  const now = new Date().toISOString();
  const add = (name, status, started) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, started_at, tags, created_at, updated_at)
    VALUES(?, ?, ?, ?, 'claude-code', ?, '["Left"]', ?, ?)`).run(assistantIntegration().id, name, name, status, started, now, now).lastInsertRowid);
  const ran = add('left running', 'running', now);
  const waited = add('left queued', 'queued', null);
  const failedBefore = buildState().stats.failed_today;
  recoverRuns();
  assert.equal(row(ran).status, 'failed');
  assert.equal(row(ran).outcome, 'interrupted');
  assert.match(row(ran).error, /closed while it ran/);
  assert.equal(row(waited).outcome, 'interrupted');
  assert.match(row(waited).error, /before it started/);
  assert.equal(buildState().stats.failed_today, failedBefore);
  assert.equal(tagStats().find((x) => x.tag === 'Left').failed, 0);
  assert.equal(runningCount(), 0);
  const alert = db.prepare("SELECT * FROM notifications WHERE dedupe_key LIKE 'interrupted:%'").get();
  assert.match(alert.title, /2 tasks/);
});

test('three stopped runs don’t turn an automation off, and stopped runs aren’t in its record', async () => {
  const { assistantIntegration } = await import('../server/claude.js');
  const { listAutomations } = await import('../server/automations.js');
  const now = new Date().toISOString();
  const a = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, next_run_at, created_at) VALUES('Daily', 'x', 'task', '{"every":"day","at":"09:00"}', 1, ?, ?)`).run(now, now).lastInsertRowid);
  const ids = [];
  for (const outcome of ['cancelled', 'interrupted', null]) {
    const id = Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, outcome, error, runner, started_at, finished_at, created_at, updated_at) VALUES(?, ?, 'Daily', 'failed', ?, 'x', 'claude-code', ?, ?, ?, ?)`)
      .run(assistantIntegration().id, `auto-${outcome}`, outcome, now, now, now, now).lastInsertRowid);
    db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, id);
    ids.push(id);
  }
  for (const hook of finishedHooks) hook(ids.at(-1), row(ids.at(-1)));
  const view = listAutomations().find((x) => x.id === a);
  assert.equal(view.enabled, true);
  assert.equal(view.run_record.of, 1);
});

test('how a task ended survives a backup, older backups are read from their error, and anything else is dropped', () => {
  const b = JSON.parse(JSON.stringify(makeBackup('1.0.0')));
  const cancelled = b.tasks.find((t) => t.outcome === 'cancelled');
  const interrupted = b.tasks.find((t) => t.outcome === 'interrupted');
  const odd = b.tasks.find((t) => t.outcome === null && t.status === 'failed');
  odd.outcome = 'pwned';
  odd.error = 'x';
  delete cancelled.outcome;
  cancelled.error = 'Cancelled from Meridian.';
  restoreBackup(b);
  assert.equal(row(cancelled.id).outcome, 'cancelled');
  assert.equal(row(interrupted.id).outcome, 'interrupted');
  assert.equal(row(odd.id).outcome, null);
});

test('pressing Run twice starts one task', async () => {
  const i = Number(db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-code'").get().id);
  await syncIntegration(i);
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Done.' });
  const body = { name: 'Once', instructions: 'Say done' };
  const [a, b] = await Promise.all([api('POST', '/api/claude-tasks', body), api('POST', '/api/claude-tasks', body)]);
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(b.body.id, a.body.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE name = 'Once'").get().n, 1);
  await waitFor(() => row(a.body.id).status === 'completed');
  // A different request isn't held back, and neither is one the server refused.
  const bad = [await api('POST', '/api/claude-tasks', { name: '' }), await api('POST', '/api/claude-tasks', { name: '' })];
  assert.deepEqual(bad.map((x) => x.status), [400, 400]);
});

test('a backup can’t be restored under a running task', async () => {
  let done;
  setTeamTestHooks({ runStage: () => new Promise((r) => { done = () => r('VERDICT: APPROVE'); }) });
  const t = startTeamTask({ goal: 'Hold on', mode: 'team' });
  await waitFor(() => done);
  const r = await api('POST', '/api/restore', { password: 'correct horse battery', backup: makeBackup('1.0.0') });
  assert.equal(r.status, 409);
  assert.ok(row(t.id));
  cancelTeamTask(t.id);
  done();
});
