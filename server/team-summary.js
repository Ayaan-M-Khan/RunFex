/**
 * What a finished AI team task comes down to, for its panel and its report: the goal, the steps, the files that changed,
 * the check, what is still open, what waits for you, and what its AIs reported using. Worked out from what RunFex
 * recorded each time it's shown, so no AI is asked, nothing extra is stored, and a decision you've made is gone from it.
 */
import { db } from './db.js';
import { earlierAttempts } from './team-diff.js';
import { EDITS, cleanRounds, stepOf } from './team-roles.js';
import { usageOfTask } from './run-usage.js';
import { reviewOfTask } from './workspace-review.js';

const LISTED = 50; // files named
const ISSUES = 12;
const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};
const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const didWork = (s) => s.status === 'done' && EDITS.includes(s.role) && !s.no_change;

/**
 * How the folder's check command stands for the work as it is now: passed, failed, or not_run (also when the work changed
 * after it last ran). Null without a check command. `step`: which step said so.
 */
export function checkState(d) {
  if (!d?.check) return null;
  const stages = Array.isArray(d.stages) ? d.stages : [];
  const at = stages.findLastIndex((s) => s.role === 'check' && s.status === 'done' && s.verdict);
  const command = typeof d.check.command === 'string' ? d.check.command : null;
  if (at >= 0 && !stages.slice(at + 1).some((s) => EDITS.includes(s.role) && (didWork(s) || s.status === 'failed'))) {
    return { state: stages[at].verdict === 'pass' ? 'passed' : 'failed', command, step: stages[at].label, why: null };
  }
  const skipped = stages.slice(at + 1).findLast((s) => s.role === 'check' && s.status === 'skipped' && s.note && !['Not reached.', 'Cancelled.'].includes(s.note));
  return { state: 'not_run', command, step: null, why: skipped?.note ?? (at >= 0 ? 'The work changed after it last ran.' : 'The team didn’t get to it.') };
}

/** The problems a review lists, one line each. A review that isn't a list counts as one. */
export function issuesOf(text) {
  const body = String(text ?? '').replace(/^.*VERDICT.*$/im, '').trim();
  const items = [];
  let open = false; // whether the line belongs to the item before it
  for (const line of body.split('\n')) {
    const m = line.match(/^ {0,1}(?:\d{1,2}[.)]|[-*•])\s+(.+)$/);
    if (m) {
      items.push(m[1].trim());
      open = true;
    } else if (!line.trim()) open = false;
    else if (open || (items.length && /^\s{2,}/.test(line))) items[items.length - 1] += ` ${line.trim()}`;
  }
  return (items.length ? items : body ? [body.replace(/\s+/g, ' ')] : []).map((s) => clip(s.replace(/\*\*/g, ''), 400));
}

/** The files the team changed: from the review of a separate copy, or as RunFex measured the folder. Null when that isn't known. */
function filesOf(t, d) {
  if (!d.folder) return null;
  const list = new Map();
  let more = 0;
  let partial = false;
  const review = d.isolation ? reviewOfTask(t.id, { full: true }) : null;
  if (review?.record) {
    for (const f of review.record.files ?? []) list.set(f.path, { path: f.path, change: f.change, state: f.state });
    more = review.record.more ?? 0;
  } else {
    const summary = parse(t.changes);
    if (!summary || d.isolation) return null;
    for (const rows of earlierAttempts(d)) for (const r of rows) list.set(r.path, { path: r.path, change: r.change, state: 'earlier' });
    for (const r of db.prepare('SELECT path, change, restored_at FROM task_changes WHERE task_id = ? ORDER BY path').all(t.id)) list.set(r.path, { path: r.path, change: r.change, state: r.restored_at ? 'put_back' : null });
    more = summary.more ?? 0;
    partial = Boolean(summary.partial || summary.left_out?.length);
  }
  const files = [...list.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  return { count: files.length + more, list: files.slice(0, LISTED), more: more + Math.max(0, files.length - LISTED), partial };
}

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** `t`: the task's whole row. `resume`: the step a new attempt would pick up from (team.js resumePoint). Null while it works, and for Ask all. */
export function teamSummary(t, { resume = null } = {}) {
  if (t?.kind !== 'team' || !['completed', 'failed'].includes(t.status)) return null;
  const d = parse(t.detail);
  if (!d || (d.mode ?? 'team') !== 'team' || !Array.isArray(d.stages)) return null;
  const stages = d.stages;
  const check = checkState(d);
  const rounds = new Set(stages.filter((s) => stepOf(s.key) === 'fix' && s.status === 'done').map((s) => s.key)).size;

  const open = [];
  const at = stages.findLastIndex((s) => s.role === 'reviewer' && s.status === 'done' && s.verdict);
  const since = at < 0 ? [] : stages.slice(at + 1).filter(didWork);
  let openMore = 0;
  if (at >= 0 && stages[at].verdict === 'changes') {
    const all = issuesOf(stages[at].output);
    openMore = Math.max(0, all.length - ISSUES);
    for (const text of all.slice(0, ISSUES)) open.push({ text, by: stages[at].engine_label ?? null });
  }
  if (since.length) open.push({ text: 'The work changed after the last review, so the points above may be fixed already, and nobody has checked that.', by: null });
  if (since.length && open.length === 1) open[0].text = 'The work changed after the last review, and nobody has looked at it since.';
  if (at < 0 && stages.some(didWork)) open.push({ text: 'The work hasn’t been reviewed.', by: null });
  if (check?.state === 'failed') open.push({ text: `The check command fails: ${check.command ?? 'see its step'}`, by: null });
  const broke = stages.find((s) => s.status === 'failed');
  if (t.status === 'failed') open.push({ text: broke ? `${broke.label} didn’t finish: ${broke.error ?? t.error ?? 'no reason given'}` : t.error ?? 'It didn’t finish.', by: null });

  const decide = [];
  const review = d.isolation ? reviewOfTask(t.id) : null;
  if (review?.pending) decide.push(`${n(review.pending, 'changed file')} ${review.pending === 1 ? 'waits' : 'wait'} for your review. Nothing reaches your folder until you accept it.`);
  if (review?.moved_to) decide.push(`The changes still waiting are now reviewed on “${review.moved_to.name}”.`);
  if (t.status === 'completed' && at >= 0 && stages[at].verdict === 'changes') {
    const why = rounds >= cleanRounds(d.rounds) ? `The team used ${rounds === 1 ? 'its one fix round' : rounds === 2 ? 'both of its fix rounds' : `all ${rounds} of its fix rounds`}` : 'The last fixes changed nothing, so the team stopped';
    decide.push(`${why}, and the reviewer still asks for changes. Continue from here to have them made, or leave the work as it is.`);
  } else if (t.status === 'completed' && check?.state === 'failed') decide.push('The check still fails. Continue from here to have it fixed, or look at it yourself.');
  if (check?.state === 'not_run' && t.status === 'completed') decide.push(`The check wasn’t run on the finished work. ${check.command ? `Run “${check.command}” yourself` : 'Run it yourself'} to know whether it passes.`);
  if (t.status === 'failed') decide.push(resume ? `Pick it up from ${resume.from}, which keeps the steps before it, or start over.` : 'Run it again, or leave it.');

  const used = t.external_id ? usageOfTask(t.external_id) : null;
  return {
    goal: typeof d.goal === 'string' ? d.goal : t.description ?? null,
    steps: { done: stages.filter((s) => s.status === 'done').map((s) => s.label), not_reached: stages.filter((s) => s.status === 'skipped' && ['Not reached.', 'Cancelled.'].includes(s.note)).map((s) => s.label) },
    rounds: { used: rounds, max: cleanRounds(d.rounds) },
    files: filesOf(t, d),
    folder: Boolean(d.folder),
    check,
    open, open_more: openMore, decide,
    usage: used?.runs ? { runs: used.runs, reported: used.reported, tokens: used.tokens } : null,
  };
}
