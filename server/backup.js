/**
 * Backups of your data as one JSON file, and restoring from one.
 *
 * Included: settings, your tools (names, budgets, on/off), usage you logged or your scripts reported, tasks and their
 * results (with the files they changed in their folders), assistant conversations, alerts, automations (and their runs) and standing
 * instructions. Left out on purpose: your password, API keys, ingest tokens and alerts about your account (so a
 * backup file holds no secrets, though it does hold your work in plain text), and anything the app reads again on its own (synced API usage, usage and
 * sessions from AI apps on this computer).
 */
import { db, tx, getSettings, setRaw, addEvent } from './db.js';
import { adapters } from './adapters/index.js';
import { encrypt } from './crypto.js';
import { COUNT_MAX, HttpError, NOTE_MAX, cleanCount, cleanTime, isNetworkPath, nowIso, storedTags } from './util.js';
import { MISSES, cleanSchedule, setChain } from './automations.js';
import { savedValues } from './blanks.js';
import { cleanFolder } from './team.js';
import { cleanExtras, cleanRounds } from './team-roles.js';
import { TASK_STATUSES } from './ingest.js';
import { backupStanding, packStanding, restoreStanding, taskStanding } from './standing.js';
import { backupProfiles, restoreProfiles } from './profiles.js';
import { backupBudgets, restoreBudgets } from './budgets.js';
import { backupRunUsage, restoreRunUsage } from './run-usage.js';
import { backupDisclosure, restoreDisclosure } from './disclosure.js';
import { restoredThread } from './attachments.js';
import { restoredOutcome } from './outcome.js';
import { restoredSettings } from './settings-rules.js';
import { backupReviews, restoreReviews } from './workspace-review.js';
import { ISOLATION, cleanIsolation } from './workspaces.js';
import { APP_VERSION } from './version.js';
import { ACCOUNT_ALERT, isAccountAlert, withoutLinkedAddress } from './account-alerts.js';
import { PARTS, REASONS, forgetRatings, rateable } from './ratings.js';

export const BACKUP_FORMAT = 'ai-command-center-backup';
const COUNTS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'requests'];
const KEPT_USAGE_SOURCES = ['manual', 'webhook', 'app'];

export function makeBackup(appVersion = null) {
  const settings = getSettings();
  return {
    format: BACKUP_FORMAT,
    version: 1,
    app_version: appVersion,
    exported_at: nowIso(),
    settings,
    integrations: db.prepare('SELECT id, adapter, name, budget_usd, enabled, created_at FROM integrations ORDER BY id').all(),
    usage_daily: db.prepare(`SELECT * FROM usage_daily WHERE source IN (${KEPT_USAGE_SOURCES.map(() => '?').join(',')})`).all(...KEPT_USAGE_SOURCES),
    tasks: db.prepare("SELECT * FROM tasks WHERE kind IS NULL OR kind != 'session' ORDER BY id").all(),
    task_progress: db.prepare("SELECT p.* FROM task_progress p JOIN tasks t ON t.id = p.task_id WHERE t.kind IS NULL OR t.kind != 'session'").all(),
    // The list and diffs of changed files, without the earlier copies kept for Put back (large, and only for this computer).
    task_changes: db.prepare("SELECT c.task_id, c.path, c.change, c.added, c.removed, c.binary, c.diff, c.note, c.restored_at FROM task_changes c JOIN tasks t ON t.id = c.task_id WHERE t.kind IS NULL OR t.kind != 'session'").all(),
    reviews: backupReviews(),
    ratings: db.prepare('SELECT * FROM ratings ORDER BY at').all(),
    assistant_threads: db.prepare('SELECT * FROM assistant_threads ORDER BY id').all(),
    notifications: db.prepare('SELECT id, kind, severity, title, body, dedupe_key, read, created_at FROM notifications WHERE kind != ? ORDER BY id DESC LIMIT 500').all(ACCOUNT_ALERT).filter((n) => !isAccountAlert(n)),
    automations: db.prepare('SELECT id, name, prompt, mode, folder, isolation, schedule, enabled, then_id, blank_values, last_run_at, last_task_id, last_error, created_at FROM automations ORDER BY id').all(),
    automation_runs: db.prepare("SELECT ar.automation_id, ar.task_id, ar.due_at, ar.started_by FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id WHERE t.kind IS NULL OR t.kind != 'session' ORDER BY ar.automation_id, ar.task_id").all(),
    automation_log: db.prepare('SELECT automation_id, at, due_at, kind, reason FROM automation_log ORDER BY id').all(),
    standing: backupStanding(),
    disclosure: backupDisclosure(),
    project_profiles: backupProfiles(),
    budgets: backupBudgets(),
    run_usage: backupRunUsage(),
  };
}

/** How much a backup holds, by kind. A list that isn't one counts as none. */
export function backupCounts(b) {
  const n = (v) => (Array.isArray(v) ? v.length : 0);
  return {
    tools: n(b.integrations), tasks: n(b.tasks), conversations: n(b.assistant_threads), automations: n(b.automations), alerts: n(b.notifications),
    ratings: n(b.ratings), instructions: (typeof b.standing?.general === 'string' && b.standing.general.trim() ? 1 : 0) + n(b.standing?.projects),
  };
}

/** The same counts for what's in the app now, which a restore replaces. */
export function currentCounts() {
  const n = (from) => db.prepare(`SELECT COUNT(*) AS n FROM ${from}`).get().n;
  const st = backupStanding();
  return {
    tools: n('integrations'), tasks: n("tasks WHERE kind IS NULL OR kind != 'session'"), conversations: n('assistant_threads'), automations: n('automations'), alerts: n(`notifications WHERE kind != '${ACCOUNT_ALERT}'`),
    ratings: n('ratings'), instructions: (st?.general ? 1 : 0) + (st?.projects?.length ?? 0),
  };
}

const versionParts = (v) => (/^\d+\.\d+\.\d+$/.test(v ?? '') ? v.split('.').map(Number) : null);
/** Below 0 when a is older than b, above when newer, 0 when the same or unknown. */
function compareVersions(a, b) {
  const [x, y] = [versionParts(a), versionParts(b)];
  if (!x || !y) return 0;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** What restoring a backup would bring and replace, and whether this version can read it. Changes nothing. */
export function previewBackup(b) {
  const isBackup = Boolean(b) && typeof b === 'object' && b.format === BACKUP_FORMAT;
  const problem = !isBackup ? 'That file isn’t a RunFex backup.' : b.version !== 1 ? 'This backup was made by a newer version of RunFex. Update the app first.' : null;
  if (problem) return { compatible: false, problem };
  const list = Array.isArray(b.integrations) ? b.integrations.filter((i) => i && typeof i === 'object') : [];
  const known = list.filter((i) => Object.hasOwn(adapters, i.adapter));
  const newer = compareVersions(b.app_version, APP_VERSION) > 0;
  const notes = [];
  if (newer) notes.push(`It was made by RunFex ${b.app_version}, newer than this one (${APP_VERSION}). Anything this version doesn’t know is left out.`);
  if (known.length < list.length) notes.push(`${list.length - known.length} of its tools ${list.length - known.length === 1 ? 'isn’t' : 'aren’t'} in this version, so ${list.length - known.length === 1 ? 'it and its' : 'they and their'} tasks are left out.`);
  const keys = known.filter((i) => adapters[i.adapter].credential).length;
  if (keys) notes.push(`${keys} of its tools ${keys === 1 ? 'needs its key' : 'need their keys'} added again. Backups never hold keys.`);
  if (Array.isArray(b.project_profiles) && b.project_profiles.length) notes.push('Its project settings (such as the AI a project prefers) replace yours. Look them over on Projects.');
  if (Array.isArray(b.budgets)) notes.push(b.budgets.length ? 'Its limits replace yours. Look them over in Settings.' : 'It has no limits, so yours are removed. The monthly budgets of tools aren’t part of these.');
  if (Array.isArray(b.notifications) && b.notifications.some(isAccountAlert)) notes.push('It holds alerts about an account, from an earlier version. Those are left out.');
  if (Array.isArray(b.automations) && b.automations.length) notes.push('Its automations come back switched off, so nothing runs until you turn them on.');
  return {
    compatible: true, problem: null, notes, exported_at: cleanTime(b.exported_at),
    app_version: versionParts(b.app_version) ? b.app_version : null, counts: backupCounts(b), now: currentCounts(),
  };
}

const arr = (v, name) => {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new HttpError(400, `This backup’s ${name} isn’t a list.`);
  return v;
};
const cols = (table) => new Map(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => [c.name, c.type]));

/** A value as its column holds it: SQLite would keep text in a number column, and the app shows numbers as they are. */
function fits(type, v) {
  if (v === undefined || v === null) return null;
  if (type === 'INTEGER' || type === 'REAL') {
    const n = typeof v === 'boolean' ? Number(v) : v;
    // Past this SQLite's numbers can't be read back exactly, and reading them fails.
    return typeof n === 'number' && Math.abs(n) <= 1e15 ? n : null;
  }
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

const AHEAD = ['eta', 'scheduled_for', 'due_at', 'next_run_at']; // times that may still be to come
const TIME = /_at$|^at$|^eta$|^scheduled_for$/;
/**
 * A row with every time in it checked. A damaged one is left out, or where the app needs one, becomes the nearest the
 * row still has, or now. What already happened is never after now, or it would stay on top of every list.
 */
function withTimes(r, have, now) {
  const out = { ...r };
  const damaged = [];
  for (const [k, type] of have) {
    if (type !== 'TEXT' || !TIME.test(k) || r[k] == null) continue;
    out[k] = cleanTime(r[k], AHEAD.includes(k) ? null : now);
    if (!out[k]) damaged.push(k);
  }
  const order = (k) => (k === 'created_at' ? ['started_at', 'finished_at', 'updated_at'] : ['finished_at', 'updated_at', 'started_at', 'created_at']);
  const near = (k) => order(k).map((x) => out[x]).find(Boolean) ?? now;
  for (const k of ['created_at', 'updated_at', 'at']) if (have.has(k) && !out[k]) out[k] = near(k);
  if (damaged.includes('finished_at') && ['completed', 'failed'].includes(r.status)) out.finished_at = near('finished_at');
  return out;
}

const STAGE_STATUSES = ['pending', 'running', 'waiting', 'done', 'failed', 'skipped'];

/** A restored task's detail, with steps the app can show, and without a folder on a network server the backup names. */
function restoredDetail(v, shown, kind) {
  let d;
  try {
    d = typeof v === 'string' ? JSON.parse(v) : v;
  } catch {
    return null;
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const out = { ...d };
  // Run again, a restored task does what its description shows you, not something else the file holds.
  if (out.goal !== undefined) out.goal = shown.replace(/\n\nFolder: [^\n]*$/, '');
  if (out.previous) out.previous = { task_id: Number.isSafeInteger(out.previous.task_id) ? out.previous.task_id : null, name: String(out.previous.name ?? '').slice(0, 80) };
  for (const k of ['mode', 'folder', 'access', 'why', 'handoff']) if (out[k] != null && typeof out[k] !== 'string') out[k] = null;
  if (isNetworkPath(out.folder)) out.folder = null;
  delete out.billed; // a file can't agree to costs for you
  delete out.workspace; // a separate copy on this computer isn't this task's
  if (out.isolation !== undefined && !Object.hasOwn(ISOLATION, out.isolation)) delete out.isolation;
  if (out.rounds !== undefined) out.rounds = cleanRounds(out.rounds);
  if (out.extras !== undefined) out.extras = cleanExtras(out.extras);
  if (out.stages !== undefined || kind === 'team') {
    out.stages = (Array.isArray(out.stages) ? out.stages : []).filter((x) => x && typeof x === 'object' && typeof x.key === 'string')
      .map((x) => ({ ...Object.fromEntries(Object.entries(x).filter(([, y]) => typeof y === 'string' || typeof y === 'boolean')), status: STAGE_STATUSES.includes(x.status) ? x.status : 'skipped',
        ...Object.fromEntries(Object.keys(x).filter((k) => /_at$/.test(k)).map((k) => [k, cleanTime(x[k], nowIso())])) }));
  }
  return JSON.stringify(out);
}

/** A restored conversation's messages, marked as coming from a file so they never count as words you typed here. */
function restoredMessages(v) {
  let list;
  try {
    list = typeof v === 'string' ? JSON.parse(v) : v;
  } catch {
    list = null;
  }
  const block = (x) => x && typeof x === 'object' && typeof x.type === 'string' && (x.type !== 'text' || typeof x.text === 'string');
  return JSON.stringify(withoutLinkedAddress(Array.isArray(list) ? list : [])
    .filter((m) => m && ['user', 'assistant'].includes(m.role) && ((m.role === 'user' && typeof m.content === 'string') || (Array.isArray(m.content) && m.content.every(block))))
    .map((m) => ({ ...m, imported: true })));
}

/** Copies only the columns this version of the app has, so a backup from an older or newer version still loads. */
function insertRows(table, rows, skip = []) {
  if (!rows.length) return;
  const have = cols(table);
  const now = nowIso();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const r = withTimes(raw, have, now);
    const keys = Object.keys(r).filter((k) => have.has(k) && !skip.includes(k));
    if (!keys.length) continue;
    db.prepare(`INSERT OR IGNORE INTO ${table}(${keys.join(', ')}) VALUES(${keys.map(() => '?').join(', ')})`).run(
      ...keys.map((k) => fits(have.get(k), r[k])),
    );
  }
}

/**
 * A restored alert's key says what it's about, and automations and limits come back under new ids. One whose automation
 * didn't come back, and any limit's, points at nothing (0) rather than at another one.
 */
function restoredKey(key, newId) {
  if (typeof key !== 'string') return null;
  const [, what, id, rest] = /^(auto|auto-off|auto-local|budget-held|budget):(\d+):(.*)$/s.exec(key) ?? [];
  if (!what) return key;
  const now = what === 'budget' ? null : newId.get(Number(id));
  return now ? `${what}:${now}:${rest}` : `${what}:0:${id}:${rest}`;
}

const ENGINE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * A backup's ratings, each checked: Good or Not good, by a known AI id, for a part of a task or a reply in a
 * conversation that came back too, with a reason only from the list and only on Not good. A 1.15 backup's ratings have
 * no part: a team's was its builder's, Ask all's an answer's, any other task's its result.
 */
function restoreRatings(rows, now) {
  const tasks = new Map(db.prepare('SELECT id, runner, status, detail FROM tasks').all().map((t) => [t.id, t]));
  const threads = new Set(db.prepare('SELECT id FROM assistant_threads').all().map((t) => t.id));
  const add = db.prepare('INSERT OR IGNORE INTO ratings(task_id, thread_id, turn, part, engine, category, value, reason, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const r of rows) {
    if (!r || typeof r !== 'object' || ![1, -1].includes(r.value) || typeof r.engine !== 'string' || !ENGINE_ID.test(r.engine)) continue;
    const reason = r.value === -1 && typeof r.reason === 'string' && Object.hasOwn(REASONS, r.reason) ? r.reason : null;
    const category = typeof r.category === 'string' && /^[a-z]{1,20}$/.test(r.category) ? r.category : 'general';
    // A date from the future would keep a rating counting forever.
    const at = cleanTime(r.at, now) ?? now;
    if (r.part === 'reply') {
      if (threads.has(r.thread_id) && Number.isInteger(r.turn) && r.turn >= 0 && r.turn < 100_000) add.run(null, r.thread_id, r.turn, 'reply', r.engine, category, r.value, reason, at);
      continue;
    }
    const t = tasks.get(r.task_id);
    if (!t) continue;
    let part = r.part;
    if (part != null) {
      // As the app would take it: a part this task has, by the AI that did it.
      if (!rateable(t).some((x) => x.part === part && x.engine === r.engine)) continue;
    } else {
      let mode = null;
      try {
        mode = JSON.parse(t.detail ?? 'null')?.mode ?? null;
      } catch {
        mode = null;
      }
      part = t.runner === 'team' ? (mode === 'compare' ? 'answer' : 'builder') : 'result';
    }
    if (typeof part === 'string' && Object.hasOwn(PARTS, part)) add.run(t.id, null, null, part, r.engine, category, r.value, reason, at);
  }
}

/**
 * Which tasks were an automation's runs, and how its last one went, for its History and its record. Only history: every
 * restored automation is off with no next run, and no task starts. Runs are linked only between a task and an
 * automation that both came back, and a task has one automation. `newId`: id in the backup → id it was restored as.
 * Backups from before 1.34.1 don't have any of this.
 */
function restoreRuns(runs, log, automations, newId, now) {
  const time = (v) => (cleanTime(v) <= now ? cleanTime(v) : null);
  const tasks = new Set(db.prepare('SELECT id FROM tasks').all().map((t) => t.id));
  const owner = new Map(); // task → the automation it was a run of
  const link = db.prepare('INSERT OR IGNORE INTO automation_runs(automation_id, task_id, due_at, started_by) VALUES(?, ?, ?, ?)');
  for (const r of runs) {
    const id = newId.get(r?.automation_id);
    if (!id || !tasks.has(r.task_id) || owner.has(r.task_id)) continue;
    owner.set(r.task_id, id);
    link.run(id, r.task_id, time(r.due_at), ['schedule', 'chain', 'you'].includes(r.started_by) ? r.started_by : null);
  }
  const note = db.prepare('INSERT INTO automation_log(automation_id, at, due_at, kind, reason) VALUES(?, ?, ?, ?, ?)');
  for (const l of log.slice(-5000)) {
    const id = newId.get(l?.automation_id);
    if (id && time(l.at) && MISSES.includes(l.kind) && typeof l.reason === 'string') note.run(id, time(l.at), cleanTime(l.due_at) /* a run you skipped may still be ahead */, l.kind, l.reason.slice(0, 300));
  }
  const newest = db.prepare('SELECT MAX(task_id) AS id FROM automation_runs WHERE automation_id = ?');
  const save = db.prepare('UPDATE automations SET last_run_at = ?, last_task_id = ?, last_error = ? WHERE id = ?');
  for (const a of automations) {
    const id = newId.get(a?.id);
    if (!id) continue;
    save.run(time(a.last_run_at), owner.get(a.last_task_id) === id ? a.last_task_id : newest.get(id).id,
      typeof a.last_error === 'string' && a.last_error.trim() ? a.last_error.slice(0, 500) : null, id);
  }
}

/**
 * Replaces your tools, tasks, conversations, alerts and settings with a backup's. Your account, the alerts about it and
 * the Claude API key stay as they are. Tools that need a key come back without one and say so, except the connections in `keep`
 * ({ adapter, name, secret, secret_hint, enabled, budget_usd }: the Cloud Runner connection cloud sync uses), which
 * stay connected: the backup's own connection to that tool gets the key, or without one it's added back.
 */
export function restoreBackup(b, { keep = [] } = {}) {
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) throw new HttpError(400, 'That file isn’t a RunFex backup.');
  if (b.version !== 1) throw new HttpError(400, 'This backup was made by a newer version of RunFex. Update the app first.');
  const integrations = arr(b.integrations, 'tools').filter((i) => i && Number.isInteger(i.id) && i.id > 0 && i.id <= COUNT_MAX && Object.hasOwn(adapters, i.adapter));
  const counts = { tools: integrations.length, tasks: arr(b.tasks, 'tasks').length, conversations: arr(b.assistant_threads, 'conversations').length };

  tx(() => {
    db.prepare('DELETE FROM integrations').run(); // usage, tasks, progress and events go with them
    db.prepare('DELETE FROM assistant_threads').run();
    db.prepare('DELETE FROM ratings').run(); // gone with their tasks and conversations already; this makes sure
    // Alerts about your account aren't in backups, and yours stay, like the account itself.
    const account = db.prepare('SELECT * FROM notifications').all().filter(isAccountAlert);
    db.prepare('DELETE FROM notifications').run();
    const now = nowIso();
    const ins = db.prepare('INSERT INTO integrations(id, adapter, name, budget_usd, enabled, status, last_error, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)');
    for (const i of integrations) {
      const a = adapters[i.adapter];
      const needsKey = Boolean(a.credential);
      const status = needsKey ? 'error' : a.sync ? 'pending' : 'tracked';
      ins.run(i.id, i.adapter, String(i.name ?? a.name).slice(0, 80), Number.isFinite(i.budget_usd) ? i.budget_usd : null, i.enabled === 0 ? 0 : 1, status,
        needsKey ? 'Restored from a backup, which doesn’t include keys. Add the key again on this tool’s page.' : null, cleanTime(i.created_at, now) ?? now);
    }
    for (const k of keep) {
      if (!k?.secret || !adapters[k.adapter]) continue;
      let id = integrations.find((i) => i.adapter === k.adapter)?.id;
      if (!id) {
        id = Number(db.prepare("INSERT INTO integrations(adapter, name, budget_usd, enabled, status, created_at) VALUES(?, ?, ?, ?, 'pending', ?)")
          .run(k.adapter, String(k.name ?? adapters[k.adapter].name).slice(0, 80), Number.isFinite(k.budget_usd) ? k.budget_usd : null, k.enabled === 0 ? 0 : 1, now).lastInsertRowid);
        counts.tools++;
      }
      // Keys are encrypted with their row's id bound in, so the key is encrypted again for the row it's in now.
      db.prepare("UPDATE integrations SET secret_enc = ?, secret_hint = ?, status = 'pending', last_error = NULL WHERE id = ?").run(encrypt(k.secret, id), k.secret_hint ?? null, id);
    }
    const ids = new Set(integrations.map((i) => i.id));
    insertRows('usage_daily', arr(b.usage_daily, 'usage').filter((u) => ids.has(u.integration_id) && KEPT_USAGE_SOURCES.includes(u.source) && /^\d{4}-\d\d-\d\d$/.test(u.day) && cleanTime(u.day))
      .map((u) => ({ ...u, ...Object.fromEntries(COUNTS.filter((k) => k in u).map((k) => [k, cleanCount(u[k])])) })));
    const tasks = arr(b.tasks, 'tasks').filter((t) => ids.has(t.integration_id) && t.kind !== 'session');
    // A task that was running when the backup was made isn't running now.
    // A pin is 1 or nothing, and a note is text of at most NOTE_MAX characters, whatever the file says.
    // Tags are only what cleanTags keeps; a reminder isn't brought back (it would go off at once or at an old time).
    const clean = (t) => {
      const tags = storedTags(t.tags);
      // Imported history is display-only, including its directory cleanup instructions.
      let changes = null;
      try {
        const summary = typeof t.changes === 'string' ? JSON.parse(t.changes) : t.changes;
        if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
          changes = JSON.stringify({
            ...summary, files: count(summary.files), added: count(summary.added), removed: count(summary.removed), more: count(summary.more),
            put_back: summary.put_back ? { at: cleanTime(summary.put_back.at, now), files: count(summary.put_back.files) } : undefined,
            left_out: Array.isArray(summary.left_out) ? summary.left_out.filter((x) => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 200)) : [],
            imported: true, new_dirs: [],
          });
        }
      } catch { /* malformed history has no filesystem authority */ }
      return { ...t, status: TASK_STATUSES.includes(t.status) ? t.status : 'failed', outcome: restoredOutcome(t), cancel_requested_at: null, detail: restoredDetail(t.detail, typeof t.description === 'string' ? t.description : '', t.kind), changes, pinned: t.pinned === 1 ? 1 : null, note: typeof t.note === 'string' && t.note.trim() ? t.note.slice(0, NOTE_MAX) : null, tags: tags.length ? JSON.stringify(tags) : null, remind_at: null, standing: packStanding(taskStanding(t.standing)) };
    };
    insertRows('tasks', tasks.map((t) => clean(t.status === 'running' || t.status === 'queued'
      ? { ...t, status: 'failed', outcome: 'interrupted', error: 'Was still running when this backup was made.', finished_at: t.finished_at ?? now }
      : t)));
    const taskIds = new Set(tasks.map((t) => t.id));
    insertRows('task_progress', arr(b.task_progress, 'progress').filter((p) => taskIds.has(p.task_id)));
    // Never what Put back writes: a restored task's changes can be read, not put back.
    insertRows('task_changes', arr(b.task_changes, 'changes').filter((c) => c && taskIds.has(c.task_id)), ['after_hash', 'before_text']);
    restoreReviews(arr(b.reviews, 'reviews'), new Set(db.prepare('SELECT id FROM tasks').all().map((t) => t.id)));
    insertRows('assistant_threads', arr(b.assistant_threads, 'conversations').filter((t) => t && typeof t === 'object').map((t) => restoredThread({ ...t, messages: restoredMessages(t.messages) })));
    restoreRatings(arr(b.ratings, 'ratings'), now);
    db.prepare('DELETE FROM automations').run();
    const newId = new Map(); // id in the backup → id it was restored as
    const chains = [];
    for (const a of arr(b.automations, 'automations')) {
      try {
        if (!['task', 'team', 'compare'].includes(a.mode)) continue;
        const schedule = cleanSchedule(typeof a.schedule === 'string' ? JSON.parse(a.schedule) : a.schedule);
        // Every automation comes back switched off: a backup file could hold a prompt you never wrote, so you look at
        // each one and turn it on yourself. Its folder goes through the same checks as when you choose one (a full
        // path to a folder that exists, not a drive root, your home folder or RunFex's data); one that fails them,
        // or isn't on this computer, is left empty.
        let folder = null;
        if (a.mode !== 'compare' && typeof a.folder === 'string' && a.folder.trim()) {
          try {
            folder = !isNetworkPath(a.folder) && cleanFolder(a.folder) ? a.folder : null;
          } catch {
            folder = null;
          }
        }
        // One that waited for your review never comes back as one that changes the folder directly without saying so.
        let isolation = null;
        try {
          isolation = !folder ? null : cleanIsolation(a.isolation, { team: a.mode === 'team' });
        } catch {
          isolation = 'review';
        }
        const { lastInsertRowid } = db.prepare('INSERT INTO automations(name, prompt, mode, folder, isolation, schedule, enabled, next_run_at, blank_values, created_at) VALUES(?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)')
          .run(String(a.name).slice(0, 80), String(a.prompt).slice(0, 4000), a.mode, folder, isolation, JSON.stringify(schedule), JSON.stringify(savedValues(a.blank_values, String(a.prompt).slice(0, 4000))), cleanTime(a.created_at, now) ?? now);
        if (Number.isInteger(a.id)) newId.set(a.id, Number(lastInsertRowid));
        if (Number.isInteger(a.then_id)) chains.push([Number(lastInsertRowid), a.then_id]);
      } catch {
        /* skip a malformed automation rather than fail the whole restore */
      }
    }
    // "Then run" links come back pointing at the restored ids, with the same loop and length checks as when you set one.
    for (const [id, oldThen] of chains) {
      try {
        if (newId.has(oldThen)) setChain(id, newId.get(oldThen));
      } catch {
        /* a link that would loop or run too long is left off */
      }
    }
    insertRows('notifications', arr(b.notifications, 'alerts').filter((n) => !isAccountAlert(n)).map((n) => (n && typeof n === 'object' ? { ...n, dedupe_key: restoredKey(n.dedupe_key, newId) } : n)));
    const taken = db.prepare('SELECT 1 FROM notifications WHERE id = ?');
    for (const n of account) insertRows('notifications', [n], taken.get(n.id) ? ['id'] : []);
    restoreRuns(arr(b.automation_runs, 'automation runs'), arr(b.automation_log, 'automation history'), arr(b.automations, 'automations'), newId, now);
    if (b.settings && typeof b.settings === 'object') {
      // Each value goes through the Settings page's checks; one that breaks them keeps your current value.
      const s = restoredSettings(getSettings(), b.settings);
      setRaw('settings', s);
    }
    counts.instructions = restoreStanding(b.standing);
    restoreProfiles(b.project_profiles);
    restoreRunUsage(arr(b.run_usage, 'runs'), newId, now);
    restoreBudgets(b.budgets, newId);
    setRaw('summary_cache', undefined);
    setRaw('summary_ai_attempt', undefined);
    restoreDisclosure(b.disclosure); // can only make what may be sent stricter, never wider
  });
  forgetRatings(); // routing uses the restored ratings (and settings) from now on
  addEvent(null, 'connection', `Restored a backup from ${cleanTime(b.exported_at)?.slice(0, 10) ?? 'an unknown date'}: ${counts.tools} tools, ${counts.tasks} tasks, ${counts.conversations} conversations${counts.instructions ? ', with standing instructions' : ''}`);
  return counts;
}
