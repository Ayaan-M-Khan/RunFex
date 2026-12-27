/**
 * What to tell you when RunFex can't start because of its database. The app never resets, renames or deletes a database
 * it can't open: your data may still be fine (another program holding the file, a full disk) or recoverable, so it stops
 * and says what to do. Used by the desktop app's message and the server's console. It imports nothing of the app's, since
 * it runs when loading the app is what failed.
 */
import path from 'node:path';

const dataDir = (env) => path.resolve(env.ACC_DATA_DIR || 'data');
export const databaseFile = (env = process.env) => env.ACC_DB_PATH || path.join(dataDir(env), 'acc.db');

const text = (err) => `${err?.errstr ?? ''} ${err?.message ?? ''}`;
const CASES = [
  { kind: 'damaged', codes: [11, 26], match: /malformed|not a database/i, what: 'The file that holds your RunFex data is damaged, so it can’t be read.',
    steps: ['Close RunFex and copy the whole data folder somewhere safe. Don’t delete anything.', 'If you have a backup (Settings → Backup, or cloud sync), move acc.db, acc.db-wal and acc.db-shm out of the data folder, start RunFex, create your account again and restore the backup.', 'No backup? Look in the backups folder inside the data folder: RunFex keeps ones it made there. Otherwise keep the copy: a SQLite recovery tool can often read most of it.'] },
  { kind: 'busy', codes: [5, 6], match: /database (table )?is locked/i, what: 'Another program is using RunFex’s data.',
    steps: ['Close any other RunFex window, including one in the system tray, and any backup or sync program working on the data folder.', 'Start RunFex again. If it still happens, restart the computer.'] },
  { kind: 'full', codes: [13], match: /disk is full|ENOSPC/i, what: 'The disk is full, so RunFex can’t save anything.', steps: ['Free some space on the disk that holds the data folder, then start RunFex again.'] },
  { kind: 'denied', codes: [8, 14, 23, 3], match: /unable to open|readonly|read-only|EACCES|EPERM|EROFS|ENOTDIR/i, what: 'RunFex isn’t allowed to open or change its data.',
    steps: ['Check that your account can change files in the data folder, and that its drive is connected.', 'Security software can block a program from its own folder: allow RunFex there, then start it again.'] },
  { kind: 'disk', codes: [10], match: /disk I\/O error|EIO/i, what: 'The disk couldn’t read or write RunFex’s data.', steps: ['Copy the data folder to another disk now, in case this one is failing.', 'Restart the computer and try again.'] },
];

/** { kind, title, message, detail, file } for a failure to open or prepare the database, or null for any other error. */
export function explainDatabaseError(err, env = process.env) {
  const sqlite = err?.code === 'ERR_SQLITE_ERROR';
  const file = databaseFile(env);
  if (!sqlite && !(err?.syscall && typeof err.path === 'string' && [file, dataDir(env)].includes(path.resolve(err.path)))) return null;
  // The low byte is the kind of error; the rest says more about it.
  const code = sqlite && Number.isInteger(err.errcode) ? err.errcode & 0xff : null;
  const c = CASES.find((x) => x.codes.includes(code)) ?? CASES.find((x) => x.match.test(text(err)))
    ?? { kind: 'other', what: 'RunFex couldn’t open or update its data.', steps: ['Copy the data folder somewhere safe before trying anything else.', 'Start RunFex again. If it still happens, report the error below at https://github.com/Ayaan-M-Khan/RunFex/issues.'] };
  return {
    kind: c.kind,
    title: 'RunFex can’t open its data',
    message: `${c.what} Nothing was changed or deleted.`,
    detail: `${c.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nData file: ${file}\nError: ${(err?.errstr && err?.message?.includes(err.errstr) ? err.message : text(err).trim()) || 'unknown'}`,
    file,
  };
}

/** Anything else that keeps the desktop app from starting, in the same shape, so it never just closes or shows only code. */
export function explainStartError(err, env = process.env) {
  const known = explainDatabaseError(err, env);
  if (known) return known;
  const said = String(err?.stack || err?.message || err || 'unknown').slice(0, 1500);
  const missing = err?.code === 'ERR_MODULE_NOT_FOUND' || err?.code === 'MODULE_NOT_FOUND';
  return {
    kind: missing ? 'incomplete' : 'unknown',
    title: 'RunFex could not start',
    message: missing ? 'Part of the program is missing, so its installation is incomplete. Your data is kept apart from the program and wasn’t changed.' : 'Something went wrong while RunFex was starting. Your data wasn’t deleted or reset.',
    detail: `${[
      ...(missing ? ['Install RunFex again from https://github.com/Ayaan-M-Khan/RunFex/releases. That keeps your data.'] : ['Try again. If it still happens, restart the computer.', 'If it started after an update, install RunFex again from https://github.com/Ayaan-M-Khan/RunFex/releases. That keeps your data.']),
      'If that doesn’t help, report the error below at https://github.com/Ayaan-M-Khan/RunFex/issues. Take out anything personal first, such as folder names.',
    ].map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nData folder: ${dataDir(env)}\nError: ${said}`,
    file: databaseFile(env),
  };
}
