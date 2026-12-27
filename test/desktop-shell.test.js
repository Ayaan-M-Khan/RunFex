// The desktop window: where it opens, what it does when its page fails, how the app explains that it can't start, and
// what a notification's click opens. The real Electron parts are stood in for by small fakes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SIZE, cleanState, placeWindow, reachable, readState, saveState } from '../electron/window-state.js';
import { STUCK, problemText, watchPage } from '../electron/page-health.js';
import { clickTarget, createNotifier } from '../electron/notify.js';
import { openFolder } from '../electron/navigation.js';
import { startOnPort } from '../electron/launch.js';
import { explainStartError } from '../server/start-error.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-shell-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const MAIN = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT = { x: -1280, y: 0, width: 1280, height: 984 };

test('the window opens where it was, on any screen that’s still there', () => {
  const at = { x: -1200, y: 40, width: 1000, height: 700, maximized: false };
  assert.deepEqual(placeWindow(at, [MAIN, LEFT]), at);
  assert.deepEqual(placeWindow({ ...at, maximized: true }, [MAIN, LEFT]), { ...at, maximized: true });
  // That screen is gone: the middle of the main one, the same size.
  assert.deepEqual(placeWindow(at, [MAIN]), { x: 460, y: 170, width: 1000, height: 700, maximized: false });
});

test('a window larger than the screens now, or with its top bar out of reach, is fitted', () => {
  const big = placeWindow({ x: 0, y: 0, width: 3800, height: 2000 }, [{ x: 0, y: 0, width: 1366, height: 728 }]);
  assert.deepEqual(big, { x: 0, y: 0, width: 1366, height: 728, maximized: false });
  for (const at of [{ x: 1900, y: 100 }, { x: 100, y: 1030 }, { x: 100, y: -300 }]) {
    const p = placeWindow({ ...at, width: 900, height: 700 }, [MAIN]);
    assert.ok(reachable(p, [MAIN]), JSON.stringify(at));
    assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= 1920);
  }
  // A screen smaller than the smallest window still shows its top bar.
  const tiny = placeWindow({ x: 5000, y: 5000, width: 900, height: 700 }, [{ x: 0, y: 0, width: 320, height: 240 }]);
  assert.deepEqual([tiny.y, tiny.width, tiny.height], [0, 380, 560]);
});

test('without a place, or with one that makes no sense, it opens like the first time', () => {
  for (const bad of [null, undefined, 'x', [], {}, { x: 1, y: 2, width: 0, height: 5 }, { x: NaN, y: 0, width: 900, height: 700 }, { x: '1', y: 0, width: 900, height: 700 }, { x: 1e9, y: 0, width: 900, height: 700 }]) {
    assert.equal(cleanState(bad), null);
    assert.deepEqual(placeWindow(bad, [MAIN]), { ...DEFAULT_SIZE, maximized: false });
  }
  assert.deepEqual(placeWindow(null, [{ x: 0, y: 0, width: 1024, height: 700 }]), { width: 1024, height: 700, maximized: false });
  assert.deepEqual(placeWindow(null, []), { ...DEFAULT_SIZE, maximized: false });
});

test('the place is saved whole, and a damaged or missing file never stops the start', () => {
  const file = path.join(tmp, 'window.json');
  assert.equal(readState(file), null);
  assert.equal(saveState(file, { x: 10.4, y: 20, width: 900, height: 700, maximized: true, extra: 'no' }), true);
  assert.deepEqual(readState(file), { x: 10, y: 20, width: 900, height: 700, maximized: true });
  assert.deepEqual(fs.readdirSync(tmp), ['window.json']);
  fs.writeFileSync(file, '{"x":1,');
  assert.equal(readState(file), null);
  assert.equal(saveState(path.join(tmp, 'gone', 'window.json'), { x: 0, y: 0, width: 900, height: 700 }), false);
});

/** A page whose loads are counted, with a clock that runs its timers when told to. */
function fakePage({ answers = [], stuck = false } = {}) {
  const page = Object.assign(new EventEmitter(), { reloads: 0, asked: [], stuck, dead: false, time: 0, timers: [] });
  page.reload = () => { page.reloads++; };
  page.isDestroyed = () => page.dead;
  page.executeJavaScript = async (code) => (assert.equal(code, STUCK), page.stuck);
  page.watch = watchPage(page, {
    ask: async (kind) => (page.asked.push(kind), answers.shift() ?? false),
    now: () => page.time,
    setTimer: (fn, ms) => { const t = { fn, at: page.time + ms }; page.timers.push(t); return t; },
    clearTimer: (t) => { page.timers = page.timers.filter((x) => x !== t); },
  });
  page.pass = async (ms) => {
    page.time += ms;
    for (const t of page.timers.filter((x) => x.at <= page.time)) {
      page.timers = page.timers.filter((x) => x !== t);
      await t.fn();
    }
    await new Promise(setImmediate);
  };
  return page;
}

test('a page that fails to load is tried again three times, then you’re asked', async () => {
  const p = fakePage({ answers: [true, false] });
  const fail = async () => {
    p.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:4317/', true);
    await p.pass(5000);
  };
  for (const n of [1, 2, 3]) {
    await fail();
    assert.equal(p.reloads, n);
  }
  assert.deepEqual(p.asked, []);
  await fail();
  assert.deepEqual([p.asked, p.reloads], [['load'], 4], 'Try again loads it, and the count starts over');
  for (let i = 0; i < 3; i++) await fail();
  assert.equal(p.asked.length, 1);
  await fail();
  assert.deepEqual([p.asked.length, p.reloads], [2, 7], 'the other answer leaves it alone');
});

test('a load that another one replaced, or part of a page, isn’t a failure', async () => {
  const p = fakePage();
  p.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true);
  p.emit('did-fail-load', {}, -102, '', '', false);
  p.emit('render-process-gone', {}, { reason: 'clean-exit' });
  await p.pass(60_000);
  assert.deepEqual([p.reloads, p.asked], [0, []]);
});

test('a page stuck on “Loading” is loaded again, and never left there without a word', async () => {
  const p = fakePage({ stuck: true });
  for (let i = 0; i < 4; i++) {
    p.emit('did-finish-load');
    await p.pass(8000);
    await p.pass(0);
  }
  assert.deepEqual([p.reloads, p.asked], [3, ['stuck']]);
  const fine = fakePage();
  fine.emit('did-finish-load');
  await fine.pass(8000);
  assert.deepEqual([fine.reloads, fine.asked], [0, []]);
});

test('a crashed page comes back, crashes far apart don’t add up, and a closed window is left alone', async () => {
  const p = fakePage();
  for (let i = 0; i < 6; i++) {
    p.emit('render-process-gone', {}, { reason: 'crashed' });
    await p.pass(5000);
    await p.pass(5 * 60_000);
  }
  assert.deepEqual([p.reloads, p.asked], [6, []]);
  p.dead = true;
  p.emit('render-process-gone', {}, { reason: 'crashed' });
  await p.pass(5000);
  assert.equal(p.reloads, 6);
  for (const kind of ['load', 'stuck', 'crash']) assert.match(problemText(kind).detail, /Your data is safe/);
});

test('a notification opens the task or page it’s about, and its click works however late it comes', () => {
  assert.deepEqual(clickTarget({ kind: 'my_task_done', task: 12 }), { hash: '#tasks', task: 12 });
  assert.deepEqual(clickTarget({ kind: 'my_task_done', task: null }), { hash: '#tasks', task: null });
  assert.deepEqual(clickTarget({ kind: 'update' }), { hash: '#settings', task: null });
  assert.deepEqual(clickTarget({ kind: 'budget', task: '1); alert(1' }), { hash: '#notifications', task: null });
  const opened = [];
  const made = [];
  const n = createNotifier((o) => { const e = Object.assign(new EventEmitter(), { o, show() { e.shown = true; } }); made.push(e); return e; }, { open: (to) => opened.push(to), keep: 2 });
  n.show({ title: 'Done', kind: 'my_task_done', task: 3 }, { silent: true });
  assert.deepEqual([made[0].shown, made[0].o], [true, { title: 'Done', body: '', silent: true }]);
  assert.equal(n.live.size, 1, 'something still refers to it');
  made[0].emit('click');
  assert.deepEqual([opened, n.live.size], [[{ hash: '#tasks', task: 3 }], 0]);
  for (let i = 0; i < 5; i++) n.show({ title: 'x' });
  assert.equal(n.live.size, 2);
  made.at(-1).emit('close');
  assert.equal(n.live.size, 1);
});

test('only a folder that’s there is opened', async () => {
  const opened = [];
  const deps = { stat: fs.statSync, openPath: async (p) => (opened.push(p), '') };
  await openFolder(tmp, deps);
  const file = path.join(tmp, 'run.bat');
  fs.writeFileSync(file, '');
  for (const bad of [file, path.join(tmp, 'nope'), 'relative', '', null, undefined, `${tmp}\0x`, 'https://example.com']) await assert.rejects(openFolder(bad, deps), /no longer exists/);
  assert.deepEqual(opened, [path.resolve(tmp)]);
  await assert.rejects(openFolder(tmp, { ...deps, openPath: async () => 'Access is denied.' }), /Access is denied/);
});

test('a port that’s taken, or kept back by Windows, doesn’t stop the start; any other failure does', async () => {
  for (const code of ['EADDRINUSE', 'EACCES']) {
    const ports = [];
    const r = await startOnPort(async (o) => {
      ports.push(o.port);
      if (o.port) throw Object.assign(new Error('listen'), { code });
      return { port: 50_000 };
    }, 4317);
    assert.deepEqual([r.port, ports], [50_000, [4317, 0]]);
  }
  await assert.rejects(startOnPort(async () => { throw new Error('other'); }, 4317), /other/);
});

test('every failure to start is explained: what happened, what to do, and that the data is still there', () => {
  const env = { ACC_DATA_DIR: tmp };
  const locked = explainStartError(Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 }), env);
  assert.equal(locked.kind, 'busy');
  const gone = explainStartError(Object.assign(new Error('Cannot find package'), { code: 'ERR_MODULE_NOT_FOUND' }), env);
  assert.match(gone.message, /incomplete.*wasn’t changed/);
  assert.match(gone.detail, /1\. Install RunFex again/);
  for (const err of [new Error('boom'), 'text', null, undefined, {}]) {
    const e = explainStartError(err, env);
    assert.equal(e.title, 'RunFex could not start');
    assert.match(e.detail, /1\. Try again/);
    assert.ok(e.file.startsWith(tmp) && e.detail.includes(tmp));
  }
});

test('the app’s shell uses all of it', () => {
  const main = fs.readFileSync(path.resolve(import.meta.dirname, '../electron/main.js'), 'utf8');
  for (const used of ['explainStartError(err)', 'watchPage(win.webContents', 'placeWindow(readState(placeFile), workAreas())', 'startOnPort(startServer, 4317)', "powerMonitor.on('resume'", 'click: quitFromTray']) assert.ok(main.includes(used), used);
  // Closed is closed: a tray icon must never be left with no window to open.
  assert.match(main, /app\.on\('window-all-closed', \(\) => app\.quit\(\)\)/);
});
