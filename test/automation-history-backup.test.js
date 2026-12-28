/** An automation's runs, record and last run come back with a backup; nothing in it can start a run. */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-auto-backup-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db } = await import('../server/db.js');
const { createAutomation, listAutomations, runDueAutomations } = await import('../server/automations.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const T0 = Date.parse('2026-12-01T09:00:00Z');
const iso = (min) => new Date(T0 + min * 60_000).toISOString();
let nextTask;
beforeEach(() => {
  db.exec("DELETE FROM automations; DELETE FROM integrations; INSERT INTO integrations(id, adapter, name, created_at) VALUES(1, 'claude-assistant', 'Assistant', '2026-01-01')");
  nextTask = 40;
});
function run(automation, status = 'completed', { minutes = 1, rating = null } = {}) {
  const id = nextTask++;
  db.prepare(`INSERT INTO tasks(id, integration_id, external_id, name, status, runner, started_at, finished_at, error, created_at, updated_at)
    VALUES(?, 1, ?, 'Run', ?, 'codex', ?, ?, ?, ?, ?)`).run(id, `t${id}`, status, iso(id), iso(id + minutes), status === 'failed' ? 'Broke' : null, iso(id), iso(id));
  db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(automation, id);
  db.prepare('UPDATE automations SET last_run_at = ?, last_task_id = ? WHERE id = ?').run(iso(id), id, automation);
  if (rating) db.prepare("INSERT INTO ratings(task_id, part, engine, category, value, at) VALUES(?, 'result', 'codex', 'general', ?, ?)").run(id, rating, iso(id));
  return id;
}
const make = (name, over = {}) => createAutomation({ name, prompt: 'Go', mode: 'task', schedule: { every: 'day', at: '09:00' }, ...over });
const named = (name) => listAutomations().find((a) => a.name === name);
const roundTrip = (change = () => {}) => {
  const b = JSON.parse(JSON.stringify(makeBackup('test')));
  change(b);
  restoreBackup(b);
  return b;
};

test('runs, their record, ratings, last run and last error come back under the automation’s new id', () => {
  for (let i = 0; i < 5; i++) make('Filler');
  const other = make('Other');
  const a = make('Report', { then_id: other.id });
  db.prepare("DELETE FROM automations WHERE name = 'Filler'").run();
  run(a.id, 'completed', { minutes: 2, rating: 1 });
  run(a.id, 'failed');
  const last = run(a.id, 'completed', { minutes: 2, rating: -1 });
  run(other.id);
  db.prepare("UPDATE automations SET last_error = 'Skipped the run due Mon' WHERE id = ?").run(a.id);
  const before = named('Report');
  assert.equal(before.run_ids.length, 3);
  for (let i = 0; i < 2; i++) {
    roundTrip(); // twice: restoring the same data again doesn't add up
    const back = named('Report');
    for (const k of ['run_ids', 'run_record', 'run_ratings', 'last_run_at', 'last_error']) assert.deepEqual(back[k], before[k], k);
    assert.equal(back.last_task.id, last);
    assert.equal(back.then.id, named('Other').id);
    assert.equal(named('Other').run_ids.length, 1);
    assert.equal(back.enabled, false);
    assert.equal(back.next_run_at, null);
  }
  assert.notEqual(named('Report').id, a.id);
});

test('restored history starts nothing', () => {
  const a = make('Report');
  run(a.id);
  roundTrip((b) => { b.automations[0].enabled = 1; b.automations[0].next_run_at = iso(0); });
  const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  runDueAutomations(new Date());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, tasks);
  assert.equal(named('Report').enabled, false);
});

test('runs whose task or automation didn’t come back are left out, and a last run falls back to the newest one that did', () => {
  const a = make('Report');
  const kept = run(a.id);
  const gone = run(a.id);
  roundTrip((b) => { b.tasks = b.tasks.filter((t) => t.id !== gone); });
  assert.deepEqual(named('Report').run_ids, [kept]);
  assert.equal(named('Report').last_task.id, kept);
  roundTrip((b) => { b.automations = []; });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automation_runs').get().n, 0);
});

test('a backup from before run history still loads', () => {
  const a = make('Report');
  run(a.id);
  roundTrip((b) => {
    delete b.automation_runs;
    for (const x of b.automations) for (const k of ['last_run_at', 'last_task_id', 'last_error']) delete x[k];
  });
  const back = named('Report');
  assert.deepEqual([back.run_ids, back.last_task, back.last_run_at, back.last_error], [[], null, null, null]);
});

test('odd values in the file are dropped, and one task belongs to one automation', () => {
  const a = make('Report');
  const b2 = make('Other');
  const id = run(a.id);
  roundTrip((b) => {
    b.automation_runs = [...b.automation_runs, { automation_id: b2.id, task_id: id }, null, 5, { automation_id: 'x', task_id: id }, { automation_id: a.id, task_id: 1e300 }, { automation_id: a.id, task_id: '40' }];
    Object.assign(b.automations.find((x) => x.name === 'Report'), { last_run_at: 'soon', last_error: { a: 1 }, last_task_id: 99999 });
    Object.assign(b.automations.find((x) => x.name === 'Other'), { last_run_at: '2999-01-01T00:00:00Z', last_error: 'e'.repeat(5000), last_task_id: id });
  });
  const [r, o] = [named('Report'), named('Other')];
  assert.deepEqual(r.run_ids, [id]);
  assert.equal(r.last_error, null);
  assert.equal(r.last_task.id, id);
  assert.deepEqual(o.run_ids, []);
  assert.equal(o.last_task, null);
  assert.equal(o.last_run_at, null);
  assert.equal(o.last_error.length, 500);
  roundTrip((b) => { b.automation_runs = null; });
  assert.throws(() => roundTrip((b) => { b.automation_runs = 'x'; }), { status: 400 });
  assert.equal(listAutomations().length, 2, 'a refused backup changes nothing');
});
