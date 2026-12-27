/**
 * What RunFex itself knows about the work it starts: one row for each task and AI in run_usage, with the tokens that AI
 * reported at the end of its runs. Limits per project, automation and AI team (budgets.js) are counted from it, and it
 * outlives the task, so deleting a task doesn't give its runs back. A row holds no names and no text. An AI that
 * doesn't report tokens leaves them NULL: runs - reported says how many said nothing. No AI reports dollars here.
 */
import { db } from './db.js';
import { cleanCount, isNetworkPath, nowIso, sumField, TOKEN_FIELDS } from './util.js';

export const KEEP_DAYS = 62; // this month and the one before it

/** A task was created: it counts as one run from now, before any AI has started on it. */
export function noteTask({ key, folder = null, automationId = null, now = nowIso() }) {
  db.prepare('DELETE FROM run_usage WHERE at < ?').run(new Date(Date.parse(now) - KEEP_DAYS * 86_400_000).toISOString());
  db.prepare("INSERT OR IGNORE INTO run_usage(task_key, engine, folder, automation_id, at) VALUES(?, '', ?, ?, ?)").run(key, folder, automationId, now);
}

/** An AI finished a run for a task, however it ended. `usage`: from cleanUsage (util.js); null when it didn't report any. */
export function noteRun(key, engine, usage) {
  const task = db.prepare("SELECT folder, automation_id, at FROM run_usage WHERE task_key = ? AND engine = ''").get(key);
  if (!task) return;
  const u = usage ?? {};
  db.prepare(`INSERT INTO run_usage(task_key, engine, folder, automation_id, at, runs, reported, ${TOKEN_FIELDS.join(', ')}) VALUES(?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    ON CONFLICT(task_key, engine) DO UPDATE SET runs = runs + 1, reported = reported + excluded.reported,
      ${TOKEN_FIELDS.map((f) => `${f} = COALESCE(${f} + excluded.${f}, ${f}, excluded.${f})`).join(', ')}`)
    .run(key, engine, task.folder, task.automation_id, task.at, usage ? 1 : 0, ...TOKEN_FIELDS.map((f) => u[f] ?? null));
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

export const backupRunUsage = () => db.prepare('SELECT * FROM run_usage ORDER BY at').all();

/**
 * Rows from a backup, each checked. What's counted here already stays: a restore can't give used-up runs back. `newId`:
 * an automation's id in the backup → the one it was restored as.
 */
export function restoreRunUsage(rows, newId, now = nowIso()) {
  const from = new Date(Date.parse(now) - KEEP_DAYS * 86_400_000).toISOString();
  const add = db.prepare(`INSERT INTO run_usage(task_key, engine, folder, automation_id, at, runs, reported, ${TOKEN_FIELDS.join(', ')}) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_key, engine) DO UPDATE SET automation_id = COALESCE(automation_id, excluded.automation_id)`);
  for (const r of rows.slice(-20_000)) {
    if (!r || typeof r.task_key !== 'string' || !/^(task|team)-[\w-]{4,40}$/.test(r.task_key)) continue;
    if (typeof r.engine !== 'string' || !/^([a-z0-9][a-z0-9-]{0,39})?$/.test(r.engine)) continue;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (!Number.isFinite(at) || at > Date.parse(now) || new Date(at).toISOString() < from) continue;
    const folder = typeof r.folder === 'string' && r.folder.length <= 1000 && !isNetworkPath(r.folder) ? r.folder : null;
    const runs = cleanCount(r.runs) ?? 0;
    add.run(r.task_key, r.engine, folder, newId.get(r.automation_id) ?? null, new Date(at).toISOString(), runs, Math.min(cleanCount(r.reported) ?? 0, runs), ...TOKEN_FIELDS.map((f) => cleanCount(r[f])));
  }
}
