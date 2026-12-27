// Where the parts of 1.35.0 meet: problems found by going over the whole release, each with what showed it.
// Tasks that work in a separate copy, Put back, limits, hand-overs and starting again, with a scripted AI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^GIT_/.test(k)) delete process.env[k];
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-rr-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR);

const FAKE = fileURLToPath(new URL('./fixtures/fake-worker.mjs', import.meta.url));
const { db } = await import('../server/db.js');
const { claudeCode } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { followUpTask, retryClaudeTask, startClaudeTask } = await import('../server/runner.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { dropOldCopies, putBack, taskChanges } = await import('../server/changes.js');
const R = await import('../server/workspace-review.js');
const { startServer } = await import('../server/app.js');

claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-code', 'Claude Code', 'pending', ?)").run(new Date().toISOString()).lastInsertRowid);
await syncIntegration(tool);
const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const waitFor = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const ended = (id) => waitFor(() => ['completed', 'failed'].includes(row(id).status) && row(id));
let n = 0;
const folder = (files) => {
  const d = path.join(tmp, `f${++n}`);
  fs.mkdirSync(d);
  for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(d, rel), text);
  return d;
};
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
/** A finished task that made these changes in a separate copy, waiting for review. */
const work = async (dir, ops, isolation = 'review') => {
  const t = startClaudeTask({ name: 'Edit things', instructions: `Change the files in the project.\nOPS:${JSON.stringify(ops)}`, folder: dir, isolation });
  const e = await ended(t.id);
  assert.equal(e.status, 'completed', e.error);
  return { id: t.id, ws: JSON.parse(e.detail).workspace };
};
const lines = (k) => Array.from({ length: k }, (_, i) => `line ${i + 1}\n`).join('');

test('taking the AI’s file over one you edited after accepting a part of it: your edit is what Put back returns', async () => {
  const start = lines(40);
  const d = folder({ 'a.txt': start });
  const { id, ws } = await work(d, { write: { 'a.txt': start.replace('line 2\n', 'AI 2\n').replace('line 35\n', 'AI 35\n') } });
  let f = (await R.getReview(ws)).files[0];
  assert.equal(f.parts, 2);
  await R.decide(ws, { path: 'a.txt', v: f.v, hunk: 0, action: 'accept' });
  const mine = `${read(d, 'a.txt')}written by hand\n`;
  fs.writeFileSync(path.join(d, 'a.txt'), mine);
  [f] = (await R.getReview(ws)).files;
  assert.ok(f.conflict.kept, 'it says the version there now is kept');
  await R.decide(ws, { path: 'a.txt', v: f.v, action: 'theirs', seen: f.conflict.seen });
  assert.ok(!read(d, 'a.txt').includes('written by hand'));
  assert.equal(taskChanges(id).list.length, 1);
  assert.deepEqual(putBack(id).put_back, ['a.txt']);
  assert.equal(read(d, 'a.txt'), mine);
});

test('changes accepted long after the task finished can be put back for 30 days from then', async () => {
  const d = folder({ 'a.txt': 'before\n' });
  const { id, ws } = await work(d, { write: { 'a.txt': 'after\n' } });
  const at = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  db.prepare('UPDATE tasks SET finished_at = ?, updated_at = ? WHERE id = ?').run(at(45), at(45), id);
  await R.decideAll(ws, { action: 'accept', rev: (await R.getReview(ws)).rev });
  dropOldCopies(Date.now() + 2 * 3_600_000);
  assert.ok(taskChanges(id).put_back_ready, 'accepted a moment ago');
  dropOldCopies(Date.now() + 31 * 86_400_000);
  assert.ok(!taskChanges(id).put_back_ready, 'and not for ever');
});

test('after a restore, a follow-up to an assistant task can still be run again', async () => {
  const d = folder({ 'a.txt': 'x\n' });
  const first = await work(d, {}, null);
  const next = followUpTask(first.id, 'Now explain what you did');
  assert.equal((await ended(next.task_id)).status, 'completed');
  restoreBackup(JSON.parse(JSON.stringify(makeBackup('1.35.0'))));
  db.prepare("UPDATE integrations SET status = 'ok' WHERE adapter = 'claude-code'").run();
  await syncIntegration(db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-code'").get().id);
  const again = retryClaudeTask(next.task_id);
  assert.equal(JSON.parse(row(again.task_id).detail).previous.task_id, first.id);
  await ended(again.task_id);
});

test('a file the AI renamed only in upper and lower case isn’t lost when its new name is accepted first, as Windows sees names', async (t) => {
  const logo = Buffer.from([0, 1, 2, 3, 0]);
  const d = folder({ 'Logo.png': logo });
  // The scripted AI writes text, so the picture is a file with a NUL in it.
  const { ws } = await work(d, { delete: ['Logo.png'], write: { 'logo.png': logo.toString('latin1') } });
  const list = fs.readdirSync;
  const fold = (p) => {
    if (path.dirname(String(p)) !== d) return p;
    const hit = list(d).find((f) => f.toLowerCase() === path.basename(p).toLowerCase());
    return hit ? path.join(d, hit) : p;
  };
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'existsSync', 'unlinkSync', 'createReadStream']) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => real(fold(p), ...rest));
  }
  const native = fs.realpathSync.native;
  t.mock.method(fs.realpathSync, 'native', (p, ...rest) => native(fold(p), ...rest));
  let r = await R.getReview(ws);
  const added = r.files.find((f) => f.path === 'logo.png');
  assert.match(added.conflict?.why ?? '', /Logo\.png/);
  await assert.rejects(async () => R.decide(ws, { path: 'logo.png', v: added.v, action: 'accept' }), { status: 409 });
  const gone = r.files.find((f) => f.path === 'Logo.png');
  r = await R.decide(ws, { path: 'Logo.png', v: gone.v, action: 'accept' });
  r = await R.decide(ws, { path: 'logo.png', v: added.v, action: 'accept' });
  t.mock.restoreAll();
  assert.equal(r.state, 'applied');
  assert.deepEqual(fs.readdirSync(d), ['logo.png']);
  assert.ok(fs.readFileSync(path.join(d, 'logo.png')).equals(logo));
});
