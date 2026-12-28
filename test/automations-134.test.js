// 1.34: fill-in blanks in saved prompts, schedules on chosen days and monthly, and what's coming up. Runs in its own
// process, in a time zone with daylight saving.
process.env.TZ = 'America/New_York';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-autos134-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { startServer } = await import('../server/app.js');
const { buildState } = await import('../server/state.js');
const { demoState } = await import('../server/demo.js');
const { setClaudeClientForTests } = await import('../server/claude.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { notifyMine } = await import('../server/ingest.js');
const { cleanSchedule, describeSchedule, nextRun, resumeAutomations, runAutomation, runDueAutomations } = await import('../server/automations.js');
const { comingUp } = await import('../server/coming-up.js');
const blanks = await import('../server/blanks.js');
const ui = await import('../public/features/automations.js');

// A stand-in for Claude, so runs start without a key or the network.
setClaudeClientForTests({ messages: { stream: () => ({ on() { return this; }, finalMessage: async () => ({ model: 'x', stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'Done.' }] }) }) } });

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};
const make = (over = {}) => call('POST', '/api/automations', { name: 'A', prompt: 'Go', mode: 'task', schedule: { every: 'manual' }, ...over });
const refused = async (p, re) => {
  const r = await p;
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.match(r.json.error, re);
};
const taskOf = (id) => db.prepare('SELECT description FROM tasks WHERE id = ?').get(id).description;
const at = (...a) => new Date(...a);
const daily = { every: 'day', at: '09:00' };

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('blanks: which count, filled in once, with the date by itself; the form finds the same ones', () => {
  const p = '{{topic}} {{ Topic }} {{date}} {{Weekday}} {{a.b}} {{}} {{--}} {{line\nbreak}} {{été_1}} {{{x-y}}} {{' + 'n'.repeat(41) + '}}';
  assert.deepEqual(blanks.findBlanks(p), ['topic', 'été_1', 'x-y']);
  assert.deepEqual(ui.findBlanks(p), { asked: blanks.findBlanks(p), auto: ['date', 'weekday'] });
  const now = at(2026, 11, 26, 23, 30); // already the 27th in UTC
  const r = blanks.fillBlanks('{{A}}/{{b}}/{{a}}/{{date}}/{{weekday}}/{{a.b}}', { a: '{{b}} $& {{date}}', B: ' two ' }, now);
  assert.equal(r.text, '{{b}} $& {{date}}/two/{{b}} $& {{date}}/2026-12-26/Saturday/{{a.b}}');
  assert.deepEqual(r.used, { A: '{{b}} $& {{date}}', b: 'two' });
  assert.equal(blanks.fillBuiltIns('{{topic}} {{date}}', now), '{{topic}} 2026-12-26');
  assert.throws(() => blanks.fillBlanks('{{__proto__}} {{constructor}}', {}), /Fill in “__proto__”, “constructor”/);
  assert.deepEqual(blanks.savedValues('{"topic":"x","old":"y","b":5}', '{{topic}} {{b}}'), { topic: 'x' });
  for (const bad of ['nope', '[]', 'null', null, 5]) assert.deepEqual(blanks.savedValues(bad, '{{topic}}'), {});
});

test('running a prompt with blanks: asks, fills in, remembers, and refuses what won’t fit', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => `{{b${i}}}`).join(' ');
  await refused(make({ prompt: nine }), /up to 8 different blanks/);
  assert.equal((await make({ prompt: nine.replace('{{b8}}', '{{b0}} {{date}} {{weekday}}') })).status, 201, '8, a repeat, and the ones that fill themselves in');
  await refused(make({ prompt: `{{date}}${'x'.repeat(3991)}` }), /date filled in/);

  const a = (await make({ name: 'Brief', prompt: 'About {{topic}} for {{who}} on {{date}}' })).json;
  assert.deepEqual(a.blanks, [{ name: 'topic', last: null }, { name: 'who', last: null }]);
  const run = (values) => call('POST', `/api/automations/${a.id}/run`, values === undefined ? undefined : { values });
  await refused(run(), /Fill in “topic”, “who”/);
  await refused(run({ topic: 'x', who: '   ' }), /Fill in “who”/);
  await refused(run({ topic: 'x', who: 5 }), /Write text for “who”/);
  await refused(run(['x']), /names and text/);
  await refused(run({ topic: 'x', who: 'y'.repeat(501) }), /under 500/);
  const row = db.prepare('SELECT last_error, last_run_at, blank_values FROM automations WHERE id = ?').get(a.id);
  assert.deepEqual({ ...row }, { last_error: null, last_run_at: null, blank_values: null }, 'a blank left out isn’t a failed run');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Automation couldn%'").get().n, 0);

  const ok = await run({ topic: 'bees {{who}}', who: 'kids' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.match(taskOf(ok.json.task_id), /^About bees \{\{who\}\} for kids on \d{4}-\d\d-\d\d$/);
  assert.deepEqual(buildState().automations.find((x) => x.id === a.id).blanks, [{ name: 'topic', last: 'bees {{who}}' }, { name: 'who', last: 'kids' }]);

  const long = (await make({ prompt: `{{t}}${'x'.repeat(3900)}` })).json;
  await refused(call('POST', `/api/automations/${long.id}/run`, { values: { t: 'y'.repeat(200) } }), /is 4,100 characters/);
  // Exactly the limit is fine.
  assert.equal((await call('POST', `/api/automations/${long.id}/run`, { values: { t: 'y'.repeat(100) } })).status, 200);
  // An AI team task gets the filled-in prompt as its goal.
  const team = (await make({ mode: 'team', prompt: 'Plan {{what}}' })).json;
  const started = await call('POST', `/api/automations/${team.id}/run`, { values: { what: 'a trip' }, billing_ok: true });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  assert.equal(JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id = ?').get(started.json.task_id).detail).goal, 'Plan a trip');
});

test('blanks can’t be on a schedule or run by a chain, whichever side changes', async () => {
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM automations').get().n;
  await refused(make({ prompt: '{{topic}}', schedule: daily }), /scheduled run can’t ask.*\{\{topic\}\}/);
  assert.equal((await make({ prompt: '{{date}} {{weekday}}', schedule: daily })).status, 201);
  const ask = (await make({ name: 'Asks', prompt: '{{topic}}' })).json;
  await refused(call('PATCH', `/api/automations/${ask.id}`, { schedule: daily }), /scheduled run/);
  const plain = (await make({ name: 'Plain', schedule: daily })).json;
  await refused(call('PATCH', `/api/automations/${plain.id}`, { prompt: '{{topic}}' }), /scheduled run/);

  const n = count();
  await refused(make({ name: 'First', then_id: ask.id }), /“Asks” asks you to fill in \{\{topic\}\}/);
  assert.equal(count(), n, 'a refused chain leaves nothing half saved');
  await refused(call('PATCH', `/api/automations/${plain.id}`, { name: 'Renamed', then_id: ask.id }), /Asks/);
  assert.equal(db.prepare('SELECT name FROM automations WHERE id = ?').get(plain.id).name, 'Plain');

  const target = (await make({ name: 'Target' })).json;
  const first = (await make({ name: 'First', prompt: '{{ok}}', then_id: target.id })).json; // the first one may ask
  await refused(call('PATCH', `/api/automations/${target.id}`, { prompt: '{{topic}}' }), /“First” runs this one next/);
  await call('PATCH', `/api/automations/${first.id}`, { then_id: null });
  assert.equal((await call('PATCH', `/api/automations/${target.id}`, { prompt: '{{topic}}' })).status, 200);
});

test('a scheduled or chained prompt from before blanks existed runs as written, and can be turned off', async () => {
  const mk = (schedule, then = null) => Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, next_run_at, then_id, created_at, billed_ok) VALUES('Old', 'Use {{x}} on {{date}}', 'task', ?, 1, ?, ?, ?, 1)`)
    .run(JSON.stringify(schedule), schedule.every === 'manual' ? null : new Date().toISOString(), then, new Date().toISOString()).lastInsertRowid);
  const target = mk({ every: 'manual' });
  const old = mk(daily, target);
  const r = runAutomation(old, { scheduled: true });
  assert.equal(r.ok, true, r.error);
  assert.match(taskOf(r.task_id), /^Use \{\{x\}\} on \d{4}/);
  notifyMine(r.task_id, { status: 'completed', name: 'Old', finished_at: new Date().toISOString(), result: 'ok' }, 'Task');
  await new Promise((res) => setTimeout(res, 50));
  assert.ok(db.prepare('SELECT last_task_id FROM automations WHERE id = ?').get(target).last_task_id, 'the chain went on');
  assert.equal((await call('PATCH', `/api/automations/${old}`, { enabled: false })).status, 200);
  await refused(call('PATCH', `/api/automations/${old}`, { enabled: true }), /scheduled run/);
});

test('schedules: chosen days and monthly, checked, described and timed', () => {
  assert.deepEqual(cleanSchedule({ every: 'days', at: '09:00', days: [5, 1, 1, 3], extra: 1 }), { every: 'days', at: '09:00', days: [1, 3, 5] });
  for (const days of [undefined, [], [7], ['1'], [1.5], 'all', Array(8).fill(1), { 0: 1 }]) assert.throws(() => cleanSchedule({ every: 'days', at: '09:00', days }), /at least one day/);
  assert.deepEqual(cleanSchedule({ every: 'month', at: '09:00', date: 'last' }), { every: 'month', at: '09:00', date: 'last' });
  for (const date of [undefined, 0, 32, '5', 1.5, null, 'first']) assert.throws(() => cleanSchedule({ every: 'month', at: '09:00', date }), /day of the month/);
  assert.throws(() => cleanSchedule({ every: 'month', date: 5 }), /Choose a time/);

  const say = (s) => describeSchedule({ at: '09:00', ...s });
  assert.equal(say({ every: 'days', days: [0, 1, 3] }), 'Every Mon, Wed and Sun at 09:00');
  assert.equal(say({ every: 'days', days: [2] }), 'Every Tuesday at 09:00');
  assert.equal(say({ every: 'days', days: [0, 1, 2, 3, 4, 5, 6] }), 'Every day at 09:00');
  assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 22, 23, 28].map((date) => say({ every: 'month', date }).match(/the (\S+)/)[1]), ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '22nd', '23rd', '28th']);
  assert.equal(say({ every: 'month', date: 31 }), 'Monthly on the 31st (or the last day) at 09:00');
  assert.equal(say({ every: 'month', date: 'last' }), 'Monthly on the last day at 09:00');

  const next = (s, ...from) => nextRun({ at: '09:00', ...s }, at(...from));
  const mwf = { every: 'days', days: [1, 3, 5] };
  assert.deepEqual(next(mwf, 2026, 11, 26), at(2026, 11, 28, 9), 'Saturday, so Monday');
  assert.deepEqual(next(mwf, 2026, 11, 28, 9), at(2026, 11, 30, 9), 'at the time itself: the next one');
  assert.deepEqual(next({ every: 'days', days: [1] }, 2026, 11, 28, 9), at(2027, 0, 4, 9), 'one day: a week on');
  assert.deepEqual(next({ every: 'month', date: 31 }, 2027, 0, 31, 9), at(2027, 1, 28, 9), 'February has no 31st');
  assert.deepEqual(next({ every: 'month', date: 31 }, 2027, 1, 28, 9), at(2027, 2, 31, 9), 'and March is back on the 31st');
  assert.deepEqual(next({ every: 'month', date: 29 }, 2028, 1, 1), at(2028, 1, 29, 9), 'a leap year');
  assert.deepEqual(next({ every: 'month', date: 'last' }, 2026, 11, 31, 10), at(2027, 0, 31, 9), 'over the new year');
  assert.deepEqual(next({ every: 'month', date: 5 }, 2026, 11, 31), at(2027, 0, 5, 9));

  // The clocks go forward on March 14, 2027: 02:30 doesn't exist, so it runs once, at 03:30, as a daily one does.
  const gap = at(2027, 2, 13, 12);
  const day = nextRun({ every: 'day', at: '02:30' }, gap);
  assert.equal(day.getHours(), 3);
  assert.deepEqual(nextRun({ every: 'days', at: '02:30', days: [0] }, gap), day);
  assert.deepEqual(nextRun({ every: 'month', at: '02:30', date: 14 }, gap), day);
  assert.equal(nextRun({ every: 'month', at: '02:30', date: 14 }, day).getMonth(), 3);
  // And back on November 1, 2026: 01:30 comes twice, and it runs the first time only.
  const back = nextRun({ every: 'month', at: '01:30', date: 1 }, at(2026, 9, 31, 12));
  assert.equal(back.toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(nextRun({ every: 'month', at: '01:30', date: 1 }, back).getMonth(), 11);
  assert.equal(nextRun({ every: 'days', at: '01:30', days: [0, 1] }, back).getDate(), 2);
});

test('the new schedules skip, catch up, resume and turn off after failures like the others', async () => {
  const mk = async (schedule) => (await make({ name: schedule.every, schedule })).json;
  for (const schedule of [{ every: 'days', at: '09:00', days: [1, 4] }, { every: 'month', at: '09:00', date: 'last' }]) {
    const a = await mk(schedule);
    assert.equal(a.next_run_at, nextRun(schedule).toISOString());
    const skipped = (await call('POST', `/api/automations/${a.id}/skip`)).json;
    assert.equal(skipped.next_run_at, nextRun(schedule, new Date(a.next_run_at)).toISOString());
    assert.equal(skipped.skipped, true);
    assert.equal((await call('POST', `/api/automations/${a.id}/skip`, { undo: true })).json.next_run_at, a.next_run_at);

    const get = () => db.prepare('SELECT * FROM automations WHERE id = ?').get(a.id);
    db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * 3_600_000).toISOString(), a.id);
    runDueAutomations();
    assert.match(get().last_error, /wasn’t running/);
    assert.equal(get().next_run_at, a.next_run_at);
    assert.equal(get().last_task_id, null);

    db.prepare("UPDATE automations SET next_run_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(a.id);
    resumeAutomations();
    assert.equal(get().next_run_at, a.next_run_at);

    for (let i = 0; i < 3; i++) {
      const id = runAutomation(a.id).task_id;
      db.prepare("UPDATE tasks SET status = 'failed' WHERE id = ?").run(id);
      notifyMine(id, { status: 'failed', name: 'x', finished_at: new Date().toISOString(), error: 'x' }, 'Task');
    }
    assert.equal(get().enabled, 0);
  }
});

test('coming up: 7 days by day, without what’s off, paused or skipped, and one line a day for hourly ones', () => {
  const now = at(2026, 11, 26, 10, 0); // Saturday
  const auto = (id, schedule, over = {}) => ({ id, name: `N${id}`, mode: 'task', schedule, enabled: true, next_run_at: nextRun(schedule, now)?.toISOString() ?? null, ...over });
  const list = [
    auto(1, daily), auto(2, { every: 'hour', at: '00:15' }), auto(3, { every: 'days', at: '08:00', days: [1, 6] }), auto(4, { every: 'manual' }),
    auto(5, daily, { enabled: false }), auto(6, { every: 'month', at: '23:59', date: 1 }), auto(7, { every: 'once', at: '11:00', date: '2026-12-26' }),
    auto(8, { every: 'week', at: '07:00', day: 0 }, { next_run_at: at(2027, 0, 3, 7).toISOString() }), // tomorrow's is skipped
  ];
  const up = comingUp(list, { now });
  assert.deepEqual(up.map((d) => d.label), ['Today', 'Tomorrow', 'Mon, Dec 28', 'Tue, Dec 29', 'Wed, Dec 30', 'Thu, Dec 31', 'Fri, Jan 1']);
  assert.deepEqual(up.map((d) => d.runs.map((r) => `${r.id} ${r.time}`)), [
    ['7 11:00', '2 10:15'], ['1 09:00', '2 00:15'], ['3 08:00', '1 09:00', '2 00:15'], ['1 09:00', '2 00:15'], ['1 09:00', '2 00:15'], ['1 09:00', '2 00:15'], ['1 09:00', '6 23:59', '2 00:15']]);
  assert.deepEqual(comingUp(list, { now, paused: true }), []);
  assert.deepEqual(comingUp([list[3], list[4]], { now }), []);
  // One that's due this very minute, and an overdue one-time run.
  assert.equal(comingUp([auto(1, daily, { next_run_at: now.toISOString() })], { now })[0].label, 'Tomorrow');
  assert.deepEqual(comingUp([{ ...list[6], next_run_at: at(2026, 11, 26, 9).toISOString() }], { now: at(2026, 11, 26, 12) }), []);
  // Over the clocks going back, every day is still there once.
  const fall = at(2026, 9, 29, 12);
  assert.deepEqual(comingUp([auto(2, { every: 'hour', at: '00:15' }, { next_run_at: at(2026, 9, 29, 12, 15).toISOString() })], { now: fall }).map((d) => d.runs.length), Array(7).fill(1));
});

test('the state and the demo carry it; pausing hides it; the card escapes names', async () => {
  assert.ok(buildState().coming_up.length);
  await call('PUT', '/api/settings', { automations_paused: true });
  assert.deepEqual(buildState().coming_up, []);
  await call('PUT', '/api/settings', { automations_paused: false });
  assert.ok(demoState().coming_up.length);
  const h = { esc: (v) => String(v).replace(/</g, '&lt;').replace(/"/g, '&quot;'), plural: (n, w) => `${n} ${w}s`, ICON: {} };
  assert.equal(ui.comingUpCard([], h), '');
  const runs = Array.from({ length: 9 }, (_, i) => ({ id: i, name: '<b>', time: '09:00', hourly: false }));
  const html = ui.comingUpCard([{ label: 'Today', runs }], h);
  assert.ok(!html.includes('<b>'));
  assert.match(html, /and 4 more runs/);
  assert.match(ui.blanksNote('{{topic}}', 'day', h), /can’t ask you/);
  assert.doesNotMatch(ui.blanksNote('{{date}}', 'day', h), /can’t ask you/);
});

test('backups keep blanks’ answers and the new schedules, checked on the way back; old backups still restore', () => {
  db.prepare('DELETE FROM automations').run();
  const b = JSON.parse(JSON.stringify(makeBackup('1.34.0')));
  const base = { mode: 'task', folder: null, enabled: 1, then_id: null, created_at: new Date().toISOString() };
  const manual = '{"every":"manual"}';
  b.automations = [
    { ...base, id: 1, name: 'Asks', prompt: '{{topic}}', schedule: manual, blank_values: JSON.stringify({ topic: 'bees', gone: 'x' }) },
    { ...base, id: 2, name: 'Days', prompt: 'Go', schedule: '{"every":"days","at":"09:00","days":[1,3]}', then_id: 1 },
    { ...base, id: 3, name: 'Month', prompt: 'Go', schedule: '{"every":"month","at":"09:00","date":"last"}', blank_values: '{oops' },
    { ...base, id: 4, name: 'Bad days', prompt: 'Go', schedule: '{"every":"days","at":"09:00","days":[9]}' },
    { ...base, id: 5, name: 'Old', prompt: 'Go', schedule: '{"every":"day","at":"09:00"}' },
  ];
  restoreBackup(b);
  const got = buildState().automations;
  assert.deepEqual(got.map((a) => a.name).sort(), ['Asks', 'Days', 'Month', 'Old']);
  assert.ok(got.filter((a) => !a.manual).every((a) => !a.enabled));
  assert.deepEqual(got.find((a) => a.name === 'Asks').blanks, [{ name: 'topic', last: 'bees' }]);
  assert.equal(got.find((a) => a.name === 'Days').then, null, 'a chain to one that asks is left off');
  assert.ok(makeBackup('1.34.0').automations.find((a) => a.name === 'Asks').blank_values.includes('bees'));
});
