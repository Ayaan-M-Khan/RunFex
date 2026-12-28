// Cancelling and retrying Continue with Google in the app window: what an abandoned attempt may still do, which is
// nothing. These run the page's own code (public/features/sign-in.js and security.js) against a server that answers when
// the test says so. What the server does about it is in google-accounts.test.js.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let shown = '';
let opened = [];
let auth = {}; // what /api/auth/status says
const element = () => ({ textContent: '', innerHTML: '', className: '', value: '', focus() {}, setAttribute() {}, append() {} });
const toastBox = element();
globalThis.location ??= { search: '' };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { open: (url) => opened.push(url) };
globalThis.document = {
  body: { classList: { remove() {}, add() {}, toggle() {} } },
  addEventListener() {},
  createElement: element,
  getElementById: () => null,
  querySelectorAll: () => [],
  querySelector: (sel) => (sel === '#root' ? { set innerHTML(html) { shown = html; } }
    : sel === '#toast' ? toastBox
      : sel === '.si-wait' ? (shown.includes('class="si-wait"') ? element() : null)
        : sel === '.si-error' || sel === '[data-error]' || sel === '.si-main button' ? element() : null),
};
globalThis.fetch = async () => Response.json(auth);

const { createSignIn } = await import('../public/features/sign-in.js');
const { createSecurity } = await import('../public/features/security.js');

/** Lets everything that can run without a timer or an answer run. */
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const CANCEL = '/api/auth/google/cancel';
const POLL = '/api/auth/google/poll';
const HEADING = { welcome: /Welcome to RunFex/, login: /<h1>Sign in</, wait: /Complete sign-in in your browser/, failed: /didn’t finish/, register: /Finish setting up/, verify: /Enter your code/ };
const at = (view) => assert.match(shown, HEADING[view]);

/** The page with a server that waits. `answer(n, …)` and `refuse(n, …)` settle the n-th request to start a sign-in. */
function window_({ setup = false, desktop = false } = {}) {
  shown = '';
  opened = [];
  auth = { setupRequired: setup, google: true, desktop };
  toastBox.textContent = '';
  const S = { user: { username: 'owner' }, sec: null, googleFlow: null };
  const w = { S, starts: [], cancelled: [], polls: [], opens: [], boots: 0, loads: 0 };
  const waiting = (list, extra) => new Promise((resolve, reject) => list.push({ resolve, reject, ...extra }));
  async function api(path, { body, dropped } = {}) {
    if (path === CANCEL) return w.cancelled.push(body.flow) && { ok: true };
    if (path === POLL) return waiting(w.polls, { flow: body.flow });
    if (path === '/api/auth/google/open') return w.opens.push(body.flow) && { opened: true };
    if (path === '/api/security') {
      w.loads += 1;
      return { has_password: true, picture: {}, google: {} };
    }
    if (path === '/api/auth/google/register') return waiting(w.starts, { path, body, dropped });
    assert.match(path, /^\/api\/(auth\/google\/start|security\/google\/(link|confirm))$/);
    return waiting(w.starts, { path, body, dropped });
  }
  const about = { signInLinks: () => '' };
  const signIn = createSignIn({ S, api, about, closeModal() {}, closePalette() {}, refresh: { forget() {} }, boot: async () => { w.boots += 1; } });
  const ACTIONS = {};
  const security = createSecurity({ S, api, ACTIONS, renderPage() {}, googleFlow: signIn.googleFlow, stopGoogleFlow: signIn.stopGoogleFlow });
  Object.assign(ACTIONS, signIn.actions, security.actions);
  w.act = ACTIONS;
  w.forms = signIn.forms;
  w.showAuth = signIn.showAuth;
  w.answer = async (n) => {
    w.starts[n].resolve({ flow: `flow-${n}`, url: `https://accounts.google.com/${n}` });
    await settle();
  };
  w.refuse = async (n, message = 'Too many sign-ins in progress.') => {
    w.starts[n].reject(new Error(message));
    await settle();
  };
  w.browsers = () => (desktop ? w.opens : opened);
  return w;
}

/** The four ways to start, each with its cancel button. */
const WAYS = {
  registration: { setup: true, start: (w) => w.act['google-signin'](), cancel: (w) => w.act['google-cancel'](), path: '/api/auth/google/start' },
  login: { start: (w) => w.act['google-signin'](), cancel: (w) => w.act['google-cancel'](), path: '/api/auth/google/start' },
  linking: { start: (w) => w.act['sec-link']('password'), cancel: (w) => w.act['sec-link-cancel'](), path: '/api/security/google/link' },
  confirming: { start: (w) => w.act['google-confirm'](), cancel: (w) => w.act['google-confirm-cancel'](), path: '/api/security/google/confirm' },
};
/** Opens the page and begins one attempt, whose first request the server hasn't answered. */
async function begin(way, opts = {}) {
  const w = window_({ setup: way.setup, ...opts });
  await w.showAuth();
  w.first = way.start(w).catch((err) => { w.error = err; });
  await settle();
  assert.equal(w.starts[0].path, way.path);
  return w;
}

beforeEach((t) => t.mock.timers.enable({ apis: ['setTimeout', 'Date'] }));

for (const [name, way] of Object.entries(WAYS)) {
  for (const desktop of [false, true]) {
    test(`${name}${desktop ? ' in the desktop app' : ''}: cancelled before the server answered, it opens nothing and is ended on the server`, async (t) => {
      const w = await begin(way, { desktop });
      way.cancel(w);
      await settle();
      assert.equal(w.S.googleFlow, null, 'given up at once');
      await w.answer(0);
      await w.first;
      assert.deepEqual(w.browsers(), []);
      assert.deepEqual(w.cancelled, ['flow-0']);
      assert.equal(w.S.googleFlow, null);
      t.mock.timers.tick(60_000);
      await settle();
      assert.equal(w.polls.length, 0, 'nobody asks for its result');
      assert.equal(w.error, undefined);
    });
  }

  test(`${name}: cancelled and tried again, the late first answer leaves the second attempt alone`, async (t) => {
    const w = await begin(way);
    way.cancel(w);
    const second = way.start(w);
    await settle();
    await w.answer(1);
    const g = w.S.googleFlow;
    assert.deepEqual(opened, ['https://accounts.google.com/1']);
    await w.answer(0); // later than the second
    await Promise.all([w.first, second]);
    assert.equal(w.S.googleFlow, g);
    assert.deepEqual(opened, ['https://accounts.google.com/1'], 'one page, the newest');
    assert.deepEqual(w.cancelled, ['flow-0']);
    t.mock.timers.tick(1500);
    await settle();
    assert.deepEqual(w.polls.map((p) => p.flow), ['flow-1']);
  });

  test(`${name}: a late error from a cancelled attempt is dropped; one from the current attempt is shown`, async () => {
    const w = await begin(way);
    way.cancel(w);
    const second = way.start(w).catch((err) => { w.secondError = err; });
    await settle();
    const before = shown;
    await w.refuse(0);
    await w.first;
    assert.equal(w.error, undefined);
    assert.equal(shown, before);
    assert.equal(w.starts[0].dropped(), true, 'its “signed out” wouldn’t change the page either');
    assert.equal(w.starts[1].dropped(), false);
    assert.ok(w.S.googleFlow, 'the second attempt still waits');
    await w.refuse(1, 'The server said no.');
    await second;
    assert.equal(w.S.googleFlow, null);
    assert.ok(w.secondError?.message === 'The server said no.' || shown.includes('The server said no.'));
  });
}

test('pressed five times quickly, with the answers in the wrong order: only the last one opens and is asked about', async (t) => {
  const w = await begin(WAYS.login);
  for (let i = 0; i < 4; i++) {
    if (i % 2) w.act['google-cancel']();
    w.act['google-signin']();
    await settle();
  }
  assert.equal(new Set([w.S.googleFlow.id]).size, 1);
  for (const n of [3, 0, 4, 2, 1]) await w.answer(n);
  assert.deepEqual(opened, ['https://accounts.google.com/4']);
  assert.deepEqual(w.cancelled.toSorted(), ['flow-0', 'flow-1', 'flow-2', 'flow-3']);
  t.mock.timers.tick(1500);
  await settle();
  assert.deepEqual(w.polls.map((p) => p.flow), ['flow-4']);
  at('wait');
});

test('attempts of different kinds overlap: confirming ends linking, and its form stops waiting', async () => {
  const w = await begin(WAYS.linking);
  assert.equal(w.S.secLinking, true);
  w.act['google-confirm']();
  await settle();
  assert.equal(w.S.secLinking, false);
  await w.answer(1);
  await w.answer(0);
  assert.deepEqual(opened, ['https://accounts.google.com/1']);
  assert.deepEqual(w.cancelled, ['flow-0']);
});

test('a result that was on its way when you cancelled changes nothing', async (t) => {
  for (const result of [{ status: 'done' }, { status: 'two_factor', challenge: 'c' }, { status: 'register', email: 'a@example.com' }, { status: 'error', error: 'Old problem' }]) {
    const w = await begin(WAYS.login);
    await w.answer(0);
    t.mock.timers.tick(1500);
    await settle();
    w.act['google-cancel']();
    w.polls[0].resolve(result);
    await settle();
    at('login');
    assert.equal(w.boots, 0, result.status);
    assert.deepEqual(w.cancelled, ['flow-0'], 'the server takes back what it made');
  }
});

test('not cancelled, each result still arrives', async (t) => {
  for (const [result, check] of [[{ status: 'done' }, (w) => assert.equal(w.boots, 1)], [{ status: 'two_factor', challenge: 'c' }, () => at('verify')], [{ status: 'register', email: 'a@example.com' }, () => at('register')], [{ status: 'error', error: 'No' }, () => at('failed')]]) {
    const w = await begin(WAYS.registration);
    await w.answer(0);
    t.mock.timers.tick(1500);
    await settle();
    w.polls[0].resolve({ status: 'pending' });
    await settle();
    t.mock.timers.tick(1500);
    await settle();
    w.polls[1].resolve(result);
    await settle();
    check(w);
    assert.deepEqual(w.cancelled, []);
  }
});

test('going back and pressing Continue with Google before the page changed: the new attempt stays', async () => {
  const w = await begin(WAYS.login);
  await w.refuse(0);
  let status;
  const real = globalThis.fetch;
  globalThis.fetch = () => new Promise((resolve) => { status = () => resolve(Response.json(auth)); });
  try {
    const back = w.showAuth(); // slow to answer
    w.act['google-signin']();
    await settle();
    status();
    await back;
  } finally {
    globalThis.fetch = real;
  }
  at('wait');
  await w.answer(1);
  assert.deepEqual(opened, ['https://accounts.google.com/1']);
});

test('the last step of a new account: cancelled, its late refusal is dropped; once made, the account opens', async (t) => {
  const reach = async () => {
    const w = await begin(WAYS.registration);
    await w.answer(0);
    t.mock.timers.tick(1500);
    await settle();
    w.polls[0].resolve({ status: 'register', email: 'a@example.com' });
    await settle();
    w.sent = w.forms['google-register']({ display_name: 'Alex' });
    await settle();
    assert.equal(w.starts[1].body.flow, 'flow-0');
    w.act['google-cancel']();
    w.act['google-signin']();
    await settle();
    return w;
  };
  const refused = await reach();
  refused.starts[1].reject(Object.assign(new Error('Too late'), { status: 401 }));
  await refused.sent;
  at('wait');
  assert.ok(refused.S.googleFlow);

  const made = await reach();
  made.starts[1].resolve({ ok: true });
  await made.sent;
  assert.equal(made.boots, 1);
  await made.answer(2);
  assert.deepEqual(opened, ['https://accounts.google.com/0'], 'the newer attempt opens nothing once you’re in');
});

test('cancelling a link shows what is linked now, in case Google had just answered', async () => {
  const w = await begin(WAYS.linking);
  await w.answer(0);
  w.act['sec-link-cancel']();
  await settle();
  assert.equal(w.loads, 1);
});
