// Opening the database: every earlier version's data comes through an update, and one that can't be opened is left
// exactly as it is, with a message that says what to do. Each start runs in its own process, like the app's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { databaseFile, explainDatabaseError } from '../server/start-error.js';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-start-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const folder = () => {
  const dir = path.join(tmp, String(++n));
  fs.mkdirSync(dir);
  return dir;
};
const run = (dir, code) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', env: { ...process.env, ACC_DATA_DIR: dir, ACC_DB_PATH: '', ACC_MASTER_KEY: 'a'.repeat(64) } });
const serve = (dir) => spawnSync(process.execPath, ['server/index.js'], { cwd: root, encoding: 'utf8', timeout: 20_000, env: { ...process.env, ACC_DATA_DIR: dir, ACC_DB_PATH: '', PORT: '0' } });

const NOW = '2026-01-02T03:04:05.000Z';
for (const file of fs.readdirSync(path.join(root, 'test/fixtures/schemas'))) {
  test(`a database from ${file.replace('.sql', '')} opens with everything in it, twice`, () => {
    const dir = folder();
    const old = new DatabaseSync(path.join(dir, 'acc.db'));
    old.exec(fs.readFileSync(path.join(root, 'test/fixtures/schemas', file), 'utf8'));
    const has = (t) => old.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t);
    old.exec(`INSERT INTO users(username, pass_hash, created_at) VALUES('me', 'h', '${NOW}');
      INSERT INTO integrations(id, adapter, name, created_at) VALUES(1, 'custom-agent', 'Mine', '${NOW}');
      INSERT INTO usage_daily(integration_id, day, source, input_tokens) VALUES(1, '2026-01-02', 'manual', 42);
      INSERT INTO tasks(id, integration_id, external_id, name, status, created_at, updated_at) VALUES(7, 1, 'x', 'Old work', 'completed', '${NOW}', '${NOW}');
      INSERT INTO settings(key, value) VALUES('settings', '{"usage_warn_pct":60}')`);
    if (has('automations')) old.exec(`INSERT INTO automations(id, name, prompt, mode, schedule, last_task_id, created_at) VALUES(3, 'Daily', 'Go', 'task', '{"every":"day","at":"09:00"}', 7, '${NOW}')`);
    const ratings = has('ratings') && !old.prepare('PRAGMA table_info(ratings)').all().some((c) => c.name === 'part');
    if (ratings) old.exec(`INSERT INTO ratings(task_id, engine, category, value, at) VALUES(7, 'codex', 'code', 1, '${NOW}')`);
    old.close();
    const code = `const { db, getSettings } = await import('./server/db.js'); const { buildState } = await import('./server/state.js'); const { buildStats } = await import('./server/stats.js');
      buildStats(); const s = buildState(); const c = (t) => db.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n;
      console.log(JSON.stringify({ task: s.tasks[0].name, usage: db.prepare('SELECT input_tokens AS n FROM usage_daily').get().n, warn: getSettings().usage_warn_pct, users: c('users'), autos: c('automations'), runs: c('automation_runs'), ratings: c('ratings'), ok: db.prepare('PRAGMA integrity_check').get().integrity_check, fk: db.prepare('PRAGMA foreign_key_check').all().length }));`;
    const autos = has2(dir, 'automations');
    for (let i = 0; i < 2; i++) {
      const r = run(dir, code);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), { task: 'Old work', usage: 42, warn: 60, users: 1, autos, runs: autos, ratings: ratings ? 1 : 0, ok: 'ok', fk: 0 });
    }
  });
}
function has2(dir, table) {
  const d = new DatabaseSync(path.join(dir, 'acc.db'));
  const row = d.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table);
  const count = row ? d.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : 0;
  d.close();
  return count;
}

test('a damaged database stops the start, is left untouched, and the message says what to do', () => {
  const dir = folder();
  const file = path.join(dir, 'acc.db');
  fs.writeFileSync(file, 'These are not the bytes you are looking for. '.repeat(200));
  const before = fs.readFileSync(file);
  const r = serve(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /RunFex can’t open its data/);
  assert.match(r.stderr, /damaged/);
  assert.match(r.stderr, /Nothing was changed or deleted/);
  assert.ok(r.stderr.includes(file));
  assert.doesNotMatch(r.stderr, /at file:|node:internal/, 'no stack trace');
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(dir), ['acc.db'], 'nothing was made next to it');
});

test('a database held by another program says so', () => {
  const dir = folder();
  assert.equal(run(dir, "await import('./server/db.js')").status, 0);
  const holder = new DatabaseSync(path.join(dir, 'acc.db'));
  holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  const r = serve(dir);
  holder.exec('ROLLBACK');
  holder.close();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Another program is using RunFex’s data/);
});

test('the kinds of failure, and other errors left to be shown as they are', () => {
  const env = { ACC_DATA_DIR: tmp };
  const sql = (errcode, message = '') => Object.assign(new Error(message), { code: 'ERR_SQLITE_ERROR', errcode });
  const kind = (e) => explainDatabaseError(e, env)?.kind;
  assert.equal(kind(sql(11)), 'damaged');
  assert.equal(kind(sql(26)), 'damaged');
  assert.equal(kind(sql(5)), 'busy');
  assert.equal(kind(sql(261)), 'busy', 'an extended code counts as its kind');
  assert.equal(kind(sql(13)), 'full');
  assert.equal(kind(sql(14)), 'denied');
  assert.equal(kind(sql(8)), 'denied');
  assert.equal(kind(sql(10)), 'disk');
  assert.equal(kind(sql(1, 'no such column: x')), 'other');
  assert.equal(kind(Object.assign(new Error('EACCES'), { code: 'EACCES', syscall: 'mkdir', path: tmp })), 'denied');
  assert.equal(explainDatabaseError(Object.assign(new Error('in use'), { code: 'EADDRINUSE', syscall: 'listen' }), env), null);
  assert.equal(explainDatabaseError(new TypeError('x is not a function'), env), null);
  assert.equal(databaseFile(env), path.join(tmp, 'acc.db'));
  assert.match(explainDatabaseError(sql(11), env).detail, /restore the backup/);
});
