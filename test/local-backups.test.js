// Backups on this computer: made by you or on a schedule, checked, previewed, restored, and recovery points made before
// anything replaces or reshapes the data.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-localbk-'));
const DATA = path.join(tmp, 'data');
process.env.ACC_DATA_DIR = DATA;
delete process.env.ACC_DB_PATH;
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getRaw, setRaw } = await import('../server/db.js');
const { encrypt, decrypt } = await import('../server/crypto.js');
const { makeBackup, previewBackup } = await import('../server/backup.js');
const { APP_VERSION } = await import('../server/version.js');
const lb = await import('../server/local-backups.js');
const { eraseEverything } = await import('../server/privacy.js');
const DIR = path.join(DATA, 'backups');
const HOUR = 3_600_000;
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

let n = 0;
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const change = () => db.prepare("INSERT INTO notifications(kind, severity, title, body, created_at) VALUES('update', 'info', ?, 'b', ?)").run(`Change ${++n}`, iso());
const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, secret_enc, created_at) VALUES('openai', 'Keyed', 'ok', NULL, ?)").run(iso()).lastInsertRowid);
db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt('sk-secret-value', tool), tool);
const mode = (f) => fs.statSync(f).mode & 0o777;

test('a backup you make is the same as a downloaded one, private to your account, and listed with its details', () => {
  assert.deepEqual(lb.listLocalBackups(), []);
  const id = lb.createLocalBackup();
  const [b] = lb.listLocalBackups();
  assert.equal(b.id, id);
  assert.equal(b.kind, 'backup');
  assert.equal(b.reason, 'manual');
  assert.equal(b.app_version, APP_VERSION);
  assert.equal(b.counts.tools, 1);
  assert.ok(b.size > 100);
  const text = fs.readFileSync(path.join(DIR, id), 'utf8');
  assert.equal(JSON.parse(text).format, 'ai-command-center-backup');
  assert.ok(!text.includes('sk-secret') && !text.includes('secret_enc'));
  if (process.platform !== 'win32') {
    assert.equal(mode(DIR), 0o700);
    assert.equal(mode(path.join(DIR, id)), 0o600);
  }
});

test('checking finds a changed or damaged file, and such a file can’t be restored', () => {
  const id = lb.createLocalBackup();
  assert.equal(lb.checkLocalBackup(id).ok, true);
  const file = path.join(DIR, id);
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace('Keyed', 'Other'));
  assert.match(lb.checkLocalBackup(id).problem, /changed since it was made/);
  assert.equal(lb.listLocalBackups().find((b) => b.id === id).check.ok, false, 'remembered in the list');
  assert.throws(() => lb.readLocalBackup(id), /can’t be restored/);
  fs.writeFileSync(file, text.slice(0, 50));
  fs.rmSync(`${file}.info.json`);
  assert.match(lb.checkLocalBackup(id).problem, /can’t be read/, 'also without its details');
  lb.deleteLocalBackup(id);
  assert.equal(fs.existsSync(file), false);
});

test('only files of ours in the folder can be named', () => {
  fs.writeFileSync(path.join(DIR, 'mine.json'), '{}');
  for (const id of ['../master.key', 'mine.json', '', null, 'backup-20260101-000000-abcd.json/../../acc.db', '..\\acc.db']) {
    assert.throws(() => lb.deleteLocalBackup(id), /Choose a backup/);
    assert.throws(() => lb.checkLocalBackup(id), /Choose a backup/);
  }
  assert.throws(() => lb.deleteLocalBackup('backup-20260101-000000-abcd.json'), /no longer there/);
  assert.equal(lb.listLocalBackups().some((b) => b.id === 'mine.json'), false);
});

test('scheduled backups are off until chosen, then run when due and only if something changed', () => {
  assert.equal(lb.localBackupsView().every, 'off');
  assert.equal(lb.maybeLocalBackup(), null);
  assert.throws(() => lb.setLocalSchedule({ every: 'minute', keep: 0 }), /Choose off/);
  assert.throws(() => lb.setLocalSchedule({ every: 'day', keep: 1 }), /how many/);
  lb.setLocalSchedule({ every: 'day', keep: 0 });
  const t0 = Date.now();
  assert.ok(lb.maybeLocalBackup(t0));
  change();
  assert.equal(lb.maybeLocalBackup(t0 + 23 * HOUR), null);
  assert.ok(lb.maybeLocalBackup(t0 + 24 * HOUR));
  const had = lb.listLocalBackups().length;
  assert.equal(lb.maybeLocalBackup(t0 + 48 * HOUR), null, 'nothing changed');
  assert.equal(lb.listLocalBackups().length, had);
});

test('nothing is removed unless you chose how many to keep, and then only scheduled ones', () => {
  const manual = lb.listLocalBackups().filter((b) => b.reason === 'manual').length;
  let t = Date.now() + 100 * 24 * HOUR;
  for (let i = 0; i < 7; i++) {
    change();
    assert.ok(lb.maybeLocalBackup((t += 24 * HOUR)));
  }
  const scheduled = () => lb.listLocalBackups().filter((b) => b.reason === 'scheduled').length;
  assert.equal(scheduled(), 9);
  lb.setLocalSchedule({ every: 'day', keep: 5 });
  assert.equal(scheduled(), 9, 'choosing a number doesn’t delete anything by itself');
  change();
  lb.maybeLocalBackup((t += 24 * HOUR));
  assert.equal(scheduled(), 5);
  assert.equal(lb.listLocalBackups().filter((b) => b.reason === 'manual').length, manual);
  lb.setLocalSchedule({ every: 'off', keep: 0 });
});

test('a scheduled backup that fails says so once a day and is tried again within the hour', () => {
  lb.setLocalSchedule({ every: 'day', keep: 0 });
  setRaw('local_backups', { ...getRaw('local_backups'), last_at: null });
  fs.renameSync(DIR, `${DIR}-aside`);
  fs.writeFileSync(DIR, 'not a folder');
  const t0 = Date.now();
  try {
    assert.equal(lb.maybeLocalBackup(t0), null);
    assert.match(lb.localBackupsView().last_error, /Couldn’t save the backup/);
    assert.equal(lb.maybeLocalBackup(t0 + HOUR / 2), null);
  } finally {
    fs.rmSync(DIR);
    fs.renameSync(`${DIR}-aside`, DIR);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title = 'The scheduled backup didn’t work'").get().n, 1);
  assert.ok(lb.maybeLocalBackup(t0 + HOUR));
  assert.equal(lb.localBackupsView().last_error, null);
  lb.setLocalSchedule({ every: 'off', keep: 0 });
});

test('a preview says what a backup would bring, what it replaces, and whether this version can read it', () => {
  const b = makeBackup('99.0.0');
  b.integrations.push({ id: 500, adapter: 'from-the-future', name: 'New tool' });
  const p = previewBackup(b);
  assert.equal(p.compatible, true);
  assert.equal(p.now.tools, 1);
  assert.equal(p.counts.tools, 2);
  assert.ok(p.notes.some((x) => /newer than this one/.test(x)));
  assert.ok(p.notes.some((x) => /isn’t in this version/.test(x)));
  assert.ok(p.notes.some((x) => /needs its key/.test(x)));
  assert.equal(previewBackup({ ...b, version: 2 }).compatible, false);
  assert.equal(previewBackup({ hello: 1 }).compatible, false);
  assert.equal(previewBackup(null).compatible, false);
  assert.equal(previewBackup({ format: b.format, version: 1, tasks: 'x', integrations: 'y', exported_at: 'never' }).counts.tasks, 0);
});

test('over HTTP: restoring keeps an exact copy first, asks for your password, and changes nothing when it can’t', async (t) => {
  const { startServer } = await import('../server/app.js');
  const app = await startServer({ port: 0 });
  t.after(() => app.close());
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${p}`, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const password = 'a long test password';
  assert.equal((await call('GET', '/api/local-backups')).status, 401);
  await call('POST', '/api/auth/setup', { username: 'tester', password, setupCode: app.setupCode });
  const { id } = (await call('POST', '/api/local-backups/create', {})).body;
  assert.equal((await call('POST', '/api/local-backups/check', { id })).body.check.ok, true);
  assert.equal((await call('POST', '/api/local-backups/preview', { id })).body.counts.tools, 1);
  change();
  const alertsNow = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind != 'security'").get().n; // a backup leaves those out
  const account = db.prepare("SELECT * FROM notifications WHERE kind = 'security'").all();
  assert.equal(account.length, 1, 'the sign-in');
  const before = alertsNow();
  const points = () => lb.listLocalBackups().filter((b) => b.reason === 'before-restore');
  assert.equal((await call('POST', '/api/local-backups/restore', { id, password: 'wrong password here' })).status, 403);
  assert.equal((await call('POST', '/api/restore', { password, backup: { format: 'x' } })).status, 400);
  assert.equal(points().length, 0, 'a refused restore leaves no copy behind');
  assert.equal(alertsNow(), before);

  const r = await call('POST', '/api/local-backups/restore', { id, password });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(alertsNow(), before - 1);
  assert.deepEqual(db.prepare("SELECT * FROM notifications WHERE kind = 'security'").all(), account, 'alerts about your account stay');
  const [point] = points();
  assert.equal(point.counts.alerts, before);
  const copy = new DatabaseSync(path.join(DIR, point.id), { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, before + 1);
  assert.equal(decrypt(copy.prepare('SELECT secret_enc FROM integrations').get().secret_enc, tool), 'sk-secret-value', 'keys stay encrypted, and usable');
  copy.close();
  if (process.platform !== 'win32') assert.equal(mode(path.join(DIR, point.id)), 0o600);
  assert.equal((await call('POST', '/api/local-backups/restore', { id: point.id, password })).status, 400, 'a recovery point isn’t restored like a backup');

  // No room or no access for the copy: nothing is replaced.
  fs.renameSync(DIR, `${DIR}-aside`);
  fs.writeFileSync(DIR, 'not a folder');
  const stopped = await call('POST', '/api/restore', { password, backup: makeBackup(APP_VERSION) });
  fs.rmSync(DIR);
  fs.renameSync(`${DIR}-aside`, DIR);
  assert.equal(stopped.status, 424);
  assert.match(stopped.body.error, /nothing was replaced/);

  assert.equal((await call('POST', '/api/local-backups/go-back', { id: point.id, password: 'nope nope nope' })).status, 403);
  assert.equal((await call('POST', '/api/local-backups/go-back', { id: point.id, password })).body.going_back_to, point.id);
  assert.equal((await call('POST', '/api/local-backups/delete', { id: point.id, password })).status, 409, 'not while it’s about to be used');
  assert.equal((await call('POST', '/api/local-backups/go-back', { id: null })).body.going_back_to, null);
  assert.equal((await call('POST', '/api/local-backups/delete', { id })).status, 403, 'deleting asks for your password');
  assert.equal((await call('POST', '/api/local-backups/delete', { id, password })).status, 200);
});

/** Starts the app's database in a process of its own and prints what `code` returns. */
const inApp = (dir, code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e',
  `const log = console.log; console.log = console.error; const { db } = await import(${JSON.stringify(new URL('../server/db.js', import.meta.url).href)}); log(JSON.stringify(await (async () => { ${code} })()));`],
{ env: { ...process.env, ACC_DATA_DIR: dir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const files = (dir) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.endsWith('.db')); } catch { return []; } };

test('the first start of a version that changes the database keeps an exact copy first; a new or current one doesn’t', () => {
  const dir = path.join(tmp, 'upgrade');
  inApp(dir, "db.prepare(\"INSERT INTO settings(key, value) VALUES('mark', '1')\").run(); return 1;");
  assert.equal(files(dir).length, 0, 'a new install has nothing to keep');
  inApp(dir, 'return 1;');
  assert.equal(files(dir).length, 0);
  const d = new DatabaseSync(path.join(dir, 'acc.db'));
  d.exec('PRAGMA user_version = 0'); // as every version before this one left it
  d.close();
  assert.equal(inApp(dir, "return db.prepare(\"SELECT value FROM settings WHERE key = 'mark'\").get().value;"), '1');
  assert.equal(files(dir).length, 1);
  inApp(dir, 'return 1;');
  assert.equal(files(dir).length, 1, 'once');
});

test('going back to a recovery point happens at the next start, and can itself be undone', () => {
  const dir = path.join(tmp, 'goback');
  const mark = (v) => inApp(dir, `db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES('mark', '${v}')").run(); return 1;`);
  const read = () => inApp(dir, "return db.prepare(\"SELECT value FROM settings WHERE key = 'mark'\").get()?.value ?? null;");
  mark(1);
  const d = new DatabaseSync(path.join(dir, 'acc.db'));
  d.exec('PRAGMA user_version = 0');
  d.close();
  mark(2); // keeps a copy with 1 first
  const [point] = files(dir);
  const marker = path.join(dir, 'backups', 'go-back.json');
  fs.writeFileSync(marker, JSON.stringify({ name: point }));
  assert.equal(read(), '1');
  assert.equal(fs.existsSync(marker), false, 'asked for once');
  const undo = files(dir).find((f) => f !== point && JSON.parse(fs.readFileSync(path.join(dir, 'backups', `${f}.info.json`))).reason === 'before-go-back');
  fs.writeFileSync(marker, JSON.stringify({ name: undo }));
  assert.equal(read(), '2');

  // A damaged point, or a name that isn't one, leaves everything as it was.
  fs.writeFileSync(path.join(dir, 'backups', point), 'garbage');
  fs.writeFileSync(marker, JSON.stringify({ name: point }));
  assert.equal(read(), '2');
  fs.writeFileSync(marker, JSON.stringify({ name: '../acc.db' }));
  assert.equal(read(), '2');
});

test('going back never loosens what may leave this computer, and keeps the point’s own limits too', () => {
  const dir = path.join(tmp, 'goback-limits');
  const set = (key, value) => inApp(dir, `const { setRaw } = await import(${JSON.stringify(new URL('../server/db.js', import.meta.url).href)}); setRaw('${key}', ${JSON.stringify(value)}); return 1;`);
  const sql = (key, value) => {
    const d = new DatabaseSync(path.join(dir, 'acc.db'));
    d.prepare('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)').run(key, JSON.stringify(value));
    d.exec('PRAGMA user_version = 0'); // so the next start keeps a copy
    d.close();
  };
  set('settings', { summary_mode: 'ai' });
  sql('disclosure', { local_only: false, same_company: true, allowed: ['claude-code', 'codex'] });
  inApp(dir, 'return 1;');
  const [point] = files(dir);
  set('disclosure', { local_only: true, allowed: ['codex', 'gemini-cli'], seen_at: 'x' });
  set('settings', { summary_mode: 'rules' });
  fs.writeFileSync(path.join(dir, 'backups', 'go-back.json'), JSON.stringify({ name: point }));
  const url = (f) => JSON.stringify(new URL(`../server/${f}`, import.meta.url).href);
  const after1 = JSON.parse(inApp(dir, `const { localOnly } = await import(${url('sending.js')}); const { finishGoingBack, disclosureView } = await import(${url('disclosure.js')});
    const { getSettings } = await import(${url('db.js')}); const first = localOnly(); finishGoingBack(); finishGoingBack(); return JSON.stringify({ first, ...disclosureView(), summary: getSettings().summary_mode });`));
  assert.equal(after1.first, true, 'from the very start');
  assert.deepEqual([after1.local_only, after1.same_company, after1.allowed, after1.seen, after1.summary], [true, true, ['codex'], true, 'rules']);
  // Every start runs it, before anything can be sent.
  assert.match(fs.readFileSync(new URL('../server/app.js', import.meta.url), 'utf8'), /export function startServer\([^\n]*\n\s*finishGoingBack\(\);/);
});

test('a copy that was cut off part-way is removed at the next start, and nothing else is', async () => {
  const { goBackIfAsked } = await import('../server/recovery.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-part-'));
  const files = ['recovery-20261226-185301-4f0a.db', 'recovery-20261226-185301-4f0b.db.part', 'mine.part'];
  fs.mkdirSync(path.join(dir, 'backups'));
  for (const f of files) fs.writeFileSync(path.join(dir, 'backups', f), 'x');
  assert.equal(goBackIfAsked(dir, path.join(dir, 'acc.db')), null);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'backups')).sort(), ['mine.part', files[0]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('erasing says so when the backups folder can’t be removed', () => {
  const rm = fs.rmSync;
  const copies = path.join(path.dirname(DIR), 'workspaces');
  fs.rmSync = (p, ...a) => {
    if (p === DIR || p === copies) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return rm(p, ...a);
  };
  try {
    assert.deepEqual(eraseEverything().left, [DIR, copies]);
  } finally {
    fs.rmSync = rm;
  }
});

test('erasing everything also removes the backups on this computer', () => {
  assert.ok(lb.listLocalBackups().length > 0);
  eraseEverything();
  assert.equal(fs.existsSync(DIR), false);
  assert.deepEqual(lb.localBackupsView().backups, []);
});

test('the schedule’s labels sit above their choices: its rules outrank the settings page’s two columns', () => {
  const css = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.match(css('design/system.css'), /\.page-settings section\.card \.field[,\s]/);
  assert.match(css('features/backups.css'), /\.page-settings section\.card \.bk-schedule \.field \{/);
});
