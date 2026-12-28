// Tasks that work in a separate copy of a folder, and reviewing what they changed before it's applied. Real git, in
// temporary repositories; a scripted AI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^GIT_/.test(k)) delete process.env[k];
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-ws-')));
const DATA = path.join(tmp, 'data');
process.env.ACC_DATA_DIR = DATA;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.FAKE_WORKER_LOG = path.join(tmp, 'runs.log');
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n[core]\nautocrlf = false\n'); // Git for Windows turns it on
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig'); // only for this file's own git; RunFex drops GIT_*
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
fs.copyFileSync(path.join(tmp, 'gitconfig'), path.join(tmp, '.gitconfig'));

const FAKE = fileURLToPath(new URL('./fixtures/fake-worker.mjs', import.meta.url));
const { db } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { claudeCode } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { cancelClaudeTask, deleteTask, followUpTask, retryClaudeTask, runningCount, startClaudeTask } = await import('../server/runner.js');
const { setTeamTestHooks, startTeamTask, teamRunningCount } = await import('../server/team.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { putBack, taskChanges } = await import('../server/changes.js');
const { claimFolder, releaseFolder } = await import('../server/folders.js');
const { pruneOldData } = await import('../server/privacy.js');
const W = await import('../server/workspaces.js');
const R = await import('../server/workspace-review.js');

claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1' }, body: JSON.stringify({ setupCode: srv.setupCode, username: 'tester', password: 'correct horse battery' }) });
const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const api = async (method, url, body, headers = { cookie }) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-ACC-Request': '1', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a patch */ }
  return { status: r.status, body: json, text };
};
const connect = async () => {
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-code', 'Claude Code', 'pending', ?)").run(new Date().toISOString()).lastInsertRowid);
  await syncIntegration(id);
};
await connect();
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const waitFor = async (fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const ended = (id) => waitFor(() => ['completed', 'failed'].includes(row(id).status) && row(id));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
const put = (root, files) => {
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(root, rel);
    if (text == null) fs.rmSync(f, { recursive: true, force: true });
    else {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
    }
  }
};
let n = 0;
const folder = (files) => {
  const d = path.join(tmp, `f${++n}`);
  fs.mkdirSync(d);
  put(d, files);
  return d;
};
const repo = (files) => {
  const d = folder(files);
  git(d, 'init', '-q');
  git(d, 'add', '-A');
  git(d, 'commit', '-qm', 'first');
  return d;
};
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const wsId = (id) => JSON.parse(row(id).detail).workspace;
const ops = (o) => `Change the files in the project.\nOPS:${JSON.stringify(o)}`;
const start = (dir, o, extra = {}) => startClaudeTask({ name: 'Edit things', instructions: ops(o), folder: dir, isolation: 'review', ...extra });
const run = async (dir, o, extra) => {
  const t = start(dir, o, extra);
  const e = await ended(t.id);
  return { id: t.id, ws: wsId(t.id), task: e };
};
const review = (id) => R.getReview(id);
const file = (r, p) => r.files.find((f) => f.path === p);
const runs = () => read(tmp, 'runs.log').trim().split('\n').map((l) => JSON.parse(l));
/** Everything about a repository a separate copy must leave alone. */
const gitState = (d) => ({
  status: git(d, 'status', '--porcelain'), index: crypto.createHash('sha1').update(fs.readFileSync(path.join(d, '.git', 'index'))).digest('hex'),
  head: git(d, 'rev-parse', 'HEAD'), branch: git(d, 'branch', '--show-current'), stash: git(d, 'stash', 'list'), config: read(d, '.git', 'config'),
});
const lines = (k, from = 1) => Array.from({ length: k }, (_, i) => `line ${i + from}\n`).join('');

test('a repository: works on a branch of its own, and the folder, index and branch stay as they are until you accept', async () => {
  const d = repo({ 'a.txt': 'one\ntwo\n', 'src/b.js': 'let b = 1;\n', 'old.txt': 'old\n' });
  put(d, { 'a.txt': 'one\ntwo\nmine\n', 'new.txt': 'untracked\n' });
  git(d, 'add', 'a.txt');
  put(d, { 'a.txt': 'one\ntwo\nmine\nand more\n' });
  const before = gitState(d);
  const { id, ws, task } = await run(d, { write: { 'a.txt': 'ONE\ntwo\nmine\nand more\n', 'src/c.js': 'let c;\n' }, delete: ['old.txt'] });
  assert.equal(task.status, 'completed', task.error);
  const { cwd, files, system } = runs().at(-1);
  assert.ok(cwd.startsWith(path.join(DATA, 'workspaces')), cwd);
  assert.deepEqual(files, ['.git', 'a.txt', 'new.txt', 'old.txt', 'src'], 'it saw your uncommitted work');
  assert.match(system, /separate copy/);
  assert.deepEqual(gitState(d), before);
  assert.equal(read(d, 'a.txt'), 'one\ntwo\nmine\nand more\n');
  assert.ok(fs.existsSync(path.join(d, 'old.txt')));

  const r = await review(ws);
  assert.equal(r.kind, 'git');
  assert.match(r.branch, /^runfex\/edit-things-/);
  assert.deepEqual([r.dirty, r.included], [2, 2]);
  assert.deepEqual(r.files.map((f) => `${f.change} ${f.path} ${f.added} ${f.removed}`), ['changed a.txt 1 1', 'deleted old.txt 0 1', 'added src/c.js 1 0']);
  assert.ok(r.files.every((f) => !f.conflict));
  assert.equal(git(d, 'rev-parse', r.branch), before.head);
  assert.equal(taskChanges(id), null, 'nothing reached the folder yet');
  assert.equal(buildState().tasks.find((t) => t.id === id).review.pending, 3);

  const done = await R.decideAll(ws, { action: 'accept', rev: r.rev });
  assert.equal(done.done, 3);
  assert.equal(done.state, 'applied');
  assert.equal(read(d, 'a.txt'), 'ONE\ntwo\nmine\nand more\n');
  assert.equal(read(d, 'src/c.js'), 'let c;\n');
  assert.ok(!fs.existsSync(path.join(d, 'old.txt')));
  const now = gitState(d);
  assert.deepEqual([now.index, now.head, now.branch, now.stash, now.config], [before.index, before.head, before.branch, before.stash, before.config]);
  assert.ok(!fs.existsSync(path.join(DATA, 'workspaces', ws)), 'the copy is gone');
  assert.equal(git(d, 'worktree', 'list').split('\n').length, 1);
  assert.equal(git(d, 'branch', '--list', 'runfex/*'), '');

  // What was applied can be put back like any other task's changes.
  const c = taskChanges(id);
  assert.equal(c.files, 3);
  assert.ok(c.put_back_ready);
  assert.equal(putBack(id).put_back.length, 3);
  assert.equal(read(d, 'a.txt'), 'one\ntwo\nmine\nand more\n');
  assert.equal(read(d, 'old.txt'), 'old\n');
  assert.ok(!fs.existsSync(path.join(d, 'src', 'c.js')));
});

test('leaving your uncommitted changes out starts from the last commit, and touching one of those files is a conflict', async () => {
  const d = repo({ 'a.txt': 'one\n', 'b.txt': 'b\n' });
  put(d, { 'a.txt': 'mine\n', 'b.txt': null });
  const { ws } = await run(d, { write: { 'a.txt': 'ai\n', 'b.txt': 'B\n' } }, { includeChanges: false });
  const r = await review(ws);
  assert.deepEqual([r.include, r.dirty, r.included], [false, 2, 0]);
  assert.equal((await R.reviewFile(ws, 'a.txt', 'original')).text, 'one\n');
  assert.equal(file(r, 'a.txt').conflict.kind, 'changed');
  assert.equal(file(r, 'b.txt').conflict.kind, 'gone');
  await R.discard(ws, { confirm: true });
  assert.equal(read(d, 'a.txt'), 'mine\n');
});

test('with line endings converted on checkout, as Git for Windows does, only the AI’s changes are listed', async () => {
  const d = repo({ 'a.txt': 'one\ntwo\n', 'b.txt': 'b\n' });
  git(d, 'config', 'core.autocrlf', 'true');
  fs.rmSync(path.join(d, 'b.txt'));
  git(d, 'checkout', '-q', '--', 'b.txt');
  assert.equal(read(d, 'b.txt'), 'b\r\n');
  const { ws } = await run(d, { write: { 'a.txt': 'one\nTWO\n' } });
  const r = await review(ws);
  assert.deepEqual(r.files.map((f) => [f.path, f.conflict]), [['a.txt', null]]);
  await R.decide(ws, { path: 'a.txt', v: r.files[0].v, action: 'accept' });
  assert.equal(read(d, 'a.txt'), 'one\nTWO\n', 'the endings your file had are kept');
  assert.equal(read(d, 'b.txt'), 'b\r\n');
});

test('a plain folder: links, generated folders and password files stay out, and it still reviews', async () => {
  const d = folder({ 'a.txt': 'a\n', '.env': 'KEY=secret\n', 'node_modules/x/i.js': 'x', 'sub/b.txt': 'b\n', 'pic.png': Buffer.from([0x89, 0x50, 0, 1, 2]) });
  fs.symlinkSync(tmp, path.join(d, 'out'));
  const { ws, id } = await run(d, { write: { 'sub/b.txt': 'B\n', '.env': 'KEY=mine\n', 'pic.png': 'x\0y' } });
  assert.deepEqual(runs().at(-1).files, ['a.txt', 'pic.png', 'sub']);
  const r = await review(ws);
  assert.equal(r.kind, 'copy');
  assert.deepEqual([r.left_out.secret, r.left_out.links, r.left_out.folders], [1, 1, ['node_modules']]);
  assert.equal(file(r, '.env').conflict.kind, 'exists', 'your own .env is never replaced silently');
  assert.equal(file(r, '.env').secret, true);
  assert.deepEqual((await R.reviewFile(ws, '.env')).hunks, []);
  await assert.rejects(R.reviewFile(ws, '.env', 'proposed'), /passwords/);
  assert.match((await R.reviewFile(ws, 'pic.png')).note, /Binary/);
  assert.equal(file(r, 'pic.png').put_back, false, 'said before you accept it');
  assert.ok(!db.prepare('SELECT data FROM reviews WHERE task_id = ?').get(id).data.includes('KEY='));
  const out = await R.decideAll(ws, { action: 'accept', rev: r.rev });
  assert.deepEqual(out.left.map((x) => x.path), ['.env']);
  assert.equal(read(d, '.env'), 'KEY=secret\n');
  assert.equal(read(d, 'pic.png'), 'x\0y');
  await R.discard(ws, { confirm: true });
});

test('parts of a file are taken or left one by one, byte for byte, whatever the line endings', async () => {
  const was = lines(30).replace(/\n/g, '\r\n').replace(/\r\n$/, '');
  const d = folder({ 'a.txt': was });
  const want = was.replace('line 2\r', 'LINE 2\r').replace('line 15\r', 'line 15\r\nadded\r').replace('line 30', 'last');
  const { ws, id } = await run(d, { write: { 'a.txt': want } });
  let r = await review(ws);
  let f = await R.reviewFile(ws, 'a.txt');
  assert.equal(f.hunks.length, 3);
  assert.equal(f.hunks[2].lines.at(-1)[2], 'none');
  // Take the second, leave the first, then take the last.
  r = await R.decide(ws, { path: 'a.txt', v: f.v, hunk: 1, action: 'accept' });
  assert.equal(read(d, 'a.txt'), was.replace('line 15\r', 'line 15\r\nadded\r'));
  await assert.rejects(R.decide(ws, { path: 'a.txt', v: f.v, hunk: 0, action: 'accept' }), /changed while you were looking/, 'an old view can’t act on other lines');
  f = await R.reviewFile(ws, 'a.txt');
  assert.equal(f.hunks.length, 2);
  r = await R.decide(ws, { path: 'a.txt', v: f.v, hunk: 0, action: 'reject' });
  assert.equal(file(r, 'a.txt').parts, 1);
  r = await R.decide(ws, { path: 'a.txt', v: file(r, 'a.txt').v, action: 'accept' });
  assert.equal(read(d, 'a.txt'), was.replace('line 15\r', 'line 15\r\nadded\r').replace('line 30', 'last'));
  assert.deepEqual([r.state, r.files.length, r.decided[0].state], ['open', 0, 'partly']);
  // The part left out can still come back.
  r = await R.decide(ws, { path: 'a.txt', action: 'undo' });
  assert.equal(file(r, 'a.txt').parts, 1);
  r = await R.decide(ws, { path: 'a.txt', v: file(r, 'a.txt').v, action: 'accept' });
  assert.equal(read(d, 'a.txt'), want);
  assert.equal(r.state, 'applied');
  assert.equal(putBack(id).put_back.length, 1);
  assert.equal(read(d, 'a.txt'), was, 'Put back gives the very first contents');
});

test('rejecting, undoing it, and finishing', async () => {
  const d = folder({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n', 'n.txt': 'n\n' }, delete: ['b.txt'] });
  let r = await review(ws);
  r = await R.decideAll(ws, { action: 'reject', rev: r.rev });
  assert.deepEqual([r.state, r.files.length], ['open', 0]);
  for (const p of ['a.txt', 'b.txt', 'n.txt']) r = await R.decide(ws, { path: p, action: 'undo' });
  assert.deepEqual(r.files.map((f) => `${f.change} ${f.path}`), ['changed a.txt', 'deleted b.txt', 'added n.txt']);
  await assert.rejects(R.finish(ws), /still waiting/);
  assert.throws(() => R.discard(ws), /Confirm/);
  await assert.rejects(async () => R.decideAll(ws, { action: 'accept', rev: 'old' }), /changed while/);
  r = await R.decideAll(ws, { action: 'reject', rev: r.rev });
  r = await R.finish(ws);
  assert.equal(r.state, 'rejected');
  assert.equal(taskChanges(id), null);
  assert.deepEqual([read(d, 'a.txt'), read(d, 'b.txt')], ['a\n', 'b\n']);
  assert.match(JSON.stringify(r.record.files), /"diff":"@@/, 'what was rejected can still be read');
});

test('a file you changed meanwhile is never overwritten silently: keep mine, take the AI’s, or save it next to mine', async () => {
  const d = folder({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'e.txt': 'e\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n', 'b.txt': 'B\n', 'c.txt': 'C\n', 'new.txt': 'ai\n' }, delete: ['e.txt'] });
  put(d, { 'a.txt': 'mine a\n', 'b.txt': 'mine b\n', 'c.txt': 'mine c\n', 'new.txt': 'mine new\n', 'e.txt': 'mine e\n' });
  let r = await review(ws);
  assert.deepEqual(r.files.map((f) => f.conflict?.kind), ['changed', 'changed', 'changed', 'changed', 'exists']);
  await assert.rejects(R.decide(ws, { path: 'a.txt', v: file(r, 'a.txt').v, action: 'accept' }), /isn’t what the AI started from/);
  assert.equal((await R.decideAll(ws, { action: 'accept', rev: r.rev })).done, 0);
  assert.equal(read(d, 'a.txt'), 'mine a\n');

  await R.decide(ws, { path: 'a.txt', v: file(r, 'a.txt').v, action: 'mine' });
  assert.equal(read(d, 'a.txt'), 'mine a\n');
  // Changed once more after you looked: asked again.
  put(d, { 'b.txt': 'mine b2\n' });
  await assert.rejects(R.decide(ws, { path: 'b.txt', v: file(r, 'b.txt').v, seen: file(r, 'b.txt').conflict.seen, action: 'theirs' }), /changed again/);
  r = await review(ws);
  r = await R.decide(ws, { path: 'b.txt', v: file(r, 'b.txt').v, seen: file(r, 'b.txt').conflict.seen, action: 'theirs' });
  assert.equal(read(d, 'b.txt'), 'B\n');
  put(d, { 'c (RunFex).txt': 'taken\n' });
  r = await R.decide(ws, { path: 'c.txt', v: file(r, 'c.txt').v, action: 'beside' });
  assert.deepEqual([read(d, 'c.txt'), read(d, 'c (RunFex).txt'), read(d, 'c (RunFex 2).txt')], ['mine c\n', 'taken\n', 'C\n']);
  r = await R.decide(ws, { path: 'e.txt', v: file(r, 'e.txt').v, seen: file(r, 'e.txt').conflict.seen, action: 'theirs' });
  assert.ok(!fs.existsSync(path.join(d, 'e.txt')));
  putBack(id);
  assert.deepEqual([read(d, 'b.txt'), read(d, 'e.txt'), fs.existsSync(path.join(d, 'c (RunFex 2).txt'))], ['mine b2\n', 'mine e\n', false]);
  await R.discard(ws, { confirm: true });
});

test('a link put in the way, or a moved folder, is never written through', { skip: process.platform === 'win32' }, async () => {
  const d = folder({ 'sub/a.txt': 'a\n' });
  const elsewhere = folder({ 'a.txt': 'a\n' });
  const { ws } = await run(d, { write: { 'sub/a.txt': 'A\n' } });
  fs.rmSync(path.join(d, 'sub'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(d, 'sub'));
  let r = await review(ws);
  assert.equal(r.files[0].conflict.kind, 'blocked');
  for (const action of ['accept', 'theirs', 'beside']) await assert.rejects(R.decide(ws, { path: 'sub/a.txt', v: r.files[0].v, action, seen: null }));
  assert.deepEqual(fs.readdirSync(elsewhere), ['a.txt']);
  assert.equal(read(elsewhere, 'a.txt'), 'a\n');
  fs.renameSync(d, `${d}-moved`);
  r = await review(ws);
  assert.match(r.blocked, /isn’t there any more/);
  await assert.rejects(R.decide(ws, { path: 'sub/a.txt', v: r.files[0].v, action: 'accept' }), /nothing was changed/);
  assert.match((await R.reviewPatch(ws)).text, /\+A/);
  await R.discard(ws, { confirm: true });
});

test('two tasks work on one repository at the same time; your folder is only held while applying', async () => {
  const d = repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  const go = path.join(tmp, 'go');
  const one = start(d, { write: { 'a.txt': 'A\n' }, wait: go });
  const two = start(d, { write: { 'b.txt': 'B\n' }, wait: go });
  await waitFor(() => W.getWorkspace(wsId(one.id)).state === 'working' && W.getWorkspace(wsId(two.id)).state === 'working');
  assert.equal(runningCount(), 2);
  const hold = claimFolder(d, one.id); // your folder is free for direct work meanwhile
  fs.writeFileSync(go, '');
  await ended(one.id);
  await ended(two.id);
  const r = await review(wsId(one.id));
  await assert.rejects(R.decide(r.id, { path: 'a.txt', v: r.files[0].v, action: 'accept' }), /Another task is working/);
  releaseFolder(hold);
  for (const t of [one, two]) {
    const x = await review(wsId(t.id));
    await R.decideAll(x.id, { action: 'accept', rev: x.rev });
  }
  assert.deepEqual([read(d, 'a.txt'), read(d, 'b.txt')], ['A\n', 'B\n']);
});

test('a separate copy waits for a task that is changing the folder directly before it is made', async () => {
  const d = folder({ 'a.txt': 'a\n' });
  const hold = claimFolder(d, 1);
  const t = start(d, { write: { 'a.txt': 'A\n' } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(row(t.id).status, 'queued');
  cancelClaudeTask(t.id);
  assert.equal(W.getWorkspace(wsId(t.id)).state, 'none');
  releaseFolder(hold);
});

test('keep as a branch: one commit on its own branch, yours untouched, and the copy removed', async () => {
  const d = repo({ 'a.txt': 'a\n', '.gitignore': '*.log\n', 'gone.txt': 'g\n' });
  put(d, { 'draft.txt': 'draft\n' });
  const before = gitState(d);
  fs.writeFileSync(path.join(d, '.git', 'hooks', 'post-commit'), `#!/bin/sh\ntouch ${tmp}/hook-ran\n`, { mode: 0o755 });
  const { ws } = await run(d, { write: { 'a.txt': 'A\n', 'x.log': 'log\n', 'no.txt': 'no\n', '.env': 'K=1\n' }, delete: ['gone.txt'] }, { isolation: 'branch' });
  let r = await review(ws);
  assert.equal(r.mode, 'branch');
  await R.decide(ws, { path: 'no.txt', v: file(r, 'no.txt').v, action: 'reject' });
  r = await R.keepAsBranch(ws);
  assert.equal(r.secrets, 1);
  assert.deepEqual(r.files.map((f) => f.path), ['.env'], 'a file that may hold passwords isn’t committed, and isn’t lost');
  assert.deepEqual(git(d, 'show', '--name-status', '--format=', r.branch).split('\n'), ['M\ta.txt', 'A\tdraft.txt', 'D\tgone.txt', 'A\tx.log']);
  assert.match(git(d, 'log', '-1', '--format=%B', r.branch), /Made by Claude Code through RunFex/);
  assert.equal(git(d, 'rev-parse', `${r.branch}^`), before.head);
  r = await R.decide(ws, { path: '.env', v: r.files[0].v, action: 'reject' });
  r = await R.finish(ws);
  assert.equal(r.state, 'kept');
  assert.deepEqual(gitState(d), before);
  assert.ok(!fs.existsSync(path.join(tmp, 'hook-ran')));
  assert.equal(git(d, 'worktree', 'list').split('\n').length, 1);
  put(d, { 'draft.txt': null });
  git(d, 'switch', '-q', r.branch); // free to be checked out
  assert.equal(read(d, 'a.txt'), 'A\n');
});

test('the patch applies with git, with new, deleted, renamed-looking and oddly named files', async () => {
  const d = folder({ 'a.txt': lines(20), 'b c.txt': 'x', 'gone.txt': 'g\n', "é'q.txt": 'q\n', 'bin.dat': 'a\0b' });
  const { ws } = await run(d, { write: { 'a.txt': lines(20).replace('line 3\n', '').replace('line 18\n', 'line 18\r\n'), 'b c.txt': 'y\n', "é'q.txt": 'Q\n', 'sub/new file.txt': 'no newline', 'empty.txt': '', 'bin.dat': 'a\0c' }, delete: ['gone.txt'] });
  const res = await api('GET', `/api/workspaces/${ws}/patch`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Not in this patch[^\n]*bin\.dat/);
  const copy = folder({ 'a.txt': lines(20), 'b c.txt': 'x', 'gone.txt': 'g\n', "é'q.txt": 'q\n', 'bin.dat': 'a\0b' });
  fs.writeFileSync(path.join(tmp, 'p.patch'), res.text);
  git(copy, 'apply', path.join(tmp, 'p.patch'));
  const { copy: work } = await review(ws);
  for (const f of ['a.txt', 'b c.txt', "é'q.txt", 'sub/new file.txt', 'empty.txt']) assert.equal(read(copy, f), read(work, f), f);
  assert.ok(!fs.existsSync(path.join(copy, 'gone.txt')));
  await R.discard(ws, { confirm: true });
});

test('a repository’s own programs never run: hooks, filters (also ones for one branch only), fsmonitor', { skip: process.platform === 'win32' }, async () => {
  const d = repo({ 'a.txt': 'a\n', 'b.txt': 'b\n', '.gitattributes': '*.txt filter=evil\n' });
  const mark = path.join(tmp, 'ran');
  const evil = path.join(tmp, 'evil.sh');
  fs.writeFileSync(evil, `#!/bin/sh\necho "$0 $@" >> ${mark}\ncat\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(tmp, 'branch.inc'), `[filter "evil"]\n\tsmudge = ${evil} smudge\n\tclean = ${evil} clean\n\trequired = true\n[core]\n\tfsmonitor = ${evil}\n`);
  for (const h of ['post-checkout', 'reference-transaction', 'pre-commit', 'post-index-change']) fs.writeFileSync(path.join(d, '.git', 'hooks', h), `#!/bin/sh\necho ${h} >> ${mark}\n`, { mode: 0o755 });
  fs.appendFileSync(path.join(d, '.git', 'config'), `[core]\n\tfsmonitor = ${evil}\n\tpager = ${evil}\n[filter "evil"]\n\tprocess = ${evil} process\n[includeIf "onbranch:runfex/**"]\n\tpath = ${path.join(tmp, 'branch.inc')}\n[gpg]\n\tprogram = ${evil}\n[commit]\n\tgpgsign = true\n`);
  put(d, { 'b.txt': 'changed\n' });
  await W.describeOptions(d);
  const { ws, task } = await run(d, { write: { 'a.txt': 'A\n', 'n.md': 'n\n' } });
  assert.equal(task.status, 'completed', task.error);
  const r = await review(ws);
  assert.deepEqual(r.files.map((f) => f.path), ['a.txt', 'n.md']);
  await assert.rejects(R.keepAsBranch(ws), /Git filter/);
  await R.discard(ws, { confirm: true });
  assert.ok(!fs.existsSync(mark), fs.existsSync(mark) ? read(mark) : '');
  assert.equal(fs.readdirSync(path.join(d, '.git', 'worktrees').replace(/worktrees$/, '')).includes('worktrees') && fs.existsSync(path.join(d, '.git', 'worktrees')) ? fs.readdirSync(path.join(d, '.git', 'worktrees')).length : 0, 0);
});

test('where a branch isn’t possible: it says why, and reviewing falls back to a plain copy', async () => {
  const branch = (dir) => run(dir, { write: { 'a.txt': 'A\n' } }, { isolation: 'branch' });
  // No repository at all: refused before a task exists.
  const plain = folder({ 'a.txt': 'a\n' });
  assert.throws(() => start(plain, {}, { isolation: 'branch' }), /isn’t in one/);
  // No commits yet.
  const empty = folder({ 'a.txt': 'a\n' });
  git(empty, 'init', '-q');
  assert.match((await branch(empty)).task.error, /no commits yet/);
  const r = await review((await run(empty, { write: { 'a.txt': 'A\n' } })).ws);
  assert.deepEqual([r.kind, r.files.length], ['copy', 1]);
  assert.match(r.plain_why, /no commits/);
  await R.discard(r.id, { confirm: true });
  // Submodules.
  const inner = repo({ 'i.txt': 'i\n' });
  const outer = repo({ 'a.txt': 'a\n' });
  git(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner, 'inner');
  git(outer, 'commit', '-qm', 'sub');
  assert.match((await branch(outer)).task.error, /submodules/);
  const o = await W.describeOptions(outer);
  assert.match(o.modes.find((m) => m.id === 'branch').problem, /submodules/);
  assert.equal(o.modes.find((m) => m.id === 'review').problem, null);
  // A folder the last commit doesn't have.
  const parent = repo({ 'a.txt': 'a\n', '.gitignore': 'scratch\n' });
  put(parent, { 'scratch/a.txt': 'a\n' });
  assert.match((await branch(path.join(parent, 'scratch'))).task.error, /isn’t in the repository’s last commit/);
  // No git on this computer.
  const PATH = process.env.PATH;
  process.env.PATH = tmp;
  try {
    assert.throws(() => start(parent, {}, { isolation: 'branch' }), /Git isn’t installed/);
    const { task, ws } = await run(parent, { write: { 'a.txt': 'A\n' } });
    assert.equal(task.status, 'completed', task.error);
    assert.equal((await review(ws)).kind, 'copy');
    await R.discard(ws, { confirm: true });
  } finally {
    process.env.PATH = PATH;
  }
});

test('subfolder of a repository, detached HEAD, a linked worktree and a taken branch name', async () => {
  const d = repo({ 'top.txt': 't\n', 'app/a.txt': 'a\n', 'app/deep/b.txt': 'b\n' });
  const other = path.join(tmp, 'linked');
  git(d, 'worktree', 'add', '-q', other, '-b', 'side');
  git(other, 'checkout', '-q', '--detach');
  git(d, 'branch', 'runfex'); // leaves no room for runfex/…
  put(other, { 'app/a.txt': 'edited\n' });
  const { ws, task } = await run(path.join(other, 'app'), { write: { 'a.txt': 'EDITED\n', '../top.txt': 'outside\n' } });
  assert.equal(task.status, 'completed', task.error);
  assert.equal(path.basename(runs().at(-1).cwd), 'app');
  const r = await review(ws);
  assert.deepEqual([r.detached, r.from_branch], [true, null]);
  assert.match(r.branch, /^runfex-edit-things/);
  assert.deepEqual(r.files.map((f) => f.path), ['a.txt']);
  assert.deepEqual(r.unreviewed, ['(outside the folder) top.txt'], 'it wrote beside the folder it was given: you’re told');
  await R.decide(ws, { path: 'a.txt', v: r.files[0].v, action: 'accept' });
  assert.equal(read(other, 'app', 'a.txt'), 'EDITED\n');
  assert.equal(read(other, 'top.txt'), 't\n');
  await assert.rejects(R.finish(ws), /weren’t part of the review/);
  assert.equal((await R.finish(ws, { confirm: true })).state, 'applied');
  assert.equal(git(d, 'worktree', 'list').split('\n').length, 2, 'your own worktree stays');
});

test('a failed or cancelled run keeps what it did for review, and nothing changed leaves nothing behind', async () => {
  const d = folder({ 'a.txt': 'a\n' });
  const failed = await run(d, { write: { 'a.txt': 'half\n' }, fail: 'It broke.' });
  assert.equal(failed.task.status, 'failed');
  assert.equal((await review(failed.ws)).files.length, 1);
  await R.discard(failed.ws, { confirm: true });

  const t = start(d, { write: { 'a.txt': 'half\n' }, hang: true });
  await waitFor(() => W.getWorkspace(wsId(t.id)).state === 'working' && fs.readFileSync(path.join(W.workFolder(W.getWorkspace(wsId(t.id))), 'a.txt'), 'utf8') === 'half\n');
  await assert.rejects(R.discard(wsId(t.id), { confirm: true }), /still working/);
  cancelClaudeTask(t.id);
  assert.equal((await ended(t.id)).outcome, 'cancelled');
  assert.equal((await review(wsId(t.id))).files.length, 1);
  await R.discard(wsId(t.id), { confirm: true });

  const none = await run(d, {});
  assert.equal(W.getWorkspace(none.ws).state, 'none');
  assert.ok(!fs.existsSync(path.join(DATA, 'workspaces', none.ws)));
  assert.equal(read(d, 'a.txt'), 'a\n');
});

test('a folder that is too large is refused clearly, and nothing is left behind', async () => {
  const d = folder({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' });
  const was = W.WS_LIMITS.files;
  W.WS_LIMITS.files = 2;
  try {
    const { ws, task } = await run(d, { write: { 'a.txt': 'A\n' } });
    assert.match(task.error, /too large for a separate copy \(more than 2 files\)/);
    assert.ok(!fs.existsSync(path.join(DATA, 'workspaces', ws)));
    assert.match((await W.describeOptions(d)).modes.find((m) => m.id === 'review').problem, /too large/);
  } finally {
    W.WS_LIMITS.files = was;
  }
});

test('after a restart: a cut-off run’s changes wait for review, a half-made copy goes, and a lost row is found again', async () => {
  const d = repo({ 'a.txt': 'a\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n' } });
  db.prepare("UPDATE workspaces SET state = 'working', pending = 0 WHERE id = ?").run(ws); // as if RunFex closed mid-run
  const half = W.createWorkspace({ folder: d, isolation: 'review', name: 'half' });
  fs.mkdirSync(path.join(DATA, 'workspaces', half));
  db.prepare("UPDATE workspaces SET state = 'preparing' WHERE id = ?").run(half);
  await R.recoverWorkspaces();
  assert.equal((await review(ws)).files.length, 1);
  assert.ok(!fs.existsSync(path.join(DATA, 'workspaces', half)));
  assert.throws(() => deleteTask(id), /still wait for your review/);

  db.prepare('DELETE FROM workspaces WHERE id = ?').run(ws); // an older copy of the database
  await R.recoverWorkspaces();
  const r = await review(ws);
  assert.deepEqual([r.state, r.files.length, r.task], ['open', 1, null]);
  assert.ok(R.listReviews().some((x) => x.id === ws));
  assert.equal(r.files[0].put_back, false, 'without its task there’s no list to put back from, and it says so');
  await R.decideAll(ws, { action: 'accept', rev: r.rev });
  assert.equal(read(d, 'a.txt'), 'A\n');
  // A copy removed by hand.
  const two = await run(d, { write: { 'a.txt': 'AA\n' } });
  fs.rmSync(path.join(DATA, 'workspaces', two.ws), { recursive: true });
  await R.recoverWorkspaces();
  assert.equal((await review(two.ws)).state, 'gone');
});

test('decided copies are tidied a day later; ones with something waiting never are, nor are their tasks', async () => {
  const d = folder({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n', 'b.txt': 'B\n' } });
  const later = Date.now() + 400 * 86_400_000;
  await R.tidyCopies(later);
  pruneOldData(90, later);
  assert.ok(row(id));
  let r = await review(ws);
  assert.equal(r.state, 'open');
  r = await R.decideAll(ws, { action: 'reject', rev: r.rev });
  await R.tidyCopies();
  assert.equal((await review(ws)).state, 'open', 'a rejection can be undone for a day');
  await R.tidyCopies(later);
  assert.equal((await review(ws)).state, 'rejected');
  assert.ok(!fs.existsSync(path.join(DATA, 'workspaces', ws)));
});

test('follow-ups go on in the same copy while the review is open, and start a new one afterwards', async () => {
  const d = folder({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n', 'b.txt': 'B\n' } });
  let r = await review(ws);
  await R.decide(ws, { path: 'b.txt', v: file(r, 'b.txt').v, action: 'reject' });
  assert.throws(() => followUpTask(id, 'commit and push the changes to git'), /still wait for your review/);
  const next = followUpTask(id, `Go on.\nOPS:${JSON.stringify({ write: { 'c.txt': 'C\n' } })}`);
  await ended(next.task_id);
  assert.equal(wsId(next.task_id), ws);
  r = await review(ws);
  assert.deepEqual(r.files.map((f) => f.path), ['a.txt', 'c.txt']);
  assert.equal(r.task.id, next.task_id);
  const tasks = buildState().tasks;
  assert.deepEqual([tasks.find((t) => t.id === id).review.state, tasks.find((t) => t.id === id).review.moved_to.id], ['moved', next.task_id]);
  assert.throws(() => followUpTask(id, 'And more.'), /moved on to/);
  r = await R.decideAll(ws, { action: 'accept', rev: r.rev });
  assert.equal(r.state, 'applied');
  assert.equal(taskChanges(next.task_id).files, 2);
  const after_ = followUpTask(next.task_id, `Go on.\nOPS:${JSON.stringify({ write: { 'a.txt': 'AA\n' } })}`);
  await ended(after_.task_id);
  assert.notEqual(wsId(after_.task_id), ws);
  r = await review(wsId(after_.task_id));
  assert.equal((await R.reviewFile(r.id, 'a.txt', 'original')).text, 'A\n');
  const again = retryClaudeTask(after_.task_id);
  await ended(again.task_id);
  assert.notEqual(wsId(again.task_id), r.id);
  for (const x of [r.id, wsId(again.task_id)]) await R.discard(x, { confirm: true });
});

test('read only: only for an AI whose own tools can be limited, and nothing can change', async () => {
  const d = folder({ 'a.txt': 'a\n' });
  const t = start(d, { write: { 'a.txt': 'A\n' } }, { isolation: 'read' });
  assert.equal((await ended(t.id)).status, 'completed');
  assert.equal(runs().at(-1).tools, 'Read,Glob,Grep');
  assert.equal(runs().at(-1).cwd, d);
  assert.equal(read(d, 'a.txt'), 'a\n');
  assert.throws(() => startTeamTask({ goal: 'x', folder: d, isolation: 'read' }), /can’t be read only/);
  for (const [id, readOnly, copy] of [['claude-code', true, true], ['gemini-cli', false, true], ['cursor-cli', false, false], ['antigravity-cli', false, false], ['claude-api', false, false]]) {
    const e = (await import('../server/engine-list.js')).listEngines().find((x) => x.id === id);
    assert.deepEqual([!W.isolationProblem(e, 'read'), !W.isolationProblem(e, 'review')], [readOnly, copy], id);
    assert.equal(W.isolationProblem(e, null), null);
  }
  assert.throws(() => start(d, {}, { isolation: 'sideways' }), /Choose how/);
  assert.throws(() => startClaudeTask({ name: 'Commit', instructions: 'git commit and push my changes', folder: d, isolation: 'review' }), /can’t wait for a review/);
  // Without a choice, a task works as it always did.
  const direct = start(d, { write: { 'a.txt': 'A\n' } }, { isolation: null });
  await ended(direct.id);
  assert.equal(read(d, 'a.txt'), 'A\n');
  assert.deepEqual([wsId(direct.id), taskChanges(direct.id).files], [undefined, 1]);
});

test('an AI team works in a separate copy, and doesn’t run a check that needs packages the copy lacks', async () => {
  const d = folder({ 'a.txt': 'a\n', 'node_modules/x.js': 'x' });
  const at = [];
  setTeamTestHooks({ runStage: async (engine, { folder: f, access, prompt }) => {
    at.push([f, access]);
    if (access === 'edit') fs.writeFileSync(path.join(f, 'a.txt'), 'team\n');
    return /Changes made/.test(prompt) ? 'VERDICT: APPROVE' : 'ok';
  } });
  const t = startTeamTask({ goal: 'Improve the text', folder: d, isolation: 'review', check: 'node --version' });
  const e = await ended(t.id);
  setTeamTestHooks(null);
  await waitFor(() => !teamRunningCount());
  assert.equal(e.status, 'completed', e.error);
  assert.ok(at.length >= 3 && at.every(([f]) => f.startsWith(path.join(DATA, 'workspaces'))));
  assert.match(JSON.parse(e.detail).stages.find((s) => s.key === 'test').note, /installed packages \(node_modules\)/);
  assert.equal(read(d, 'a.txt'), 'a\n');
  const r = await review(wsId(t.id));
  assert.equal(r.files.length, 1);
  await R.decideAll(r.id, { action: 'accept', rev: r.rev });
  assert.equal(read(d, 'a.txt'), 'team\n');
});

test('automations keep the choice; old ones and new ones without it change the folder directly', async () => {
  const d = repo({ 'a.txt': 'a\n' });
  const make = (x) => api('POST', '/api/automations', { name: 'Nightly', prompt: ops({ write: { 'a.txt': 'A\n' } }), mode: 'task', folder: d, schedule: { every: 'manual' }, ...x });
  const plain = (await make({})).body;
  assert.equal(plain.isolation, null);
  const a = (await make({ isolation: 'branch' })).body;
  assert.deepEqual([a.isolation, a.isolation_label], ['branch', 'Separate Git branch and folder']);
  assert.equal((await make({ isolation: 'nope' })).status, 400);
  assert.equal((await make({ isolation: 'branch', folder: folder({}) })).status, 400);
  const p = (await api('POST', '/api/automations/preview', { name: 'x', prompt: 'commit and push to git', mode: 'task', folder: d, isolation: 'review', schedule: { every: 'manual' } })).body;
  assert.match(p.problems.map((x) => x.message).join(), /can’t wait for a review/);
  const run_ = (await api('POST', `/api/automations/${a.id}/run`)).body;
  await ended(run_.task_id);
  assert.equal(read(d, 'a.txt'), 'a\n');
  assert.equal((await review(wsId(run_.task_id))).files.length, 1);
  assert.equal((await api('GET', `/api/automations/${a.id}/history`)).body?.entries?.[0]?.attention ?? 'review', 'review');
  await R.discard(wsId(run_.task_id), { confirm: true });
  assert.equal((await api('PUT', `/api/automations/${a.id}`, { isolation: 'direct' })).body?.isolation ?? null, null);
});

test('over the API: options, the diff of a file, decisions, and nothing without signing in', async () => {
  const d = repo({ 'a.txt': 'a\n' });
  put(d, { 'a.txt': 'b\n' });
  const o = await api('POST', '/api/workspaces/options', { folder: d });
  assert.deepEqual([o.body.git, o.body.branch, o.body.dirty.files, o.body.modes.map((m) => [m.id, m.problem])], [true, 'main', 1, [['read', null], ['review', null], ['branch', null]]]);
  const t = (await api('POST', '/api/claude-tasks', { name: 'Edit', instructions: ops({ write: { 'a.txt': 'c\n' } }), folder: d, isolation: 'review', include_changes: true })).body;
  await ended(t.id);
  const detail = (await api('GET', `/api/tasks/${t.id}`)).body;
  const { id } = detail.review;
  const f = (await api('GET', `/api/workspaces/${id}/file?path=a.txt`)).body;
  assert.deepEqual(f.hunks[0].lines, [['-', 'b', 'lf'], ['+', 'c', 'lf']]);
  for (const bad of ['../a.txt', 'x', '']) assert.equal((await api('GET', `/api/workspaces/${id}/file?path=${encodeURIComponent(bad)}`)).status, 409);
  assert.equal((await api('GET', '/api/workspaces/..%2f..%2fdata')).status, 404);
  assert.equal((await api('GET', `/api/workspaces/${id}`, null, {})).status, 401);
  assert.equal((await api('POST', `/api/workspaces/${id}/discard`, {})).status, 400);
  const r = await api('POST', `/api/workspaces/${id}/decide`, { path: 'a.txt', v: f.v, action: 'accept' });
  assert.equal(r.body.state, 'applied');
  assert.equal(read(d, 'a.txt'), 'c\n');
});

test('a disk problem while applying leaves the file, the list and the review as they were', async () => {
  const d = folder({ 'a.txt': 'a\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n' } });
  const r = await review(ws);
  const real = fs.fsyncSync;
  fs.fsyncSync = () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  try {
    await assert.rejects(R.decide(ws, { path: 'a.txt', v: r.files[0].v, action: 'accept' }), /disk is full/);
  } finally {
    fs.fsyncSync = real;
  }
  assert.deepEqual([fs.readdirSync(d), read(d, 'a.txt'), taskChanges(id)], [['a.txt'], 'a\n', null]);
  assert.equal((await review(ws)).files.length, 1);
  await R.discard(ws, { confirm: true });
});

test('backups bring reviews back to look at only, and leave open copies alone', async () => {
  const d = folder({ 'a.txt': 'a\n' });
  const { ws, id } = await run(d, { write: { 'a.txt': 'A\n' } });
  const made = JSON.parse(JSON.stringify(makeBackup()));
  assert.ok(!JSON.stringify(made.reviews).includes(DATA));
  made.reviews.push({ task_id: 999_999, state: 'open', data: '{}' }, { task_id: id, state: 'evil', data: '{}' });
  made.automations.push({ name: 'x', prompt: 'x', mode: 'task', folder: d, isolation: '__proto__', schedule: { every: 'manual' } });
  restoreBackup(made);
  const t = buildState().tasks.find((x) => x.id === id);
  assert.deepEqual([t.review.id, t.review.imported, t.review.pending], [null, true, 0]);
  assert.equal(JSON.parse(row(id).detail).workspace, undefined);
  assert.match(R.reviewOfTask(id, { full: true }).record.files[0].diff, /\+A/);
  assert.equal(db.prepare("SELECT isolation FROM automations WHERE name = 'x'").get().isolation, 'review', 'an unknown way never becomes “directly”');
  // The copy on this computer still waits, and isn't tied to a task that only shares its ID.
  const r = await review(ws);
  assert.deepEqual([r.state, r.task, r.files.length], ['open', null, 1]);
  await R.discard(ws, { confirm: true });
  await connect();
});

test('the forms and the panel offer exactly the ways the server knows, and say what waits', async () => {
  const { WAYS, reviewNote, reviewSig, wayText } = await import('../public/features/review.js');
  const plural = (n, s) => `${n} ${s}${n === 1 ? '' : 's'}`;
  assert.deepEqual(Object.keys(WAYS).sort(), ['direct', ...Object.keys(W.ISOLATION)].sort());
  for (const [id, name] of Object.entries(W.ISOLATION)) assert.equal(WAYS[id][0], name);
  assert.equal(wayText(null), null, 'a task that changes the folder directly keeps its own wording');
  assert.match(wayText('branch', true), /team works in a separate copy on its own Git branch/);
  assert.equal(reviewNote({ review: null }, { plural }), '');
  assert.equal(reviewNote({ review: { id: null, state: 'open', pending: 3 } }, { plural }), '', 'one from a backup never asks for a decision');
  assert.match(reviewNote({ review: { id: 'abc', state: 'open', pending: 1 } }, { plural }), /1 change to review/);
  assert.notEqual(reviewSig({ review: { id: 'a', state: 'open', pending: 2 } }), reviewSig({ review: { id: 'a', state: 'open', pending: 1 } }));
});
