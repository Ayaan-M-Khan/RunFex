// Sign in with Google with a client the build carries: making the first account, coming back, linking, accounts without a
// password, and everything that has to be refused. Google is a stand-in (fixtures/fake-google.mjs); no real account,
// credential or network is used. Runs in its own process.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALEX, SAM, TEST_CLIENT, fakeGoogle } from './fixtures/fake-google.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-gaccounts-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
for (const k of ['ACC_PUBLIC_URL', 'ACC_GOOGLE_CLIENT_ID', 'ACC_GOOGLE_CLIENT_SECRET', 'ACC_GOOGLE_SIGNIN']) delete process.env[k];

const { db, setRaw } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { cleanDisplayName, issueSetupCode, resetThrottleForTests, usernameFrom } = await import('../server/auth.js');
const { endGoogleFlows, fetchGooglePicture, googleClient, setBuiltInClientForTests, setGoogleFetchForTests } = await import('../server/google-auth.js');
const { codeAt, currentStep } = await import('../server/totp.js');
const { clientFrom } = await import('../scripts/google-client.mjs');
const { openSignIn } = await import('../electron/navigation.js');
const { redact } = await import('../server/diagnostics.js');
const { makeBackup } = await import('../server/backup.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const PASSWORD = 'Correct-Horse-Battery-42';
let google;
let code;

after(() => {
  endGoogleFlows();
  srv.close();
  setGoogleFetchForTests(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});
/** Every test starts from a fresh installation that carries a Google client. */
beforeEach(() => {
  endGoogleFlows();
  resetThrottleForTests();
  db.exec('DELETE FROM sessions; DELETE FROM users;');
  setRaw('google_oauth', undefined);
  google = fakeGoogle();
  setGoogleFetchForTests(google.fetch);
  setBuiltInClientForTests(TEST_CLIENT);
  code = issueSetupCode();
});

function browser() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0];
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch { /* not JSON */ }
    return { status: res.status, body: json, text, headers: res.headers };
  };
  return { call, post: (u, b) => call('POST', u, b ?? {}), get: (u) => call('GET', u), has: () => Boolean(cookie), cookie: () => cookie };
}
const page = async (url) => {
  const r = await fetch(url);
  return { status: r.status, text: await r.text(), headers: r.headers };
};
/** Starts a sign-in, chooses `person` on Google's page, and returns what the app window then hears. */
async function signIn(b, person, { path: p = '/api/auth/google/start', body = {}, ...opts } = {}) {
  const start = await b.post(p, body);
  assert.equal(start.status, 200, start.text);
  const back = await page(google.choose(start.body.url, person, opts));
  return { start: start.body, back, poll: (await b.post('/api/auth/google/poll', { flow: start.body.flow })).body };
}
/** A first run finished with Google. */
async function register(b, person = ALEX, more = {}) {
  const r = await signIn(b, person, { body: { setupCode: code } });
  assert.equal(r.poll.status, 'register', JSON.stringify(r.poll));
  const made = await b.post('/api/auth/google/register', { flow: r.start.flow, display_name: r.poll.name, ...more });
  assert.equal(made.status, 200, made.text);
  return r;
}
const localAccount = async (b) => assert.equal((await b.post('/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: code })).status, 200);
const user = () => db.prepare('SELECT * FROM users').get();
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

// ── Authentication ──
test('first run: Continue with Google makes the account, with PKCE and a one-time address on this computer', async () => {
  const b = browser();
  const st = (await b.get('/api/auth/status')).body;
  assert.deepEqual([st.setupRequired, st.google], [true, true]);

  const start = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const q = new URL(start.url).searchParams;
  assert.equal(new URL(start.url).origin, 'https://accounts.google.com');
  assert.equal(q.get('scope'), 'openid email profile', 'nothing but who you are');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('access_type'), null, 'no refresh token is asked for');
  assert.ok(q.get('state').length >= 32 && q.get('nonce').length >= 32);
  const back = new URL(q.get('redirect_uri'));
  assert.equal(back.hostname, '127.0.0.1');
  assert.notEqual(Number(back.port), srv.port, 'a port of its own');

  const done = await page(google.choose(start.url, ALEX));
  assert.equal(done.status, 200);
  assert.match(done.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(done.headers.get('set-cookie'), null, 'the browser tab gets no session');
  await assert.rejects(fetch(back), 'the address is gone once it was used');

  const poll = (await b.post('/api/auth/google/poll', { flow: start.flow })).body;
  assert.deepEqual(poll, { status: 'register', email: ALEX.email, name: 'Alex Sample', picture: true, username: 'alex.sample' });
  assert.equal(count('users'), 0, 'nothing is made before you finish');
  assert.equal(b.has(), false);

  assert.equal((await b.post('/api/auth/google/register', { flow: start.flow, display_name: 'Alex S.', remember: true })).status, 200);
  const u = user();
  assert.deepEqual([u.google_iss, u.google_sub, u.google_email, u.display_name, u.username, u.pass_hash], ['https://accounts.google.com', ALEX.sub, ALEX.email, 'Alex S.', 'alex.sample', 'none']);
  assert.equal(u.avatar, null, 'the picture is only kept if you ask');
  const sec = (await b.get('/api/security')).body;
  assert.deepEqual([sec.has_password, sec.google.linked, sec.google.source, sec.sessions.length, sec.sessions[0].persistent], [false, true, 'built-in', 1, true]);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM users').all()) + JSON.stringify(db.prepare('SELECT * FROM settings').all()), /ya29|GOCSPX/, 'no Google token or client secret is stored');
});

test('coming back: the linked Google account signs in, and gets a new session each time', async () => {
  await register(browser());
  const b = browser();
  const st = (await b.get('/api/auth/status')).body;
  assert.deepEqual([st.google, st.google_only], [true, true]);
  assert.equal((await signIn(b, { ...ALEX, email: 'alex.renamed@example.com' })).poll.status, 'done', 'matched by account ID, so a changed email is fine');
  assert.equal(user().google_email, 'alex.renamed@example.com');
  const before = b.cookie();
  assert.equal((await signIn(b, ALEX)).poll.status, 'done');
  assert.notEqual(b.cookie(), before);
  const old = await fetch(`${base}/api/security`, { headers: { cookie: before } });
  assert.equal(old.status, 401, 'the session this browser had before ends');
});

test('a password account keeps working with no network and no Google client', async () => {
  setBuiltInClientForTests(null);
  google.fail = () => { throw new TypeError('fetch failed'); };
  const b = browser();
  const st = (await b.get('/api/auth/status')).body;
  assert.equal(st.google, false);
  assert.match(st.google_reason, /built without Google sign-in/);
  const refused = await b.post('/api/auth/google/start', { setupCode: code });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /local account/);
  await localAccount(b);
  await b.post('/api/auth/logout');
  assert.equal((await b.post('/api/auth/login', { username: 'owner', password: PASSWORD })).status, 200);
  assert.equal(google.requests.length, 0, 'signing in with a password contacts nobody');
});

test('two-step verification is asked for after Google too', async () => {
  const b = browser();
  await register(b);
  const start = await b.post('/api/security/2fa/start');
  const secret = start.body.secret.replace(/\s/g, '');
  assert.equal((await b.post('/api/security/2fa/confirm', { code: codeAt(secret, currentStep()) })).status, 200, 'a fresh Google sign-in stands in for the password');
  const c = browser();
  const r = await signIn(c, ALEX);
  assert.equal(r.poll.status, 'two_factor');
  assert.equal(c.has(), false);
  assert.equal((await c.post('/api/auth/login/verify', { challenge: r.poll.challenge, code: codeAt(secret, currentStep() + 1) })).status, 200);
  assert.equal((await c.get('/api/security')).body.sessions.find((s) => s.current).method, 'google+2fa');
});

test('cancelling, in the browser or in the app, leaves nothing behind and can be tried again', async () => {
  const b = browser();
  const s = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const q = new URL(s.url).searchParams;
  const no = await page(`${q.get('redirect_uri')}/?state=${q.get('state')}&error=access_denied`);
  assert.equal(no.status, 400);
  assert.match((await b.post('/api/auth/google/poll', { flow: s.flow })).body.error, /cancelled/);

  const t = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const url = google.choose(t.url, ALEX);
  await b.post('/api/auth/google/cancel', { flow: t.flow });
  await assert.rejects(fetch(url), 'the address closes when you cancel');
  assert.equal((await b.post('/api/auth/google/poll', { flow: t.flow })).body.status, 'expired');
  await register(b);
});

test('cancelled while the result was on its way to the window: that session ends, and no other', async () => {
  const b = browser();
  await register(b);
  await b.post('/api/auth/logout');
  const first = await signIn(b, ALEX);
  assert.equal(first.poll.status, 'done');
  const other = browser();
  assert.equal((await signIn(other, ALEX)).poll.status, 'done');
  await other.post('/api/auth/google/cancel', { flow: 'made-up' });
  await other.post('/api/auth/google/cancel', { flow: first.start.flow });
  assert.equal((await b.get('/api/security')).status, 401);
  assert.equal((await other.get('/api/security')).status, 200);
});

test('a new attempt works while an older one is still open, and cancelling the older one leaves it alone', async () => {
  const b = browser();
  const old = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const next = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const back = google.choose(next.url, ALEX);
  await b.post('/api/auth/google/cancel', { flow: old.flow });
  await assert.rejects(fetch(google.choose(old.url, SAM)), 'the older return address is closed');
  assert.equal((await page(back)).status, 200);
  assert.equal((await b.post('/api/auth/google/poll', { flow: next.flow })).body.email, ALEX.email);
});

test('trying many times doesn’t lock you out of setting up; wrong setup codes do', async () => {
  const b = browser();
  for (let i = 0; i < 12; i += 1) {
    const s = await b.post('/api/auth/google/start', { setupCode: code });
    assert.equal(s.status, 200);
    await b.post('/api/auth/google/cancel', { flow: s.body.flow });
  }
  for (let i = 0; i < 10; i += 1) assert.equal((await b.post('/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: 'nope' })).status, 403);
  assert.equal((await b.post('/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: code })).status, 429);
});

test('an expired sign-in, and an account form left open too long, are refused', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const b = browser();
  const s = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const url = google.choose(s.url, ALEX);
  t.mock.timers.tick(11 * 60_000);
  assert.match((await page(url)).text, /expired/);
  assert.equal((await b.post('/api/auth/google/poll', { flow: s.flow })).body.status, 'expired');

  const r = await signIn(b, ALEX, { body: { setupCode: code } });
  assert.equal(r.poll.status, 'register');
  t.mock.timers.tick(21 * 60_000);
  assert.equal((await b.post('/api/auth/google/register', { flow: r.start.flow })).status, 401);
  assert.equal(count('users'), 0);
});

test('a token that isn’t right in every way is refused', async () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const past = Math.floor(Date.now() / 1000) - 3600;
  const b = browser();
  for (const [what, opts, why] of [
    ['audience', { claims: { aud: 'someone-else.apps.googleusercontent.com' } }, /different app/],
    ['several audiences', { claims: { aud: [TEST_CLIENT.client_id, 'x'] } }, /different app/],
    ['authorized party', { claims: { azp: 'someone-else.apps.googleusercontent.com' } }, /different app/],
    ['issuer', { claims: { iss: 'https://accounts.example.com' } }, /didn’t come from Google/],
    ['expiry', { claims: { exp: past } }, /expired/],
    ['nonce', { claims: { nonce: 'another' } }, /didn’t match/],
    ['no nonce', { claims: { nonce: undefined } }, /didn’t match/],
    ['unverified email', { claims: { email_verified: false } }, /isn’t verified/],
    ['no email', { claims: { email: undefined } }, /isn’t verified/],
    ['no account', { claims: { sub: undefined } }, /which account/],
    ['signature', { sign: { key: other } }, /signature/],
    ['unknown key', { sign: { header: { kid: 'other' } } }, /unknown key/],
    ['algorithm', { sign: { header: { alg: 'HS256' } } }, /unexpected signature/],
  ]) {
    resetThrottleForTests();
    const r = await signIn(b, ALEX, { body: { setupCode: code }, ...opts });
    assert.equal(r.poll.status, 'error', what);
    assert.match(r.poll.error, why, what);
    assert.equal(r.back.status, 400, what);
  }
  assert.equal(count('users'), 0);
});

test('answers that are reused, repeated, malformed or meant for another attempt are refused', async () => {
  const b = browser();
  const s = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const good = google.choose(s.url, ALEX);
  const addr = new URL(good);
  const wrong = new URL(good);
  wrong.searchParams.set('state', 'x'.repeat(32));
  assert.equal((await page(wrong)).status, 400);
  assert.equal((await page(`${addr.origin}/elsewhere${addr.search}`)).status, 404);
  assert.equal((await fetch(good, { method: 'POST' })).status, 404);
  assert.equal((await page(`${good}&state=again`)).status, 400, 'a repeated parameter');
  // A web page that points its own name at this computer sends that name.
  const rebound = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: addr.port, path: `/${addr.search}`, headers: { host: 'evil.example' } }, (r) => resolve(r.statusCode)));
  assert.equal(rebound, 404);
  assert.equal((await b.post('/api/auth/google/poll', { flow: s.flow })).body.status, 'pending', 'none of that ended yours');

  // The same answer twice at once: one wins.
  const both = await Promise.all([page(good), page(good).catch(() => ({ status: 'closed' }))]);
  assert.equal(both.filter((r) => r.status === 200).length, 1);
  assert.equal(google.requests.filter((r) => r.url.includes('/token')).length, 1, 'the code is only sent once');

  const mixed = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  const from = new URL(google.choose(mixed.url, ALEX));
  from.searchParams.set('iss', 'https://accounts.example.com');
  assert.equal((await page(from)).status, 400, 'an answer that names another issuer');
});

test('several sign-ins at once don’t mix, and only the window that started one hears its result', async () => {
  await register(browser());
  const [a, b] = [browser(), browser()];
  const sa = (await a.post('/api/auth/google/start')).body;
  const sb = (await b.post('/api/auth/google/start')).body;
  assert.notEqual(new URL(sa.url).searchParams.get('redirect_uri'), new URL(sb.url).searchParams.get('redirect_uri'));
  // A's state at B's address does nothing.
  const cross = new URL(google.choose(sa.url, ALEX));
  cross.port = new URL(new URL(sb.url).searchParams.get('redirect_uri')).port;
  assert.equal((await page(cross)).status, 400);
  assert.equal((await page(google.choose(sb.url, ALEX))).status, 200);
  assert.equal((await a.post('/api/auth/google/poll', { flow: sa.flow })).body.status, 'pending');
  assert.equal((await b.post('/api/auth/google/poll', { flow: sb.flow })).body.status, 'done');
  assert.deepEqual([a.has(), b.has()], [false, true]);
});

test('Google down, the network gone, or the client refused: a clear reason, and you can go on without', async () => {
  const b = browser();
  const attempt = async () => {
    resetThrottleForTests();
    return (await signIn(b, ALEX, { body: { setupCode: code } })).poll.error;
  };
  google.fail = (u) => (u.includes('/token') ? new Response('busy', { status: 503 }) : null);
  assert.match(await attempt(), /isn’t working right now/);
  google.fail = () => { throw new TypeError('fetch failed'); };
  assert.match(await attempt(), /internet connection/);
  google.fail = (u) => { if (u.includes('/certs')) throw new TypeError('fetch failed'); };
  assert.match(await attempt(), /signing keys/);
  google.fail = () => { throw Object.assign(new Error('late'), { name: 'TimeoutError' }); };
  assert.match(await attempt(), /didn’t answer in time/);
  google.fail = (u) => (u.includes('/token') ? Response.json({ error: 'invalid_client' }, { status: 401 }) : null);
  assert.match(await attempt(), /didn’t accept this copy of RunFex/);
  google.fail = (u) => (u.includes('/token') ? new Response('<html>') : null);
  assert.match(await attempt(), /didn’t complete/);
  await localAccount(b);
});

test('the desktop app opens Google’s page and nothing else, and says when no browser opened', async () => {
  const opened = [];
  await openSignIn('https://accounts.google.com/o/oauth2/v2/auth?x=1', async (u) => opened.push(u));
  assert.equal(opened.length, 1);
  for (const bad of ['https://accounts.google.com.evil.example/', 'http://accounts.google.com/', 'file:///C:/x.exe', 'https://a:b@accounts.google.com/']) await assert.rejects(openSignIn(bad, async (u) => opened.push(u)));
  assert.equal(opened.length, 1);

  const b = browser();
  const s = (await b.post('/api/auth/google/start', { setupCode: code })).body;
  let raised = 0;
  try {
    globalThis.accOpenSignIn = async () => { throw new Error('no browser'); };
    assert.deepEqual((await b.post('/api/auth/google/open', { flow: s.flow })).body, { opened: false });
    globalThis.accOpenSignIn = async (u) => assert.equal(u, s.url);
    assert.deepEqual((await b.post('/api/auth/google/open', { flow: s.flow })).body, { opened: true });
    assert.equal((await b.post('/api/auth/google/open', { flow: 'someone-else' })).status, 400);
    globalThis.accSignInFinished = () => (raised += 1);
    await page(google.choose(s.url, ALEX));
    assert.equal(raised, 1, 'RunFex comes forward when you’re done');
  } finally {
    delete globalThis.accOpenSignIn;
    delete globalThis.accSignInFinished;
  }
});

// ── The first account ──
test('the first account needs the setup code, and Google can’t take over an installation that has one', async () => {
  const b = browser();
  assert.equal((await b.post('/api/auth/google/start', {})).status, 403);
  assert.equal((await b.post('/api/auth/google/start', { setupCode: 'guess' })).status, 403);

  // Google confirmed someone, but a local account was made before they finished.
  const r = await signIn(b, SAM, { body: { setupCode: code } });
  assert.equal(r.poll.status, 'register');
  await localAccount(browser());
  assert.equal((await b.post('/api/auth/google/register', { flow: r.start.flow })).status, 409);
  assert.equal((await b.post('/api/auth/google/start', { setupCode: code })).status, 400, 'no linked account, so nothing to sign in to');
  assert.equal(count('users'), 1);
  assert.equal(user().google_sub, null);
});

test('two people finishing the first run at once make one account', async () => {
  const [a, b, c] = [browser(), browser(), browser()];
  const ra = await signIn(a, ALEX, { body: { setupCode: code } });
  const rb = await signIn(b, SAM, { body: { setupCode: code } });
  const all = await Promise.all([
    a.post('/api/auth/google/register', { flow: ra.start.flow, password: PASSWORD }),
    b.post('/api/auth/google/register', { flow: rb.start.flow, password: PASSWORD }),
    c.post('/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: code }),
  ]);
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(count('users'), 1);
  assert.equal(count('sessions'), 1);
});

test('names, usernames and passwords given at the first run are checked', async () => {
  assert.equal(usernameFrom('al@example.com'), 'owner');
  assert.equal(usernameFrom('alex+work@example.com'), 'alexwork');
  assert.equal(cleanDisplayName(' Alex\u202e\u0000  S '), 'Alex S');
  assert.equal(cleanDisplayName('   '), null);
  assert.throws(() => cleanDisplayName('x'.repeat(61)), /60/);
  const b = browser();
  const r = await signIn(b, ALEX, { body: { setupCode: code } });
  const send = (more) => b.post('/api/auth/google/register', { flow: r.start.flow, ...more });
  assert.equal((await send({ password: 'short' })).status, 400);
  assert.equal((await send({ username: 'a b' })).status, 400);
  assert.equal((await send({ username: 'alex', password: PASSWORD, use_picture: true })).status, 200, 'a mistake can be corrected');
  assert.match(user().avatar, /^image\/png;/);
  const pic = await b.get('/api/account/picture');
  assert.equal(pic.headers.get('content-type'), 'image/png');
  await b.post('/api/auth/logout');
  assert.equal((await b.post('/api/auth/login', { username: 'alex', password: PASSWORD })).status, 200, 'both ways in work');
});

// ── Managing the account ──
test('linking to an existing account keeps everything and needs its password; the same email is never enough', async () => {
  const b = browser();
  assert.equal((await b.post('/api/auth/setup', { username: 'alex.sample@example.com', password: PASSWORD, setupCode: code })).status, 200);
  db.prepare("INSERT INTO integrations(adapter, name, secret_enc, created_at) VALUES('anthropic', 'Kept', 'v1:key', '2026-01-01')").run();
  const c = browser();
  assert.equal((await c.get('/api/auth/status')).body.google, false, 'not offered until you link one');
  assert.equal((await c.post('/api/auth/google/start')).status, 400);
  assert.equal((await b.post('/api/security/google/link', { password: 'wrong' })).status, 403);
  assert.equal((await b.post('/api/security/google/confirm')).status, 400, 'with a password, that’s what confirms it’s you');
  const linked = await signIn(b, SAM, { path: '/api/security/google/link', body: { password: PASSWORD } });
  assert.deepEqual(linked.poll, { status: 'linked', email: SAM.email });
  // The username is Alex's address, but only Sam's Google account is linked.
  const r = await signIn(c, ALEX);
  assert.equal(r.poll.status, 'error');
  assert.match(r.poll.error, /isn’t linked/);
  assert.equal(c.has(), false);
  assert.equal(count('users'), 1);
  assert.equal(db.prepare("SELECT secret_enc FROM integrations WHERE name = 'Kept'").get().secret_enc, 'v1:key');
  assert.equal((await b.post('/api/security/google/unlink', { password: PASSWORD })).status, 200);
  assert.deepEqual([user().google_sub, user().google_iss, user().google_email, user().google_picture], [null, null, null, null]);
  assert.equal((await b.post('/api/auth/login', { username: 'alex.sample@example.com', password: PASSWORD })).status, 200);
});

test('without a password Google can’t be removed; adding one first makes it possible', async () => {
  const b = browser();
  await register(b);
  assert.equal((await b.post('/api/security/google/unlink')).status, 400);
  for (const m of ['PUT', 'DELETE']) assert.equal((await b.call(m, '/api/security/google-client', TEST_CLIENT)).status, 400, 'nor can its client change');
  assert.ok(user().google_sub);
  for (const pw of ['none', '', PASSWORD]) assert.equal((await browser().post('/api/auth/login', { username: 'alex.sample', password: pw })).status, 401, 'no password signs in');

  const other = browser();
  await signIn(other, ALEX);
  assert.equal((await b.post('/api/security/password', { next: PASSWORD })).status, 200);
  assert.equal((await other.get('/api/security')).status, 401);
  await signIn(other, ALEX);
  assert.equal((await b.post('/api/security/google/unlink', { password: PASSWORD })).status, 200);
  assert.equal((await other.get('/api/security')).status, 401, 'sessions Google opened end with the link');
  resetThrottleForTests();
  assert.equal((await b.post('/api/auth/login', { username: 'alex.sample', password: PASSWORD })).status, 200);
});

test('an account without a password confirms with the same Google account, for ten minutes and this session', async () => {
  const b = browser();
  await register(b);
  const age = () => db.prepare('UPDATE sessions SET created_at = created_at - 3600000, confirmed_at = NULL').run();
  age();
  assert.equal((await b.get('/api/security')).body.confirmed_ms, 0);
  for (const [m, u, body] of [['POST', '/api/backup', {}], ['POST', '/api/privacy/erase', { confirm: 'DELETE' }], ['POST', '/api/account/export', {}], ['POST', '/api/security/google/link', {}], ['POST', '/api/security/password', { next: PASSWORD }]]) {
    assert.equal((await b.call(m, u, body)).status, 403, u);
  }
  const wrong = await signIn(b, SAM, { path: '/api/security/google/confirm' });
  assert.equal(wrong.poll.status, 'error');
  assert.equal((await b.post('/api/account/export')).status, 403);
  assert.equal((await signIn(b, ALEX, { path: '/api/security/google/confirm' })).poll.status, 'confirmed');
  const mine = await b.post('/api/account/export');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.google.email, ALEX.email);
  assert.doesNotMatch(mine.text, /token_hash|pass_hash|scrypt|totp_secret/);

  // Another session of the same account isn't confirmed by that.
  const c = browser();
  await signIn(c, ALEX);
  db.prepare("UPDATE sessions SET created_at = created_at - 3600000 WHERE confirmed_at IS NULL").run();
  assert.equal((await c.post('/api/account/export')).status, 403);
  db.prepare('UPDATE sessions SET confirmed_at = confirmed_at - 660000 WHERE confirmed_at IS NOT NULL').run();
  assert.equal((await b.post('/api/account/export')).status, 403, 'it wears off');
});

test('the page hears how long Google’s word still counts, and what to ask for once it doesn’t', async () => {
  const b = browser();
  await register(b);
  const left = async () => (await b.get('/api/security')).body;
  const minutes = (n) => db.prepare('UPDATE sessions SET created_at = ?, confirmed_at = NULL').run(Date.now() - n * 60_000);
  minutes(9);
  const late = (await left()).confirmed_ms;
  assert.ok(late > 50_000 && late <= 60_000, `a minute is left, not ten: ${late}`);
  assert.equal((await b.get('/api/auth/status')).body.user.confirmed_ms > 50_000, true);
  minutes(11);
  assert.equal((await left()).confirmed_ms, 0);
  const refused = await b.post('/api/security/password', { next: PASSWORD });
  assert.deepEqual([refused.status, refused.body.confirm_google], [403, true]);

  minutes(0);
  assert.equal((await b.post('/api/security/password', { next: PASSWORD })).status, 200);
  let x = await left();
  assert.ok(x.confirmed_ms === 0 && x.reset_ms > 9 * 60_000, 'with a password, only a forgotten one can be replaced');
  minutes(11);
  x = await left();
  assert.equal(x.reset_ms, 0);
  // The form didn't ask for the old password, so leaving it out isn't a wrong guess: it never locks the account.
  for (let i = 0; i < 8; i += 1) {
    resetThrottleForTests();
    const r = await b.post('/api/security/password', { current: '', next: 'Another-Long-Password-9' });
    assert.deepEqual([r.status, r.body.need_password], [403, true]);
  }
  resetThrottleForTests();
  assert.equal((await b.post('/api/security/password', { current: PASSWORD, next: 'Another-Long-Password-9' })).status, 200);
});

test('changing the linked Google account signs the old one out and keeps the rest', async () => {
  const b = browser();
  await register(b);
  const old = browser();
  await signIn(old, ALEX);
  assert.equal((await signIn(b, SAM, { path: '/api/security/google/link' })).poll.status, 'linked');
  assert.equal(user().google_sub, SAM.sub);
  assert.equal((await old.get('/api/security')).status, 401);
  assert.equal((await b.get('/api/security')).status, 200);
  assert.equal((await signIn(browser(), ALEX)).poll.status, 'error');
  assert.equal((await signIn(browser(), SAM)).poll.status, 'done');
});

test('a forgotten password: a fresh Google sign-in sets a new one, but a confirmation doesn’t replace a password', async () => {
  const b = browser();
  await register(b, ALEX, { password: PASSWORD });
  db.prepare('UPDATE sessions SET created_at = created_at - 3600000, confirmed_at = ?').run(Date.now());
  assert.equal((await b.post('/api/security/password', { next: 'Another-Long-Password-9' })).status, 403);
  await signIn(b, ALEX);
  assert.equal((await b.post('/api/security/password', { next: 'Another-Long-Password-9' })).status, 200);
});

test('signing out, signing out everywhere, and deleting everything', async () => {
  const [a, b] = [browser(), browser()];
  await register(a);
  await signIn(b, ALEX);
  const old = a.cookie();
  await a.post('/api/auth/logout');
  assert.equal((await fetch(`${base}/api/security`, { headers: { cookie: old } })).status, 401);
  await signIn(a, ALEX);
  assert.equal((await a.post('/api/security/sessions/end-all')).body.ended, 2);
  assert.equal(count('sessions'), 0);
  assert.equal((await b.get('/api/security')).status, 401);

  await signIn(a, ALEX);
  const gone = await a.post('/api/privacy/erase', { confirm: 'DELETE' });
  assert.equal(gone.status, 200);
  assert.equal(count('users'), 0);
  code = gone.body.setup_code;
  await register(browser(), SAM); // the computer can be set up again, by anyone with its new setup code
});

test('the name and picture: changed, shown and removed, and only a real picture from Google is kept', async () => {
  const b = browser();
  await register(b);
  assert.equal((await b.call('PUT', '/api/account', { display_name: 'New name' })).body.display_name, 'New name');
  assert.equal((await b.get('/api/account/picture')).status, 404);
  assert.equal((await b.call('PUT', '/api/account/picture', { use: true })).status, 200);
  assert.equal((await b.get('/api/account/picture')).status, 200);
  assert.equal((await browser().get('/api/account/picture')).status, 401);
  assert.equal((await b.call('PUT', '/api/account/picture', { use: false })).status, 200);
  assert.equal(user().avatar, null);
  for (const url of ['http://lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com.evil.example/a', 'https://127.0.0.1/a', 'https://lh3.googleusercontent.com:8443/a', null]) await assert.rejects(fetchGooglePicture(url), /didn’t give a picture/);
  google.picture = () => new Response('<svg onload="x"/>', { headers: { 'content-type': 'image/png' } });
  await assert.rejects(fetchGooglePicture(ALEX.picture), /format/);
  google.picture = () => new Response(Buffer.alloc(600 * 1024, 0xff));
  await assert.rejects(fetchGooglePicture(ALEX.picture), /couldn’t be downloaded/);
});

// ── Compatibility ──
test('which client is used: yours, then the server’s, then the build’s; and it can be turned off', async () => {
  const b = browser();
  await localAccount(b);
  assert.equal(googleClient().source, 'built-in');
  try {
    process.env.ACC_GOOGLE_CLIENT_ID = '555555-server.apps.googleusercontent.com';
    process.env.ACC_GOOGLE_CLIENT_SECRET = 'GOCSPX-server-secret';
    assert.equal(googleClient().source, 'server');
    assert.equal((await b.call('PUT', '/api/security/google-client', { client_id: '777777-mine.apps.googleusercontent.com', client_secret: 'GOCSPX-my-own-secret', password: PASSWORD })).status, 200);
    assert.equal(googleClient().id, '777777-mine.apps.googleusercontent.com');
    const own = await b.post('/api/security/google/link', { password: PASSWORD });
    assert.equal(new URL(own.body.url).searchParams.get('redirect_uri'), `${base}/api/auth/google/callback`, 'your own client keeps the address it was set up with');
    assert.equal((await b.call('DELETE', '/api/security/google-client', { password: PASSWORD })).body.source, 'server');

    process.env.ACC_PUBLIC_URL = 'https://runfex.example/';
    const web = await b.post('/api/security/google/link', { password: PASSWORD });
    assert.equal(new URL(web.body.url).searchParams.get('redirect_uri'), 'https://runfex.example/api/auth/google/callback');
    assert.match(web.headers.get('set-cookie'), /acc_google_flow_[0-9a-f]{16}=.*HttpOnly; SameSite=Lax.*Secure/);
    delete process.env.ACC_GOOGLE_CLIENT_ID;
    assert.equal(googleClient(), null, 'a desktop client can’t serve a public address');
    delete process.env.ACC_PUBLIC_URL;
    process.env.ACC_GOOGLE_SIGNIN = 'off';
    assert.equal(googleClient(), null);
    assert.match((await b.get('/api/auth/status')).body.google_reason, /turned off/);
  } finally {
    for (const k of ['ACC_PUBLIC_URL', 'ACC_GOOGLE_CLIENT_ID', 'ACC_GOOGLE_CLIENT_SECRET', 'ACC_GOOGLE_SIGNIN']) delete process.env[k];
  }
});

test('a release without a Google client, then one with: passwords, your own client and the link all carry on', async () => {
  const mine = { client_id: '777777-mine.apps.googleusercontent.com', client_secret: 'GOCSPX-my-own-secret' };
  setBuiltInClientForTests(null); // as every release up to 1.35.0, and any later one without a client
  assert.equal((await browser().get('/api/auth/status')).body.google, false, 'the first run offers a local account only');
  assert.equal((await browser().post('/api/auth/google/start', { setupCode: code })).status, 400, 'so no account without a password can be made there');
  const b = browser();
  await localAccount(b);
  assert.equal((await b.call('PUT', '/api/security/google-client', { ...mine, password: PASSWORD })).status, 200);
  assert.equal((await signIn(b, ALEX, { path: '/api/security/google/link', body: { password: PASSWORD } })).poll.status, 'linked');
  const before = user();

  const signsIn = async (client, source) => {
    assert.deepEqual([googleClient().id, googleClient().source], [client, source]);
    assert.equal((await signIn(browser(), ALEX)).poll.status, 'done');
    resetThrottleForTests();
    assert.equal((await browser().post('/api/auth/login', { username: 'owner', password: PASSWORD })).status, 200);
  };
  await signsIn(mine.client_id, 'own');
  setBuiltInClientForTests(TEST_CLIENT); // an update that carries one
  await signsIn(mine.client_id, 'own');
  assert.equal((await b.call('DELETE', '/api/security/google-client', { password: PASSWORD })).status, 200);
  await signsIn(TEST_CLIENT.client_id, 'built-in');
  assert.deepEqual([user().id, user().google_sub, user().pass_hash], [before.id, before.google_sub, before.pass_hash], 'the same account throughout');
});

test('an account without a password, in a build without Google: it says why, keeps everything, and works again after', async () => {
  const b = browser();
  await register(b);
  const before = user();
  setBuiltInClientForTests(null);
  const { body } = await browser().get('/api/auth/status');
  assert.deepEqual([body.setupRequired, body.google, body.google_only], [false, false, true]);
  assert.match(body.google_reason, /built without Google/);
  assert.equal((await b.get('/api/security')).status, 200, 'a window that is signed in stays so');
  assert.equal((await b.post('/api/security/password', { next: PASSWORD })).status, 200, 'and can set a password while its Google sign-in is recent');
  resetThrottleForTests();
  assert.equal((await browser().post('/api/auth/login', { username: before.username, password: PASSWORD })).status, 200);
  setBuiltInClientForTests(TEST_CLIENT);
  assert.equal((await signIn(browser(), ALEX)).poll.status, 'done');
  assert.equal(user().google_sub, before.google_sub);
});

test('a client without a secret sends none', async () => {
  setBuiltInClientForTests({ client_id: TEST_CLIENT.client_id });
  await register(browser());
  assert.equal(new URLSearchParams(google.requests.find((r) => r.url.includes('/token')).body).has('client_secret'), false);
});

test('signing in with Google turns on nothing else, and backups and reports leave it out', async () => {
  const b = browser();
  await register(b);
  assert.ok(google.requests.every((r) => /^https:\/\/(oauth2\.googleapis\.com\/token|www\.googleapis\.com\/oauth2\/v3\/certs)$/.test(r.url)), 'only the sign-in itself');
  assert.equal(count('integrations WHERE adapter = \'cloud-runner\''), 0);
  assert.ok(!(await b.get('/api/cloud-sync')).body?.enabled);
  const backup = JSON.stringify(makeBackup('test'));
  for (const secret of [ALEX.sub, ALEX.email, TEST_CLIENT.client_id, TEST_CLIENT.client_secret]) assert.ok(!backup.includes(secret));
  assert.equal(redact('GOCSPX-abcdefghijkl for Alex Sample'), '[hidden] for [name]');
});

test('the client for a build: checked, optional, and never in the repository', () => {
  const id = TEST_CLIENT.client_id;
  assert.equal(clientFrom({}), null, 'a fork builds without one');
  assert.throws(() => clientFrom({ RUNFEX_REQUIRE_GOOGLE_CLIENT: '1' }), /must carry/);
  assert.throws(() => clientFrom({ RUNFEX_GOOGLE_CLIENT_SECRET: 'GOCSPX-something' }), /without/);
  assert.throws(() => clientFrom({ RUNFEX_GOOGLE_CLIENT_ID: 'me@example.com' }), /should end/);
  assert.deepEqual(clientFrom({ RUNFEX_GOOGLE_CLIENT_ID: id }), { client_id: id });
  const root = path.resolve(import.meta.dirname, '..');
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
  assert.ok(!tracked.some((f) => /(^|\/)\.env(\.(?!example)|$)|google-client\.json$|client_secret/.test(f)));
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.env.example'), 'utf8'), /^\w+=\S/m, 'placeholders only');
});

test('a database from 1.35 gets the new columns, a copy is kept first, and its account and Google link still work', () => {
  const dir = path.join(tmp, 'old');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'acc.db');
  const run = (js) => execFileSync(process.execPath, ['--input-type=module', '-e', js], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, ACC_DATA_DIR: dir, ACC_DB_PATH: file } });
  run("await import('./server/db.js')");
  // Back to how 1.35 left it: schema 1, without the new columns, with a linked account.
  let d = new DatabaseSync(file);
  for (const c of ['google_iss', 'display_name', 'last_sign_in_at', 'google_picture', 'avatar']) d.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  d.exec('ALTER TABLE sessions DROP COLUMN confirmed_at');
  d.exec(`INSERT INTO users(username, pass_hash, created_at, google_sub, google_email, totp_secret_enc) VALUES('owner', 'scrypt$x$y', '2026-01-01', '42', 'o@example.com', 'v1:kept'); PRAGMA user_version = 1`);
  d.close();
  for (let i = 0; i < 2; i += 1) run("await import('./server/db.js')"); // and again: nothing changes the second time
  d = new DatabaseSync(file);
  const u = d.prepare('SELECT * FROM users').get();
  assert.deepEqual([u.username, u.pass_hash, u.google_sub, u.google_iss, u.totp_secret_enc], ['owner', 'scrypt$x$y', '42', 'https://accounts.google.com', 'v1:kept']);
  assert.equal(d.prepare('PRAGMA user_version').get().user_version, 4);
  d.close();
  const points = fs.readdirSync(dir, { recursive: true }).filter((f) => /before-update|recovery/i.test(String(f)));
  assert.ok(points.length > 0, 'an exact copy from before is there to go back to');
});
