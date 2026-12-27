// A project's list of allowed AIs also holds for what an AI can find out from inside RunFex: older tasks, work done in a
// separate copy, alerts, and the tasks it could stop or run again. And a copy never leads out of itself.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^GIT_/.test(k)) delete process.env[k];
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-view-')));
const DATA = path.join(tmp, 'data');
Object.assign(process.env, {
  ACC_DATA_DIR: DATA, ACC_DB_PATH: ':memory:', ACC_MASTER_KEY: crypto.randomBytes(32).toString('hex'),
  CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), CODEX_HOME: path.join(tmp, 'codex'), HOME: tmp, USERPROFILE: tmp, FAKE_WORKER_LOG: path.join(tmp, 'runs.log'),
});
fs.writeFileSync(path.join(tmp, '.gitconfig'), '[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n');

const FAKE = fileURLToPath(new URL('./fixtures/fake-worker.mjs', import.meta.url));
const { db, notify, setRaw } = await import('../server/db.js');
const { claudeCode, codex } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { startClaudeTask } = await import('../server/runner.js');
const { ACTION_TOOLS, READ_TOOLS, runTool, toolsForConversation } = await import('../server/assistant-tools.js');
const { hiddenFolders, mayRead, saveDisclosure, saveProjectEngines, visibleTo } = await import('../server/disclosure.js');
const { refusal } = await import('../server/sending.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { git } = await import('../server/local/git.js');
const W = await import('../server/workspaces.js');
const R = await import('../server/workspace-review.js');

claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
codex.resolve = () => null;
const srv = await startServer({ port: 0 });
const now = new Date().toISOString();
const connect = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'pending', ?)").run(adapter, name, now).lastInsertRowid);
const claudeId = connect('claude-code', 'Claude Code');
await syncIntegration(claudeId);
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => setRaw('disclosure', { seen_at: now }));

let n = 0;
const folder = (files) => {
  const d = path.join(tmp, `f${++n}`);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), text);
  }
  return d;
};
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const repo = (files) => {
  const d = folder(files);
  sh(d, 'init', '-q');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-qm', 'first');
  return d;
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const run = async (dir, ops) => {
  const t = startClaudeTask({ name: 'Edit things', instructions: `Change the files in the project.\nOPS:${JSON.stringify(ops)}`, folder: dir, isolation: 'review', engine: 'claude-code' });
  for (const end = Date.now() + 20_000; !['completed', 'failed'].includes(row(t.id).status);) {
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(row(t.id).status, 'completed', row(t.id).error);
  return { id: t.id, ws: JSON.parse(row(t.id).detail).workspace };
};
const addTask = (name, dir, { at = now, kind = null, runner = null, status = 'completed' } = {}) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, description, result, status, kind, runner, detail, created_at, updated_at, started_at, finished_at)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(claudeId, crypto.randomUUID(), name, `${name} asked`, `${name} result`, status, kind, runner, JSON.stringify({ folder: dir }), at, at, at, at).lastInsertRowid);
const ask = async (name, input, engine, tools = [...READ_TOOLS, ...ACTION_TOOLS]) => {
  const r = await runTool(tools, { id: 'x', name, input }, { engine });
  return { ok: r.ok, text: r.result.content };
};

test('older tasks: an AI the project doesn’t allow can’t list, open, stop or run them again, or learn that they exist', async () => {
  const dir = folder({ 'a.txt': 'a\n' });
  const open = folder({ 'a.txt': 'a\n' });
  saveProjectEngines(dir, ['codex']);
  const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const secret = addTask('Codename Heron', path.join(dir, 'gone'), { at: old, runner: 'codex' });
  const plain = addTask('Tidy the notes', open, { at: old });
  for (let i = 0; i < 620; i++) addTask(`Recent ${i}`, open);
  assert.ok(!buildState().tasks.some((t) => t.id === secret), 'too old for the dashboard');

  db.prepare("UPDATE tasks SET status = 'failed' WHERE id IN (?, ?)").run(secret, plain);
  const list = async (engine) => JSON.parse((await ask('list_tasks', { status: 'failed', limit: 100 }, engine)).text);
  const [mine, theirs] = [await list('codex'), await list('claude-code')];
  assert.ok(mine.tasks.some((t) => t.id === secret));
  assert.ok(!theirs.tasks.some((t) => t.id === secret) && theirs.tasks.some((t) => t.id === plain));
  assert.equal(theirs.total, mine.total - 1, 'the count doesn’t give it away');

  assert.match((await ask('get_task', { task_id: secret }, 'codex')).text, /Heron result/);
  const missing = (id) => `There is no task with id ${id}.`;
  const chat = toolsForConversation([...READ_TOOLS, ...ACTION_TOOLS], ['hello']);
  for (const tools of [undefined, chat]) {
    for (const name of ['get_task', 'cancel_claude_task', 'retry_claude_task']) {
      assert.deepEqual(await ask(name, { task_id: secret }, 'claude-code', tools), { ok: false, text: missing(secret) }, name);
      if (name === 'get_task') assert.equal((await ask(name, { task_id: 999_999 }, 'claude-code', tools)).text, missing(999_999), 'the same answer as for one that isn’t there');
    }
  }
  assert.equal(row(secret).status, 'failed');
  assert.ok(!(await ask('get_overview', {}, 'claude-code')).text.includes('Heron'));
});

test('a separate copy follows the list of the folder it was made from, also for a part of a repository', async () => {
  const top = repo({ 'app/a.txt': 'a\n', 'lib/b.txt': 'b\n' });
  const plain = folder({ 'x/a.txt': 'a\n' });
  const a = await run(path.join(top, 'app'), { write: { 'a.txt': 'A\n' } });
  const b = await run(plain, { write: { 'x/a.txt': 'A\n' } });
  const [inApp, inPlain] = [a, b].map((x) => W.workFolder(W.getWorkspace(x.ws)));
  assert.ok(inApp.startsWith(DATA) && inPlain.startsWith(DATA));
  // A session of the AI app itself, in the copy: its folder is the copy's.
  const session = addTask('Codename Osprey', inApp, { kind: 'session' });
  const nested = addTask('Codename Plover', path.join(inPlain, 'x'), { kind: 'session' });
  for (const dir of [inApp, path.join(inPlain, 'x')]) assert.equal(refusal('claude-code', dir), null);

  saveProjectEngines(path.join(top, 'app'), ['codex']);
  saveProjectEngines(path.join(plain, 'x'), ['codex']);
  for (const dir of [inApp, path.join(inPlain, 'x')]) {
    assert.match(refusal('claude-code', dir), /This project doesn’t allow Claude Code/);
    assert.equal(refusal('codex', dir), null);
    assert.ok(hiddenFolders('claude-code').includes(dir));
  }
  assert.equal(refusal('claude-code', inPlain), null, 'the rest of that folder isn’t limited');
  assert.equal(refusal('claude-code', path.join(inApp, '..', 'lib')), null, 'nor the rest of the repository');
  const hidden = visibleTo('claude-code', buildState()).hidden;
  for (const id of [session, nested, a.id]) {
    assert.ok(hidden.has(id));
    assert.equal((await ask('get_task', { task_id: id }, 'claude-code')).ok, false);
  }
  assert.throws(() => startClaudeTask({ name: 'More', instructions: 'Change the files', folder: path.join(top, 'app'), isolation: 'review', engine: 'claude-code' }), /doesn’t allow Claude Code/);

  // The copy goes, its row stays: still known. A copy nothing is known about is nobody's to read.
  await R.discard(a.ws, { confirm: true });
  assert.match(refusal('claude-code', inApp), /doesn’t allow/);
  assert.match(refusal('claude-code', path.join(DATA, 'workspaces', 'zzzzzzzz', 'zzzzzzzz')), /doesn’t allow/);
  setRaw('disclosure', { seen_at: now });
  assert.equal(refusal('claude-code', path.join(DATA, 'workspaces', 'zzzzzzzz', 'zzzzzzzz')), null, 'without project lists nothing changes');
  await R.discard(b.ws, { confirm: true });
});

test('alerts about an automation, or about something that’s gone, follow the project’s list too', async () => {
  const dir = folder({ 'a.txt': 'a\n' });
  const id = Number(db.prepare("INSERT INTO automations(name, prompt, mode, folder, schedule, enabled, created_at) VALUES('Codename Teal', 'x', 'auto', ?, '{}', 1, ?)").run(dir, now).lastInsertRowid);
  const keys = [`auto:${id}:2026`, `auto-off:${id}:5`, `auto-local:${id}:2026`];
  for (const k of keys) notify({ kind: 'my_task_done', severity: 'warn', title: 'Automation skipped: Codename Teal', body: 'x', dedupe: k });
  for (const k of keys) assert.ok(mayRead('claude-code', k), 'no lists, nothing hidden');
  saveProjectEngines(dir, ['codex']);
  assert.ok(!(await ask('list_alerts', {}, 'claude-code')).text.includes('Teal'));
  assert.match((await ask('list_alerts', {}, 'codex')).text, /Teal/);
  db.prepare('DELETE FROM automations WHERE id = ?').run(id);
  for (const k of [...keys, 'done:999999:x']) assert.equal(mayRead('claude-code', k), false, k);
  assert.ok(mayRead('claude-code', 'ceiling:2026-12') && mayRead('claude-code', null));
});

test('a task started from the chat still knows which AI asked, so "Stay with the same company" counts', async () => {
  let got = null;
  const probe = { ...ACTION_TOOLS.find((t) => t.name === 'start_claude_task'), run: (_i, engine) => (got = engine, {}) };
  await ask('start_claude_task', { name: 'x', instructions: 'y' }, 'codex', toolsForConversation([probe], []));
  assert.equal(got, 'codex');
  // Only Claude Code is ready here, so a Codex chat has nobody of its own company to give it to.
  saveDisclosure({ same_company: true });
  const r = await ask('start_claude_task', { name: 'Write a poem', instructions: 'Write a short poem' }, 'codex', toolsForConversation(ACTION_TOOLS, []));
  assert.equal(r.ok, false, r.text);
});

test('rejecting and undoing never follow a link the AI left in its copy', { skip: process.platform === 'win32' }, async () => {
  const dir = folder({ 'sub/a.txt': 'a\n', 'sub/deep/b.txt': 'b\n', 'c.txt': 'c\n' });
  const outside = folder({ 'a.txt': 'yours\n', 'deep/b.txt': 'yours\n', 'c.txt': 'yours\n' });
  const { ws } = await run(dir, { delete: ['sub', 'c.txt'] });
  const work = W.workFolder(W.getWorkspace(ws));
  fs.symlinkSync(outside, path.join(work, 'sub'));
  fs.symlinkSync(path.join(outside, 'c.txt'), path.join(work, 'c.txt'));
  const same = () => assert.deepEqual(['a.txt', 'deep/b.txt', 'c.txt'].map((f) => fs.readFileSync(path.join(outside, f), 'utf8')), ['yours\n', 'yours\n', 'yours\n']);
  let r = await R.getReview(ws);
  for (const p of ['sub/a.txt', 'sub/deep/b.txt', 'c.txt']) {
    r = await R.decide(ws, { path: p, v: r.files.find((f) => f.path === p).v, action: 'reject' });
    same();
    assert.ok(fs.lstatSync(path.join(work, p)).isFile());
  }
  assert.equal(fs.readFileSync(path.join(work, 'sub', 'a.txt'), 'utf8'), 'a\n', 'the copy is back as it was');
  fs.rmSync(path.join(work, 'sub'), { recursive: true });
  fs.symlinkSync(outside, path.join(work, 'sub'));
  await R.decide(ws, { path: 'sub/a.txt', action: 'undo' }); // deletes it again, in the copy only
  same();
  await R.discard(ws, { confirm: true });
  same();
});

test('hooks a repository names in its settings are switched off by name', { skip: process.platform === 'win32' }, async () => {
  const d = repo({ 'a.txt': 'a\n' });
  fs.appendFileSync(path.join(d, '.git', 'config'), '[hook "my.own hook"]\n\tevent = post-index-change\n\tcommand = false\n[filter "f"]\n\tclean = false\n');
  // An alias shows what the command itself is given.
  fs.appendFileSync(path.join(d, '.git', 'config'), '[alias]\n\tshow-env = !env\n');
  const env = await git(d, ['show-env']);
  const value = (key) => {
    const i = new RegExp(`^GIT_CONFIG_KEY_(\\d+)=${key.replace(/\./g, '\\.')}$`, 'm').exec(env)?.[1];
    return i && new RegExp(`^GIT_CONFIG_VALUE_${i}=(.*)$`, 'm').exec(env)[1];
  };
  assert.equal(value('hook.my.own hook.enabled'), 'false');
  assert.equal(value('hook.my.own hook.event'), '');
  assert.equal(value('filter.f.clean'), '');
});
