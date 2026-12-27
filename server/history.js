/**
 * Every task RunFex keeps, a page at a time: the Tasks page's list with its filters, order and search. The dashboard's
 * state (state.js) carries only recent and live work, so anything older is read here.
 *
 * Pages continue from the last row's place in the order rather than counting rows, so work that finishes while you read
 * neither repeats a row nor hides one. Search is a plain scan (LIKE): on 100,000 tasks with long results it took 0.4 s,
 * and on 10,000 0.05 s, while an index for it (FTS5) took 18 s to build and tripled the database's size.
 */
import { db } from './db.js';
import { adapters } from './adapters/index.js';
import { FAILED } from './outcome.js';
import { likeOf, parseQuery, taskMatch } from './query.js';
import { REASONS, rateable } from './ratings.js';
import { viewTasks } from './state.js';
import { COUNT_MAX, HttpError, storedTags } from './util.js';

const PAGE = 50;
const PAGE_MAX = 200;
const PINNED_MAX = 200;

// The groups on the Tasks page. A session is never "completed" work: it's only idle.
const GROUPS = {
  all: '1',
  pinned: 't.pinned = 1',
  running: "t.status = 'running'",
  upcoming: "t.status IN ('queued', 'scheduled')",
  completed: "(t.status = 'completed' AND t.kind IS NOT 'session')",
  failed: FAILED('t.'),
  stopped: 't.outcome IS NOT NULL',
  team: "t.kind = 'team'",
  sessions: "t.kind = 'session'",
  // Finished here and not rated in any part. Which parts a team has to rate is in its detail, so those are checked below.
  torate: "(t.status = 'completed' AND t.runner IS NOT NULL AND t.kind IS NOT 'session' AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.task_id = t.id))",
  notgood: 'EXISTS (SELECT 1 FROM ratings r WHERE r.task_id = t.id AND r.value < 0)',
};
const STATUS = { ...GROUPS, queued: "t.status = 'queued'", scheduled: "t.status = 'scheduled'", cancelled: "t.outcome = 'cancelled'", interrupted: "t.outcome = 'interrupted'" };

const WHEN = 'COALESCE(t.finished_at, t.updated_at)';
const STARTED = 'COALESCE(t.started_at, t.created_at)';
const FOLDER = "CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.folder') END";
// What each order sorts by. A task without the figure comes last (-1), never as a zero.
const SORTS = {
  updated: ['t.updated_at', 'DESC'],
  newest: [STARTED, 'DESC'],
  oldest: [STARTED, 'ASC'],
  duration: [`COALESCE(julianday(CASE WHEN t.kind = 'session' THEN t.updated_at ELSE t.finished_at END) - julianday(t.started_at), -1)`, 'DESC'],
  tokens: ["COALESCE(CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.tokens') END, -1)", 'DESC'],
};

export const labelOf = (id) => (id === 'claude-api' ? 'Claude API' : adapters[id]?.engine?.label ?? adapters[id]?.name ?? id);
const idsLike = (term) => [...Object.keys(adapters), 'claude-api'].filter((id) => id.includes(term) || labelOf(id).toLowerCase().includes(term));
const marks = (xs) => xs.map(() => '?').join(', ');
const MODE = "CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.mode') END";

/**
 * SQL for tasks a word appears in, with its values. `wide` is the Tasks page: also the tool, the AI and what you said
 * was wrong. Ctrl+P lists tools itself, and "Codex" would fill it with every task Codex ran.
 */
function has(term, wide) {
  const like = likeOf(term);
  const low = term.toLowerCase();
  const cols = ['t.name', 't.description', 't.result', 't.error', 't.note', 't.tags', ...(wide ? ['t.step', 'i.name'] : [])];
  const sql = cols.map((c) => `${c} LIKE ? ESCAPE '\\'`);
  const args = cols.map(() => like);
  sql.push("(t.runner = 'team' AND t.detail LIKE ? ESCAPE '\\')");
  args.push(like);
  const by = wide ? idsLike(low) : [];
  if (by.length) {
    sql.push(`t.runner IN (${marks(by)})`);
    args.push(...by);
  }
  // What you said was wrong with it: "too slow".
  const why = !wide ? [] : Object.keys(REASONS).filter((k) => REASONS[k].toLowerCase().includes(low));
  if (why.length) {
    sql.push(`EXISTS (SELECT 1 FROM ratings r WHERE r.task_id = t.id AND r.reason IN (${marks(why)}))`);
    args.push(...why);
  }
  return { sql: `COALESCE((${sql.join(' OR ')}), 0)`, args };
}

/** SQL for tasks by one AI: that ran it here, or whose own session it is. 'team' and 'compare' are AI team and Ask all. */
function byAi(ids) {
  const sql = [];
  const args = [];
  for (const id of ids) {
    if (id === 'team') sql.push(`(t.kind = 'team' AND ${MODE} IS NOT 'compare')`);
    else if (id === 'compare') sql.push(`(t.kind = 'team' AND ${MODE} = 'compare')`);
    else {
      sql.push('(t.runner = ? OR (t.runner IS NULL AND i.adapter = ?))');
      args.push(id, id);
    }
  }
  return { sql: sql.length ? `(${sql.join(' OR ')})` : '0', args };
}

/** The WHERE for a parsed search and the page's filters. */
export function taskWhere(p, f = {}, { wide = true } = {}) {
  const sql = [];
  const args = [];
  const add = (s, ...a) => {
    sql.push(s);
    args.push(...a);
  };
  for (const t of p.terms) {
    const h = has(t, wide);
    add(h.sql, ...h.args);
  }
  for (const t of p.not) {
    const h = has(t, wide);
    add(`NOT ${h.sql}`, ...h.args);
  }
  for (const [k, list] of Object.entries(p.fields)) {
    for (const v of list) {
      if (k === 'tag') add("EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.tags) THEN t.tags ELSE '[]' END) g WHERE g.value LIKE ? ESCAPE '\\')", likeOf(v).slice(1, -1));
      else if (k === 'folder') add(`${FOLDER} LIKE ? ESCAPE '\\'`, likeOf(v));
      else if (k === 'file') add("EXISTS (SELECT 1 FROM task_changes c WHERE c.task_id = t.id AND c.path LIKE ? ESCAPE '\\')", likeOf(v));
      else if (k === 'status') add(STATUS[v]);
      else if (k === 'is') add({ pinned: GROUPS.pinned, session: GROUPS.sessions, team: GROUPS.team, changed: CHANGED }[v]);
      else if (k === 'before') add(`${WHEN} < ?`, new Date(`${v}T00:00:00`).toISOString());
      else if (k === 'after') add(`${WHEN} >= ?`, new Date(`${v}T00:00:00`).toISOString());
      else if (k === 'ai') {
        const a = byAi(['team', 'ai team'].includes(v) ? ['team'] : ['compare', 'ask all'].includes(v) ? ['compare'] : idsLike(v));
        add(a.sql, ...a.args);
      }
    }
  }
  if (f.group && f.group !== 'all') add(GROUPS[f.group]);
  if (f.status) add(STATUS[f.status]);
  if (f.tool) add('t.integration_id = ?', f.tool);
  if (f.ai) {
    const a = byAi([f.ai]);
    add(a.sql, ...a.args);
  }
  if (f.folder) add(`${FOLDER} = ?`, f.folder);
  if (f.tag) add("EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.tags) THEN t.tags ELSE '[]' END) g WHERE lower(g.value) = lower(?))", f.tag);
  if (f.remind) add('t.remind_at IS NOT NULL');
  if (f.changed) add(CHANGED);
  if (f.automation) add('EXISTS (SELECT 1 FROM automation_runs ar WHERE ar.task_id = t.id AND ar.automation_id = ?)', f.automation);
  if (f.rated === 'good') add('EXISTS (SELECT 1 FROM ratings r WHERE r.task_id = t.id AND r.value > 0)');
  if (f.rated === 'poor') add(GROUPS.notgood);
  if (f.rated === 'none') add('t.runner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.task_id = t.id)');
  if (f.from) add(`${WHEN} >= ?`, f.from);
  if (f.to) add(`${WHEN} < ?`, f.to);
  return { where: sql.length ? sql.join(' AND ') : '1', args };
}
const CHANGED = "COALESCE(CASE WHEN json_valid(t.changes) THEN json_extract(t.changes, '$.files') END, 0) > 0";

const oneOf = (v, list, what) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !list.includes(v)) throw new HttpError(400, `Choose one of the listed ${what}.`);
  return v;
};
const idOf = (v, what) => {
  if (v == null || v === '') return null;
  if (!/^\d{1,12}$/.test(String(v))) throw new HttpError(400, `That isn’t ${what}.`);
  return Number(v);
};
const textOf = (v, what, max) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, `That isn’t ${what}.`);
  return v;
};
const timeOf = (v) => {
  if (v == null || v === '') return null;
  const t = typeof v === 'string' && v.length <= 40 ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) throw new HttpError(400, 'Choose a date.');
  return new Date(t).toISOString();
};

/** The page's filters from a request, each checked. */
export function historyFilters(q) {
  const ai = textOf(q.ai, 'one of your AIs', 40);
  if (ai && !['team', 'compare', 'claude-api'].includes(ai) && !Object.hasOwn(adapters, ai)) throw new HttpError(400, 'That isn’t one of your AIs.');
  return {
    group: oneOf(q.group, Object.keys(GROUPS), 'filters') ?? 'all',
    sort: oneOf(q.sort, Object.keys(SORTS), 'orders') ?? 'updated',
    status: oneOf(q.status, ['running', 'queued', 'scheduled', 'completed', 'failed', 'cancelled', 'interrupted'], 'statuses'),
    ai,
    tool: idOf(q.tool, 'one of your tools'),
    folder: textOf(q.folder, 'a folder', 1000),
    tag: textOf(q.tag, 'a tag', 40),
    rated: oneOf(q.rated, ['good', 'poor', 'none'], 'ratings'),
    automation: idOf(q.automation, 'one of your automations'),
    changed: q.changed === '1',
    remind: q.remind === '1',
    from: timeOf(q.from),
    to: timeOf(q.to),
  };
}

function readCursor(c, sort) {
  if (c == null || c === '') return null;
  try {
    const [s, v, id] = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8'));
    if (s === sort && (typeof v === 'string' || Number.isFinite(v)) && Number.isSafeInteger(id) && Math.abs(id) <= COUNT_MAX) return { v, id };
  } catch {
    /* not one of ours */
  }
  throw new HttpError(400, 'That page isn’t there any more. Start from the top of the list.');
}

// A task's row for the list: whether it has a result, not the result itself (it can be 100,000 characters).
const taskCols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
const LIST_COLS = taskCols.map((c) => (c === 'result' ? "(t.result IS NOT NULL AND t.result != '') AS result" : `t.${c}`)).join(', ');

/**
 * One page: { tasks, pinned, terms, next, total }. Pinned tasks that match come on the first page, apart from the rest, as the
 * page lists them first; `terms` are the words to mark in them; `next` is the cursor for the page after, or null. `total` is null for a search, which would
 * read everything twice to count.
 */
export function listHistory(query = {}, { notIn = [] } = {}) {
  const f = historyFilters(query);
  const p = parseQuery(query.q);
  const found = taskWhere(p, f);
  // `notIn`: folders whose tasks the AI asking may not read (disclosure.js).
  const where = notIn.length ? `${found.where} AND (${FOLDER} IS NULL OR ${FOLDER} NOT IN (SELECT value FROM json_each(?)))` : found.where;
  const args = notIn.length ? [...found.args, JSON.stringify(notIn)] : found.args;
  const limit = Math.min(PAGE_MAX, Math.max(1, Math.floor(Number(query.limit)) || PAGE));
  const cursor = readCursor(query.cursor, f.sort);
  const [key, dir] = SORTS[f.sort];
  const words = p.terms.length + p.not.length > 0;
  const from = 'FROM tasks t JOIN integrations i ON i.id = t.integration_id';
  const cols = `${words ? 't.*' : LIST_COLS}, i.name AS tool_name, ${key} AS sort_key`;
  const matches = new Map();
  const shown = (t) => {
    if (p.terms.length) {
      const why = db.prepare('SELECT reason FROM ratings WHERE task_id = ? AND reason IS NOT NULL').all(t.id).map((r) => REASONS[r.reason]);
      const hit = taskMatch(t, p.terms, [t.step, t.tool_name, t.runner && t.runner !== 'team' ? labelOf(t.runner) : null, ...why]);
      if (!hit) return false;
      matches.set(t.id, hit);
    }
    return f.group !== 'torate' || t.runner !== 'team' || viewTasks([t])[0].to_rate;
  };
  const view = (list) => viewTasks(list).map((t) => (matches.has(t.id) ? { ...t, match: matches.get(t.id) } : t));

  const apart = f.group !== 'pinned';
  const pinned = !apart || cursor ? [] : db.prepare(`SELECT ${cols} ${from} WHERE t.pinned = 1 AND ${where} ORDER BY sort_key ${dir}, t.id ${dir} LIMIT ${PINNED_MAX}`).all(...args).filter(shown);
  const rows = [];
  let at = cursor;
  let more = true;
  while (more && rows.length < limit) {
    const want = limit - rows.length + 1;
    const after = at ? `AND (${key}, t.id) ${dir === 'DESC' ? '<' : '>'} (?, ?)` : '';
    const batch = db.prepare(`SELECT ${cols} ${from} WHERE ${apart ? 't.pinned IS NOT 1 AND ' : ''}${where} ${after} ORDER BY ${key} ${dir}, t.id ${dir} LIMIT ${want}`)
      .all(...args, ...(at ? [at.v, at.id] : []));
    more = batch.length === want;
    for (const t of batch) {
      if (rows.length === limit) break;
      at = { v: t.sort_key, id: t.id };
      if (shown(t)) rows.push(t);
    }
  }
  return {
    tasks: view(rows),
    pinned: view(pinned),
    terms: p.terms,
    next: more ? Buffer.from(JSON.stringify([f.sort, at.v, at.id])).toString('base64url') : null,
    total: words || cursor ? null : db.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${where}`).get(...args).n,
  };
}

// Whether a finished AI team task has a part you can rate, by task and when it finished: its steps don't change after.
const canRate = new Map();
function teamsToRate(since) {
  const now = new Map();
  let n = 0;
  let recent = 0;
  for (const t of db.prepare(`SELECT id, finished_at FROM tasks t WHERE t.runner = 'team' AND ${GROUPS.torate}`).all()) {
    const key = `${t.id} ${t.finished_at}`;
    const can = canRate.get(key) ?? rateable(db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id)).length > 0;
    now.set(key, can);
    if (!can) continue;
    n++;
    if (t.finished_at >= since) recent++;
  }
  canRate.clear();
  for (const [k, v] of now) canRate.set(k, v);
  return { n, recent };
}

let toRate = { key: null, value: null };
/**
 * Everything finished here that waits for your rating: { all, recent }, the second from the last 14 days, as Overview
 * asks about. Counted again only when something was written since (total_changes) or a minute has gone by.
 */
export function toRateCounts(now = new Date()) {
  const key = `${db.prepare('SELECT total_changes() AS n').get().n} ${Math.floor(now.getTime() / 60_000)}`;
  if (toRate.key !== key) {
    const since = new Date(now.getTime() - 14 * 86_400_000).toISOString();
    const one = db.prepare(`SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE t.finished_at >= ?) AS recent FROM tasks t WHERE t.runner != 'team' AND ${GROUPS.torate}`).get(since);
    const teams = teamsToRate(since);
    toRate = { key, value: { all: one.n + teams.n, recent: one.recent + teams.recent } };
  }
  return toRate.value;
}
export const notGoodCount = () => db.prepare('SELECT COUNT(DISTINCT task_id) AS n FROM ratings WHERE task_id IS NOT NULL AND value < 0').get().n;

/** How many tasks each group has, across everything. */
export function historyCounts() {
  const out = db.prepare(`SELECT COUNT(*) AS "all", ${Object.entries(GROUPS).filter(([k]) => !['all', 'torate', 'notgood'].includes(k)).map(([k, s]) => `COUNT(*) FILTER (WHERE ${s}) AS ${k}`).join(', ')}
    FROM tasks t`).get();
  return {
    ...out,
    torate: toRateCounts().all,
    notgood: notGoodCount(),
    reminders: db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE remind_at IS NOT NULL').get().n,
  };
}

let choices = { key: null, at: 0, value: null };
/** What there is to filter by: AIs with work here, project folders (the 500 most used), tags and automations. */
export function historyChoices() {
  const last = Object.values(db.prepare('SELECT MAX(id) AS id, COUNT(*) AS n FROM tasks').get()).join();
  if (choices.key !== last || Date.now() - choices.at > 60_000) {
    const ais = db.prepare(`SELECT CASE WHEN t.kind = 'team' THEN CASE WHEN ${MODE} = 'compare' THEN 'compare' ELSE 'team' END ELSE COALESCE(t.runner, i.adapter) END AS id, COUNT(*) AS n
      FROM tasks t JOIN integrations i ON i.id = t.integration_id GROUP BY 1 ORDER BY n DESC`).all()
      .filter((a) => ['team', 'compare', 'claude-api'].includes(a.id) || Object.hasOwn(adapters, a.id))
      .map((a) => ({ id: a.id, label: a.id === 'team' ? 'AI team' : a.id === 'compare' ? 'Ask all' : labelOf(a.id), n: a.n }));
    const folders = db.prepare(`SELECT ${FOLDER} AS folder, COUNT(*) AS n FROM tasks t WHERE t.detail IS NOT NULL GROUP BY 1 HAVING typeof(folder) = 'text' AND folder != '' ORDER BY n DESC LIMIT 500`).all();
    choices = { key: last, at: Date.now(), value: { ais, folders } };
  }
  // One of each tag whatever its case, spelled as on the newest task. Few tasks have any, and they change often.
  const tags = new Map();
  for (const t of db.prepare("SELECT tags FROM tasks WHERE tags IS NOT NULL AND tags != '[]' ORDER BY id DESC").all()) {
    for (const g of storedTags(t.tags)) {
      const e = tags.get(g.toLowerCase()) ?? { tag: g, n: 0 };
      e.n++;
      tags.set(g.toLowerCase(), e);
    }
  }
  return {
    ...choices.value,
    tags: [...tags.values()].sort((a, b) => a.tag.localeCompare(b.tag)),
    automations: db.prepare('SELECT id, name FROM automations a WHERE EXISTS (SELECT 1 FROM automation_runs WHERE automation_id = a.id) ORDER BY name').all(),
  };
}

/** One task as the lists show it, however old, or null. */
export function taskById(id) {
  const t = db.prepare(`SELECT ${LIST_COLS}, i.name AS tool_name FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE t.id = ?`).get(Number(id));
  return t ? viewTasks([t])[0] : null;
}
