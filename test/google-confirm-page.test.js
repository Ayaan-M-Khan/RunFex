// "Google confirmed it’s you" on the page: it goes when it stops counting, or when the server says so, and the button comes
// back without touching the rest of the form. The server's side is in google-accounts.test.js.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const places = [];
const place = (html) => {
  const el = { innerHTML: html, querySelector: (sel) => (el.innerHTML.includes(`class="${sel.slice(1)}"`) ? {} : null) };
  places.push(el);
  return el;
};
let note = null; // the line shown instead of the current password
const toastBox = { setAttribute() {}, textContent: '', className: '', classList: { add() {}, remove() {} } };
globalThis.document = {
  querySelectorAll: (sel) => (sel === '.confirm-google' ? places : []),
  querySelector: (sel) => (sel === '#cp-reset' ? note : sel === '#toast' ? toastBox : null),
};
const { confirmEnded, confirmHtml, noteConfirmed, ownerField, setSignInWith } = await import('../public/features/parts.js');
const { createSecurity } = await import('../public/features/security.js');
const OK = /Google confirmed it’s you/;
const BUTTON = /data-action="google-confirm"/;
const MIN = 60_000;

beforeEach((t) => {
  places.length = 0;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

test('a form left open: the tick turns into the button before the ten minutes are over', (t) => {
  setSignInWith({ has_password: false, confirmed_ms: 10 * MIN });
  const el = place(confirmHtml());
  t.mock.timers.tick(9 * MIN);
  assert.match(el.innerHTML, OK);
  t.mock.timers.tick(MIN - 1);
  assert.match(el.innerHTML, BUTTON);
  assert.match(ownerField('x', 'Your password'), BUTTON);
});

test('a page opened late gets only the time that is left, and reading it again adds none', (t) => {
  setSignInWith({ has_password: false, confirmed_ms: MIN });
  const el = place(confirmHtml());
  assert.match(el.innerHTML, OK);
  t.mock.timers.tick(30_000);
  setSignInWith({ has_password: false, confirmed_ms: 30_000 });
  t.mock.timers.tick(20_000);
  assert.match(el.innerHTML, BUTTON);
  setSignInWith({ has_password: false, confirmed_ms: 5_000 });
  assert.match(confirmHtml(), BUTTON, 'a few seconds aren’t enough to finish a form');
});

test('confirming again starts a new ten minutes; the old timer doesn’t end them', (t) => {
  setSignInWith({ has_password: false, confirmed_ms: MIN });
  t.mock.timers.tick(30_000);
  noteConfirmed();
  const el = place(confirmHtml());
  t.mock.timers.tick(5 * MIN);
  assert.match(el.innerHTML, OK);
});

test('when the server refuses, the button comes back at once, and a sign-in in progress is left alone', () => {
  noteConfirmed();
  const el = place(confirmHtml());
  const waiting = place(confirmHtml('waiting'));
  confirmEnded();
  assert.match(el.innerHTML, BUTTON);
  assert.match(waiting.innerHTML, /Waiting for Google/);
});

test('a forgotten password: the form asks for the current one once the time is up, or when the server says so', async (t) => {
  const sec = { has_password: true, confirmed_ms: 0, reset_ms: 10 * MIN, picture: {}, google: {} };
  let refuse = false;
  const S = { user: {}, sec };
  const { forms } = createSecurity({ S, ACTIONS: {}, renderPage() {}, googleFlow() {}, stopGoogleFlow() {},
    api: async (path) => {
      if (path === '/api/security') return { ...sec };
      if (refuse) throw Object.assign(new Error('Enter your current password.'), { needPassword: true });
      return {};
    } });
  const load = () => forms['change-password']({ next: 'a', confirm: 'a' }); // reads the page's data again
  await load();
  note = { outerHTML: '' };
  t.mock.timers.tick(9 * MIN);
  assert.equal(note.outerHTML, '');
  t.mock.timers.tick(MIN);
  assert.match(note.outerHTML, /name="current"/);
  assert.equal(S.sec.reset_ms, 0);

  note = null;
  await load();
  note = { outerHTML: '' };
  refuse = true;
  await assert.rejects(forms['change-password']({ next: 'a', confirm: 'a' }), /current password/);
  assert.match(note.outerHTML, /name="current"/);
});
