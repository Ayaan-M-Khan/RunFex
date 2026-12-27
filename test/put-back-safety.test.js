import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-putback-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { snapshot, compare, LIMITS, trackChanges, recordChanges, changedSoFar, previewPutBack, taskChanges, putBack } = await import('../server/changes.js');
const { claimFolder, folderBusy, folderHolder, releaseFolder } = await import('../server/folders.js');
const { db } = await import('../server/db.js');

const at = (root, rel) => path.join(root, ...rel.split('/'));
const put = (root, files) => {
  for (const [rel, text] of Object.entries(files)) {
    if (text == null) fs.rmSync(at(root, rel), { force: true, recursive: true });
    else {
      fs.mkdirSync(path.dirname(at(root, rel)), { recursive: true });
      fs.writeFileSync(at(root, rel), text);
    }
  }
};
const read = (root, rel) => fs.readFileSync(at(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(at(root, rel));
const project = (files) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmp, 'p-')));
  put(root, files);
  return root;
};
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('custom-agent', 'Put back test', 'tracked', '2026-01-01')").run().lastInsertRowid);
let n = 0;
async function taskThat(root, work) {
  const id = Number(db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, detail, created_at, updated_at) VALUES(?, ?, 'Edit', 'running', ?, '2026-01-01', '2026-01-01')")
    .run(integ, `t${++n}`, JSON.stringify({ folder: root, access: 'edit' })).lastInsertRowid);
  await trackChanges(id, root);
  await work();
  await recordChanges(id);
  db.prepare("UPDATE tasks SET status = 'completed', finished_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  return id;
}
const whys = (r) => Object.fromEntries(r.skipped.map((s) => [s.path, s.why]));
const BIN = Buffer.from([0x89, 0x50, 0, 1, 2, 3]);

test('a file the task only moved is moved back, never deleted as if the task had made it', async () => {
  const root = project({ 'logo.png': BIN, '.env': 'KEY=1\n', 'notes.txt': 'text\n' });
  const id = await taskThat(root, () => {
    fs.mkdirSync(at(root, 'img'));
    fs.renameSync(at(root, 'logo.png'), at(root, 'img/logo.png'));
    fs.renameSync(at(root, '.env'), at(root, '.env.old'));
    fs.renameSync(at(root, 'notes.txt'), at(root, 'img/notes.txt'));
  });
  // On its own, the moved file is the only copy of the original, so it isn't deleted.
  assert.match(whys(putBack(id, { paths: ['img/logo.png'] }))['img/logo.png'], /only copy of logo\.png/);
  assert.ok(exists(root, 'img/logo.png'));
  const r = putBack(id);
  assert.deepEqual(r.skipped, []);
  assert.ok(fs.readFileSync(at(root, 'logo.png')).equals(BIN));
  assert.equal(read(root, '.env'), 'KEY=1\n');
  assert.equal(read(root, 'notes.txt'), 'text\n');
  assert.equal(exists(root, 'img'), false);
  assert.equal(exists(root, '.env.old'), false);
});

test('a copy the task made before overwriting a file it can’t restore is kept', async () => {
  const root = project({ 'logo.png': BIN });
  const id = await taskThat(root, () => put(root, { 'logo.bak.png': BIN, 'logo.png': Buffer.from([1, 0, 9]) }));
  const r = putBack(id);
  assert.deepEqual(r.put_back, []);
  assert.match(whys(r)['logo.bak.png'], /only copy of logo\.png/);
  assert.ok(fs.readFileSync(at(root, 'logo.bak.png')).equals(BIN));
});

test('changes recorded before checksums of earlier contents were kept: a possible move isn’t deleted', async () => {
  const root = project({ 'logo.png': BIN });
  const id = await taskThat(root, () => {
    fs.renameSync(at(root, 'logo.png'), at(root, 'brand.png'));
    put(root, { 'made.txt': 'new\n' });
  });
  if (db.prepare('PRAGMA table_info(task_changes)').all().some((c) => c.name === 'before_hash')) db.prepare('UPDATE task_changes SET before_hash = NULL WHERE task_id = ?').run(id);
  const r = putBack(id);
  assert.ok(exists(root, 'brand.png'));
  assert.deepEqual(r.put_back, ['made.txt']);
});

test('a moved file’s old name taken by you since: neither file is touched', async () => {
  const root = project({ 'logo.png': BIN });
  const id = await taskThat(root, () => fs.renameSync(at(root, 'logo.png'), at(root, 'brand.png')));
  put(root, { 'logo.png': 'yours' });
  assert.deepEqual(putBack(id).put_back, []);
  assert.equal(read(root, 'logo.png'), 'yours');
  assert.ok(exists(root, 'brand.png'));
});

test('text that the database can’t hold exactly is never written back cut short', async () => {
  const text = `${'a'.repeat(9000)}\0${'b'.repeat(100)}\n`;
  const root = project({ 'data.txt': text });
  const id = await taskThat(root, () => put(root, { 'data.txt': 'gone\n' }));
  const r = putBack(id);
  assert.ok(r.put_back.length === 0 || read(root, 'data.txt') === text);
  assert.ok(['gone\n', text].includes(read(root, 'data.txt')));
  // And a stored copy that no longer matches the original's checksum isn't used either.
  const other = project({ 'a.txt': 'original\n' });
  const id2 = await taskThat(other, () => put(other, { 'a.txt': 'changed\n' }));
  db.prepare("UPDATE task_changes SET before_text = 'orig' WHERE task_id = ?").run(id2);
  assert.deepEqual(putBack(id2).put_back, []);
  assert.equal(read(other, 'a.txt'), 'changed\n');
});

test('a write that fails halfway leaves the file as the task left it, and it can be put back later', async (t) => {
  const root = project({ 'a.txt': 'before\n', 'b.txt': 'before\n' });
  const id = await taskThat(root, () => put(root, { 'a.txt': 'after\n', 'b.txt': 'after\n' }));
  const write = fs.writeSync;
  let fail = true;
  t.mock.method(fs, 'writeSync', (fd, data, ...rest) => {
    if (fail) { // a.txt comes first
      fail = false;
      write(fd, 'bef');
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    }
    return write(fd, data, ...rest);
  });
  const r = putBack(id);
  assert.deepEqual(r.put_back, ['b.txt']);
  assert.match(whys(r)['a.txt'], /disk is full/i);
  assert.equal(read(root, 'a.txt'), 'after\n');
  assert.deepEqual(fs.readdirSync(root).sort(), ['a.txt', 'b.txt'], 'nothing half written is left next to it');
  assert.deepEqual(putBack(id).put_back, ['a.txt']);
  assert.equal(read(root, 'a.txt'), 'before\n');
});

test('RunFex stopping in the middle of a write never leaves half a file in your folder', async (t) => {
  const root = project({ 'changed.txt': 'before\n', 'deleted.txt': 'before\n' });
  const id = await taskThat(root, () => put(root, { 'changed.txt': 'after\n', 'deleted.txt': null }));
  // At every point where it could stop, each file is whole: as the task left it, or as it was.
  const seen = new Set();
  const look = () => {
    seen.add(`changed: ${read(root, 'changed.txt')}`);
    seen.add(`deleted: ${exists(root, 'deleted.txt') ? read(root, 'deleted.txt') : 'not there'}`);
  };
  for (const name of ['openSync', 'writeSync', 'writeFileSync', 'renameSync', 'linkSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (...a) => {
      const inside = [a[0], a[1]].some((p) => String(p).startsWith(root));
      if (name === 'writeFileSync' && inside) assert.fail('written in place, which stopping cuts short');
      const out = real(...a);
      if (inside || name === 'writeSync') look();
      return out;
    });
  }
  assert.equal(putBack(id).put_back.length, 2);
  t.mock.restoreAll();
  assert.deepEqual([...seen].sort(), ['changed: after\n', 'changed: before\n', 'deleted: before\n', 'deleted: not there']);
});

test('put back picks up after being interrupted: files already as they were count as done', async () => {
  const root = project({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  const id = await taskThat(root, () => put(root, { 'a.txt': 'ONE\n', 'b.txt': null }));
  put(root, { 'a.txt': 'one\n', 'b.txt': 'two\n' }); // written, but RunFex stopped before noting it
  assert.deepEqual(putBack(id), { ok: true, put_back: ['a.txt', 'b.txt'], skipped: [] });
});

test('a file replaced by a folder, and a folder replaced by a file, both come back', async () => {
  const root = project({ thing: 'was a file\n', 'dir/inner.txt': 'inside\n' });
  const id = await taskThat(root, () => {
    put(root, { thing: null, dir: null });
    put(root, { 'thing/x.txt': 'x\n', dir: 'now a file\n' });
  });
  assert.deepEqual(putBack(id).skipped, []);
  assert.equal(read(root, 'thing'), 'was a file\n');
  assert.equal(read(root, 'dir/inner.txt'), 'inside\n');
});

test('only folders that held files the task added are removed, and only when empty', async () => {
  const root = project({ 'a.txt': 'a\n' });
  const id = await taskThat(root, () => {
    put(root, { 'made/file.txt': 'x\n', 'kept/file.txt': 'x\n' });
    fs.mkdirSync(at(root, 'yours')); // an empty folder made meanwhile, not known to be the task's
  });
  put(root, { 'kept/mine.txt': 'mine\n' });
  putBack(id);
  assert.deepEqual([exists(root, 'made'), exists(root, 'kept/mine.txt'), exists(root, 'yours')], [false, true, true]);
});

test('a link replaced by files isn’t reported as files the task added', async () => {
  const outside = project({ 'f.txt': 'real\n' });
  const root = project({ 'a.txt': 'a\n' });
  try {
    fs.symlinkSync(outside, at(root, 'lib'), 'junction');
  } catch {
    return; // links need extra rights on some systems
  }
  const id = await taskThat(root, () => {
    fs.unlinkSync(at(root, 'lib'));
    put(root, { 'lib/f.txt': 'real\n', 'b.txt': 'b\n' });
  });
  assert.deepEqual(taskChanges(id).list.map((f) => f.path), ['b.txt']);
  assert.equal(taskChanges(id).partial, true);
  putBack(id);
  assert.equal(read(root, 'lib/f.txt'), 'real\n');
});

test('a file that can’t be read now can’t be put back now, and says so', async (t) => {
  const root = project({ 'a.txt': 'before\n' });
  const id = await taskThat(root, () => put(root, { 'a.txt': 'after\n' }));
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (file === at(root, 'a.txt')) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return original(file, ...rest);
  });
  const f = taskChanges(id).list[0];
  assert.equal(f.can_put_back, false);
  assert.match(f.put_back_note, /couldn’t be checked/);
  assert.deepEqual(putBack(id).put_back, []);
});

test('a locked file is described as unread, and is unknown to a check', async (t) => {
  const root = project({ 'package.json': '{}\n', 'data.db': 'x' });
  const original = fs.promises.readFile;
  t.mock.method(fs.promises, 'readFile', async (file, ...rest) => {
    if (String(file).endsWith('package.json')) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return original(file, ...rest);
  });
  const id = 990_001;
  await trackChanges(id, root);
  assert.deepEqual((await changedSoFar(id)).unread, ['package.json']);
  const task = await taskThat(root, () => put(root, { 'package.json': '{"scripts":{}}\n' }));
  const f = taskChanges(task).list[0];
  assert.match(f.note, /couldn’t be read/);
  assert.doesNotMatch(f.put_back_note, /too large/);
});

test('scans cut short by the folder limit, or in different places, invent nothing', async (t) => {
  const root = project(Object.fromEntries(['a', 'b', 'c', 'd'].map((d) => [`${d}/f.txt`, d])));
  const limits = { ...LIMITS, dirs: 3 }; // the root, a and b
  const before = await snapshot(root, limits);
  put(root, { 'a0/new.txt': 'pushes b out of reach' });
  const later = await snapshot(root, limits);
  assert.deepEqual([before.stopped, later.stopped], [true, true]);
  assert.deepEqual(compare(before, later).map((c) => `${c.change} ${c.path}`), ['added a0/new.txt']);
  const original = fs.promises.readdir;
  let denied = 'c';
  t.mock.method(fs.promises, 'readdir', async (dir, ...rest) => {
    if (dir === at(root, denied)) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return original(dir, ...rest);
  });
  const id = await taskThat(root, () => {
    denied = 'd';
    put(root, { 'a/f.txt': 'edited', 'b/new.txt': 'new' });
  });
  assert.deepEqual(taskChanges(id).list.map((f) => f.path), ['a/f.txt', 'b/new.txt']);
});

test('folder holds: names starting with dots overlap, and one unreachable folder doesn’t stop the queue', (t) => {
  const root = project({ '..notes/a.txt': 'x', 'other/b.txt': 'x' });
  const hold = claimFolder(root, 1);
  assert.equal(folderBusy(at(root, '..notes')), true);
  releaseFolder(hold);
  const original = fs.realpathSync.native;
  t.mock.method(fs.realpathSync, 'native', (p, ...rest) => {
    if (String(p).includes('unplugged')) throw Object.assign(new Error('device not ready'), { code: 'EIO' });
    return original(p, ...rest);
  });
  const gone = claimFolder(path.join(root, 'unplugged'), 2);
  assert.equal(folderHolder(path.join(root, 'unplugged', 'sub')), 2);
  assert.equal(folderBusy(path.join(root, 'other')), false);
  releaseFolder(gone);
});

test('a rename that only changes upper and lower case is undone without losing the file, as Windows sees names', async (t) => {
  const root = project({ 'Logo.png': BIN, 'Readme.md': 'read me\n', 'Edited.md': 'one\n' });
  const id = await taskThat(root, () => {
    fs.renameSync(at(root, 'Logo.png'), at(root, 'logo.png'));
    fs.renameSync(at(root, 'Readme.md'), at(root, 'readme.md'));
    fs.renameSync(at(root, 'Edited.md'), at(root, 'edited.md'));
    fs.writeFileSync(at(root, 'edited.md'), 'two\n');
  });
  // Names in the project find a file whatever their case, as on Windows.
  const list = fs.readdirSync;
  const fold = (p) => {
    if (path.dirname(String(p)) !== root) return p;
    const hit = list(root).find((f) => f.toLowerCase() === path.basename(p).toLowerCase());
    return hit ? path.join(root, hit) : p;
  };
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'existsSync', 'writeFileSync', 'unlinkSync', 'renameSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => real(fold(p), ...rest));
  }
  assert.match(whys(putBack(id, { paths: ['readme.md'] }))['readme.md'], /moved here/);
  assert.deepEqual(putBack(id, { paths: ['Readme.md'] }), { ok: true, put_back: ['Readme.md', 'readme.md'], skipped: [] });
  assert.deepEqual(putBack(id).skipped, []);
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(root).sort(), ['Edited.md', 'Logo.png', 'Readme.md']);
  assert.ok(fs.readFileSync(at(root, 'Logo.png')).equals(BIN));
  assert.equal(read(root, 'Readme.md'), 'read me\n');
  assert.equal(read(root, 'Edited.md'), 'one\n');
});

test('put back in a large project, with some files changed since', async () => {
  const files = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`src/m${i}.js`, `v1 ${i}\n`]));
  const root = project(files);
  const id = await taskThat(root, () => put(root, Object.fromEntries(Object.keys(files).map((f, i) => [f, i % 4 ? `v2 ${i}\n` : null]))));
  put(root, { 'src/m1.js': 'yours\n', 'src/m0.js': 'yours\n' });
  const r = putBack(id);
  assert.deepEqual([r.put_back.length, r.skipped.length], [398, 2]);
  assert.equal(read(root, 'src/m399.js'), 'v1 399\n');
  assert.equal(read(root, 'src/m1.js'), 'yours\n');
});

test('the preview says what would happen to each file, changes nothing, and matches what then happens', async () => {
  const root = project({ 'edit.txt': 'one\n', 'gone.txt': 'x\n', 'logo.png': BIN, 'mine.txt': 'a\n', 'back.txt': 'b\n', 'pic.png': BIN.subarray(1) });
  const id = await taskThat(root, () => {
    put(root, { 'edit.txt': 'two\n', 'gone.txt': null, 'mine.txt': 'b\n', 'back.txt': 'c\n', 'new/made.txt': 'new\n', 'pic.png': Buffer.from([0, 7]) });
    fs.renameSync(at(root, 'logo.png'), at(root, 'new/logo.png'));
  });
  put(root, { 'mine.txt': 'yours\n', 'back.txt': 'b\n' });
  const before = await snapshot(root);
  const p = previewPutBack(id);
  assert.deepEqual(compare(before, await snapshot(root)), []);
  assert.deepEqual([p.restore, p.remove, p.recreate, p.move, p.same], [['edit.txt'], ['new/made.txt'], ['gone.txt'], [{ path: 'logo.png', from: 'new/logo.png' }], ['back.txt']]);
  assert.deepEqual(p.skip.map((s) => s.path), ['mine.txt', 'pic.png']);
  assert.equal(taskChanges(id).list.find((f) => f.path === 'mine.txt').edited, true);
  const r = putBack(id);
  assert.deepEqual(r.skipped, p.skip);
  assert.deepEqual(r.put_back, ['back.txt', 'edit.txt', 'gone.txt', 'logo.png', 'new/logo.png', 'new/made.txt']);
  const hold = claimFolder(root, 5);
  assert.throws(() => previewPutBack(id), { status: 409 });
  releaseFolder(hold);
});
