/**
 * Backups kept on this computer, in the data folder's backups folder: ones you make, ones made on a schedule you choose
 * (off unless you turn it on), and recovery points (recovery.js). They're for undoing a mistake; a disk that fails takes
 * them with it, which the Settings card says.
 *
 * A backup is the same JSON a downloaded backup file holds, so it never has your password or keys. Its details (when,
 * how large, a checksum, how much it holds) sit next to it in a small file. Nothing is deleted on its own unless you
 * choose how many scheduled ones to keep, and then only scheduled ones.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, addEvent, db, getRaw, notify, setRaw } from './db.js';
import { backupCounts, currentCounts, makeBackup, previewBackup } from './backup.js';
import { hashOf } from './cloud-sync.js';
import { POINT_NAME, askToGoBack, backupsDir, goingBackTo, hashFile, infoFile, makePoint, pointProblem, stamp, writeWhole } from './recovery.js';
import { APP_VERSION } from './version.js';
import { HttpError, nowIso, utcDay } from './util.js';

const CONFIG = 'local_backups'; // its own settings row, so restoring a backup never changes it
export const EVERY = { off: 0, day: 24, week: 7 * 24 }; // hours
export const KEEP = [0, 5, 10, 30]; // how many scheduled backups to keep; 0 keeps them all
const RETRY_MS = 60 * 60_000;
const BACKUP_NAME = /^backup-\d{8}-\d{6}-[0-9a-f]{4}\.json$/;

const config = () => ({ every: 'off', keep: 0, ...(getRaw(CONFIG) ?? {}) });
const kindOf = (name) => (BACKUP_NAME.test(name) ? 'backup' : POINT_NAME.test(name) ? 'recovery' : null);

/** The file for a backup you named, which must be one of ours and still there. */
function fileOf(id, kind = null) {
  if (typeof id !== 'string' || !kindOf(id) || (kind && kindOf(id) !== kind)) throw new HttpError(400, 'Choose a backup from the list.');
  const file = path.join(DATA_DIR, 'backups', id);
  let st = null;
  try {
    st = fs.lstatSync(file);
  } catch {
    st = null;
  }
  if (!st?.isFile()) throw new HttpError(404, 'That backup is no longer there.');
  return file;
}

function infoOf(file) {
  try {
    const i = JSON.parse(fs.readFileSync(infoFile(file), 'utf8'));
    return i && typeof i === 'object' ? i : {};
  } catch {
    return {}; // moved here by hand, or its details were lost: it's still listed and can still be used
  }
}

const dateIn = (name) => name.replace(/^\D+(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d).*$/, '$1-$2-$3T$4:$5:$6.000Z');

/** Everything in the folder, newest first. */
export function listLocalBackups() {
  let names;
  try {
    names = fs.readdirSync(path.join(DATA_DIR, 'backups')).filter(kindOf);
  } catch {
    names = [];
  }
  return names.map((id) => {
    const file = path.join(DATA_DIR, 'backups', id);
    const info = infoOf(file);
    let size = null;
    try {
      size = fs.statSync(file).size;
    } catch {
      return null;
    }
    return { id, kind: kindOf(id), reason: info.reason ?? null, created_at: info.created_at ?? dateIn(id), app_version: info.app_version ?? null, counts: info.counts ?? null, size, check: info.check ?? null };
  }).filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}

const why = (err) => (err.code === 'ENOSPC' || /disk is full/i.test(err.message) ? 'The disk is full.' : err.code === 'EACCES' || err.code === 'EPERM' ? 'Windows or another program won’t allow writing to the folder.' : err.message);

function write(reason, backup) {
  try {
    const file = path.join(backupsDir(DATA_DIR), `backup-${stamp()}.json`);
    writeWhole(file, JSON.stringify(backup));
    writeWhole(infoFile(file), JSON.stringify({ reason, created_at: backup.exported_at, app_version: APP_VERSION, counts: backupCounts(backup), sha256: hashFile(file) }));
    return path.basename(file);
  } catch (err) {
    throw new HttpError(500, `Couldn’t save the backup: ${why(err)}`);
  }
}

/** Makes a backup now. */
export function createLocalBackup() {
  try {
    const backup = makeBackup(APP_VERSION);
    const id = write('manual', backup);
    // One that worked after the schedule's failed stands in for it: there's nothing left to fix or to make twice.
    const c = config();
    if (c.last_error) setRaw(CONFIG, { ...c, last_at: nowIso(), last_hash: hashOf(backup), last_id: id, last_error: null, tried_at: null });
    return id;
  } catch (err) {
    throw Object.assign(err, { status: 424 }); // so the reason is shown, rather than a general server error
  }
}

/** An exact copy of the database before something replaces it. Nothing goes ahead without one. */
export function keepRecoveryPoint(reason) {
  try {
    return makePoint(db, DATA_DIR, { reason, appVersion: APP_VERSION, counts: currentCounts() });
  } catch (err) {
    throw new HttpError(424, `RunFex couldn’t first keep a copy of what’s here now, so nothing was replaced. ${why(err)}`);
  }
}

function setCheck(file, ok, problem) {
  const check = { at: nowIso(), ok, problem };
  try {
    writeWhole(infoFile(file), JSON.stringify({ ...infoOf(file), check }));
  } catch {
    /* the answer still goes to you; it just isn't remembered */
  }
  return check;
}

/** Reads a backup back: unchanged since it was made (by its checksum), and something that can be restored. */
export function checkLocalBackup(id) {
  const file = fileOf(id);
  const info = infoOf(file);
  let problem = null;
  try {
    if (info.sha256 && hashFile(file) !== info.sha256) problem = 'The file changed since it was made, so it may be damaged.';
    else if (kindOf(id) === 'recovery') problem = pointProblem(file);
    else {
      const p = previewBackup(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (!p.compatible) problem = p.problem;
    }
  } catch {
    problem = 'The file can’t be read as a backup.';
  }
  return setCheck(file, !problem, problem);
}

/** A backup's contents, refused when the file isn't what was saved. */
export function readLocalBackup(id) {
  const file = fileOf(id, 'backup');
  const check = checkLocalBackup(id);
  if (!check.ok) throw new HttpError(400, `That backup can’t be restored. ${check.problem}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function deleteLocalBackup(id) {
  const file = fileOf(id);
  if (goingBackTo(DATA_DIR) === id) throw new HttpError(409, 'RunFex goes back to that one at its next start. Call that off first.');
  fs.rmSync(file);
  fs.rmSync(infoFile(file), { force: true });
}

/** At the next start, RunFex's data is that recovery point again (null: call it off). */
export function goBackTo(id) {
  if (id === null) return askToGoBack(DATA_DIR, null);
  fileOf(id, 'recovery');
  const check = checkLocalBackup(id);
  if (!check.ok) throw new HttpError(400, `That recovery point can’t be used. ${check.problem}`);
  askToGoBack(DATA_DIR, id);
}

export function setLocalSchedule({ every, keep } = {}) {
  if (!Object.hasOwn(EVERY, every)) throw new HttpError(400, 'Choose off, every day or every week.');
  if (!KEEP.includes(keep)) throw new HttpError(400, 'Choose how many scheduled backups to keep from the list.');
  setRaw(CONFIG, { ...config(), every, keep, last_error: null, tried_at: null });
}

const due = (c) => {
  if (!EVERY[c.every]) return null;
  const next = c.last_at ? Date.parse(c.last_at) + EVERY[c.every] * 3_600_000 : 0;
  return c.last_error && c.tried_at ? Math.max(next, Date.parse(c.tried_at) + RETRY_MS) : next;
};

/** Called every minute by the scheduler. Makes the scheduled backup when it's due and anything changed since the last. */
export function maybeLocalBackup(now = Date.now()) {
  const c = config();
  const at = due(c);
  if (at === null || (now < at && !(Date.parse(c.last_at ?? '') > now + 60_000))) return null; // a last time in the future: the clock was set back
  const stampNow = new Date(now).toISOString();
  try {
    const backup = makeBackup(APP_VERSION);
    const hash = hashOf(backup);
    const same = hash === c.last_hash && c.last_id && fs.existsSync(path.join(DATA_DIR, 'backups', c.last_id));
    const id = same ? c.last_id : write('scheduled', backup);
    setRaw(CONFIG, { ...c, last_at: stampNow, last_hash: hash, last_id: id, last_error: null, tried_at: null });
    if (!same) tidy(c.keep);
    return same ? null : id;
  } catch (err) {
    setRaw(CONFIG, { ...c, last_error: err.message, tried_at: stampNow });
    if (!c.last_error) addEvent(null, 'connection', `The scheduled backup didn’t work: ${err.message}`);
    notify({ kind: 'backup', severity: 'err', title: 'The scheduled backup didn’t work', body: `${err.message} RunFex tries again within the hour.`, dedupe: `local-backup:${utcDay()}` });
    return null;
  }
}

/** Keeps the newest `keep` scheduled backups, when you chose a number. Ones you made and recovery points always stay. */
function tidy(keep) {
  if (!keep) return;
  for (const b of listLocalBackups().filter((x) => x.kind === 'backup' && x.reason === 'scheduled').slice(keep)) deleteLocalBackup(b.id);
}

/**
 * For Overview: the schedule, when the newest backup here was made, and why the last scheduled one failed. Cheap enough
 * for every refresh: it reads the folder's names, not the files.
 */
export function localBackupBrief() {
  const c = config();
  let made = [];
  try {
    made = fs.readdirSync(path.join(DATA_DIR, 'backups')).filter((n) => kindOf(n) === 'backup').map(dateIn);
  } catch {
    /* no folder yet */
  }
  // A scheduled one that found nothing changed made no file, but what's there is as good as new.
  const last = [...made, c.last_at].filter((v) => Number.isFinite(Date.parse(v ?? ''))).sort().pop() ?? null;
  return { every: c.every, last_at: made.length ? last : null, last_error: c.every === 'off' ? null : c.last_error ?? null };
}

export function localBackupsView() {
  const c = config();
  const at = due(c);
  return {
    folder: path.join(DATA_DIR, 'backups'),
    every: c.every,
    keep: c.keep,
    last_at: c.last_at ?? null,
    last_error: c.last_error ?? null,
    next_at: at === null ? null : new Date(Math.max(at, Date.now())).toISOString(),
    going_back_to: goingBackTo(DATA_DIR),
    backups: listLocalBackups(),
  };
}

