/**
 * What RunFex itself knows about the work it starts: one row for each task and AI in run_usage, with the tokens that AI
 * reported at the end of its runs. Limits per project, automation and AI team (budgets.js) are counted from it, and it
 * outlives the task for up to KEEP_DAYS, so deleting a task doesn't give its runs back. A row holds no prompts, results
 * or folder paths. The folder is kept as IDs made with this computer's key: its own and one for each folder around it,
 * so a limit on a project also counts the folders inside. An AI that doesn't report tokens leaves them NULL: runs -
 * reported says how many said nothing. No AI reports dollars here.
 */
import path from 'node:path';
import { derivedId } from './crypto.js';
import { db, tx } from './db.js';
import { folderKey } from './folders.js';
import { cleanCount, isNetworkPath, nowIso, sumField, TOKEN_FIELDS } from './util.js';

export const KEEP_DAYS = 62; // this month and the one before it

const IS_WIN = process.platform === 'win32';
const idOf = (key) => derivedId(`run-folder:${key}`).slice(0, 22);
/** The ID of a folder on this computer. Without its key (master.key), nobody can tell which folder it is. */
export const folderId = (folder) => idOf(folderKey(folder, IS_WIN));
/** The IDs of a folder and of every folder around it, as a row keeps them; null without a folder. */
export function folderIds(folder) {
  if (typeof folder !== 'string' || !folder) return null;
  const ids = [];
  for (let at = folderKey(folder, IS_WIN), up; ; at = up) {
    ids.push(idOf(at));
    up = path.dirname(at);
    if (up === at) return JSON.stringify(ids);
  }
}
/** Whether a row's work was in this folder or one inside it. `id`: from folderId. */
export const ranIn = (row, id) => Boolean(row.folder_ids) && JSON.parse(row.folder_ids).includes(id);

/** Removes counts older than KEEP_DAYS. Called at each start, by the scheduler, and before a new count. */
export function dropOldRuns(now = Date.now()) {
  return Number(db.prepare('DELETE FROM run_usage WHERE at < ?').run(new Date(now - KEEP_DAYS * 86_400_000).toISOString()).changes);
}

/** Up to 1.35 a row had the folder's path. The path becomes IDs; nothing else in the row changes. */
export function forgetPaths() {
  const old = db.prepare('SELECT DISTINCT folder FROM run_usage WHERE folder IS NOT NULL').all();
  if (!old.length) return;
  const save = db.prepare('UPDATE run_usage SET folder_ids = ?, folder = NULL WHERE folder = ?');
  tx(() => {
    for (const { folder } of old) save.run(folderIds(folder), folder);
  });
}
try {
  dropOldRuns();
  forgetPaths(); // before anything counts; again at each start, since an older version may have run in between
} catch (err) {
  console.error('[acc] run counts:', err.message);
}

/** A task was created: it counts as one run from now, before any AI has started on it. */
export function noteTask({ key, folder = null, automationId = null, now = nowIso() }) {
  dropOldRuns(Date.parse(now));
  db.prepare("INSERT OR IGNORE INTO run_usage(task_key, engine, folder_ids, automation_id, at) VALUES(?, '', ?, ?, ?)").run(key, folderIds(folder), automationId, now);
}

/** An AI finished a run for a task, however it ended. `usage`: from cleanUsage (util.js); null when it didn't report any. */
export function noteRun(key, engine, usage) {
  const task = db.prepare("SELECT folder_ids, automation_id, at FROM run_usage WHERE task_key = ? AND engine = ''").get(key);
  if (!task) return;
  const u = usage ?? {};
  db.prepare(`INSERT INTO run_usage(task_key, engine, folder_ids, automation_id, at, runs, reported, ${TOKEN_FIELDS.join(', ')}) VALUES(?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    ON CONFLICT(task_key, engine) DO UPDATE SET runs = runs + 1, reported = reported + excluded.reported,
      ${TOKEN_FIELDS.map((f) => `${f} = COALESCE(${f} + excluded.${f}, ${f}, excluded.${f})`).join(', ')}`)
    .run(key, engine, task.folder_ids, task.automation_id, task.at, usage ? 1 : 0, ...TOKEN_FIELDS.map((f) => u[f] ?? null));
}

/** The AI runs of one task: how many, how many said what they used, and the tokens those reported (null: none did). */
export function usageOfTask(key) {
  const rows = db.prepare("SELECT * FROM run_usage WHERE task_key = ? AND engine != ''").all(key);
  return summed(rows);
}

export function summed(rows) {
  const parts = TOKEN_FIELDS.map((f) => sumField(rows, f)).filter((n) => n != null);
  return {
    tasks: new Set(rows.map((r) => r.task_key)).size,
    runs: rows.reduce((n, r) => n + r.runs, 0),
    reported: rows.reduce((n, r) => n + r.reported, 0),
    tokens: parts.length ? parts.reduce((a, b) => a + b, 0) : null,
  };
}

const BACKED_UP = `task_key, engine, folder_ids, automation_id, at, runs, reported, ${TOKEN_FIELDS.join(', ')}`;
export function backupRunUsage(now = Date.now()) {
  return db.prepare(`SELECT ${BACKED_UP} FROM run_usage WHERE at >= ? ORDER BY at`).all(new Date(now - KEEP_DAYS * 86_400_000).toISOString());
}

const ID_LIST = /^\["[\w-]{22}"(?:,"[\w-]{22}"){0,99}\]$/;
/**
 * The folder IDs for a row from a backup. IDs made on another computer mean nothing here, so a task that came back too
 * gives its folder again. A backup from 1.35 has the path itself, which isn't kept.
 */
function restoredIds(r, folders) {
  const folder = [folders.get(r.task_key), r.folder].find((f) => typeof f === 'string' && f && f.length <= 1000 && !isNetworkPath(f));
  if (folder) return folderIds(folder);
  return typeof r.folder_ids === 'string' && ID_LIST.test(r.folder_ids) ? r.folder_ids : null;
}

/**
 * Rows from a backup, each checked. What's counted here already stays: a restore can't give used-up runs back. `newId`:
 * an automation's id in the backup → the one it was restored as.
 */
export function restoreRunUsage(rows, newId, now = nowIso()) {
  const from = new Date(Date.parse(now) - KEEP_DAYS * 86_400_000).toISOString();
  const add = db.prepare(`INSERT INTO run_usage(task_key, engine, folder_ids, automation_id, at, runs, reported, ${TOKEN_FIELDS.join(', ')}) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_key, engine) DO UPDATE SET automation_id = COALESCE(automation_id, excluded.automation_id)`);
  const folders = new Map(db.prepare("SELECT external_id AS k, json_extract(detail, '$.folder') AS folder FROM tasks WHERE json_valid(detail) AND kind IS NOT 'session'").all().map((t) => [t.k, t.folder]));
  for (const r of rows.slice(-20_000)) {
    if (!r || typeof r.task_key !== 'string' || !/^(task|team)-[\w-]{4,40}$/.test(r.task_key)) continue;
    if (typeof r.engine !== 'string' || !/^([a-z0-9][a-z0-9-]{0,39})?$/.test(r.engine)) continue;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (!Number.isFinite(at) || at > Date.parse(now) || new Date(at).toISOString() < from) continue;
    const runs = cleanCount(r.runs) ?? 0;
    add.run(r.task_key, r.engine, restoredIds(r, folders), newId.get(r.automation_id) ?? null, new Date(at).toISOString(), runs, Math.min(cleanCount(r.reported) ?? 0, runs), ...TOKEN_FIELDS.map((f) => cleanCount(r[f])));
  }
}
