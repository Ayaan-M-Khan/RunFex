import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { readLimitedText, ResponseTooLargeError } from '../server/http-limits.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-cloud-boundaries-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db } = await import('../server/db.js');
const { readFeed } = await import('../server/adapters/cloud-runner.js');
const { startRunnerLink, finishRunnerLink, cancelRunnerLink, pollRunnerLink } = await import('../server/cloud-link.js');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const connection = `https://runner.example/api/meridian/feed mcr_${'a'.repeat(32)}`;
const req = { get: (name) => name === 'host' ? '127.0.0.1:4317' : undefined };

test('chunked feeds stop at the byte limit before buffering an entire response', async () => {
  let cancelled = false;
  let reads = 0;
  const response = new Response(new ReadableStream({
    pull(controller) { reads++; controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(readFeed(connection, { fetchImpl: async () => response }), /too large/);
  assert.equal(cancelled, true);
  assert.ok(reads <= 7, 'the reader stops near 5 MiB even without Content-Length');
});

test('limits count UTF-8 bytes and reject oversized declared bodies before reading', async () => {
  assert.equal(await readLimitedText(new Response('éé'), 4), 'éé');
  await assert.rejects(readLimitedText(new Response('éé'), 3), ResponseTooLargeError);
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  await assert.rejects(readLimitedText(new Response(body, { headers: { 'content-length': '1000' } }), 10), ResponseTooLargeError);
  assert.equal(cancelled, true);
});

test('cancelling a runner sign-in during token exchange prevents saving its key', async () => {
  const flow = startRunnerLink(req, { runner: 'https://runner.example' });
  const state = new URL(flow.url).searchParams.get('state');
  let finish;
  globalThis.fetch = () => new Promise((resolve) => { finish = resolve; });
  const result = finishRunnerLink({ state, code: 'a'.repeat(30) });
  cancelRunnerLink(flow.flow);
  finish(new Response(JSON.stringify({ key: `mcr_${'b'.repeat(32)}` })));
  assert.equal((await result).ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM integrations WHERE adapter = 'cloud-runner'").get().n, 0);
  assert.equal(pollRunnerLink(flow.flow).status, 'expired');
});

test('runner-controlled error text cannot echo credentials through sign-in errors', async () => {
  const flow = startRunnerLink(req, { runner: 'https://runner.example' });
  const state = new URL(flow.url).searchParams.get('state');
  const secret = `mcr_${'c'.repeat(32)}`;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: `rejected credential ${secret}` }), { status: 400 });
  const result = await finishRunnerLink({ state, code: 'a'.repeat(30) });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify([result, pollRunnerLink(flow.flow)]).includes(secret));
});

test('cancelling during feed verification also prevents saving the connection', async () => {
  const flow = startRunnerLink(req, { runner: 'https://runner.example' });
  const state = new URL(flow.url).searchParams.get('state');
  let finishFeed;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/token')) return new Response(JSON.stringify({ key: `mcr_${'d'.repeat(32)}` }));
    return new Promise((resolve) => { finishFeed = resolve; markStarted(); });
  };
  const pending = finishRunnerLink({ state, code: 'a'.repeat(30) });
  await started;
  cancelRunnerLink(flow.flow);
  finishFeed(new Response(JSON.stringify({ tasks: [], usage: [] })));
  assert.equal((await pending).ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM integrations WHERE adapter = 'cloud-runner'").get().n, 0);
});

test('non-JSON runner errors retain their known recovery action', async () => {
  const flow = startRunnerLink(req, { runner: 'https://runner.example' });
  const state = new URL(flow.url).searchParams.get('state');
  globalThis.fetch = async () => new Response('<html>Not found</html>', { status: 404 });
  assert.match((await finishRunnerLink({ state, code: 'a'.repeat(30) })).message, /can’t connect by sign-in yet/);
  const { encrypt } = await import('../server/crypto.js');
  const { sendStats, cloudStatsView } = await import('../server/cloud-stats.js');
  const id = Number(db.prepare("INSERT INTO integrations(adapter,name,status,created_at) VALUES('cloud-runner','fixture','ok','2026-01-01')").run().lastInsertRowid);
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(connection, id), id);
  for (const [status, message, expected] of [
    [401, /refused the access key/, 'refused'],
    [404, /doesn’t show usage stats yet/, 'unsupported'],
    [429, /limiting requests/, 'limited'],
  ]) {
    globalThis.fetch = async () => new Response('<html>Error</html>', { status });
    await assert.rejects(sendStats({ force: true }), message);
    assert.equal(cloudStatsView().state, expected);
  }
});
