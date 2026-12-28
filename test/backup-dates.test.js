// A backup file whose dates are damaged (server/backup.js): it restores without losing rows, and every date that comes
// back is one the app can show. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-dates-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db } = await import('../server/db.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { buildState } = await import('../server/state.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const BAD = ['not a date', '', '5', '2026-13-45T99:00:00Z', '2026-02-30', 'Infinity', 12345, { a: 1 }, '<b>'];
const START = '2026-06-01T10:00:00.000Z';
const END = '2026-06-01T10:05:00.000Z';
const base = () => ({
  format: 'ai-command-center-backup', version: 1, app_version: '1.35.0', exported_at: END,
  integrations: [{ id: 1, adapter: 'custom-agent', name: 'Agent', budget_usd: null, enabled: 1, created_at: START }],
});
const task = (o) => ({ id: 1, integration_id: 1, external_id: 'x', name: 'Work', status: 'completed', started_at: START, finished_at: END, created_at: START, updated_at: END, ...o });
/** Every date column of every row the app has, wherever it's from. */
function badDates() {
  const out = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all().filter((c) => c.type === 'TEXT' && (/_at$|^at$|^eta$|_for$/.test(c.name))).map((c) => c.name);
    for (const c of cols) for (const r of db.prepare(`SELECT ${c} AS v FROM ${name} WHERE ${c} IS NOT NULL`).all()) if (!ISO.test(r.v) || Number.isNaN(Date.parse(r.v))) out.push(`${name}.${c}: ${r.v}`);
  }
  return out;
}

test('no row is lost and no damaged date is kept, whatever it is', () => {
  for (const bad of BAD) {
    const counts = restoreBackup({
      ...base(), exported_at: bad,
      integrations: [{ ...base().integrations[0], created_at: bad }],
      usage_daily: [{ integration_id: 1, day: '2026-99-99', model: 'm', source: 'manual', input_tokens: 5 }, { integration_id: 1, day: '2026-06-01', model: 'm', source: 'manual', input_tokens: 5 }],
      tasks: [task({ created_at: bad, updated_at: bad, started_at: bad, finished_at: bad, eta: bad, scheduled_for: bad, kind: 'team', runner: 'team',
        detail: { stages: [{ key: 'a', role: 'builder', status: 'done', started_at: bad, finished_at: bad }] }, changes: { files: 1, put_back: { at: bad, files: 1 } } })],
      task_progress: [{ task_id: 1, at: bad, progress: 10 }],
      task_changes: [{ task_id: 1, path: 'a.txt', change: 'changed', restored_at: bad }],
      assistant_threads: [{ id: 1, title: 'Chat', messages: '[]', created_at: bad, updated_at: bad }],
      notifications: [{ id: 1, kind: 'connection', severity: 'err', title: 'Alert', body: 'b', read: 0, created_at: bad }],
      automations: [{ id: 1, name: 'Auto', prompt: 'Do it', mode: 'task', schedule: { every: 'day', at: '09:00' }, created_at: bad, last_run_at: bad }],
      automation_runs: [{ automation_id: 1, task_id: 1, due_at: bad }],
      automation_log: [{ automation_id: 1, at: bad, due_at: bad, kind: 'missed', reason: 'r' }],
    });
    const what = JSON.stringify(bad);
    assert.equal(counts.tasks, 1, what);
    assert.deepEqual(badDates(), [], what);
    for (const t of ['tasks', 'notifications', 'automations', 'assistant_threads', 'task_changes', 'usage_daily']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 1, `${t} with ${what}`);
    const s = buildState();
    const t = s.tasks[0];
    for (const st of t.team.stages) assert.ok(!st.started_at || ISO.test(st.started_at), what);
    assert.ok(!t.changes?.put_back?.at || ISO.test(t.changes.put_back.at), what);
    assert.doesNotMatch(db.prepare('SELECT message FROM events ORDER BY id DESC LIMIT 1').get().message, /not a dat|<b>|\[object|2026-13|2026-02-30/);
  }
});

test('a task with one damaged date takes the nearest good one, and what already happened isn’t in the future', () => {
  restoreBackup({ ...base(), tasks: [task({ updated_at: 'x' }), task({ id: 2, external_id: 'y', updated_at: '9999-01-01T00:00:00Z', finished_at: '9999-01-01T00:00:00Z' }), task({ id: 3, external_id: 'z', status: 'scheduled', finished_at: null, scheduled_for: '2099-01-01T09:00:00Z' })] });
  const get = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  assert.equal(get(1).updated_at, END);
  assert.ok(Date.parse(get(2).updated_at) <= Date.now() && Date.parse(get(2).finished_at) <= Date.now());
  assert.equal(get(3).scheduled_for, '2099-01-01T09:00:00.000Z', 'a time still ahead stays');
});

test('good dates come back exactly as they were', () => {
  restoreBackup({ ...base(), tasks: [task({})], notifications: [{ id: 4, kind: 'connection', severity: 'err', title: 'T', body: 'b', read: 1, created_at: START }] });
  const first = makeBackup('1.35.0');
  restoreBackup(structuredClone(first));
  const again = makeBackup('1.35.0');
  for (const k of ['tasks', 'notifications', 'integrations']) assert.deepEqual(again[k], first[k]);
  assert.equal(first.tasks[0].finished_at, END);
});
