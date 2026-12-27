// Where the parts of 1.35.0 meet, for runs: limits with work still going and with a hand-over, local-only mode in an
// automation's History, and an update that was cut off. Real database, a fake Claude Code, no network.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-rr-runs-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

const { db, setRaw } = await import('../server/db.js');
const { LOCAL_ADAPTERS, claudeCode, codex } = await import('../server/adapters/local.js');
const { startServer } = await import('../server/app.js');
const { createBudget, listBudgets } = await import('../server/budgets.js');
const { startClaudeTask } = await import('../server/runner.js');
const { createAutomation, runDueAutomations, setChain } = await import('../server/automations.js');
const { automationTimeline } = await import('../server/automation-timeline.js');
const { saveDisclosure } = await import('../server/disclosure.js');
const { makeBackup } = await import('../server/backup.js');

for (const a of LOCAL_ADAPTERS) a.resolve = () => null;
claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const now = new Date().toISOString();
const tool = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, last_sync_at, created_at) VALUES(?, ?, 'ok', ?, ?)").run(adapter, name, now, now).lastInsertRowid);
const cc = tool('claude-code', 'Claude Code');
const finished = async (id) => {
  for (let i = 0; i < 600; i++) {
    const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (t.status === 'completed' || t.status === 'failed') return t;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('It never finished.');
};
beforeEach(() => {
  for (const t of ['budgets', 'run_usage', 'notifications', 'automations']) db.prepare(`DELETE FROM ${t}`).run();
  setRaw('settings', {});
});

test('a limit on one AI’s runs counts work that is still going, like the other limits do', async () => {
  createBudget({ scope: 'tool', integration_id: cc, period: 'day', measure: 'runs', amount: 1, action: 'ask' });
  const t = startClaudeTask({ name: 'One', instructions: 'Say hello.', engine: 'claude-code' });
  assert.equal(listBudgets()[0].used, 1);
  assert.throws(() => startClaudeTask({ name: 'Two', instructions: 'Say hello.', engine: 'claude-code' }), { status: 409 });
  await finished(t.id);
  assert.equal(listBudgets()[0].used, 1, 'and once it’s done it still counts once');
});

test('work isn’t handed over to an AI whose own limit says to ask first', async () => {
  const cx = tool('codex', 'Codex');
  // Codex is ready when it's chosen and can't be started, so nothing ran and the next AI would get it.
  createBudget({ scope: 'tool', integration_id: cc, period: 'day', measure: 'runs', amount: 1, action: 'ask' });
  const first = startClaudeTask({ name: 'One', instructions: 'Say hello.', engine: 'claude-code' });
  await finished(first.id);
  setRaw('settings', { route_prefs: { debug: 'codex' } });
  const t = startClaudeTask({ name: 'Fix the bug', instructions: 'Debug the failing error in the crash log.', engine: 'auto' });
  codex.resolve = () => null;
  assert.equal(t.runner, 'codex');
  const end = await finished(t.id);
  assert.equal(end.runner, 'codex');
  assert.equal(end.status, 'failed');
  assert.match(end.error, /isn’t installed.*limit/);
  assert.equal(listBudgets()[0].used, 1);
  db.prepare('DELETE FROM integrations WHERE id = ?').run(cx);
});

test('a run skipped by local-only mode is in the automation’s History, like every other that didn’t happen', () => {
  const next = createAutomation({ name: 'After', prompt: 'Go', mode: 'task', schedule: { every: 'manual' } });
  const a = createAutomation({ name: 'Daily', prompt: 'Go', mode: 'task', schedule: { every: 'day', at: '09:00' } });
  setChain(a.id, next.id);
  const due = new Date(Date.now() - 60_000).toISOString();
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(due, a.id);
  saveDisclosure({ local_only: true });
  try {
    runDueAutomations();
  } finally {
    saveDisclosure({ local_only: false });
  }
  const [e] = automationTimeline(a.id).entries;
  assert.deepEqual([e?.kind, e?.due_at], ['paused', due]);
  assert.match(e.reason, /local-only mode/i);
});

test('an update cut off partway finishes the next time: work you had cancelled still isn’t a failure', () => {
  const dir = path.join(tmp, 'cut');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'acc.db');
  const run = () => spawnSync(process.execPath, ['--input-type=module', '-e', "const { db } = await import('./server/db.js'); console.log(JSON.stringify([db.prepare('SELECT outcome FROM tasks').get().outcome, db.prepare('SELECT COUNT(*) AS n FROM run_usage').get().n]))"],
    { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, ACC_DATA_DIR: dir, ACC_DB_PATH: '' } });
  const schemas = path.join(import.meta.dirname, 'fixtures', 'schemas');
  const old = new DatabaseSync(file);
  old.exec(fs.readFileSync(path.join(schemas, fs.readdirSync(schemas).sort().at(-1)), 'utf8'));
  old.exec(`INSERT INTO integrations(id, adapter, name, created_at) VALUES(1, 'claude-assistant', 'Assistant', '${now}');
    INSERT INTO tasks(integration_id, external_id, name, status, runner, error, created_at, updated_at) VALUES(1, 'task-abcd', 'Mine', 'failed', 'codex', 'Cancelled from Meridian.', '${now}', '${now}');
    CREATE TRIGGER stop_here BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
  old.close();
  assert.notEqual(run().status, 0);
  const again = new DatabaseSync(file);
  again.exec('DROP TRIGGER stop_here');
  again.close();
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['cancelled', 2]);
});

test('a backup with a long history can be brought back from its file, and one past the limit says so plainly', async () => {
  const base = `http://127.0.0.1:${srv.port}`;
  const post = (url, body, cookie) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const setup = await post('/api/auth/setup', { setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' });
  const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  // 25,000 tasks with long results make a file of this size.
  const r = await post('/api/restore/preview', { backup: { ...makeBackup('1.35.0'), padding: 'x'.repeat(70 * 1024 * 1024) } }, cookie);
  assert.equal(r.status, 200, await r.text());
  const small = await post('/api/automations', { name: 'x'.repeat(300_000) }, cookie);
  assert.equal(small.status, 413);
  assert.match((await small.json()).error, /too large/i);
});
