/**
 * Alerts as the page shows them: which are the same problem again, what each one is about (so it opens the right task,
 * tool or setting), whether trying again is safe to offer, reading and snoozing them, and every one there has been.
 * All of it comes from an alert's key (see notify in db.js), which itself is never sent to the page.
 */
import { db, getRaw, taskOfAlert } from './db.js';
import { adapters } from './adapters/index.js';
import { COUNT_MAX, HttpError, nowIso } from './util.js';

const COLS = 'id, kind, severity, title, body, read, created_at, dedupe_key';
const AWAKE = '(snoozed_until IS NULL OR snoozed_until <= ?)';
const PAGE = 50;
const isProblem = (n) => n.severity === 'err' || n.severity === 'warn';

/** What an alert is about when that isn't a task: { group, link }. `group` is the same for the same problem. */
function about(key) {
  const [, what, id] = /^([a-z0-9-]+)(?::(\d+)(?::|$))?/.exec(key ?? '') ?? [];
  const n = Number(id);
  if (n && ['conn', 'blocked', 'spike'].includes(what)) return { group: `${what}:${n}`, link: { type: 'tool', id: n } };
  if (n && ['limit', 'warn'].includes(what)) return { group: `tool-budget:${n}`, link: { type: 'tool', id: n } };
  if (n && what === 'budget') return { group: `limit:${n}`, link: { type: 'setting', id: 'set-limits' } };
  if (n && ['auto', 'auto-off', 'auto-local', 'budget-held'].includes(what)) return { group: `${what}:${n}`, link: { type: 'automations' } };
  return {
    ceiling: { group: 'ceiling', link: { type: 'setting', id: 'set-budgets' } },
    'ceiling-warn': { group: 'ceiling', link: { type: 'setting', id: 'set-budgets' } },
    'ceiling-pace': { group: 'ceiling', link: { type: 'setting', id: 'set-budgets' } },
    'ceiling-pause': { group: 'ceiling-pause', link: { type: 'automations' } },
    'local-backup': { group: 'local-backup', link: { type: 'setting', id: 'set-backup' } },
    'cloud-sync': { group: 'cloud-sync', link: { type: 'setting', id: 'set-backup' } },
    interrupted: { group: null, link: { type: 'tasks', filter: 'stopped' } },
    update: { group: null, link: { type: 'update' } },
    digest: { group: null, link: { type: 'stats' } },
  }[what] ?? (['signin', 'recovery', 'recovery-new', 'pw', '2fa-on', '2fa-off', 'glink', 'gunlink'].includes(what) ? { group: null, link: { type: 'security' } } : { group: null, link: null });
}

/**
 * Adds to each alert: `link` to what it's about, if that's still here (public/app.js goTo),
 * `group` for the same problem again, and `retry` when trying again is safe to offer. A task that failed is only
 * offered while no later run has taken its place; whether it may have changed files is asked before it runs.
 */
export function describeAlerts(rows) {
  const ids = [...new Set(rows.map((n) => taskOfAlert(n.dedupe_key)).filter(Boolean))];
  const tasks = new Map(db.prepare(`SELECT t.id, t.name, t.status, t.outcome, t.runner, t.integration_id, ar.automation_id,
      EXISTS (SELECT 1 FROM tasks n WHERE n.name = t.name AND n.integration_id = t.integration_id AND n.id > t.id) AS later
    FROM tasks t LEFT JOIN automation_runs ar ON ar.task_id = t.id WHERE t.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)).map((t) => [t.id, t]));
  const tools = new Map(db.prepare('SELECT id, adapter, status, enabled FROM integrations').all().map((i) => [i.id, i]));
  const cloud = getRaw('cloud_sync');
  return rows.map(({ dedupe_key: key, ...n }) => {
    const taskId = taskOfAlert(key);
    if (taskId) {
      const t = tasks.get(taskId);
      if (!t) return { ...n, group: null, link: null, retry: null };
      const run = isProblem(n) && /^(?:mine|failed):/.test(key);
      const again = run && t.status === 'failed' && t.outcome !== 'cancelled' && t.runner && t.runner !== 'team' && !t.later;
      return {
        ...n, link: { type: 'task', id: t.id },
        group: run ? `run:${n.severity}:${t.automation_id ? `auto:${t.automation_id}` : `${t.integration_id}:${t.name}`}` : isProblem(n) ? `${/^[a-z-]+/.exec(key)[0]}:${t.id}` : null,
        retry: again ? { type: 'task', id: t.id } : null,
      };
    }
    const a = about(key);
    const tool = a.link?.type === 'tool' ? tools.get(a.link.id) : null;
    const link = a.link?.type === 'tool' && !tool ? null : a.link;
    const retry = /^conn:/.test(key ?? '') && tool?.enabled && tool.status === 'error' && adapters[tool.adapter]?.sync ? { type: 'sync', id: tool.id }
      : a.group === 'local-backup' && getRaw('local_backups')?.last_error ? { type: 'backup' }
        : a.group === 'cloud-sync' && cloud?.key_enc && cloud.last_error ? { type: 'cloud' } : null;
    return { ...n, group: isProblem(n) ? a.group : null, link, retry };
  });
}

/** The alerts in the page's state: the newest hundred that are neither cleared nor snoozed. */
export const currentAlerts = (now = nowIso()) => db.prepare(`SELECT ${COLS} FROM notifications WHERE cleared IS NULL AND ${AWAKE} ORDER BY id DESC LIMIT 100`).all(now);

/** How many there are, over all of them. */
export function alertCounts(now = nowIso()) {
  return {
    ...db.prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE read = 0) AS unread, COUNT(*) FILTER (WHERE severity IN ('err', 'warn')) AS problems
      FROM notifications WHERE cleared IS NULL AND ${AWAKE}`).get(now),
    ...db.prepare('SELECT COUNT(*) FILTER (WHERE cleared IS NULL AND snoozed_until > ?) AS snoozed, COUNT(*) AS history FROM notifications').get(now),
  };
}

const idsOf = (v) => {
  if (!Array.isArray(v) || !v.length || v.length > 500 || v.some((id) => !Number.isSafeInteger(id) || id < 1 || id > COUNT_MAX)) throw new HttpError(400, 'Choose which alerts.');
  return JSON.stringify(v);
};
const IN = 'id IN (SELECT value FROM json_each(?))';

/** Marks alerts read or unread: `ids`, or every one about a `task` (you opened it). Snoozed ones stay as they are. */
export function markAlerts({ ids, task, read } = {}) {
  if (typeof read !== 'boolean') throw new HttpError(400, 'Say whether they are read.');
  if (task !== undefined) {
    if (!Number.isSafeInteger(task) || task < 1) throw new HttpError(400, 'Choose a task.');
    ids = db.prepare("SELECT id, dedupe_key FROM notifications WHERE dedupe_key LIKE '%:' || ? || '%'").all(String(task)).filter((n) => taskOfAlert(n.dedupe_key) === task).map((n) => n.id);
    if (!ids.length) return 0;
  }
  return Number(db.prepare(`UPDATE notifications SET read = ? WHERE read != ? AND ${AWAKE} AND ${IN}`).run(Number(read), Number(read), nowIso(), idsOf(ids)).changes);
}

/**
 * Snoozes alerts: hidden from Alerts for an hour or until 8 am tomorrow (this computer's time), then back as unread.
 * Only those two choices; the time is worked out here, never taken from the request.
 */
export function snoozeAlerts({ ids, until } = {}, at = new Date()) {
  const list = idsOf(ids);
  if (until !== 'hour' && until !== 'tomorrow') throw new HttpError(400, 'Snooze for an hour or until tomorrow.');
  const to = new Date(at);
  if (until === 'hour') to.setTime(to.getTime() + 3600_000);
  else {
    to.setDate(to.getDate() + 1);
    to.setHours(8, 0, 0, 0);
  }
  const r = db.prepare(`UPDATE notifications SET snoozed_until = ?, read = 0 WHERE cleared IS NULL AND ${IN}`).run(to.toISOString(), list);
  if (!r.changes) throw new HttpError(404, 'Alert not found.');
  return { ok: true, snoozed: Number(r.changes), snoozed_until: to.toISOString() };
}

/** Every alert RunFex keeps, newest first and a page at a time, with the ones you cleared or snoozed. `before`: the last one's id on the page before. */
export function alertHistory({ before, limit } = {}) {
  if (before !== undefined && !/^\d{1,12}$/.test(String(before))) throw new HttpError(400, 'That page isn’t there any more. Start from the top of the list.');
  const n = Math.min(200, Math.max(1, Math.floor(Number(limit)) || PAGE));
  const rows = db.prepare(`SELECT ${COLS}, cleared, snoozed_until FROM notifications ${before === undefined ? '' : 'WHERE (created_at, id) < (SELECT created_at, id FROM notifications WHERE id = ?)'}
    ORDER BY created_at DESC, id DESC LIMIT ?`).all(...(before === undefined ? [] : [Number(before)]), n + 1);
  const page = rows.slice(0, n);
  const now = nowIso();
  return {
    alerts: describeAlerts(page).map(({ snoozed_until: until, cleared, ...a }) => ({ ...a, cleared: Boolean(cleared), snoozed_until: !cleared && until > now ? until : null })),
    next: rows.length > n ? page.at(-1).id : null,
  };
}
