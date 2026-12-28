/** The automation form's preview (nothing saved, nothing started) and an automation's History. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-auto-timeline-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
const { db, setRaw } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { setClaudeClientForTests } = await import('../server/claude.js');
const { createAutomation, listAutomations, resumeAutomations, runAutomation, runDueAutomations, skipNextRun, updateAutomation } = await import('../server/automations.js');
const { previewAutomation } = await import('../server/automation-preview.js');
const { automationTimeline } = await import('../server/automation-timeline.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { startServer } = await import('../server/app.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const claude = () => setClaudeClientForTests({ messages: { stream: () => ({ on() { return this; }, finalMessage: async () => ({ model: 'x', stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'Done.' }] }) }) } });
const base = { name: 'Report', prompt: 'Summarize', mode: 'task', may_bill: true, schedule: { every: 'day', at: '09:00' } };
const counts = () => JSON.stringify(['automations', 'automation_runs', 'automation_log', 'tasks', 'routing_log', 'integrations', 'notifications'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
const settle = async () => {
  for (let i = 0; i < 100 && db.prepare("SELECT 1 FROM tasks WHERE status IN ('queued', 'running')").get(); i++) await new Promise((r) => { setTimeout(r, 10); });
};

test('preview: lists every problem at once, and saves and starts nothing', () => {
  const before = counts();
  const p = previewAutomation({ name: '', prompt: 'Look into {{topic}}', mode: 'task', folder: path.join(tmp, 'nope'), schedule: { every: 'day', at: '09:00' }, then_id: 999 });
  assert.equal(p.ok, false);
  assert.deepEqual([...new Set(p.problems.map((x) => x.field))].sort(), ['ai', 'folder', 'name', 'prompt', 'then_id']);
  assert.match(p.problems.find((x) => x.field === 'prompt').message, /can’t ask you to fill in/);
  for (const odd of [{}, { schedule: 5, mode: [], prompt: {}, name: 1, folder: 7, then_id: 'x', id: 'y' }]) assert.equal(previewAutomation(odd).ok, false);
  assert.match(previewAutomation({ ...base, schedule: { every: 'once', at: '09:00', date: '2020-01-01' } }).problems[0].message, /hasn’t passed/);
  assert.equal(counts(), before);
});

test('preview: upcoming times, who would do it, what it may change, and what applies', () => {
  claude();
  const now = new Date(2027, 0, 30, 12);
  const next = createAutomation({ ...base, name: 'Then this' });
  setRaw('settings', { monthly_ceiling_usd: 50, pause_at_ceiling: true });
  const before = counts();
  const p = previewAutomation({ ...base, schedule: { every: 'month', at: '09:00', date: 31 }, then_id: next.id }, now);
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.runs.map((x) => new Date(x).getDate()), [31, 28, 31, 30, 31]);
  assert.deepEqual([p.engines[0].id, p.engines[0].paid, p.access, p.chain, p.ceiling], ['claude-api', true, 'none', ['Then this'], { usd: 50, pauses: true }]);
  assert.match(p.warnings.join(' '), /billed per use/);
  assert.equal(previewAutomation({ ...base, mode: 'team' }, now).engines.length, 4);
  assert.deepEqual(previewAutomation({ ...base, schedule: { every: 'manual' } }).runs, []);
  setRaw('settings', { automations_paused: true });
  assert.match(previewAutomation(base).warnings.join(' '), /paused/);
  setRaw('settings', {});
  assert.equal(counts(), before);
  // The one you're editing keeps a run you skipped.
  const s = skipNextRun(next.id);
  assert.equal(previewAutomation({ ...base, id: next.id }).runs[0], s.next_run_at);
  updateAutomation(next.id, { enabled: false });
  assert.match(previewAutomation({ ...base, id: next.id }).warnings.join(' '), /is off/);
  db.exec('DELETE FROM automations');
});

test('history: runs with when they were due and what started them, and every time it didn’t run', async () => {
  claude();
  const a = createAutomation(base);
  const now = new Date();
  const due = (ms) => {
    const at = new Date(now.getTime() - ms).toISOString();
    db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(at, a.id);
    return at;
  };
  const missed = due(3 * 3_600_000);
  runDueAutomations(new Date(now.getTime() - 5000));
  due(60_000);
  resumeAutomations(new Date(now.getTime() - 4000));
  const skip = listAutomations()[0].next_run_at;
  skipNextRun(a.id, { now: new Date(now.getTime() - 3000) });
  const onTime = due(30_000);
  runDueAutomations(now);
  await settle();
  await new Promise((r) => { setTimeout(r, 5); });
  runAutomation(a.id);
  await settle();
  const { entries, more } = automationTimeline(a.id);
  assert.equal(more, null);
  assert.deepEqual(entries.map((e) => e.kind), ['run', 'run', 'skipped', 'paused', 'missed']);
  const [mine, scheduled, skipped, , late] = entries;
  assert.deepEqual([mine.started_by, mine.due_at, scheduled.started_by, scheduled.due_at], ['you', null, 'schedule', onTime]);
  assert.deepEqual([scheduled.status, scheduled.ran_by, scheduled.files, scheduled.attention], ['completed', ['Claude API'], null, 'rate']);
  assert.ok(scheduled.duration_ms >= 0);
  assert.equal(skipped.due_at, skip);
  assert.equal(late.due_at, missed);
  assert.match(late.reason, /asleep/);
  assert.ok(!('tokens' in scheduled) && !('cost' in scheduled), 'nothing is made up for what isn’t reported');

  // Paging gives each entry once, even at the same moment.
  const seen = [];
  for (let before = null; ;) {
    const p = automationTimeline(a.id, { before, limit: 2 });
    seen.push(...p.entries);
    if (!(before = p.more)) break;
  }
  assert.deepEqual(seen, entries);
  assert.throws(() => automationTimeline(a.id, { before: 'x' }), { status: 400 });
  assert.throws(() => automationTimeline(9999), { status: 404 });

  // A backup brings it all back; entries that aren't ours are dropped.
  const b = JSON.parse(JSON.stringify(makeBackup('test')));
  b.automation_log.push({ automation_id: a.id, at: '2026-01-01T00:00:00Z', kind: '<b>', reason: 'x' }, { automation_id: a.id, at: '2999-01-01T00:00:00Z', kind: 'missed', reason: 'x' }, null);
  restoreBackup(b);
  assert.deepEqual(automationTimeline(listAutomations()[0].id).entries, entries);
  db.exec('DELETE FROM automations');
});

test('history: undoing a skip takes it back, and a failed start and a chain that couldn’t follow say why', async () => {
  const off = createAutomation({ ...base, name: 'Second' });
  updateAutomation(off.id, { enabled: false });
  const a = createAutomation({ ...base, then_id: off.id });
  skipNextRun(a.id);
  skipNextRun(a.id, { undo: true });
  assert.deepEqual(automationTimeline(a.id).entries, []);
  setClaudeClientForTests(null);
  assert.throws(() => runAutomation(a.id));
  assert.equal(automationTimeline(a.id).entries[0].kind, 'failed');
  claude();
  runAutomation(a.id);
  await settle();
  const [e] = automationTimeline(off.id).entries;
  assert.deepEqual([e.kind, e.reason], ['chain', '“Report” completed while this one was off.']);
});

test('the preview and history routes need you to be signed in', async () => {
  for (const [method, url] of [['POST', '/api/automations/preview'], ['GET', '/api/automations/1/timeline']]) {
    const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
    assert.equal(r.status, 401);
  }
});
