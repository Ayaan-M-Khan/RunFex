import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-boundaries-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
delete process.env.ACC_TRUST_PROXY;
const { db } = await import('../server/db.js');
const { createApp } = await import('../server/app.js');
const { issueSetupCode, resetThrottleForTests } = await import('../server/auth.js');
const { encrypt, sha256 } = await import('../server/crypto.js');
const { newRecoveryCodes } = await import('../server/totp.js');
// No startup migrations, scheduler, profile discovery, or external services.
const server = createApp({ loopbackOnly: true }).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function call(method, url, { headers = {}, body, rawBody } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: url, method, setHost: headers.host !== '',
      headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text && res.headers['content-type']?.includes('application/json') ? JSON.parse(text) : text }));
    });
    req.on('error', reject);
    req.end(rawBody ?? (body === undefined ? undefined : JSON.stringify(body)));
  });
}

test('loopback Host validation blocks rebinding before auth and parsing', async () => {
  for (const host of ['', 'evil.example', 'localhost.evil.example', '127.0.0.1.evil.example', 'localhost@evil.example', '[::1].evil.example']) {
    const res = await call('GET', '/api/auth/status', { headers: { host, 'x-forwarded-host': 'localhost' } });
    assert.equal(res.status, 421, host);
    assert.match(res.body, /only answers requests addressed to this computer/);
  }
  assert.equal((await call('POST', '/api/auth/setup', { headers: { host: 'evil.example' }, rawBody: '{invalid' })).status, 421);
  for (const host of ['localhost', 'LOCALHOST:4317', '127.0.0.1:1234', '[::1]:4317']) {
    assert.equal((await call('GET', '/api/auth/status', { headers: { host, 'x-forwarded-host': 'evil.example' } })).status, 200, host);
  }
});

test('auth, CSRF, bearer exceptions, revocation and credential changes', async (t) => {
  const password = 'Correct-Horse-Battery-42';
  const appHeader = { 'x-acc-request': '1' };
  const body = { username: 'boundary-owner', password, setupCode: issueSetupCode() };
  assert.equal((await call('POST', '/api/auth/setup', { body })).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  const setup = await call('POST', '/api/auth/setup', { body, headers: appHeader });
  assert.equal(setup.status, 200);
  const cookie = setup.headers['set-cookie'][0].split(';')[0];
  assert.match(setup.headers['set-cookie'][0], /HttpOnly; SameSite=Strict; Path=\//);
  const signed = { ...appHeader, cookie };
  for (const headers of [{}, { cookie: 'acc_session=forged' }, { authorization: `Bearer ${cookie.split('=')[1]}` }]) {
    assert.equal((await call('GET', '/api/security', { headers })).status, 401);
  }
  assert.equal((await call('GET', '/api/security', { headers: { cookie } })).status, 200);
  for (const [method, url] of [['POST', '/api/auth/logout'], ['PUT', '/api/security/google-client'], ['DELETE', '/api/security/google-client']]) {
    assert.equal((await call(method, url, { headers: { cookie, origin: 'https://evil.example' } })).status, 403);
  }
  assert.equal((await call('OPTIONS', '/api/security', { headers: { origin: 'https://evil.example', 'access-control-request-headers': 'x-acc-request' } })).headers['access-control-allow-origin'], undefined);
  for (const url of ['/api/ingest/999', '/api/bridge/missing']) {
    const res = await call('POST', url, { headers: { cookie }, body: {} });
    assert.equal(res.status, 401, 'session cookies cannot authorize bearer-only routes');
  }
  assert.equal((await call('POST', '/api/ingest/999/extra', { headers: { cookie } })).status, 404);

  const user = db.prepare('SELECT id FROM users').get();
  const recovery = newRecoveryCodes(3);
  const salt = crypto.randomBytes(16);
  const oldHash = `scrypt$${salt.toString('base64')}$${crypto.scryptSync(password, salt, 64).toString('base64')}`;
  db.prepare('UPDATE users SET pass_hash = ?, totp_secret_enc = ?, recovery_hashes = ? WHERE id = ?').run(
    oldHash, encrypt('JBSWY3DPEHPK3PXP', `totp-secret:${user.id}`), JSON.stringify(recovery.hashes), user.id);
  const credentials = { username: body.username, password };
  const upgraded = await call('POST', '/api/auth/login', { headers: appHeader, body: credentials });
  assert.equal(upgraded.body.twoFactor, true);
  assert.match(db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id).pass_hash, /^scrypt\$131072\$/);
  assert.equal((await call('POST', '/api/auth/login/verify', { headers: appHeader,
    body: { challenge: upgraded.body.challenge, code: recovery.codes[0] } })).status, 200,
    'a challenge made after hash migration accepts a current salted recovery code');
  await t.test('authenticator replacement invalidates pending challenges', async () => {
    const rotated = await call('POST', '/api/auth/login', { headers: appHeader, body: credentials });
    db.prepare('UPDATE users SET totp_secret_enc = ? WHERE id = ?').run(
      encrypt('GEZDGNBVGY3TQOJQ', `totp-secret:${user.id}`), user.id);
    assert.equal((await call('POST', '/api/auth/login/verify', { headers: appHeader,
      body: { challenge: rotated.body.challenge, code: recovery.codes[1] } })).status, 401,
      'a challenge cannot survive authenticator replacement');
  });
  await t.test('password changes invalidate pending challenges without consuming recovery codes', async () => {
    const login = await call('POST', '/api/auth/login', { headers: appHeader, body: { username: body.username, password } });
    assert.equal(login.body.twoFactor, true);
    assert.equal(login.headers['set-cookie'], undefined);
    assert.equal((await call('POST', '/api/security/password', { headers: signed, body: { current: password, next: 'Another-Strong-Password-73' } })).status, 200);
    const verify = await call('POST', '/api/auth/login/verify', { headers: appHeader, body: { challenge: login.body.challenge, code: recovery.codes[2] } });
    assert.equal(verify.status, 401, 'old password proof cannot complete sign-in after a password change');
    assert.equal(verify.headers['set-cookie'], undefined);
    assert.equal(JSON.parse(db.prepare('SELECT recovery_hashes FROM users WHERE id = ?').get(user.id).recovery_hashes).length, 2,
      'rejected challenges do not consume recovery codes');
  
  });

  await t.test('Google unlink enforces password throttling and account lockout', async () => {
    resetThrottleForTests();
    for (let i = 0; i < 10; i++) {
      assert.equal((await call('POST', '/api/security/google/unlink', { headers: signed, body: { password: 'wrong' } })).status, 403);
    }
    assert.equal((await call('POST', '/api/security/google/unlink', { headers: signed, body: { password: 'wrong' } })).status, 429);
    resetThrottleForTests({ keepFailures: true });
    for (let i = 0; i < 10; i++) {
      assert.equal((await call('POST', '/api/security/google/unlink', { headers: signed, body: { password: 'wrong' } })).status, 403);
    }
    resetThrottleForTests({ keepFailures: true });
    assert.equal((await call('POST', '/api/security/google/unlink', { headers: signed, body: { password: 'Another-Strong-Password-73' } })).status, 429,
      'account lockout also rejects a correct password after twenty failures');
  });
  const tokenHash = sha256(cookie.split('=')[1]);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1, tokenHash);
  assert.equal((await call('GET', '/api/security', { headers: { cookie } })).status, 401);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + 60_000, tokenHash);
  assert.equal((await call('POST', '/api/auth/logout', { headers: signed })).status, 200);
  assert.equal((await call('GET', '/api/security', { headers: { cookie } })).status, 401);
});
