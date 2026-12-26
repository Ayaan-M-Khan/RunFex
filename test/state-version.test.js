import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-version-'));
Object.assign(process.env, { ACC_DATA_DIR: tmp, ACC_DB_PATH: ':memory:', ACC_MASTER_KEY: crypto.randomBytes(32).toString('hex') });
const { db } = await import('../server/db.js');
const { createApp } = await import('../server/app.js');
const { issueSetupCode } = await import('../server/auth.js');
const { ruleSummary } = await import('../server/summary.js');
const server = createApp().listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${server.address().port}`;
let cookie = '';
const call = (url, { method = 'GET', body, etag } = {}) => fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie, ...(etag ? { 'if-none-match': etag } : {}) }, body: body && JSON.stringify(body) });

test('the state is sent once, then only when something changed', async () => {
  const made = await call('/api/auth/setup', { method: 'POST', body: { username: 'tester', password: 'correct horse 42 battery', setupCode: issueSetupCode() } });
  assert.equal(made.ok, true);
  cookie = made.headers.get('set-cookie').split(';')[0];
  const first = await call('/api/state');
  const etag = first.headers.get('etag');
  assert.equal(first.status, 200);
  assert.ok((await first.json()).generated_at);
  assert.match(etag, /^"[\w-]+"$/);
  await new Promise((r) => setTimeout(r, 5));
  const again = await call('/api/state', { etag });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  assert.ok(Date.parse(again.headers.get('x-acc-generated-at')));
  assert.equal(again.headers.get('cache-control'), 'no-store');
  await call('/api/settings', { method: 'PUT', body: { monthly_ceiling_usd: 12 } });
  const changed = await call('/api/state', { etag });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).settings.monthly_ceiling_usd, 12);
});

test('a version is only told to someone signed in', async () => {
  const etag = (await call('/api/state')).headers.get('etag');
  const res = await fetch(`${base}/api/state`, { headers: { 'if-none-match': etag } });
  assert.equal(res.status, 401);
  assert.notEqual(res.headers.get('etag'), etag);
});

test('the summary names three running tasks and counts the rest', () => {
  const running = Array.from({ length: 54 }, (_, i) => ({ name: `Task ${i}`, tool: 'script' }));
  const text = ruleSummary({ tools: [{ name: 'script' }], running, completed_today: 0, failed_today: [], next_up: [], cost_month_usd: null });
  assert.match(text, /Running now: Task 0 \(script\), Task 1 \(script\), Task 2 \(script\) and 51 more\./);
});
