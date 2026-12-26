/**
 * Recovery points: exact copies of the app's database, kept in the data folder's backups folder. One is made before
 * anything replaces or reshapes the data: restoring a backup, going back to an earlier recovery point, and the first
 * start of a version that changes how data is stored (SCHEMA_VERSION in db.js). None is ever deleted by the app unless
 * you delete it yourself or erase everything.
 *
 * Unlike a backup file, a recovery point is the whole database: your password's hash and your keys are in it, protected
 * exactly as in the live one (keys stay encrypted with master.key, only your account may read the file). So it's only for
 * this computer, and it never leaves the data folder.
 *
 * Going back to one happens as the app starts, before the database is opened: a marker file names the point to use.
 * This file must not import db.js, which uses it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const FOLDER = 'backups';
const MARKER = 'go-back.json';
/** The settings row where a recovery point's own limits on what may be sent wait for the start to add them. */
export const POINT_LIMITS = 'disclosure_of_point';
export const POINT_NAME = /^recovery-\d{8}-\d{6}-[0-9a-f]{4}\.db$/;

/** The folder, made on first use. Only your own account may look inside. */
export function backupsDir(dataDir) {
  const dir = path.join(dataDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** "20261226-185301-4f0a": sorts by time, and two made in the same second differ. */
export const stamp = (now = new Date()) => `${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${crypto.randomBytes(2).toString('hex')}`;

/** A file's details, kept next to it, so listing never has to read a large file. */
export const infoFile = (file) => `${file}.info.json`;

/** Writes a file in one step: whole or not at all, readable only by your account. */
export function writeWhole(file, data) {
  const tmp = `${file}.part`;
  try {
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function hashFile(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    for (let n = fs.readSync(fd, buf); n > 0; n = fs.readSync(fd, buf)) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

/** Copies an open database into a new recovery point. Returns its file name. */
export function makePoint(db, dataDir, { reason, appVersion = null, counts = null }) {
  const name = `recovery-${stamp()}.db`;
  const file = path.join(backupsDir(dataDir), name);
  const tmp = `${file}.part`;
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    fs.chmodSync(tmp, 0o600);
    const info = { reason, created_at: new Date().toISOString(), app_version: appVersion, counts, size: fs.statSync(tmp).size, sha256: hashFile(tmp) };
    fs.renameSync(tmp, file);
    writeWhole(infoFile(file), JSON.stringify(info));
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return name;
}

/** Why a recovery point can't be used, or null when it's whole. */
export function pointProblem(file) {
  let copy;
  try {
    copy = new DatabaseSync(file, { readOnly: true });
    if (copy.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') return 'The database inside is damaged.';
    if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get()) return 'It isn’t RunFex’s database.';
    return null;
  } catch {
    return 'It can’t be opened as a database.';
  } finally {
    copy?.close();
  }
}

/** Asks for a recovery point to be used at the next start, or (null) for that to be called off. */
export function askToGoBack(dataDir, name) {
  const marker = path.join(backupsDir(dataDir), MARKER);
  if (name === null) return fs.rmSync(marker, { force: true });
  if (!POINT_NAME.test(name)) throw new Error('Not a recovery point.');
  writeWhole(marker, JSON.stringify({ name }));
}

export function goingBackTo(dataDir) {
  try {
    const { name } = JSON.parse(fs.readFileSync(path.join(dataDir, FOLDER, MARKER), 'utf8'));
    return POINT_NAME.test(name) ? name : null;
  } catch {
    return null;
  }
}

/**
 * What may leave this computer stays as you have it now: a point from before you turned on local-only mode, or took an
 * AI off your list, mustn't undo that. The point's own limits wait in a row of their own, and the start adds them to
 * yours (finishGoingBack in disclosure.js). The AI summary, if it's off now, stays off too.
 */
function keepLimits(live, next) {
  const get = (db, key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  const put = (key, value) => (value === undefined ? next.prepare('DELETE FROM settings WHERE key = ?').run(key)
    : next.prepare('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)').run(key, value));
  put(POINT_LIMITS, get(next, 'disclosure'));
  put('disclosure', get(live, 'disclosure'));
  for (const row of ['app_version', 'update_result', 'update_attempt']) put(row, get(live, row)); // about the program, not your data
  if (JSON.parse(get(live, 'settings') ?? 'null')?.summary_mode === 'rules') {
    put('settings', JSON.stringify({ ...JSON.parse(get(next, 'settings') ?? 'null'), summary_mode: 'rules' }));
  }
}

/** Copies that were cut off part-way (the computer lost power, say). No list shows them, yet they can hold your data. */
function clearUnfinished(dataDir) {
  const dir = path.join(dataDir, FOLDER);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /^(recovery|backup)-\d{8}-\d{6}-[0-9a-f]{4}\.(db|json)(\.info\.json)?\.part$/.test(n));
  } catch {
    return; // no backups folder yet
  }
  for (const n of names) fs.rmSync(path.join(dir, n), { force: true });
}

/**
 * As the app starts, before its database is opened: puts the chosen recovery point in place. What was there becomes a
 * recovery point itself, so this can be undone the same way. If anything goes wrong, the database stays as it was.
 */
export function goBackIfAsked(dataDir, dbFile) {
  clearUnfinished(dataDir);
  const name = goingBackTo(dataDir);
  if (!name) return null;
  const next = `${dbFile}.next`;
  try {
    const point = path.join(dataDir, FOLDER, name);
    const problem = pointProblem(point);
    if (problem) throw new Error(problem);
    fs.copyFileSync(point, next);
    fs.chmodSync(next, 0o600);
    if (fs.existsSync(dbFile)) {
      const live = new DatabaseSync(dbFile);
      try {
        makePoint(live, dataDir, { reason: 'before-go-back' });
        const copy = new DatabaseSync(next);
        try {
          keepLimits(live, copy);
        } finally {
          copy.close();
        }
        live.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;'); // leaves no -wal for the new file to pick up
      } finally {
        live.close();
      }
    }
    if (fs.existsSync(`${dbFile}-wal`)) throw new Error('Another copy of RunFex has the database open.');
    fs.renameSync(next, dbFile);
    console.log(`[acc] Went back to the recovery point ${name}.`);
    return name;
  } catch (err) {
    fs.rmSync(next, { force: true });
    console.error(`[acc] Couldn’t go back to the recovery point ${name}: ${err.message} Your data is as it was.`);
    return null;
  } finally {
    askToGoBack(dataDir, null);
  }
}
