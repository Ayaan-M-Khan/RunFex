import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRefresh, latest } from '../public/core/refresh.js';
import { patchNode } from '../public/core/patch.js';
import { h } from './fixtures/small-dom.js';

/** A server whose answers come back when the test says. */
function slowServer() {
  const s = { path: '/state', writes: 0, asked: [] };
  s.refresh = createRefresh({
    current: () => s.path,
    writes: () => s.writes,
    fetchState: (path, etag) => new Promise((resolve, reject) => s.asked.push({ path, etag, resolve, reject })),
  });
  return s;
}
const tick = () => new Promise((r) => setImmediate(r));
const answer = (v, etag = `"${v}"`) => ({ data: { v }, etag });

test('asking again while an answer is on its way is one request', async () => {
  const s = slowServer();
  const both = [s.refresh.read(), s.refresh.read()];
  assert.equal(s.asked.length, 1);
  s.asked[0].resolve(answer(1));
  assert.deepEqual((await Promise.all(both)).map((r) => r.data.v), [1, 1]);
});

test('an answer from before your change never replaces the one from after it', async () => {
  const s = slowServer();
  const old = s.refresh.read();
  s.writes += 2; // you changed something: sent and answered
  const now = s.refresh.read();
  assert.equal(s.asked.length, 2, 'a change in between asks again');
  s.asked[1].resolve(answer('after'));
  assert.equal((await now).data.v, 'after');
  s.asked[0].resolve(answer('before'));
  assert.deepEqual(await old, { late: true });
});

test('an answer that crossed your change is read again before it is shown', async () => {
  const s = slowServer();
  const r = s.refresh.read();
  s.writes += 2;
  s.asked[0].resolve(answer('before'));
  await tick();
  assert.equal(s.asked.length, 2);
  s.asked[1].resolve(answer('after'));
  assert.equal((await r).data.v, 'after');
});

test('changes that never stop don’t keep the page from refreshing', async () => {
  const s = slowServer();
  const r = s.refresh.read();
  for (let i = 0; i < 3; i++) {
    s.writes += 1;
    s.asked[i].resolve(answer(i));
    await tick();
  }
  assert.equal((await r).data.v, 2);
});

test('nothing new keeps the same object, with the time it was checked', async () => {
  const s = slowServer();
  const first = s.refresh.read();
  s.asked[0].resolve({ data: { v: 1, generated_at: 'then' }, etag: '"a"' });
  const { data } = await first;
  const again = s.refresh.read();
  assert.equal(s.asked[1].etag, '"a"');
  s.asked[1].resolve({ same: true, at: 'now' });
  const r = await again;
  assert.equal(r.changed, false);
  assert.equal(r.data, data);
  assert.equal(data.generated_at, 'now');
});

test('switching to the demo, or signing out, drops what was on its way', async () => {
  const s = slowServer();
  const mine = s.refresh.read();
  s.path = '/demo';
  const demo = s.refresh.read();
  assert.equal(s.asked[1].etag, null, 'one data set’s version says nothing about the other');
  s.asked[0].resolve(answer('mine'));
  s.asked[1].resolve(answer('demo'));
  assert.deepEqual(await mine, { late: true });
  assert.equal((await demo).data.v, 'demo');
  const left = s.refresh.read();
  s.refresh.forget();
  s.asked[2].resolve(answer('demo 2'));
  assert.deepEqual(await left, { late: true });
});

test('a failure is told, unless something newer already worked', async () => {
  const s = slowServer();
  const old = s.refresh.read();
  s.writes += 2;
  const now = s.refresh.read();
  s.asked[1].resolve(answer('fine'));
  await now;
  s.asked[0].reject(new Error('timed out'));
  assert.deepEqual(await old, { late: true });
  const next = s.refresh.read();
  s.asked[2].reject(new Error('offline'));
  await assert.rejects(next, /offline/);
  const retry = s.refresh.read();
  s.asked[3].resolve(answer('back'));
  assert.equal((await retry).data.v, 'back');
});

test('only the last thing you opened counts', async () => {
  const waiting = new Map();
  const open = latest((id) => new Promise((resolve, reject) => waiting.set(id, { resolve, reject })));
  const [a, b, c] = [open('a'), open('b'), open('c')];
  waiting.get('c').resolve('C');
  waiting.get('a').resolve('A');
  waiting.get('b').reject(new Error('gone'));
  assert.equal(await a, undefined);
  assert.equal(await b, undefined);
  assert.deepEqual(await c, { value: 'C' });
});

test('a refresh changes only what differs and keeps the elements that stay', () => {
  const row = (id, t) => h('button', { 'data-id': id }, t);
  const live = h('div', {}, row(1, 'one'), row(2, 'two'), row(3, 'three'));
  const [, two, three] = live.childNodes;
  const structural = patchNode(live, h('div', {}, row(2, 'two, longer'), row(3, 'three'), row(4, 'four')));
  assert.equal(structural, true);
  assert.equal(live.outer(), h('div', {}, row(2, 'two, longer'), row(3, 'three'), row(4, 'four')).outer());
  assert.equal(live.childNodes[0], two);
  assert.equal(live.childNodes[1], three);
  assert.ok(!two.moves && !three.moves, 'rows that stay aren’t taken out and put back, which would lose focus');
  assert.equal(patchNode(live, h('div', {}, row(2, 'two'), row(3, 'three'), row(4, 'four'))), false);
});

test('a new row at the top and a new order leave every row the same element', () => {
  const row = (id) => h('a', { href: `#${id}` });
  const live = h('div', {}, row(1), row(2), row(3));
  const was = new Map(live.childNodes.map((n) => [n.getAttribute('href'), n]));
  patchNode(live, h('div', {}, row(9), row(3), row(1), row(2)));
  assert.deepEqual(live.childNodes.map((n) => n.getAttribute('href')), ['#9', '#3', '#1', '#2']);
  for (const n of live.childNodes.slice(1)) assert.equal(n, was.get(n.getAttribute('href')));
});

test('what you typed, opened or are typing in stays; what you didn’t touch is brought up to date', () => {
  const page = (v, on) => h('div', {}, h('input', { id: 'a', value: v }), h('input', { id: 'b', value: v }), h('input', { id: 'c', type: 'checkbox', ...(on ? { checked: '' } : {}) }), h('details', { id: 'd' }), h('form', { id: 'f' }, h('i', {}, v)));
  const live = page('1', false);
  const [a, b, c, d, f] = live.childNodes;
  a.value = 'typed';
  d.setAttribute('open', '');
  patchNode(live, page('2', true), { skip: f });
  assert.equal(a.value, 'typed');
  assert.equal(b.value, '2');
  assert.equal(c.checked, true);
  assert.ok(d.hasAttribute('open'));
  assert.equal(f.outer(), h('form', { id: 'f' }, h('i', {}, '1')).outer());
});

test('charts and parts that code fills in are left alone, and a button at work stays off', () => {
  const live = h('div', {}, h('canvas', { id: 'x', width: 300 }), h('div', { id: 'hint', 'data-mount': '' }, 'Goes to Codex'), h('button', { 'data-action': 'go', disabled: '' }));
  const next = () => h('div', {}, h('canvas', { id: 'x' }), h('div', { id: 'hint', 'data-mount': '' }), h('button', { 'data-action': 'go' }));
  patchNode(live, next(), { busy: true });
  const [chart, hint, button] = live.childNodes;
  assert.equal(chart.getAttribute('width'), '300');
  assert.equal(hint.outer(), h('div', { id: 'hint', 'data-mount': '' }, 'Goes to Codex').outer());
  assert.ok(button.hasAttribute('disabled'));
  patchNode(live, next());
  assert.ok(!button.hasAttribute('disabled'));
});
