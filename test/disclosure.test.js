// What may leave this computer: the AIs you allow (for everything and per project), local-only mode, and staying with
// one company. Every path that sends something is tried against them. Runs in its own process.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-disclosure-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
process.env.FAKE_CLAUDE_LOG = path.join(tmp, 'claude-calls.log');
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

const { db, getRaw, getSettings, setRaw } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { claudeCode, codex } = await import('../server/adapters/local.js');
const { readFeed } = await import('../server/adapters/cloud-runner.js');
const { claudeClient, setClaudeClientForTests } = await import('../server/claude.js');
const { runCliEngine } = await import('../server/engines.js');
const { listEngines, chooseEngine } = await import('../server/engine-list.js');
const { startServer } = await import('../server/app.js');
const { nearestProject } = await import('../server/folders.js');
const { COMPANIES, ENGINE_IDS, LOCAL_ONLY, LOCAL_ONLY_STOPPED, companyOf, cutSignal, refusal, stoppedByYou } = await import('../server/sending.js');
const { demoDisclosure, disclosureView, projectEngines, saveDisclosure, saveProjectEngines, visibleTo } = await import('../server/disclosure.js');
const { cancelClaudeTask, followUpTask, retryClaudeTask, startClaudeTask } = await import('../server/runner.js');
const { setTeamTestHooks, startTeamTask, teamLineup } = await import('../server/team.js');
const { createAutomation, runAutomation, runDueAutomations } = await import('../server/automations.js');
const { createThread, dashboardSnapshot, sendMessage, threadView } = await import('../server/assistant.js');
const { ACTION_TOOLS } = await import('../server/assistant-tools.js');
const { restoredSettings } = await import('../server/settings-rules.js');
const { maybeRefreshSummary, refreshSummary } = await import('../server/summary.js');
const { syncIntegration } = await import('../server/sync.js');
const { runnerEndpoint, maybeCloudSync } = await import('../server/cloud-sync.js');
const { maybeSendStats } = await import('../server/cloud-stats.js');
const { startRunnerLink } = await import('../server/cloud-link.js');
const { resumeSession } = await import('../server/projects.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { buildState } = await import('../server/state.js');

const FAKE_CLI = { command: process.execPath, prefix: [FAKE], env: {}, path: FAKE };
claudeCode.resolve = () => FAKE_CLI;
let codexAsked = 0; // looked up only once a run is allowed
codex.resolve = () => (codexAsked += 1, null);

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};
const waitFor = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const done = (id) => waitFor(() => (['completed', 'failed'].includes(row(id).status) ? row(id) : null));
const claudeRuns = () => (fs.existsSync(process.env.FAKE_CLAUDE_LOG) ? fs.readFileSync(process.env.FAKE_CLAUDE_LOG, 'utf8').trim().split('\n').length : 0);

// The Claude API: counts requests; with `hang`, a request waits until it's aborted.
let apiAsked = 0;
let hang = false;
const reply = (text) => ({ model: 'claude-opus-5-5', usage: {}, stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const answer = (signal) => (hang ? new Promise((_, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('Request was aborted.'), { name: 'AbortError' })))) : Promise.resolve(reply('Done.')));
setClaudeClientForTests({
  messages: { stream: (_p, { signal }) => (apiAsked += 1, { on() { return this; }, finalMessage: () => answer(signal) }) },
  beta: { messages: { create: (_p, { signal }) => (apiAsked += 1, answer(signal)) } },
});
/** Everything that has been sent to any AI so far. */
const sent = () => claudeRuns() + apiAsked + codexAsked;
const nothingSent = async (fn) => {
  const before = sent();
  await fn();
  assert.equal(sent(), before, 'nothing was sent');
};

const now = new Date().toISOString();
const connect = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)").run(adapter, name, now).lastInsertRowid);
const claudeId = connect('claude-code', 'Claude Code');
connect('codex', 'Codex');

const site = path.join(tmp, 'work', 'site');
const api = path.join(site, 'packages', 'api');
const other = path.join(tmp, 'work', 'site-two');
for (const d of [path.join(api, 'src'), other]) fs.mkdirSync(d, { recursive: true });

const reset = () => {
  setRaw('disclosure', { seen_at: now });
  setTeamTestHooks(null);
  hang = false;
};
beforeEach(reset);

/** Sends one chat message; resolves to the events, or throws as the route would. */
const chat = async (text = 'Hello', opts = {}, thread = createThread().id) => {
  const events = [];
  await sendMessage(thread, text, (e) => events.push(e), opts);
  return Object.assign(events, { thread });
};
const only = (...ids) => saveDisclosure({ allowed: ids });

test('setup: a new install’s summary is written by rules until you’ve seen the notice', async () => {
  assert.equal((await call('PUT', '/api/disclosure', { local_only: true })).status, 401, 'only when signed in');
  setRaw('disclosure', null);
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  assert.deepEqual([disclosureView().seen, disclosureView().new_install], [false, true]);
  await nothingSent(async () => assert.equal((await refreshSummary()).source, 'rules'));
  const r = await call('PUT', '/api/disclosure', { seen: true });
  assert.deepEqual([r.json.seen, r.json.new_install], [true, false]);
  assert.equal((await refreshSummary()).source, 'ai');
});

test('defaults change nothing: every AI is allowed, and nothing asks or holds back', () => {
  setRaw('disclosure', null);
  const v = disclosureView();
  assert.deepEqual([v.allowed, v.projects, v.local_only, v.confirm_many, v.same_company], [ENGINE_IDS, [], false, false, false]);
  for (const id of ENGINE_IDS) assert.equal(refusal(id, site), null);
  assert.ok(demoDisclosure().seen, 'the demo never asks');
});

test('every AI has a company, in one place', () => {
  for (const e of listEngines()) assert.ok(COMPANIES[e.id]?.company, e.id);
  assert.equal(companyOf('gemini-cli'), companyOf('antigravity-cli'));
  assert.equal(companyOf('claude-api'), companyOf('claude-code'));
  assert.notEqual(companyOf('codex'), companyOf('copilot-cli'));
});

test('saving is checked, and a missing value never widens anything', async () => {
  const bad = async (url, body, re) => {
    const r = await call('PUT', url, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    if (re) assert.match(r.json.error, re);
  };
  await bad('/api/disclosure', { local_only: 'yes' });
  await bad('/api/disclosure', { allowed: ['chatgpt'] });
  await bad('/api/disclosure', { allowed: 'all' });
  await bad('/api/disclosure', { allowed: [] }, /at least one AI/);
  await bad('/api/disclosure/project', { folder: 'relative', engines: ['codex'] });
  await bad('/api/disclosure/project', { folder: path.join(tmp, 'nope'), engines: ['codex'] }, /doesn’t exist/);
  assert.equal((await call('PUT', '/api/disclosure/project', { folder: site, engines: ['codex'] })).status, 200);
  await bad('/api/disclosure/project', { folder: site });
  assert.deepEqual(disclosureView().projects, [{ folder: site, engines: ['codex'] }], 'still there');
  // The general settings route can't reach these.
  await call('PUT', '/api/settings', { disclosure: { projects: [] } });
  assert.equal(disclosureView().projects.length, 1);
  await call('PUT', '/api/disclosure/project', { folder: `${site}${path.sep}`, engines: null });
  assert.deepEqual(disclosureView().projects, []);
  assert.equal((await call('GET', '/api/state')).json.disclosure.local_only, false);
});

test('the nearest folder with its own list counts, and can only narrow the general one', () => {
  saveProjectEngines(site, ['codex', 'gemini-cli']);
  saveProjectEngines(api, ['claude-code', 'codex']);
  assert.match(refusal('claude-code', site), /This project doesn’t allow Claude Code\./);
  assert.equal(refusal('claude-code', path.join(api, 'src')), null, 'the nearer list');
  assert.match(refusal('gemini-cli', path.join(api, 'src')), /doesn’t allow Gemini CLI/);
  assert.equal(refusal('claude-code', other), null, 'a folder with a similar name isn’t inside');
  assert.deepEqual([projectEngines(site).own, projectEngines(path.join(api, 'src')).own, projectEngines(other)], [true, false, null]);
  only('claude-code', 'gemini-cli');
  assert.match(refusal('codex', api), /Codex isn’t on your list/, 'a project can’t add an AI');
  assert.match(refusal('codex'), /isn’t on your list/);
  assert.equal(refusal('claude-code', api), null);
  saveProjectEngines(other, []);
  for (const id of ENGINE_IDS) assert.ok(refusal(id, other), 'an empty list keeps every AI out');
});

test('Windows folders match in any letter case and with either slash', () => {
  const list = [{ folder: 'C:\\Work\\Site', engines: ['codex'] }, { folder: 'C:\\Work\\Site\\API', engines: ['claude-code'] }];
  const pick = (f) => nearestProject(f, list, true)?.engines[0] ?? null;
  assert.equal(pick('c:\\work\\SITE'), 'codex');
  assert.equal(pick('c:/work/site/src'), 'codex');
  assert.equal(pick('C:\\WORK\\site\\api\\Src'), 'claude-code');
  assert.equal(pick('C:/Work/Site/api/'), 'claude-code');
  assert.equal(pick('C:\\Work\\Site2'), null);
  assert.equal(pick('D:\\Work\\Site'), null);
});

test('a folder reached through a link follows the list of the real one', { skip: process.platform === 'win32' }, () => {
  const link = path.join(tmp, 'work', 'link');
  fs.symlinkSync(site, link);
  saveProjectEngines(site, ['codex']);
  assert.match(refusal('claude-code', link), /doesn’t allow Claude Code/);
  assert.match(refusal('claude-code', path.join(link, 'packages')), /doesn’t allow/);
});

test('the lowest point refuses by itself: an AI app and the Claude API, whoever calls', async () => {
  only('codex');
  await nothingSent(async () => {
    await assert.rejects(runCliEngine('claude-code', { system: 's', prompt: 'p' }), /Claude Code isn’t on your list/);
    assert.throws(() => claudeClient(), /Claude API isn’t on your list/);
  });
  reset();
  const client = claudeClient();
  only('codex'); // changed while a run of several requests is under way
  await nothingSent(async () => {
    assert.throws(() => client.messages.stream({}, {}), /isn’t on your list/);
    assert.throws(() => client.beta.messages.create({}), /isn’t on your list/);
  });
  reset();
  saveProjectEngines(site, ['codex']);
  await nothingSent(() => assert.rejects(runCliEngine('claude-code', { system: 's', prompt: 'p', folder: api, access: 'read' }), (e) => e.status === 403 && /This project doesn’t allow Claude Code/.test(e.message)));
});

test('chat, and asking another AI: only allowed ones answer, and a refused message isn’t saved', async () => {
  only('claude-api');
  const events = await chat();
  assert.equal(events.find((e) => e.type === 'route')?.engine, 'claude-api');
  const before = threadView(events.thread).items.length;
  await nothingSent(async () => {
    await assert.rejects(chat('Again', { engine: 'claude-code' }, events.thread), /Claude Code isn’t on your list/);
    const again = await call('POST', `/api/assistant/threads/${events.thread}/messages`, { again: true, engine: 'claude-code' });
    assert.ok(again.status >= 400);
    assert.match(again.json.error, /Claude Code isn’t on your list/);
  });
  assert.equal(threadView(events.thread).items.length, before);
  assert.deepEqual(listEngines().filter((e) => e.ready).map((e) => e.id), ['claude-api']);
  assert.ok(listEngines().find((e) => e.id === 'claude-code').held);
});

test('assistant tasks: the chosen AI, Automatic, retry and follow-up', async () => {
  const t = startClaudeTask({ name: 'Plain', instructions: 'Write a haiku', engine: 'claude-code' });
  assert.equal((await done(t.id)).status, 'completed');
  only('claude-api');
  await nothingSent(async () => {
    assert.throws(() => startClaudeTask({ name: 'X', instructions: 'y', engine: 'claude-code' }), /isn’t on your list/);
    assert.throws(() => retryClaudeTask(t.id, { engine: 'claude-code' }), /isn’t on your list/);
  });
  assert.equal(startClaudeTask({ name: 'Auto', instructions: 'Write a haiku' }).runner, 'claude-api', 'Automatic picks an allowed one');
  assert.equal(row(followUpTask(t.id, 'Make it shorter').task_id).runner, 'claude-api', 'a quick follow-up doesn’t stay with an AI you no longer allow');

  reset();
  saveProjectEngines(site, ['codex']);
  await nothingSent(async () => assert.throws(() => startClaudeTask({ name: 'In a folder', instructions: 'Tidy it', engine: 'claude-code', folder: api }), /This project doesn’t allow Claude Code/));
  assert.equal(startClaudeTask({ name: 'In a folder', instructions: 'Tidy it', folder: api }).runner, 'codex');
  saveProjectEngines(site, []);
  assert.throws(() => startClaudeTask({ name: 'In a folder', instructions: 'Tidy it', folder: api }), /This project doesn’t allow/);
});

test('a task that was waiting is checked again when it starts', async () => {
  hang = true;
  const busy = [1, 2].map((n) => startClaudeTask({ name: `Busy ${n}`, instructions: 'Wait', engine: 'claude-api' }));
  const waiting = startClaudeTask({ name: 'Waiting', instructions: 'Go', engine: 'claude-code' });
  assert.equal(row(waiting.id).status, 'queued');
  only('claude-api');
  await nothingSent(async () => {
    for (const b of busy) cancelClaudeTask(b.id);
    assert.match((await done(waiting.id)).error, /Claude Code isn’t on your list/);
  });
});

test('AI teams and Ask all pick from the allowed AIs, and every step is checked when it runs', async () => {
  only('claude-code', 'claude-api');
  assert.ok(Object.values(teamLineup({})).every((e) => e.id !== 'codex'));
  reset();
  saveProjectEngines(site, ['codex']);
  const l = teamLineup({ folder: true, dir: api });
  assert.deepEqual([...new Set(Object.values(l).map((e) => e.id))], ['codex']);
  assert.ok(Object.values(teamLineup({ folder: true, dir: other })).some((e) => e.id === 'claude-code'));
  saveProjectEngines(site, []);
  assert.throws(() => startTeamTask({ goal: 'Build', folder: api }), /This project doesn’t allow/);

  // The list changes after the team was put together: the step for the AI you no longer allow isn't sent.
  reset();
  const ran = [];
  const ready = (id) => ({ id, label: COMPANIES[id].label, ready: true, kind: 'cli' });
  setTeamTestHooks({ engines: [ready('claude-code'), ready('codex')], async runStage(engine) { ran.push(engine); return 'An answer'; } });
  only('claude-code');
  const all = startTeamTask({ goal: 'What is best?', mode: 'compare' });
  await done(all.id);
  assert.ok(ran.length && ran.every((e) => e === 'claude-code'), ran.join());
  assert.match(JSON.parse(row(all.id).detail).stages.find((s) => s.engine === 'codex').error, /Codex isn’t on your list/);
});

test('automations and the daily summary use only allowed AIs', async () => {
  only('claude-api');
  const a = createAutomation({ name: 'A', prompt: 'Report', mode: 'task', schedule: { every: 'manual' } });
  const r = runAutomation(a.id);
  assert.equal(row(r.task_id).runner, 'claude-api');
  await done(r.task_id);
  saveProjectEngines(site, []);
  const b = createAutomation({ name: 'B', prompt: 'Tidy', mode: 'task', folder: api, schedule: { every: 'manual' } });
  await nothingSent(async () => assert.throws(() => runAutomation(b.id), /This project doesn’t allow|None of the AIs you allow/));
  only('codex');
  const before = apiAsked + claudeRuns();
  await refreshSummary();
  assert.equal(apiAsked + claudeRuns(), before);
});

test('resuming a session follows the same rules', () => {
  const id = Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, kind, detail, created_at, updated_at) VALUES(?, ?, 'S', 'completed', 'session', ?, ?, ?)`)
    .run(claudeId, `session:${crypto.randomUUID()}`, JSON.stringify({ folder: site }), now, now).lastInsertRowid);
  saveProjectEngines(site, ['codex']);
  assert.throws(() => resumeSession(id), /This project doesn’t allow Claude Code/);
  saveDisclosure({ local_only: true });
  assert.throws(() => resumeSession(id), /Local-only mode is on/);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
});

test('an AI isn’t shown the work of a project that doesn’t allow it', async () => {
  saveProjectEngines(site, ['codex']);
  const secret = startClaudeTask({ name: 'Launch codename Heron', instructions: 'Tidy', folder: site, engine: 'codex' });
  await done(secret.id);
  assert.ok(!dashboardSnapshot('claude-code').includes('Heron'));
  assert.ok(dashboardSnapshot('codex').includes('Heron'));
  assert.ok(visibleTo('claude-code', buildState()).hidden.has(secret.id));
  assert.ok(buildState().tasks.some((t) => t.id === secret.id), 'you still see it');
});

test('hand-over: says when the company changes, and stays put when you chose that', async () => {
  // Codex isn't installed in this test, so its work moves on.
  only('codex', 'claude-code');
  const routed = { route_prefs: { writing: 'codex' } };
  const start = () => startClaudeTask({ name: 'Essay', instructions: 'Write a blog post about dogs' });
  const settings = getRaw('settings') ?? {};
  setRaw('settings', { ...settings, ...routed });
  try {
    const moved = start();
    assert.equal(moved.runner, 'codex', 'the preferred AI gets it first');
    const after1 = await done(moved.id);
    assert.equal(after1.runner, 'claude-code');
    assert.match(JSON.parse(after1.detail).handoff, /It now goes to Anthropic instead of OpenAI/);

    saveDisclosure({ same_company: true });
    const before = claudeRuns();
    const stayed = await done(start().id);
    assert.equal(stayed.status, 'failed');
    assert.equal(stayed.runner, 'codex');
    assert.match(stayed.error, /wasn’t handed to another company/);
    assert.equal(claudeRuns(), before);
  } finally {
    setRaw('settings', settings);
  }
});

test('a chat that started with one company stays with it when you chose that', async () => {
  only('claude-api');
  const { thread } = await chat();
  saveDisclosure({ allowed: ['codex'], same_company: true });
  await nothingSent(() => assert.rejects(chat('More', {}, thread), /has gone to Anthropic/));
  saveDisclosure({ allowed: ['claude-code', 'codex'] });
  const events = await chat('More', {}, thread);
  assert.equal(events.find((e) => e.type === 'route').engine, 'claude-code', 'the same company’s other AI may');
});

test('local-only mode: every path that sends refuses, and says why', async () => {
  const done1 = startClaudeTask({ name: 'Before', instructions: 'Write', engine: 'claude-code' });
  await done(done1.id);
  const a = createAutomation({ name: 'M', prompt: 'Report', mode: 'compare', schedule: { every: 'manual' } });
  saveDisclosure({ local_only: true });
  await nothingSent(async () => {
    await assert.rejects(chat(), /Local-only mode is on/);
    for (const engine of ['claude-code', 'codex', 'claude-api']) await assert.rejects(chat('x', { engine }), /Local-only mode is on/);
    for (const f of [
      () => startClaudeTask({ name: 'X', instructions: 'y' }),
      () => startClaudeTask({ name: 'X', instructions: 'y', engine: 'claude-api' }),
      () => startTeamTask({ goal: 'Build' }),
      () => startTeamTask({ goal: 'Ask', mode: 'compare' }),
      () => retryClaudeTask(done1.id),
      () => followUpTask(done1.id, 'More'),
      () => runAutomation(a.id),
      () => claudeClient(),
      () => chooseEngine('claude-code'),
    ]) assert.throws(f, /Local-only mode is on/, String(f));
    await assert.rejects(runCliEngine('claude-code', { system: 's', prompt: 'p' }), { message: LOCAL_ONLY });
    assert.equal((await refreshSummary()).source, 'rules');
    const http = await call('POST', '/api/claude-tasks', { name: 'X', instructions: 'y' });
    assert.match(http.json.error, /Local-only mode is on/);
  });
  assert.equal(buildState().engine, null);
});

test('local-only mode: nothing goes to the Cloud Runner, and its connection keeps its state', async () => {
  const id = connect('cloud-runner', 'Cloud Runner');
  db.prepare("UPDATE integrations SET secret_enc = 'x' WHERE id = ?").run(id);
  saveDisclosure({ local_only: true });
  let fetched = 0;
  await assert.rejects(readFeed('https://runner.example/api/feed x', { fetchImpl: async () => { fetched += 1; } }));
  assert.throws(() => runnerEndpoint('backups'), /Local-only mode is on/);
  assert.throws(() => startRunnerLink({ headers: {} }, { runner: 'https://runner.example' }), /Local-only mode is on/);
  assert.equal(maybeCloudSync(), null);
  assert.equal(maybeSendStats(), null);
  const r = await syncIntegration(id);
  assert.equal(r.skipped, true);
  assert.equal(db.prepare('SELECT status FROM integrations WHERE id = ?').get(id).status, 'ok');
  assert.equal(fetched, 0);
  db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
});

test('turning local-only mode on stops what’s under way at once, and it isn’t held against the AI', async () => {
  hang = true;
  const t = startClaudeTask({ name: 'Long one', instructions: 'Wait', engine: 'claude-api' });
  const talk = chat('Take your time', { engine: 'claude-api' });
  await new Promise((r) => setTimeout(r, 50)); // both requests are out by now
  saveDisclosure({ local_only: true });
  assert.equal((await done(t.id)).error, LOCAL_ONLY_STOPPED);
  const events = await talk;
  assert.match(events.find((e) => e.type === 'error')?.message ?? '', /local-only mode was turned on/i);
  saveDisclosure({ local_only: false });
  hang = false;
  assert.equal((await done(retryClaudeTask(t.id).task_id)).status, 'completed', 'and it can run again');
});

test('scheduled runs in local-only mode are skipped with a reason, not failed or switched off', () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const a = createAutomation({ name: 'Daily', prompt: 'Report', mode: 'task', may_bill: true, schedule: { every: 'hour', at: '00:30' } });
  const soon = new Date(Date.now() + 86_400_000);
  const once = createAutomation({ name: 'One time', prompt: 'Report', mode: 'task', schedule: { every: 'once', date: `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`, at: '09:00' } });
  const get = (id) => db.prepare('SELECT * FROM automations WHERE id = ?').get(id);
  saveDisclosure({ local_only: true });
  const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const alerts = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Automation skipped: Daily'").get().n;
  for (let i = 0; i < 4; i++) {
    db.prepare('UPDATE automations SET next_run_at = ? WHERE id IN (?, ?)').run(past, a.id, i ? a.id : once.id);
    runDueAutomations();
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, tasks, 'no failed task was made');
  assert.equal(get(a.id).enabled, 1, 'still on after more skips than failures allowed');
  assert.ok(get(a.id).next_run_at > now);
  assert.match(get(a.id).last_error, /Skipped the run due .* because local-only mode was on/);
  assert.equal(alerts(), 1, 'one alert, not one for every hour');
  assert.equal(get(once.id).enabled, 0);
  assert.match(get(once.id).last_error, /Give it a new time/);
  db.prepare('DELETE FROM automations').run();
});

test('a backup can only make this computer stricter', () => {
  const saved = makeBackup();
  assert.equal(saved.disclosure.local_only, false);
  const restore = (disclosure) => restoreBackup({ ...makeBackup(), disclosure });

  // One that allows everything and has it all off changes nothing here.
  saveDisclosure({ local_only: true, confirm_many: true, same_company: true, allowed: ['claude-code', 'codex'] });
  saveProjectEngines(site, ['codex']);
  restore({ allowed: null, projects: [], local_only: false, confirm_many: false, same_company: false });
  let v = disclosureView();
  assert.deepEqual([v.local_only, v.confirm_many, v.same_company], [true, true, true]);
  assert.deepEqual(v.allowed, ['claude-code', 'codex']);
  assert.deepEqual(v.projects, [{ folder: site, engines: ['codex'] }]);

  // A wider list for the same project, or a nearer one inside it, doesn't let an AI in.
  restore({ allowed: ENGINE_IDS, projects: [{ folder: site, engines: ENGINE_IDS }, { folder: api, engines: ['claude-code', 'codex'] }], local_only: false });
  assert.match(refusalWithout(() => refusal('claude-code', site)), /doesn’t allow/);
  assert.match(refusalWithout(() => refusal('claude-code', api)), /doesn’t allow/);

  // A stricter one is taken: fewer AIs, a new project's list, and local-only mode on.
  reset();
  restore({ allowed: ['codex'], projects: [{ folder: other, engines: ['codex'] }, { folder: '\\\\server\\share', engines: ['codex'] }, { folder: path.join(tmp, 'gone'), engines: [] }], local_only: true });
  v = disclosureView();
  assert.deepEqual([v.allowed, v.local_only, v.projects], [['codex'], true, [{ folder: other, engines: ['codex'] }]]);

  // Junk, no AI in common, and a backup from before these settings change nothing.
  for (const junk of [undefined, null, 'x', [], { allowed: 'all', projects: 'x', local_only: 'false' }, { allowed: ['claude-code'], projects: [null, { folder: 5, engines: [] }, { folder: other }] }]) {
    restore(junk);
    assert.deepEqual(disclosureView(), v, JSON.stringify(junk));
  }
  // Nor does the settings part of a file reach them.
  const b = makeBackup();
  restoreBackup({ ...b, disclosure: undefined, settings: { ...b.settings, disclosure: { local_only: false }, local_only: false } });
  assert.deepEqual(disclosureView(), v);
});

/** A refusal as it would be with local-only mode off, which otherwise answers first. */
function refusalWithout(fn) {
  const raw = getRaw('disclosure');
  setRaw('disclosure', { ...raw, local_only: false });
  try {
    return fn() ?? '';
  } finally {
    setRaw('disclosure', raw);
  }
}

test('the summary waits for the notice on an existing install too, while your automations keep running', async () => {
  setRaw('disclosure', null); // from before the notice existed
  assert.deepEqual([disclosureView().seen, disclosureView().new_install], [false, false]);
  await nothingSent(async () => {
    const s = await refreshSummary();
    assert.deepEqual([s.source, s.error], ['rules', undefined]);
    await maybeRefreshSummary();
  });
  const a = createAutomation({ name: 'Mine', prompt: 'Report', mode: 'task', may_bill: true, schedule: { every: 'hour', at: '00:30' } });
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), a.id);
  runDueAutomations();
  const task = db.prepare('SELECT last_task_id AS id FROM automations WHERE id = ?').get(a.id).id;
  assert.ok(task, 'it ran without waiting for the notice');
  await done(task);
  db.prepare('DELETE FROM automations').run();
  // OK on the notice starts it, unless you turned it off there.
  const settings = getRaw('settings') ?? {};
  try {
    setRaw('settings', { ...settings, summary_mode: 'rules' });
    await nothingSent(async () => {
      await call('PUT', '/api/disclosure', { seen: true });
      assert.equal((await refreshSummary()).source, 'rules');
    });
    // A backup can turn the AI summary off, not on.
    assert.equal(restoredSettings(getSettings(), { summary_mode: 'ai' }).summary_mode, 'rules');
    assert.equal(restoredSettings({ ...getSettings(), summary_mode: 'ai' }, { summary_mode: 'rules' }).summary_mode, 'rules');
  } finally {
    setRaw('settings', settings);
  }
  assert.equal((await refreshSummary()).source, 'ai');
});

test('a damaged saved value never lets more out, and the app still opens', () => {
  setRaw('disclosure', { seen_at: now, allowed: 'all' });
  for (const id of ENGINE_IDS) assert.ok(refusal(id), id);
  setRaw('disclosure', { seen_at: now, allowed: ['codex', 'made-up', 7], projects: [null, { folder: 5 }, { engines: ['codex'] }, { folder: site, engines: 'codex' }, { folder: other, engines: ['codex', 'x'] }], local_only: 0 });
  assert.equal(refusal('codex'), null);
  assert.ok(refusal('claude-code'));
  assert.ok(refusal('codex', site), 'a project list that can’t be read allows nobody');
  assert.equal(refusal('codex', other), null);
  assert.ok(buildState().generated_at);
  setRaw('disclosure', { local_only: 'true' });
  assert.equal(refusal('codex'), LOCAL_ONLY);
  setRaw('disclosure', 'junk');
  assert.equal(refusal('codex'), null);
});

/** The restores above left the tools to be connected again. */
const reconnect = () => db.prepare("UPDATE integrations SET status = 'ok', enabled = 1, last_error = NULL WHERE adapter IN ('claude-code', 'codex')").run();

test('"Stay with the same company" also holds for a retry, a follow-up and a task the chat starts', async () => {
  const start = ACTION_TOOLS.find((t) => t.name === 'start_claude_task');
  reconnect();
  only('claude-api');
  const t = startClaudeTask({ name: 'Mine', instructions: 'Write a haiku' });
  await done(t.id);
  saveDisclosure({ allowed: ['codex'], same_company: true });
  await nothingSent(async () => {
    for (const f of [() => retryClaudeTask(t.id), () => followUpTask(t.id, 'Now write tests for it'), () => start.run({ name: 'X', instructions: 'y' }, 'claude-api')]) {
      assert.throws(f, /has gone to Anthropic/);
    }
  });
  saveDisclosure({ allowed: ['claude-code', 'codex'] });
  assert.equal(row(followUpTask(t.id, 'Debug this crash').task_id).runner, 'claude-code', 'the same company’s other AI may');
  assert.equal(retryClaudeTask(t.id, { engine: 'codex' }).runner, 'codex', 'you can still choose another');
  assert.equal(startClaudeTask({ name: 'New', instructions: 'Debug this crash', engine: 'codex' }).runner, 'codex');
});

test('an AI in the chat can’t start several AIs for you when you chose to be asked', () => {
  reconnect();
  const tool = (n) => ACTION_TOOLS.find((t) => t.name === n);
  const before = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const { lastInsertRowid } = db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, created_at, updated_at) VALUES(?, 'team-x', 'T', 'failed', 'team', 'team', '{}', ?, ?)").run(db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-assistant'").get().id, now, now);
  saveDisclosure({ confirm_many: true });
  for (const mode of ['team', 'compare']) assert.throws(() => tool('start_team_task').run({ goal: 'Build', mode }), /chose to be asked/);
  assert.throws(() => tool('retry_claude_task').run({ task_id: Number(lastInsertRowid) }), /chose to be asked/);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(lastInsertRowid);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
});

test('Ask all and AI teams stopped by local-only mode say so, aren’t handed on, and don’t count against an automation', async () => {
  const ready = (id) => ({ id, label: COMPANIES[id].label, ready: true, kind: 'cli' });
  const ran = [];
  setTeamTestHooks({ engines: [ready('claude-code'), ready('codex')], runStage: (engine) => (ran.push(engine), new Promise((_, no) => { cutSignal().addEventListener('abort', () => no(new Error(LOCAL_ONLY_STOPPED))); })) });
  const alerts = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE '%Pick one%'").get().n;
  for (const mode of ['compare', 'team']) {
    ran.length = 0;
    const t = startTeamTask({ goal: 'Pick one', mode });
    await waitFor(() => ran.length === (mode === 'team' ? 1 : 2));
    saveDisclosure({ local_only: true });
    saveDisclosure({ local_only: false }); // on and straight off again: what was stopped still isn't sent elsewhere
    const end = await done(t.id);
    assert.equal(end.status, 'failed');
    assert.ok(stoppedByYou(end.error), end.error);
    assert.equal(ran.length, mode === 'team' ? 1 : 2);
  }
  assert.equal(alerts(), 0, 'you did it, so there’s no alert');
});

test('Ask all: local-only mode is the reason even when one AI had already failed', async () => {
  const ready = (id) => ({ id, label: COMPANIES[id].label, ready: true, kind: 'cli' });
  setTeamTestHooks({ engines: [ready('claude-code'), ready('codex')], runStage: (engine) => (engine === 'codex' ? Promise.reject(new Error('It broke.'))
    : new Promise((_, no) => { cutSignal().addEventListener('abort', () => no(new Error(LOCAL_ONLY_STOPPED))); })) });
  const t = startTeamTask({ goal: 'Mixed', mode: 'compare' });
  await waitFor(() => JSON.parse(row(t.id).detail).stages.some((s) => s.status === 'failed'));
  saveDisclosure({ local_only: true });
  const end = await done(t.id);
  assert.deepEqual([end.error, end.outcome], [LOCAL_ONLY_STOPPED, 'cancelled']);
});

test('a task stopped by local-only mode says so in its panel, not that you cancelled it', async () => {
  const { endNote } = await import('../public/features/tasks.js');
  const esc = (s) => String(s).replace(/</g, '&lt;');
  const t = { status: 'failed', outcome: 'cancelled', started_at: now };
  assert.match(endNote({ ...t, error: LOCAL_ONLY_STOPPED }, { esc }), /because local-only mode was turned on/);
  assert.match(endNote({ ...t, error: '<b>Local-only mode is on' }, { esc }), /&lt;b>Local-only/);
  assert.match(endNote({ ...t, error: 'Cancelled from RunFex.' }, { esc }), /You cancelled this task\./);
});

test('the previews of a request and of an automation follow the same settings as the run', async () => {
  const { previewRoute } = await import('../server/route-preview.js');
  const { previewAutomation } = await import('../server/automation-preview.js');
  const auto = (over = {}) => previewAutomation({ name: 'A', prompt: 'Build a page', mode: 'task', schedule: { every: 'manual' }, ...over });
  const why = (p) => p.problems.find((x) => x.field === 'ai')?.message;
  reconnect();
  saveProjectEngines(site, ['codex']);
  for (const mode of ['task', 'team']) assert.deepEqual([...new Set(auto({ mode, folder: site }).engines.map((e) => e.id))], ['codex'], mode);
  assert.equal(previewRoute('Build a page', { folder: site }).engine.id, 'codex');
  saveProjectEngines(site, []);
  for (const mode of ['task', 'team']) assert.match(why(auto({ mode, folder: site })), /This project doesn’t allow/, mode);
  assert.match(previewRoute('Build a page', { folder: site }).problem, /This project doesn’t allow/);
  saveDisclosure({ local_only: true });
  for (const mode of ['task', 'team', 'compare']) assert.equal(why(auto({ mode })), LOCAL_ONLY, mode);
  assert.equal(previewRoute('Build a page').problem, LOCAL_ONLY);
});

test('diagnostics: an AI your settings hold back isn’t called available, and its key isn’t called refused', async () => {
  const { diagnostics, runDiagnostics } = await import('../server/diagnostics.js');
  reconnect();
  only('codex');
  const p = (key) => diagnostics().providers.find((x) => x.key === key);
  assert.deepEqual([p('codex').usable, p('claude-code').usable, p('claude-code').label], [true, false, 'Not allowed']);
  assert.match(p('claude-code').detail, /isn’t on your list/);
  await assert.rejects(runDiagnostics('claude-api'), (e) => e.status === 403 && /Claude API isn’t on your list/.test(e.message));
  saveDisclosure({ local_only: true });
  await assert.rejects(runDiagnostics('claude-api'), { message: LOCAL_ONLY });
  assert.equal(p('claude-api').state, 'unknown', 'not “Key not accepted”');
});

test('the question before several AIs names the team for the way of working you chose', async (t) => {
  const had = globalThis.document;
  globalThis.document = { addEventListener() {} };
  t.after(() => { globalThis.document = had; });
  const { createDisclosure } = await import('../public/features/disclosure.js');
  const asked = [];
  const S = { data: { disclosure: { seen: true, confirm_many: true, companies: {} }, engines: [], automations: [{ id: 3, mode: 'team', folder: '/p', prompt: 'x', isolation: 'review' }], tasks: [{ id: 4, kind: 'team', folder: '/p', description: 'x', isolation: null }] } };
  const page = createDisclosure({ S, esc: String, ICON: {}, api: async (url) => (asked.push(new URL(url, 'http://x').searchParams.get('isolation')), { lineup: { builder: { id: 'codex' } } }) });
  await page.before('/api/team-tasks', { goal: 'x', folder: '/p', isolation: 'review' });
  await page.before('/api/team-tasks', { goal: 'x', folder: '/p', isolation: null });
  await page.before('/api/team-tasks', { goal: 'x', folder: '/p' });
  await page.before('/api/automations/3/run', {});
  await page.before('/api/tasks/4/retry', {});
  assert.deepEqual(asked, ['review', '', null, 'review', ''], '"" is directly in the folder; left out is the project’s usual way');
});
