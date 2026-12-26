import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-schedules-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db } = await import('../server/db.js');
const { createAutomation, updateAutomation, listAutomations, resumeAutomations, skipNextRun } = await import('../server/automations.js');
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const daily = { name: 'Report', prompt: 'Summarize', mode: 'task', schedule: { every: 'day', at: '12:15' } };

test('editing a prompt or resuming all preserves a future skip until explicitly undone', () => {
  const a = createAutomation(daily);
  const skipped = skipNextRun(a.id);
  assert.equal(skipped.skipped, true);
  const edited = updateAutomation(a.id, { ...daily, prompt: 'Updated', then_id: null });
  assert.equal(edited.next_run_at, skipped.next_run_at);
  resumeAutomations();
  assert.equal(listAutomations().find((x) => x.id === a.id).next_run_at, skipped.next_run_at);
  assert.equal(skipNextRun(a.id, { undo: true }).next_run_at, a.next_run_at);
  skipNextRun(a.id);
  const changed = updateAutomation(a.id, { schedule: { every: 'day', at: '14:30' } });
  assert.equal(changed.skipped, false);
  assert.equal(new Date(changed.next_run_at).getHours(), 14);
  const later = new Date(Date.parse(changed.next_run_at) + 60_000);
  resumeAutomations(later);
  assert.ok(Date.parse(listAutomations().find((x) => x.id === a.id).next_run_at) > later.getTime());
});

test('saving an unchanged one-time schedule leaves it paused, but a new time rearms it', () => {
  const schedule = { every: 'once', date: '2099-06-05', at: '12:15' };
  const a = createAutomation({ ...daily, schedule });
  updateAutomation(a.id, { enabled: false });
  const edited = updateAutomation(a.id, { name: 'Renamed', schedule });
  assert.equal(edited.enabled, false);
  assert.equal(edited.next_run_at, null);
  assert.equal(updateAutomation(a.id, { schedule: { ...schedule, at: '15:00' } }).enabled, true);
});

test('invalid chains leave no new automation and no partial edits', () => {
  const a = createAutomation(daily);
  const before = listAutomations();
  assert.throws(() => createAutomation({ ...daily, then_id: 999999 }), { status: 404 });
  assert.deepEqual(listAutomations(), before);
  assert.throws(() => updateAutomation(a.id, { name: 'Rejected', then_id: a.id }), { status: 400 });
  assert.deepEqual(listAutomations(), before);
});
