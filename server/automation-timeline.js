/**
 * An automation's History: every run RunFex still has, and the times it didn't run with the reason. Tokens and cost
 * aren't here: AI apps report them per day and model, not per run.
 */
import { adapters } from './adapters/index.js';
import { finishedRate } from './automations.js';
import { db } from './db.js';
import { HttpError } from './util.js';
import { reviewOfTask } from './workspace-review.js';

const PAGE = 50;
const parse = (json) => {
  try {
    return JSON.parse(json ?? 'null');
  } catch {
    return null;
  }
};
const waiting = (id) => (reviewOfTask(id)?.pending ?? 0) > 0;
const label = (id) => adapters[id]?.engine?.label ?? (id === 'claude-api' ? 'Claude API' : id);

/** Which AI did a run, or which ones did in an AI team or Ask all. */
function whoRan(t, detail) {
  if (t.runner !== 'team') return t.runner ? [label(t.runner)] : [];
  const did = (detail?.stages ?? []).filter((s) => s.role !== 'check' && s.engine && (s.status === 'done' || s.status === 'failed' || s.status === 'running'));
  return [...new Set(did.map((s) => s.engine_label ?? label(s.engine)))];
}

function runEntry(r) {
  const detail = parse(r.detail);
  const changes = parse(r.changes);
  const rate = finishedRate(r);
  const took = r.started_at && r.finished_at ? Date.parse(r.finished_at) - Date.parse(r.started_at) : NaN;
  return {
    kind: 'run', at: r.at, due_at: r.due_at, started_by: r.started_by,
    task_id: r.id, status: r.status, outcome: r.outcome ?? null, started_at: r.started_at, finished_at: r.finished_at,
    duration_ms: took >= 0 ? took : null,
    ran_by: whoRan(r, detail),
    error: r.status === 'failed' ? r.error ?? null : null,
    // Only a run in a folder has files to report; `partial`: some of the folder couldn't be read.
    files: changes ? { files: changes.files ?? 0, added: changes.added ?? 0, removed: changes.removed ?? 0, partial: Boolean(changes.partial) } : null,
    // What it needs from you, if anything.
    attention: r.status === 'running' && detail?.stages?.some((s) => s.status === 'waiting') ? 'answer' : detail?.isolation && waiting(r.id) ? 'review' : r.status === 'failed' && !r.outcome ? 'failed' : rate && rate.current == null ? 'rate' : null,
    rating: rate?.current ?? null,
  };
}

export function automationTimeline(id, { before = null, limit = PAGE } = {}) {
  const a = db.prepare('SELECT id, name FROM automations WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'That automation no longer exists.');
  // The cursor is the last entry's time and id, so entries from the same moment aren't lost between pages.
  const m = typeof before === 'string' ? /^([\d:.TZ-]{10,30})_([rl])(\d{1,15})$/.exec(before) : null;
  if (before && !m) throw new HttpError(400, 'That isn’t a place in this history.');
  const rows = db.prepare(`SELECT * FROM (
      SELECT 'r' AS src, t.id AS id, t.created_at AS at FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id WHERE ar.automation_id = :a
      UNION ALL SELECT 'l', id, at FROM automation_log WHERE automation_id = :a
    ) ${m ? 'WHERE (at, src, id) < (:at, :src, :id)' : ''} ORDER BY at DESC, src DESC, id DESC LIMIT :n`)
    .all({ a: a.id, n: limit + 1, ...(m ? { at: m[1], src: m[2], id: Number(m[3]) } : {}) });
  const run = db.prepare(`SELECT ar.due_at, ar.started_by, t.created_at AS at, t.id, t.status, t.started_at, t.finished_at, t.runner, t.detail, t.category, t.changes, t.error, t.outcome
    FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id WHERE ar.automation_id = ? AND t.id = ?`);
  const miss = db.prepare('SELECT kind, at, due_at, reason FROM automation_log WHERE id = ?');
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    id: a.id, name: a.name,
    entries: shown.map((x) => (x.src === 'r' ? runEntry(run.get(a.id, x.id)) : { ...miss.get(x.id) })),
    more: rows.length > limit ? `${last.at}_${last.src}${last.id}` : null,
  };
}
