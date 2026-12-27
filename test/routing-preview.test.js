import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestOnly } from '../public/features/routing-preview.js';

const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('a preview that comes back after you changed or cleared the request is not shown', async () => {
  const waiting = new Map();
  const shown = [];
  const p = latestOnly({ wait: 1, ask: (text) => new Promise((resolve) => waiting.set(text, resolve)), show: (answer) => shown.push(answer) });
  p.ask('first');
  await later(15);
  p.ask('second'); // typed again: the first answer is late even before the second is asked for
  waiting.get('first')('one');
  await later(0);
  assert.deepEqual(shown, []);
  await later(15);
  waiting.get('second')('two');
  await later(0);
  assert.deepEqual(shown, ['two']);
  p.ask('third');
  await later(15);
  p.cancel(); // cleared
  waiting.get('third')('three');
  await later(0);
  assert.deepEqual(shown, ['two']);
});

test('a preview that fails shows nothing', async () => {
  const shown = [];
  const p = latestOnly({ wait: 1, ask: async () => { throw new Error('offline'); }, show: (a) => shown.push(a) });
  p.ask('x');
  await later(15);
  assert.deepEqual(shown, []);
});
