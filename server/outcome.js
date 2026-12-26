/**
 * How work that didn't finish ended. Its status is 'failed' everywhere (older versions, backups and scripts know only
 * that), and `outcome` says when the AI wasn't to blame: 'cancelled' by you, or 'interrupted' because RunFex closed.
 * Counts of failures leave both out (FAILED below), and so do an AI's record and an automation's.
 */
export const CANCELLED = 'Cancelled from RunFex.';
export const CLOSED = 'Stopped because RunFex was closed while it ran.';
export const NOT_STARTED = 'RunFex was closed before it started, so nothing ran.';

/** SQL: the AI's work failed. `t` is the tasks table's alias, with its dot. */
export const FAILED = (t = '') => `(${t}status = 'failed' AND ${t}outcome IS NULL)`;

/** An outcome from a backup: a known one, or for an older backup the one its error describes. */
export function restoredOutcome(t) {
  if (t.status !== 'failed') return null;
  if (t.outcome !== undefined) return ['cancelled', 'interrupted'].includes(t.outcome) ? t.outcome : null;
  const e = String(t.error ?? '');
  return !t.runner ? null : /^Cancelled from /.test(e) ? 'cancelled' : /^Stopped because .* was closed while it ran\.$/.test(e) ? 'interrupted' : null;
}

/** Throws the way a stopped request does, so work you cancelled between two steps doesn't start the next one. */
export function throwIfStopped(signal) {
  if (signal.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
}
