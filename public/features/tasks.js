/**
 * Tasks: how each one's state reads, and what you can do when it didn't finish.
 * The server keeps "failed" as the status of work that didn't finish, and `outcome` says when that wasn't the AI's
 * doing: you cancelled it, or RunFex closed while it ran (server/outcome.js).
 */
const STATUS = {
  running: { label: 'Running', icon: 'play', pill: 's-running' },
  stopping: { label: 'Stopping', icon: 'clock', pill: 's-warn' },
  queued: { label: 'Queued', icon: 'clock', pill: 's-queued' },
  scheduled: { label: 'Scheduled', icon: 'clock', pill: 's-scheduled' },
  completed: { label: 'Completed', icon: 'check', pill: 's-completed' },
  failed: { label: 'Failed', icon: 'x', pill: 's-failed' },
  cancelled: { label: 'Cancelled', icon: 'x', pill: 's-queued' },
  interrupted: { label: 'Interrupted', icon: 'warn', pill: 's-warn' },
};
const SESSION = { running: { label: 'Active', icon: 'terminal', pill: 's-running' }, completed: { label: 'Idle', icon: 'terminal', pill: 's-queued' } };

/** A task's state as it's shown: { label, icon, pill }. A session is only ever Active or Idle. */
export function taskStatus(t) {
  if (t.kind === 'session') return SESSION[t.status] ?? SESSION.completed;
  return STATUS[t.stopping ? 'stopping' : t.outcome ?? t.status] ?? { label: String(t.status), icon: 'clock', pill: 's-queued' };
}

/** Failed, and by the AI: not something you cancelled or RunFex closed on. */
export const reallyFailed = (t) => t.status === 'failed' && !t.outcome;

/** In a task's panel: what happened to work that didn't finish, and what that means for its files. */
export function endNote(t, { esc }) {
  if (t.stopping) return `<div class="callout info">Asked to stop. It says Cancelled once ${esc(t.team ? 'the AI at work' : t.runner_label ?? 'the AI')} has actually stopped.</div>`;
  if (!t.error) return '';
  const folder = t.folder && t.access !== 'read';
  if (t.outcome === 'cancelled') {
    // Turning on local-only mode also stops work (server/sending.js): then the error says so, and what it had done.
    const why = /^Cancelled from /.test(t.error) ? 'You cancelled this task.' : esc(t.error);
    return `<div class="callout">${why}${!t.started_at ? ' It hadn’t started.' : t.changes?.files ? ' What it had already changed is listed below.' : ''}</div>`;
  }
  if (t.outcome === 'interrupted') {
    const files = !t.started_at || !folder ? '' : t.access === 'git'
      ? ' It may already have committed or pushed something: check the repository before running it again.'
      : t.changes ? '' : ' It may already have changed files in its folder, and RunFex couldn’t list them. Check the folder before running it again.';
    return `<div class="callout warn">${esc(t.error)}${files} RunFex never runs interrupted work again by itself.</div>`;
  }
  return `<div class="callout err">${esc(t.error)}</div>`;
}
