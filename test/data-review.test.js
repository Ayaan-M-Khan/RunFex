import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-data-review-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { db } = await import('../server/db.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { putBack, trackChanges, recordChanges } = await import('../server/changes.js');
const { definesCheck } = await import('../server/checks.js');
const { claimFolder, folderHolder, releaseFolder } = await import('../server/folders.js');
const folder = (name) => { const p = path.join(tmp, name); fs.mkdirSync(p); return fs.realpathSync.native(p); };
function task(root) {
 const i = Number(db.prepare("INSERT INTO integrations(adapter,name,created_at) VALUES('custom-agent','fixture','2026-01-01')").run().lastInsertRowid);
 return Number(db.prepare("INSERT INTO tasks(integration_id,external_id,name,status,detail,created_at,updated_at) VALUES(?,'fixture','fixture','completed',?,'2026-01-01','2026-01-01')").run(i, JSON.stringify({ folder: root, access: 'edit' })).lastInsertRowid);
}
test('imported history cannot remove directories via Put back', () => {
 const root = folder('import'); fs.mkdirSync(path.join(root, 'keep-empty')); const id = task(root);
 db.prepare('UPDATE tasks SET changes = ? WHERE id = ?').run(JSON.stringify({ folder: root, new_dirs: ['keep-empty'] }), id);
 restoreBackup(makeBackup());
 assert.throws(() => putBack(id), /imported from a backup/i);
 assert.ok(fs.existsSync(path.join(root, 'keep-empty')));
});
test('Put back never overwrites another name of a hard-linked file', async () => {
 const root = folder('hardlink'), file = path.join(root, 'file.txt'); fs.writeFileSync(file, 'before'); const id = task(root);
 await trackChanges(id, root); fs.writeFileSync(file, 'after'); await recordChanges(id);
 const outside = path.join(tmp, 'outside.txt'); fs.linkSync(file, outside);
 const result = putBack(id);
 assert.equal(fs.readFileSync(outside, 'utf8'), 'after');
 assert.deepEqual(result.put_back, []);
});
test('folder aliases share a hold, including nonexistent descendants', () => {
 const root = folder('real'), alias = path.join(tmp, 'alias'); fs.symlinkSync(root, alias, 'junction'); const hold = claimFolder(root, 123);
 try { assert.equal(folderHolder(path.join(alias, 'future')), 123); } finally { releaseFolder(hold); }
 assert.equal(folderHolder(alias), null);
});
test('normalized explicit check script paths still require approval after edits', () => {
 for (const arg of ['scripts/../check.js', './scripts/../check.js', '.\\scripts\\..\\check.js']) assert.equal(definesCheck('check.js', ['node', arg]), true, arg);
 assert.equal(definesCheck('other.js', ['node', 'scripts/../check.js']), false);
});
