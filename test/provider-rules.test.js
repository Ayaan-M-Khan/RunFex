// What each AI's sign-in is used for, and that nothing billed per use runs without your yes (server/provider-rules.js).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-rules-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.FAKE_CLAUDE_LOG = path.join(tmp, 'runs.log');

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const { db, getRaw, setRaw } = await import('../server/db.js');
const rules = await import('../server/provider-rules.js');
const { claudeCode, codex } = await import('../server/adapters/local.js');
const { CLAUDE_KEY_AAD, setClaudeClientForTests } = await import('../server/claude.js');
const { encrypt } = await import('../server/crypto.js');
const { startServer } = await import('../server/app.js');
const { listEngines } = await import('../server/engine-list.js');
const { rankEngines } = await import('../server/router.js');
const { runCliEngine } = await import('../server/engines.js');
const { retryClaudeTask, startClaudeTask } = await import('../server/runner.js');
const { startTeamTask, teamLineup } = await import('../server/team.js');
const { automationTimeline } = await import('../server/automation-timeline.js');
const { createAutomation, listAutomations, runAutomation, updateAutomation } = await import('../server/automations.js');
const { previewAutomation } = await import('../server/automation-preview.js');
const { getSummary, refreshSummary } = await import('../server/summary.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { createThread, sendMessage, threadView } = await import('../server/assistant.js');
const { saveDisclosure } = await import('../server/disclosure.js');
const page = await import('../public/features/billing.js');

for (const a of [claudeCode, codex]) a.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1' }, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, body: text.startsWith('{') ? JSON.parse(text.split('\n')[0]) : null };
};
saveDisclosure({ seen: true });

const PLAN = { 'claude-code': 'claude.ai', codex: 'ChatGPT' };
/** Connects AIs, each with how it says it's signed in. */
function connect(ais) {
  db.exec('DELETE FROM integrations');
  for (const [id, method] of Object.entries(ais)) {
    db.prepare("INSERT INTO integrations(adapter, name, status, meta, created_at) VALUES(?, ?, 'ok', ?, ?)").run(id, id, JSON.stringify({ account: { method } }), new Date().toISOString());
  }
}
/** The Claude API, answered by a stand-in that counts its requests. */
const paid = { requests: 0 };
function claudeKey(on = true) {
  setRaw('summary_key_enc', on ? encrypt('sk-ant-test', CLAUDE_KEY_AAD) : null);
  const answer = async () => {
    paid.requests += 1;
    return { model: 'x', stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'Paid answer.' }] };
  };
  setClaudeClientForTests(on ? { messages: { stream: () => ({ on() { return this; }, finalMessage: answer }) }, beta: { messages: { create: answer } } } : null);
}
const waitFor = async (fn, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => { setTimeout(r, 15); });
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const finished = (id) => waitFor(() => ['completed', 'failed'].includes(row(id).status) && row(id));
const daily = { name: 'Report', prompt: 'Write a report', mode: 'task', schedule: { every: 'day', at: '09:00' } };
const billing = (engines, team = false) => (e) => e instanceof rules.BillingError && e.status === 409 && e.billing.team === team
  && assert.deepEqual(e.billing.engines.map((x) => x.id), engines) === undefined;

beforeEach(() => {
  db.exec('DELETE FROM automations');
  setRaw('billing_ok', { engines: {}, summary: false });
  setRaw('settings', {});
  paid.requests = 0;
  claudeKey(false);
  connect(PLAN);
});
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('sign-ins: what a plan covers, what an API key covers, and an unknown one counts as a plan', () => {
  const no = (id, use, method) => Boolean(rules.signInRefusal(id, [use], method));
  for (const id of ['claude-code', 'codex', 'gemini-cli', 'cursor-cli']) {
    for (const use of ['scheduled', 'team']) assert.equal(no(id, use, 'a plan'), true, `${id} ${use}`);
    assert.equal(rules.signInRefusal(id, [], 'a plan'), null, `${id}: work you start yourself is never held back`);
  }
  assert.deepEqual([no('antigravity-cli', 'scheduled', null), no('antigravity-cli', 'team', null)], [true, false]);
  assert.deepEqual([no('copilot-cli', 'scheduled', null), no('copilot-cli', 'team', null)], [false, false]);
  assert.deepEqual([no('codex', 'scheduled', 'access token'), no('codex', 'team', 'access token')], [false, true]);
  assert.equal(no('claude-code', 'scheduled', 'oauth_token'), true, 'a plan’s token isn’t an API key');
  assert.equal(no('claude-code', 'scheduled', null), true);
  for (const m of rules.PER_USE) assert.equal(no('claude-code', 'scheduled', m), false, m);
  assert.match(rules.signInRefusal('claude-code', ['scheduled'], 'claude.ai'), /Anthropic’s terms don’t clearly allow that for work that runs by itself.*API key/);
});

test('the page and the server agree on which sign-ins are billed per use', () => {
  for (const method of [...rules.PER_USE, 'claude.ai', 'ChatGPT', 'access token']) {
    assert.equal(page.billing({ kind: 'local', account: { method } }), rules.PER_USE.has(method) ? 'use' : 'plan', method);
  }
});

test('an AI team and Ask all refuse plan sign-ins with the reason; one AI you ask yourself still works', async () => {
  assert.equal(teamLineup(), null);
  for (const mode of ['team', 'compare']) assert.throws(() => startTeamTask({ goal: 'Plan a trip', mode }), (e) => e instanceof rules.SignInError && /Claude plan.*ChatGPT plan/s.test(e.message));
  const t = startClaudeTask({ name: 'Mine', instructions: 'Write a haiku', engine: 'claude-code' });
  assert.equal((await finished(t.id)).status, 'completed');
  const state = (await api('GET', '/api/state')).body;
  assert.equal(state.team.lineup, null);
  assert.match(state.team.why, /AI teams and Ask all/);
  assert.match(state.engines.find((e) => e.id === 'codex').not_for.scheduled, /ChatGPT plan/);
  assert.equal(state.engines.find((e) => e.id === 'codex').ready, true);
});

test('a schedule doesn’t run on a plan: it’s skipped, stays on, says so once, and Run now works', async () => {
  const a = createAutomation(daily);
  const alerts = () => db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE title LIKE ?').get('Automation didn’t run: Report%').n;
  for (let i = 0; i < 4; i++) assert.deepEqual(runAutomation(a.id, { scheduled: true, now: new Date(Date.now() + i * 60_000) }), { ok: false, skipped: true });
  const held = listAutomations()[0];
  assert.deepEqual([held.enabled, Boolean(held.next_run_at)], [true, true]);
  assert.match(held.last_error, /signed in with a Claude plan.*It stays on/s);
  assert.equal(alerts(), 1, 'one alert, not one per run');
  assert.deepEqual(automationTimeline(a.id).entries.map((e) => e.kind), ['paused', 'paused', 'paused', 'paused']);
  assert.match(previewAutomation(daily).problems[0].message, /Claude plan/);
  assert.equal((await finished(runAutomation(a.id).task_id)).status, 'completed');
});

test('a schedule uses an AI billed per use only when the automation allows it', async () => {
  claudeKey();
  const a = createAutomation(daily);
  assert.equal(a.may_bill, false);
  assert.equal(runAutomation(a.id, { scheduled: true }).skipped, true);
  assert.match(listAutomations()[0].last_error, /Claude API is billed per use\. Edit this automation/);
  assert.equal(updateAutomation(a.id, { may_bill: true }).may_bill, true);
  const t = await finished(runAutomation(a.id, { scheduled: true }).task_id);
  assert.deepEqual([t.runner, t.status, paid.requests], ['claude-api', 'completed', 1]);
  assert.deepEqual([JSON.parse(t.detail).uses, JSON.parse(t.detail).billed], [['scheduled'], ['claude-api']]);
});

test('an AI billed per use is asked about: once each time, or not again; teams ask every time', async () => {
  connect({});
  claudeKey();
  assert.throws(() => startClaudeTask({ name: 'X', instructions: 'y' }), billing(['claude-api']));
  assert.throws(() => startClaudeTask({ name: 'X', instructions: 'y', by: 'ai', billingAgreed: true }), /Only the person/, 'an AI can’t say yes for you');
  const refused = await api('POST', '/api/claude-tasks', { name: 'X', instructions: 'y' });
  assert.deepEqual([refused.status, refused.body.billing.engines[0].id], [409, 'claude-api']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE name = 'X'").get().n, 0, 'nothing is left behind');
  const yes = await api('POST', '/api/claude-tasks', { name: 'X', instructions: 'y', billing_ok: true });
  assert.equal(yes.status, 201);
  await finished(yes.body.id);
  assert.throws(() => retryClaudeTask(yes.body.id), billing(['claude-api']), 'that yes was for one run');
  assert.deepEqual((await api('PUT', '/api/billing', { engine: 'claude-api', ok: true })).body.engines, ['claude-api']);
  await finished(startClaudeTask({ name: 'Z', instructions: 'y' }).id);
  assert.throws(() => startTeamTask({ goal: 'A page' }), billing(['claude-api'], true));
  await finished(startTeamTask({ goal: 'A page', billingAgreed: true }).id);
  assert.equal((await api('PUT', '/api/billing', { engine: 'nope', ok: true })).status, 400);
});

test('chat: the question comes before anything is sent or saved', async () => {
  connect({});
  claudeKey();
  const thread = createThread().id;
  const r = await api('POST', `/api/assistant/threads/${thread}/messages`, { text: 'Hello' });
  const events = r.text.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(events.at(-1).type, 'billing');
  assert.deepEqual([paid.requests, threadView(thread).items.length], [0, 0]);
  await sendMessage(thread, 'Hello', () => {}, { billingAgreed: true });
  assert.deepEqual([paid.requests, threadView(thread).items.length], [1, 2]);
});

test('work never moves by itself from a plan to an AI billed per use', async () => {
  claudeKey();
  const works = claudeCode.resolve;
  claudeCode.resolve = () => null; // it can't take the work at all, so another AI may
  connect({ 'claude-code': 'claude.ai' });
  try {
    setRaw('settings', { ...getRaw('settings'), route_prefs: { writing: 'claude-code' } });
    const t = await finished(startClaudeTask({ name: 'W', instructions: 'Write a haiku' }).id);
    assert.deepEqual([t.status, t.runner, paid.requests], ['failed', 'claude-code', 0]);
    assert.match(t.error, /wasn’t handed to an AI that’s billed per use/);
    const events = [];
    await sendMessage(createThread().id, 'Write a haiku', (e) => events.push(e), {});
    assert.match(events.find((e) => e.type === 'error').message, /billed per use/);
    assert.equal(paid.requests, 0);
  } finally {
    claudeCode.resolve = works;
  }
});

test('Automatic prefers your plans to an AI billed per use, whatever the app', () => {
  const score = () => rankEngines('Build a web page').ranking.find((r) => r.engine.id === 'claude-code');
  const plan = score().score;
  connect({ 'claude-code': 'api_key', codex: 'ChatGPT' });
  assert.ok(score().score < plan);
  assert.match(score().notes.join(' '), /billed per use/);
  assert.equal(listEngines().find((e) => e.id === 'claude-code').per_use, true);
});

test('right before a run, the sign-in is checked again', async () => {
  const run = (o) => runCliEngine('claude-code', { system: 's', prompt: 'p', ...o });
  await assert.rejects(run({ uses: ['scheduled'], billed: ['claude-code'] }), /Claude plan/, 'the key was removed since');
  connect({ 'claude-code': 'api_key' });
  await assert.rejects(run({ billed: [] }), /is now billed per use, which it wasn’t when this was started/);
  assert.equal((await run({ billed: ['claude-code'] })).text, 'ok');
});

test('the daily summary: by itself only with a sign-in that covers it, and paid only if you allowed that', async () => {
  claudeKey();
  assert.equal((await refreshSummary()).source, 'rules');
  assert.equal(paid.requests, 0);
  const ask = await api('POST', '/api/summary/refresh');
  assert.equal(ask.status, 200, 'a plan can write one you ask for');
  assert.equal(getSummary().source, 'ai', JSON.stringify(getSummary()));
  rules.saveBilling({ summary: true });
  const own = await refreshSummary();
  assert.equal(own.source, 'ai', own.error);
  assert.equal(paid.requests, 1);
});

test('a backup never says yes for you', () => {
  rules.saveBilling({ engine: 'claude-api', ok: true });
  createAutomation({ ...daily, may_bill: true });
  const b = JSON.parse(JSON.stringify(makeBackup('9.9.9')));
  assert.equal(JSON.stringify(b).includes('billing_ok'), false);
  b.automations[0].billed_ok = 1;
  b.settings = { ...b.settings, billing_ok: { engines: { codex: 'x' }, summary: true } };
  setRaw('billing_ok', { engines: {}, summary: false });
  restoreBackup(b);
  assert.deepEqual(rules.billingView(), { engines: [], summary: false });
  assert.equal(listAutomations()[0].may_bill, false);
});

test('the first start keeps what you had already chosen, and nothing more', () => {
  const add = (name, runner) => {
    const a = createAutomation({ ...daily, name });
    if (!runner) return a.id;
    const { lastInsertRowid } = db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, runner, created_at, updated_at) SELECT id, hex(randomblob(8)), 'Old', 'completed', ?, ?, ? FROM integrations LIMIT 1").run(runner, new Date().toISOString(), new Date().toISOString());
    db.prepare('UPDATE automations SET last_task_id = ? WHERE id = ?').run(lastInsertRowid, a.id);
    return a.id;
  };
  const ok = (id) => listAutomations().find((a) => a.id === id).may_bill;
  const [ranPaid, ranPlan, never] = [add('A', 'claude-api'), add('B', 'claude-code'), add('C')];
  db.prepare("DELETE FROM settings WHERE key = 'billing_ok'").run();
  rules.adoptBilling();
  assert.deepEqual([ok(ranPaid), ok(ranPlan), ok(never)], [true, false, false]);
  assert.deepEqual(rules.billingView(), { engines: [], summary: false }, 'on Automatic, you’re asked');
  db.prepare("DELETE FROM settings WHERE key = 'billing_ok'").run();
  setRaw('settings', { assistant_engine: 'claude-api' });
  rules.adoptBilling();
  assert.deepEqual(rules.billingView(), { engines: ['claude-api'], summary: true }, 'you’d picked it for everything');
  assert.equal(ok(never), true);
});
