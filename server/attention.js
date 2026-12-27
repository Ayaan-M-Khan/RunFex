/**
 * What needs you, for the top of Overview: one short line per kind of thing, each leading to where you deal with it.
 * Counted over everything RunFex keeps, never over the tasks the page lists. A line is there while its cause is: it
 * goes once you've decided, looked at the failure, or the problem has passed.
 */
import { db } from './db.js';
import { cloudSyncBrief } from './cloud-sync.js';
import { localBackupBrief } from './local-backups.js';

const FAILED_DAYS = 3; // an older failure is history: Tasks has it
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const cut = (v, max = 160) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
/** "A, B and 3 more" */
export const someNames = (names) => {
  const own = [...new Set(names)];
  return own.length <= 3 ? own.join(', ') : `${own.slice(0, 2).join(', ')} and ${own.length - 2} more`;
};

/** AI teams that stopped to ask you whether a check may run (team.js). */
function questions() {
  return db.prepare("SELECT id, name, detail FROM tasks WHERE status = 'running' AND kind = 'team'").all().filter((t) => {
    try {
      return JSON.parse(t.detail ?? 'null')?.stages?.some((s) => s?.status === 'waiting');
    } catch {
      return false;
    }
  });
}

/**
 * Work that failed, or that RunFex closed on, in the last three days. Left out: what you have looked at, cleared or
 * snoozed on Alerts, and what a later run of the same work has taken over.
 */
function unfinished(now) {
  return db.prepare(`SELECT t.id, t.name, t.error, t.outcome FROM tasks t
    WHERE t.finished_at >= ? AND t.status = 'failed' AND t.outcome IS NOT 'cancelled'
      AND NOT EXISTS (SELECT 1 FROM tasks n WHERE n.name = t.name AND n.integration_id = t.integration_id AND n.id > t.id)
      AND NOT EXISTS (SELECT 1 FROM notifications a WHERE a.dedupe_key IN ('mine:' || t.id || ':' || t.finished_at, 'failed:' || t.id || ':' || t.finished_at)
        AND (a.read = 1 OR a.cleared = 1 OR a.snoozed_until > ?))
    ORDER BY t.finished_at DESC, t.id DESC`).all(new Date(now.getTime() - FAILED_DAYS * 86_400_000).toISOString(), now.toISOString());
}

/** One thing is named and opens itself; several are counted and open the list they're in. */
const line = (kind, severity, list, { one, many, open, all }) => {
  if (!list.length) return null;
  const single = list.length === 1;
  return { kind, severity, count: list.length, ...(single ? one(list[0]) : many(list)), link: single ? open(list[0]) : all };
};

/** The lines, from what they are about. Separate from reading it, so the demo has the same ones. */
export function attentionLines({ questions: asks = [], reviews = [], unfinished: work = [], tools = [], budgets = [], stats = {}, backup = null, cloud = null, update = null }) {
  const byName = (l) => someNames(l.map((x) => x.name));
  const task = (t) => ({ type: 'task', id: t.id });
  const setting = (id) => ({ type: 'setting', id });
  const troubled = tools.filter((t) => t.enabled && ['error', 'signin', 'missing'].includes(t.status));
  const why = (t) => (t.status === 'signin' ? 'Sign in to it again.' : t.status === 'missing' ? 'It isn’t installed on this computer any more.' : cut(t.last_error ?? 'It couldn’t be read.'));
  const passed = [
    ...(stats.ceiling_usd > 0 && stats.cost_mtd >= stats.ceiling_usd ? [{ name: 'your monthly ceiling', link: setting('set-budgets') }] : []),
    ...tools.filter((t) => t.enabled && t.budget_pct >= 100).map((t) => ({ name: `${t.name}’s monthly budget`, link: { type: 'tool', id: t.id } })),
    ...budgets.filter((b) => b.reached).map((b) => ({ name: `${b.covers}, ${b.limit_text}`, link: setting('set-limits') })),
  ];
  const saves = [
    ...(backup?.last_error ? [{ title: 'The scheduled backup didn’t work', text: cut(backup.last_error) }] : []),
    ...(cloud?.error && (cloud.error.needs_you || cloud.error.alerted) ? [{ title: 'Cloud sync can’t back up', text: cloud.error.signin ? 'Your Cloud Runner refused the access key.' : 'What went wrong is in Settings, under Backup.' }] : []),
  ];
  const failed = work.filter((t) => !t.outcome);
  const cutOff = work.filter((t) => t.outcome);
  return [
    line('question', 'warn', asks, { one: (t) => ({ title: `“${cut(t.name, 80)}” has a question`, text: 'May its check command run?' }), many: (l) => ({ title: `${l.length} AI teams have a question`, text: byName(l) }), open: task, all: { type: 'tasks', filter: 'running' } }),
    line('review', 'info', reviews, { one: (r) => ({ title: `Review the changes from “${cut(r.name, 80)}”`, text: `${plural(r.pending, 'file')} waiting. Your folder isn’t changed until you accept.` }), many: (l) => ({ title: `${l.length} reviews waiting for you`, text: byName(l) }), open: (r) => (r.task_id ? task({ id: r.task_id }) : { type: 'review', id: r.id }), all: { type: 'reviews' } }),
    line('failed', 'err', failed, { one: (t) => ({ title: `“${cut(t.name, 80)}” failed`, text: cut(t.error ?? 'No error message was reported.') }), many: (l) => ({ title: `${l.length} tasks failed`, text: byName(l) }), open: task, all: { type: 'tasks', filter: 'failed' } }),
    line('interrupted', 'warn', cutOff, { one: (t) => ({ title: `“${cut(t.name, 80)}” was interrupted`, text: 'RunFex closed before it finished.' }), many: (l) => ({ title: `${l.length} tasks were interrupted`, text: byName(l) }), open: task, all: { type: 'tasks', filter: 'stopped' } }),
    line('connection', 'err', troubled, { one: (t) => ({ title: `${t.name} needs attention`, text: why(t) }), many: (l) => ({ title: `${l.length} tools need attention`, text: byName(l) }), open: (t) => ({ type: 'tool', id: t.id }), all: { type: 'tools' } }),
    line('backup', 'err', saves, { one: (b) => b, many: (l) => ({ title: 'Backups aren’t working', text: l.map((b) => b.title).join('. ') }), open: () => setting('set-backup'), all: setting('set-backup') }),
    line('limit', 'warn', passed, { one: (l) => ({ title: 'A limit is reached', text: l.name[0].toUpperCase() + l.name.slice(1) }), many: (l) => ({ title: `${l.length} limits are reached`, text: byName(l) }), open: (l) => l.link, all: setting('set-limits') }),
    line('update', 'info', update?.available ? [update] : [], { one: (u) => ({ title: `RunFex ${u.latest} is available`, text: `You have ${u.current}.` }), open: () => ({ type: 'update' }) }),
  ].filter(Boolean);
}

/** What needs you now. `state`: the parts of the dashboard's state already worked out. */
export function attention({ tools, reviews, budgets, stats, update, backup = localBackupBrief() }, now = new Date()) {
  return attentionLines({ questions: questions(), reviews: reviews.filter((r) => r.pending > 0), unfinished: unfinished(now), tools, budgets, stats, backup, cloud: cloudSyncBrief(), update });
}
