// The Tasks page's side of its history (public/features/tasks.js): pages, filters, answers that come late, and what you
// can do about work that didn't finish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTasks, doneSteps, leftChanges, markTerms, recovery } from '../public/features/tasks.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ICON = new Proxy({}, { get: () => '' });
const later = () => new Promise((r) => setTimeout(r, 0));
const task = (id, o = {}) => ({ id, name: `T${id}`, updated_at: '2026-01-01', ...o });

/** A page over `total` tasks and one pinned one; `hold` keeps answers back until they're released. */
function page({ total = 120, hold = false } = {}) {
  const S = { data: { tasks: [] }, taskFilter: 'all' };
  const asked = [];
  const waiting = [];
  const api = async (url) => {
    asked.push(url);
    const u = new URL(url, 'http://x');
    if (/\/tasks\/\d+$/.test(u.pathname)) return { task: task(Number(u.pathname.split('/').pop()), { name: 'Read alone' }) };
    if (hold) await new Promise((r) => waiting.push(r));
    const from = Number(u.searchParams.get('cursor') ?? 0);
    const n = Number(u.searchParams.get('limit') ?? 50);
    const tasks = Array.from({ length: Math.max(0, Math.min(n, total - from)) }, (_, i) => task(1000 + from + i));
    return { tasks, pinned: from ? [] : [task(1, { pinned: true })], terms: u.searchParams.get('q') ? [u.searchParams.get('q')] : [], next: from + n < total ? String(from + n) : null, total: total + 1, counts: { all: total + 1 }, choices: { ais: [], folders: [], tags: [], automations: [] } };
  };
  return { S, asked, waiting, t: createTasks({ S, api, esc, ICON, plural, redraw() {} }) };
}

test('pages add up, and a refresh reads as many again, no more', async () => {
  const { S, t } = page();
  t.sync();
  await later();
  assert.equal(t.tasks().length, 51);
  await t.showMore();
  assert.equal(t.tasks().length, 101);
  for (let i = 0; i < 3; i++) {
    S.data = { tasks: [] };
    t.sync();
    await later();
    assert.equal(t.tasks().length, 101, 'the pinned one isn’t counted again each time');
  }
  await t.showMore();
  assert.equal(t.tasks().length, 121);
  assert.equal(t.state().more, false);
  t.forget(1005);
  assert.equal(t.tasks().length, 120, 'a deleted one is gone at once');
});

test('nothing is read again while nothing changed; an answer to what you typed before is dropped', async () => {
  const quiet = page();
  quiet.t.sync();
  await later();
  quiet.t.sync();
  assert.equal(quiet.asked.length, 1);

  const { S, t, waiting } = page({ hold: true });
  S.taskQuery = 'one';
  t.sync();
  S.taskQuery = 'two';
  t.sync();
  waiting[1]();
  await later();
  waiting[0]();
  await later();
  assert.deepEqual(t.state().terms, ['two']);
  assert.equal(t.state().waiting, false);
});

test('a list that can’t be read says why, and keeps what was there', async () => {
  const S = { data: { tasks: [] }, taskFilter: 'all' };
  let fail = false;
  const t = createTasks({ S, esc, ICON, plural, redraw() {}, api: async () => {
    if (fail) throw new Error('Can’t reach RunFex');
    return { tasks: [task(5)], pinned: [], terms: [], next: null, total: 1, counts: { all: 1 }, choices: {} };
  } });
  t.sync();
  await later();
  fail = true;
  S.data = { tasks: [] };
  t.sync();
  await later();
  assert.equal(t.tasks().length, 1);
  assert.match(t.foot(), /Can’t reach RunFex.*Try again/);
  fail = false;
  t.stale();
  t.sync();
  await later();
  assert.equal(t.foot(), '');
});

test('any task by its ID: the state’s own, or read from the server', async () => {
  const { S, t, asked } = page();
  S.data.tasks = [task(7, { name: 'In the state' })];
  assert.equal((await t.find('7')).name, 'In the state');
  assert.equal(asked.length, 0);
  assert.equal(t.known(8), null);
  assert.equal((await t.find('8')).name, 'Read alone');
  assert.equal(t.known(8).name, 'Read alone');
  t.reset();
  assert.equal(t.known(8), null, 'after a restore, IDs mean other tasks');
});

test('the filters go to the server, whole days in your own time', async () => {
  const { S, t, asked } = page();
  t.setFilter('status', 'cancelled');
  t.setFilter('when', 'dates');
  t.setFilter('from', '2026-03-01');
  t.setFilter('to', '2026-03-02');
  S.taskQuery = ' a & b ';
  t.sync();
  const q = new URL(asked[0], 'http://x').searchParams;
  assert.deepEqual([q.get('status'), q.get('q'), q.get('from'), q.get('to')], ['cancelled', 'a & b', new Date('2026-03-01T00:00:00').toISOString(), new Date('2026-03-03T00:00:00').toISOString()]);
  t.setFilter('when', '30');
  assert.equal(S.taskMore.from, null);
  t.setFilter('sort', 'oldest');
  assert.equal(t.filtered(), true);
  t.clearFilters();
  S.taskQuery = '';
  t.setFilter('sort', 'oldest');
  assert.equal(t.filtered(), false, 'an order hides nothing');
});

test('matches are marked and everything else is escaped', () => {
  assert.equal(markTerms('A <b> cat, a CAT', ['cat'], esc), 'A &lt;b&gt; <mark>cat</mark>, a <mark>CAT</mark>');
  assert.equal(markTerms('1.5 (x)', ['.', '(x)'], esc), '1<mark>.</mark>5 <mark>(x)</mark>');
  assert.equal(markTerms('<i>', ['<i>'], esc), '<mark>&lt;i&gt;</mark>');
  assert.equal(markTerms(null, [], esc), '');
});

const failed = (o = {}) => ({ id: 3, status: 'failed', outcome: 'interrupted', runner: 'codex', started_at: 'x', folder: '/w', access: 'edit', changes: null, description: 'Do it', ...o });
const team = (build, o = {}) => failed({ access: null, runner: 'team', team: { mode: 'team', stages: [{ role: 'planner', status: 'done' }, { role: 'builder', status: build }, { role: 'reviewer', status: 'failed' }] }, ...o });

test('running again asks first only when the last attempt may have left changes', () => {
  assert.equal(leftChanges(failed()), 'unknown');
  assert.equal(leftChanges(failed({ access: 'git' })), 'git');
  assert.equal(leftChanges(failed({ changes: { files: 2, put_back: 0 } })), 'files');
  assert.equal(leftChanges(failed({ changes: { files: 2, put_back: 2 } })), null, 'all put back');
  assert.equal(leftChanges(failed({ changes: { files: 0, put_back: 0 } })), null, 'it changed nothing');
  assert.equal(leftChanges(failed({ started_at: null })), null, 'it never started');
  assert.equal(leftChanges(failed({ folder: null })), null);
  assert.equal(leftChanges(failed({ status: 'completed' })), null);
  assert.equal(leftChanges(team('failed')), 'unknown');
  assert.equal(leftChanges(team('skipped')), null, 'the builder never ran');
  assert.equal(leftChanges(team('done')), 'unknown', 'starting over builds on top of it');
  assert.equal(leftChanges(team('done'), { resume: true }), null, 'picking up keeps the finished build');
  assert.equal(leftChanges(team('failed'), { resume: true }), 'unknown');
});

test('what you can do about work that didn’t finish, and nothing for work that did', () => {
  const show = (t, asking = null) => recovery(t, { esc, ICON, plural, again: '<AGAIN>', asking });
  const has = (html) => [...html.matchAll(/data-action="([\w-]+)"/g)].map((m) => m[1]);
  assert.equal(show(failed({ status: 'completed' })), '');
  assert.equal(show(failed({ runner: null })), '', 'work RunFex didn’t run');
  assert.deepEqual(has(show(failed())), ['task-copy-prompt']);
  assert.deepEqual(has(show(team('done', { changes: { files: 2, put_back: 0 } }))), ['task-partial', 'task-review-files', 'task-copy-prompt']);
  assert.match(show(team('done')), /<AGAIN>.*View 2 finished steps/s);
  const ask = show(failed({ changes: { files: 3, put_back: 1 } }), { id: 3 });
  assert.match(ask, /already changed 2 files/);
  assert.deepEqual(has(ask), ['task-retry', 'task-review-files', 'task-retry-cancel']);
  assert.deepEqual(has(show(team('failed'), { id: 3, resume: true })), ['task-resume', 'task-retry-cancel']);
  assert.deepEqual(doneSteps({}), []);
});
