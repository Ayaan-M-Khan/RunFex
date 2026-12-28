// The window around the pages: panel widths, what you viewed last, and opening a project's folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PANELS, createRecent, fitWidth, keepTabIn, widthAfterKey } from '../public/features/shell.js';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-shell-'))); // written as RunFex keeps folders
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { startServer } = await import('../server/app.js');
const { saveProfile } = await import('../server/profiles.js');
const srv = await startServer({ port: 0, background: false });
after(async () => {
  delete globalThis.accOpenFolder;
  await srv.close?.();
  srv.server?.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a panel’s width stays between its limits, and anything that isn’t a number is the usual one', () => {
  assert.equal(fitWidth('side', '300'), 300);
  assert.equal(fitWidth('side', 5), PANELS.side.min);
  assert.equal(fitWidth('dock', 99_999), PANELS.dock.max);
  for (const v of [null, undefined, '', ' ', 'wide', NaN, Infinity, {}]) assert.equal(fitWidth('dock', v), PANELS.dock.usual, String(v));
});

test('arrow keys move a panel’s edge the way they point; other keys do nothing', () => {
  assert.equal(widthAfterKey('side', 248, 'ArrowRight'), 264);
  assert.equal(widthAfterKey('side', 248, 'ArrowLeft'), 232);
  assert.equal(widthAfterKey('dock', 400, 'ArrowLeft'), 416, 'the chat panel’s edge is on its left');
  assert.equal(widthAfterKey('dock', 400, 'ArrowRight'), 384);
  assert.equal(widthAfterKey('side', PANELS.side.max, 'ArrowRight'), PANELS.side.max);
  assert.equal(widthAfterKey('side', 300, 'Home'), PANELS.side.min);
  assert.equal(widthAfterKey('side', 300, 'End'), PANELS.side.max);
  assert.equal(widthAfterKey('side', 300, 'a'), null);
});

test('Tab goes round inside a dialog, both ways, and comes back in from outside', () => {
  globalThis.Node ??= { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 };
  let focused = null;
  const make = (order, shown = true) => ({ order, offsetParent: shown ? {} : null, focus() { focused = this; }, compareDocumentPosition(o) { return o.order > order ? 4 : 2; } });
  const [first, hidden, last, outside, text] = [make(1), make(2, false), make(3), make(9), make(4)];
  const box = { querySelectorAll: () => [first, hidden, last], contains: (el) => el !== outside };
  const press = (from, shiftKey = false) => {
    focused = from;
    globalThis.document = { get activeElement() { return focused; } };
    let stopped = false;
    const turned = keepTabIn(box, { shiftKey, preventDefault: () => { stopped = true; } });
    assert.equal(turned, stopped);
    return turned ? focused : 'the browser moves it';
  };
  try {
    assert.equal(press(first), 'the browser moves it');
    assert.equal(press(last), first);
    assert.equal(press(first, true), last);
    assert.equal(press(outside), first);
    assert.equal(press(text), first, 'text you scroll, after the last control');
    assert.equal(press(text, true), 'the browser moves it');
    assert.equal(keepTabIn({ querySelectorAll: () => [] }, {}), false);
  } finally {
    delete globalThis.document;
  }
});

/** Browser storage that lasts, as across a restart. */
function kept(first = null) {
  let v = first;
  return { read: () => v, write: (k, x) => { v = x; }, now: () => v };
}
const task = (id, name = `Task ${id}`) => ({ kind: 'task', id, name });

test('what you viewed last: newest first, once each, with its newest name, and only the last 12', () => {
  const s = kept();
  const r = createRecent(s);
  assert.deepEqual(r.list(), []);
  for (let i = 1; i <= 14; i++) r.seen(task(i));
  r.seen(task(5, 'Renamed'));
  const list = createRecent(s).list(); // read again, as after a restart
  assert.equal(list.length, 12);
  assert.deepEqual(list[0], task(5, 'Renamed'));
  assert.equal(list.filter((x) => x.id === 5).length, 1);
  r.seen({ kind: 'project', id: 'c:\\work\\shop', name: 'shop', folder: 'left out' });
  assert.deepEqual(r.list()[0], { kind: 'project', id: 'c:\\work\\shop', name: 'shop' });
  r.forget('task', 5);
  assert.ok(!r.list().some((x) => x.id === 5));
  r.clear();
  assert.equal(s.now(), null, 'nothing is left in storage');
});

test('what you viewed last ignores damaged, old and made-up entries', () => {
  for (const bad of ['{', 'null', '7', '{"a":1}', '[null,1,"x",{"kind":"task"},{"kind":"task","id":"1","name":"x"},{"kind":"other","id":1,"name":"x"},{"kind":"project","id":"","name":"x"}]']) {
    assert.deepEqual(createRecent(kept(bad)).list(), [], bad);
  }
  const s = kept('[{"kind":"task","id":3,"name":"Kept"},{"kind":"task","id":-1,"name":"x"}]');
  const r = createRecent(s);
  assert.deepEqual(r.list(), [task(3, 'Kept')]);
  r.seen({ kind: 'task', id: 4 });
  assert.deepEqual(r.list(), [task(3, 'Kept')], 'something without a name isn’t added');
});

let cookie = '';
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: JSON.stringify(body ?? {}) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

test('Open folder opens a listed project’s folder and nothing else', async () => {
  const opened = [];
  const shop = path.join(tmp, 'shop');
  fs.mkdirSync(shop);
  assert.equal((await call('POST', '/api/projects/open-folder', { folder: shop })).status, 401, 'not without signing in');
  await call('POST', '/api/auth/setup', { username: 'sample', password: 'correct horse 42 battery', setupCode: srv.setupCode });
  saveProfile({ folder: shop, profile: { way: 'review' } }); // set up, never worked in
  assert.equal((await call('POST', '/api/projects/open-folder', { folder: shop })).status, 501, 'only in the desktop app');
  globalThis.accOpenFolder = async (dir) => { opened.push(dir); };
  assert.equal((await call('POST', '/api/projects/open-folder', { folder: shop })).status, 200);
  assert.deepEqual(opened, [shop]);
  for (const folder of [tmp, os.homedir(), '', null, 7, [shop], `${shop}${path.sep}..`]) assert.equal((await call('POST', '/api/projects/open-folder', { folder })).status, 404, String(folder));
  globalThis.accOpenFolder = async () => { throw new Error('That folder can’t be opened.'); };
  const failed = await call('POST', '/api/projects/open-folder', { folder: shop });
  assert.equal(failed.status, 400);
  assert.match(failed.json.error, /can’t be opened/);
  fs.rmdirSync(shop);
  const gone = await call('POST', '/api/projects/open-folder', { folder: shop });
  assert.equal(gone.status, 404);
  assert.match(gone.json.error, /no longer exists/);
  assert.equal(opened.length, 1);
});
