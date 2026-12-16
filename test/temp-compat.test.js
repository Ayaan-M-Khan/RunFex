import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const consumer = createRequire(require.resolve('electron-winstaller'));
const tempPath = consumer.resolve('temp');
const temp = consumer('temp');

test('winstaller temporary-directory API preserves callback, Promise and literal-path cleanup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-temp-api-'));
  temp.track();
  try {
    const callbackDir = await new Promise((resolve, reject) => temp.mkdir({ dir: root, prefix: 'callback[set]{a,b}' }, (err, dir) => err ? reject(err) : resolve(dir)));
    const promiseDir = await temp.mkdir({ dir: root, prefix: 'promise[set]' });
    const syncDir = temp.mkdirSync({ dir: root, prefix: 'sync{set}' });
    for (const dir of [callbackDir, promiseDir, syncDir]) {
      assert.ok(dir.startsWith(root + path.sep));
      fs.writeFileSync(path.join(dir, 'nested.txt'), 'fixture');
      fs.chmodSync(path.join(dir, 'nested.txt'), 0o444);
    }
    const untouched = path.join(root, 'untracked');
    fs.mkdirSync(untouched);
    fs.writeFileSync(path.join(untouched, 'keep.txt'), 'keep');
    fs.symlinkSync(untouched, path.join(callbackDir, 'linked'), 'junction');
    const opened = await new Promise((resolve, reject) => temp.open({ dir: root }, (err, file) => err ? reject(err) : resolve(file)));
    fs.closeSync(opened.fd);
    const counts = await new Promise((resolve, reject) => temp.cleanup((err, result) => err ? reject(err) : resolve(result)));
    assert.equal(counts.dirs, 3);
    assert.equal(counts.files, 1);
    for (const file of [callbackDir, promiseDir, syncDir, opened.path]) assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readFileSync(path.join(untouched, 'keep.txt'), 'utf8'), 'keep');
    const second = await temp.mkdir({ dir: root });
    assert.equal((await temp.cleanup()).dirs, 1);
    assert.equal(fs.existsSync(second), false);
    const third = temp.mkdirSync({ dir: root });
    assert.equal(temp.cleanupSync().dirs, 1);
    assert.equal(fs.existsSync(third), false);
    const blocked = path.join(root, 'file');
    fs.writeFileSync(blocked, 'not a directory');
    await assert.rejects(temp.mkdir({ dir: blocked }));
    assert.throws(() => temp.mkdirSync({ dir: blocked }));
  } finally {
    temp.cleanupSync();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tracked temporary directories are removed synchronously on process exit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-temp-exit-'));
  try {
    const code = "const t=require(process.argv[1]);t.track();process.stdout.write(t.mkdirSync({dir:process.argv[2]}));";
    const created = execFileSync(process.execPath, ['-e', code, tempPath, root], { encoding: 'utf8', windowsHide: true });
    assert.ok(created.startsWith(root + path.sep));
    assert.equal(fs.existsSync(created), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
