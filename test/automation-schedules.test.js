/** Scheduling edge cases: odd months, clock and time-zone changes, sleep, skips, one-time runs and chains. */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-schedule-edges-'));
process.env.TZ = 'America/New_York';
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db, setRaw } = await import('../server/db.js');
const { createAutomation, updateAutomation, listAutomations, nextRun, resumeAutomations, runAutomation, runDueAutomations, skipNextRun } = await import('../server/automations.js');
const { beginUpdate, releaseUpdate } = await import('../server/update-state.js');
const { finishedHooks } = await import('../server/ingest.js');
// Windows ignores a TZ set while a program runs, so tests that need a certain zone are skipped there.
const zoned = process.platform === 'win32' ? { skip: 'needs a time zone set for the test' } : {};

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.TZ = 'America/New_York';
  db.exec('DELETE FROM automations; DELETE FROM tasks; DELETE FROM settings;');
});

const base = { name: 'Report', prompt: 'Summarize', mode: 'task' };
const daily = { ...base, schedule: { every: 'day', at: '09:00' } };
const get = (id) => listAutomations().find((a) => a.id === id);
const raw = (id) => db.prepare('SELECT * FROM automations WHERE id = ?').get(id);
const setNext = (id, at) => db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(new Date(at).toISOString(), id);
const local = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const series = (schedule, from, n) => {
  const out = [];
  for (let at = new Date(from); out.length < n;) {
    at = nextRun(schedule, at);
    out.push(local(at));
  }
  return out;
};

test('monthly runs on the 29th, 30th, 31st and the last day land on the right day of every month', () => {
  const days = (date, from, n) => series({ every: 'month', at: '09:00', date }, from, n).map((x) => x.slice(0, 10));
  assert.deepEqual(days(29, '2027-01-30T00:00', 3), ['2027-02-28', '2027-03-29', '2027-04-29']);
  assert.deepEqual(days(29, '2028-01-30T00:00', 2), ['2028-02-29', '2028-03-29']);
  assert.deepEqual(days(30, '2027-01-31T00:00', 3), ['2027-02-28', '2027-03-30', '2027-04-30']);
  assert.deepEqual(days(31, '2028-01-31T10:00', 4), ['2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31']);
  assert.deepEqual(days('last', '2027-01-31T10:00', 11), ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31', '2027-08-31', '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31']);
});

test('daylight saving: a daily run happens once a day, and an hourly run every real hour', zoned, () => {
  // Clocks skip 02:00-03:00 on 2027-03-14 and repeat 01:00-02:00 on 2027-11-07.
  assert.deepEqual(series({ every: 'day', at: '02:30' }, '2027-03-13T12:00', 2), ['2027-03-14 03:30', '2027-03-15 02:30']);
  assert.deepEqual(series({ every: 'day', at: '01:30' }, '2027-11-06T12:00', 2), ['2027-11-07 01:30', '2027-11-08 01:30']);
  for (const from of ['2027-11-07T00:40', '2027-03-14T00:40']) {
    let at = new Date(from);
    for (let i = 0; i < 5; i++) {
      const next = nextRun({ every: 'hour', at: '00:30' }, at);
      assert.equal(next.getMinutes(), 30);
      assert.equal(next - at, i ? 3_600_000 : 50 * 60_000);
      at = next;
    }
  }
});

test('after the computer’s time zone changes, runs keep their local time, and a skip stays skipped', zoned, () => {
  const now = new Date();
  runDueAutomations(now);
  const a = createAutomation(daily);
  const b = createAutomation(daily);
  const skipped = skipNextRun(b.id);
  const day = local(new Date(skipped.next_run_at)).slice(0, 10);
  process.env.TZ = 'America/Los_Angeles';
  runDueAutomations(now);
  assert.equal(new Date(get(a.id).next_run_at).getHours(), 9);
  assert.equal(local(new Date(get(b.id).next_run_at)), `${day} 09:00`);
  process.env.TZ = 'Asia/Tokyo';
  runDueAutomations(now);
  assert.equal(new Date(get(b.id).next_run_at).getHours(), 9);
  assert.ok(Date.parse(get(a.id).next_run_at) > now.getTime());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 0);
});

test('going west after the day’s run, before its time there, brings back neither that run nor a skipped one', { ...zoned }, (t) => {
  // 10:20 in New York is 07:20 in Los Angeles: today's 09:00 run is done, and 09:00 is still to come.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T15:20:00Z') });
  runDueAutomations(new Date());
  const a = createAutomation(daily);
  const b = createAutomation(daily);
  skipNextRun(b.id);
  process.env.TZ = 'America/Los_Angeles';
  for (let minute = 0; minute < 3; minute++) {
    runDueAutomations(new Date());
    assert.equal(local(new Date(get(a.id).next_run_at)), '2026-12-29 09:00');
    assert.equal(local(new Date(get(b.id).next_run_at)), '2026-12-30 09:00');
    t.mock.timers.tick(60_000);
  }
  t.mock.timers.setTime(Date.parse('2026-12-28T17:01:00Z'));
  runDueAutomations(new Date());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 0, 'nothing runs a second time today');
});

test('a clock that was wrongly set ahead and then corrected doesn’t hold runs back for years', () => {
  const a = createAutomation(daily);
  const usual = a.next_run_at;
  setNext(a.id, '2040-01-01T14:00:00Z');
  runDueAutomations(new Date());
  assert.equal(get(a.id).next_run_at, usual);
  // A skip is a legitimate later time and is left alone.
  const s = skipNextRun(a.id);
  runDueAutomations(new Date());
  assert.equal(get(a.id).next_run_at, s.next_run_at);
});

test('asking to skip the same run twice skips one run', () => {
  const a = createAutomation(daily);
  const once = skipNextRun(a.id).next_run_at;
  assert.equal(skipNextRun(a.id).next_run_at, once);
  assert.equal(get(a.id).skipped, true);
});

test('a skipped run stays skipped when the automation is paused and turned back on', () => {
  const a = createAutomation(daily);
  const s = skipNextRun(a.id).next_run_at;
  assert.equal(updateAutomation(a.id, { enabled: false }).next_run_at, null);
  assert.equal(updateAutomation(a.id, { enabled: true }).next_run_at, s);
  // Paused past that time, it waits for its next usual one.
  updateAutomation(a.id, { enabled: false });
  setNext(a.id, Date.now() - 86_400_000);
  assert.equal(updateAutomation(a.id, { enabled: true }).next_run_at, a.next_run_at);
});

test('a one-time automation is used up before its run starts, so a crash can’t run it twice', () => {
  const a = createAutomation({ ...base, schedule: { every: 'once', at: '09:00', date: '2099-06-05' } });
  const due = new Date();
  setNext(a.id, due);
  // What the row says at the moment the task is created.
  db.exec(`CREATE TEMP TRIGGER seen BEFORE UPDATE OF last_error ON automations BEGIN INSERT INTO settings VALUES('seen', OLD.enabled || ''); END`);
  runDueAutomations(due);
  db.exec('DROP TRIGGER seen');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'seen'").get().value, '0');
  assert.equal(raw(a.id).enabled, 0);
  runDueAutomations(due);
  assert.equal(raw(a.id).last_run_at, due.toISOString());
});

test('editing a run that is due this minute, or a finished one-time run, neither loses nor repeats it', () => {
  const schedule = { every: 'once', at: '09:00', date: '2099-06-05' };
  const a = createAutomation({ ...base, schedule });
  const due = new Date(Date.now() - 20_000).toISOString();
  setNext(a.id, due);
  assert.equal(updateAutomation(a.id, { ...base, name: 'Renamed', schedule }).next_run_at, due);
  runDueAutomations(new Date());
  updateAutomation(a.id, { ...base, name: 'Again', schedule });
  assert.equal(raw(a.id).enabled, 0);
  assert.equal(raw(a.id).next_run_at, null);
});

test('one broken automation doesn’t keep the others from running', () => {
  const a = createAutomation(daily);
  const b = createAutomation(daily);
  const now = new Date();
  setNext(a.id, now);
  setNext(b.id, now);
  db.prepare("UPDATE automations SET schedule = '{bad' WHERE id = ?").run(a.id);
  runDueAutomations(now);
  assert.equal(raw(b.id).last_run_at, now.toISOString());
  db.prepare('DELETE FROM automations WHERE id = ?').run(a.id);
});

test('nothing scheduled starts while paused or while an update installs, and a short update only delays it', () => {
  const a = createAutomation(daily);
  const now = new Date();
  setNext(a.id, now);
  setRaw('settings', { automations_paused: true });
  runDueAutomations(now);
  assert.equal(raw(a.id).last_run_at, null);
  setRaw('settings', { automations_paused: false });
  beginUpdate();
  try {
    runDueAutomations(now);
    assert.equal(raw(a.id).last_run_at, null);
  } finally {
    releaseUpdate();
  }
  runDueAutomations(new Date(now.getTime() + 5 * 60_000));
  assert.ok(raw(a.id).last_run_at);
});

test('a run missed by hours of sleep is skipped with a note, and resuming never catches up', () => {
  const a = createAutomation(daily);
  const now = new Date();
  setNext(a.id, now.getTime() - 3 * 3_600_000);
  runDueAutomations(now);
  assert.equal(raw(a.id).last_run_at, null);
  assert.match(raw(a.id).last_error, /asleep/);
  setNext(a.id, now.getTime() - 60_000);
  resumeAutomations(now);
  runDueAutomations(now);
  assert.equal(raw(a.id).last_run_at, null);
});

test('a scheduled automation turned into a saved prompt can be chained to, even if it was paused', () => {
  const a = createAutomation(daily);
  updateAutomation(a.id, { enabled: false });
  const m = updateAutomation(a.id, { ...base, schedule: { every: 'manual' } });
  assert.equal(m.enabled, true);
  assert.equal(m.next_run_at, null);
});

test('a chain stops quietly at a paused or deleted automation', async () => {
  const next = createAutomation({ ...base, name: 'Next', schedule: { every: 'day', at: '10:00' } });
  const first = createAutomation({ ...daily, then_id: next.id });
  db.prepare("INSERT OR IGNORE INTO integrations(id, adapter, name, created_at) VALUES(1, 'claude-assistant', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO tasks(id, integration_id, external_id, name, status, created_at, updated_at) VALUES(900, 1, 'x', 'T', 'completed', '2026-01-01', '2026-01-01')").run();
  db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, 900)').run(first.id);
  const finish = async () => {
    for (const h of finishedHooks) h(900, { status: 'completed' });
    await new Promise((r) => { setImmediate(r); });
  };
  updateAutomation(next.id, { enabled: false });
  await finish();
  assert.equal(raw(next.id).last_run_at, null);
  updateAutomation(next.id, { enabled: true });
  for (const h of finishedHooks) h(900, { status: 'completed' });
  updateAutomation(first.id, { then_id: null }); // unlinked right after it finished
  await new Promise((r) => { setImmediate(r); });
  assert.equal(raw(next.id).last_run_at, null);
  assert.throws(() => runAutomation(424242), { status: 404 });
});
