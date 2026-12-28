/**
 * Search inside everything RunFex keeps: tasks (their names, instructions, results and errors), what each AI wrote
 * in an AI team or Ask all, conversations, the files tasks changed and the lines in them, automations and why they
 * didn't run, projects, AIs by name and standing instructions. For Ctrl+P. It all stays on this computer: the search
 * runs in the app's own database. It reads through the rows (LIKE); docs/performance.md says how long that takes.
 */
import { db } from './db.js';
import { filesOf } from './attachments.js';
import { historyChoices, labelOf, taskWhere } from './history.js';
import { holds, likeOf, matchIn, parseQuery, taskMatch } from './query.js';
import { standingView } from './standing.js';

export { snippet } from './query.js';

const DIFF_TASKS = 1000;
const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};

/** The text of a conversation's messages (what you wrote and what the AI answered), without tool calls. */
function conversationText(messages) {
  const out = [];
  const list = parse(messages);
  for (const m of Array.isArray(list) ? list : []) {
    if (!m) continue;
    if (typeof m.content === 'string') out.push(m.content);
    else for (const b of Array.isArray(m.content) ? m.content : []) if (b?.type === 'text' && typeof b.text === 'string') out.push(b.text);
  }
  return out.join('\n');
}

/** Text on one side of a diff or in a file, on the first line that has one of the terms: "+ const total = 0;". */
function diffLine(diff, terms) {
  const line = String(diff ?? '').split('\n').find((l) => /^[+-]/.test(l) && holds(l, terms));
  return line ? matchIn(line, terms) : null;
}

/**
 * Everything that matches a search, newest first within each kind, each with where it matched and a snippet, and the
 * `terms` to mark in them. query.js says what can be typed. A filter leaves out the kinds it can't apply to: tag:client
 * finds only tasks.
 */
export function searchEverything(query) {
  const p = parseQuery(query);
  const { q, terms } = p;
  const fields = Object.keys(p.fields);
  if (!fields.length && !terms.some((t) => t.length >= 2)) return { q, terms, results: [] };
  const results = [];

  const { where, args } = taskWhere(p, {}, { wide: false });
  let n = 0;
  for (const t of db.prepare(`SELECT t.*, i.name AS tool_name FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE ${where} ORDER BY t.updated_at DESC`).iterate(...args)) {
    if (n >= 20) break;
    const hit = terms.length ? taskMatch(t, terms) : { where: 'Task', snippet: null };
    if (!hit) continue; // the match was in the task's bookkeeping, not in anything you'd read
    n++;
    // Who did it: the AI that ran a task here (or the AI team, or Ask all), else the tool that reported it.
    const who = t.runner === 'team' ? (parse(t.detail)?.mode === 'compare' ? 'Ask all' : 'AI team') : t.runner ? labelOf(t.runner) : t.tool_name;
    results.push({ kind: t.kind === 'session' ? 'session' : 'task', id: t.id, title: t.name, where: hit.where, snippet: hit.snippet, at: t.updated_at, sub: who });
  }

  // The rest has only text and a date.
  const only = (...ok) => fields.every((f) => f === 'before' || f === 'after' || ok.includes(f));
  const sqlFor = (cols, date) => {
    const has = `(${cols.map((c) => `COALESCE(${c}, '') LIKE ? ESCAPE '\\'`).join(' OR ')})`;
    const sql = [...terms.map(() => has), ...p.not.map(() => `NOT ${has}`)];
    const vals = [...terms, ...p.not].flatMap((t) => cols.map(() => likeOf(t)));
    for (const [k, op] of [['before', '<'], ['after', '>=']]) for (const v of p.fields[k] ?? []) {
      sql.push(`${date} ${op} ?`);
      vals.push(new Date(`${v}T00:00:00`).toISOString());
    }
    return { sql: sql.join(' AND ') || '1', vals };
  };

  if (terms.length && only()) {
    const c1 = sqlFor(['title', 'messages'], 'updated_at');
    n = 0;
    for (const c of db.prepare(`SELECT id, title, messages, updated_at FROM assistant_threads WHERE ${c1.sql} ORDER BY updated_at DESC`).iterate(...c1.vals)) {
      if (n >= 10) break; // counted here, not in SQL: a match only in an attached file's text isn't a result
      const said = conversationText(c.messages);
      const files = (parse(c.messages) ?? []).flatMap(filesOf).map((f) => f.name);
      if (!terms.every((t) => holds(c.title, [t]) || holds(said, [t]) || files.some((f) => holds(f, [t])))) continue;
      n++;
      const inTitle = holds(c.title, terms);
      const text = inTitle ? null : matchIn(said, terms);
      results.push({ kind: 'conversation', id: c.id, title: c.title, where: inTitle ? 'Name' : text ? 'Conversation' : 'Attached file', snippet: inTitle ? null : text ?? files.find((f) => holds(f, terms)) ?? null, at: c.updated_at });
    }
  }

  if (only('file')) {
    const f1 = sqlFor(['c.path'], 't.updated_at');
    for (const v of p.fields.file ?? []) {
      f1.sql += " AND c.path LIKE ? ESCAPE '\\'";
      f1.vals.push(likeOf(v));
    }
    for (const f of db.prepare(`SELECT c.task_id, c.path, c.change, t.name, t.updated_at FROM task_changes c JOIN tasks t ON t.id = c.task_id
      WHERE ${f1.sql} ORDER BY t.updated_at DESC LIMIT 10`).all(...f1.vals)) {
      results.push({ kind: 'file', id: f.task_id, title: f.path, where: `Changed by “${f.name}”`, snippet: null, at: f.updated_at, change: f.change });
    }
  }
  if (terms.length && only('file')) {
    // Lines a task added or removed, in the latest tasks that changed files: a file's diff can be long.
    const d = sqlFor(['c.diff'], 't.updated_at');
    for (const v of p.fields.file ?? []) {
      d.sql += " AND c.path LIKE ? ESCAPE '\\'";
      d.vals.push(likeOf(v));
    }
    n = 0;
    for (const f of db.prepare(`SELECT c.task_id, c.path, c.change, c.diff, t.name, t.updated_at
      FROM (SELECT id, name, updated_at FROM tasks WHERE changes IS NOT NULL ORDER BY updated_at DESC LIMIT ${DIFF_TASKS}) t JOIN task_changes c ON c.task_id = t.id
      WHERE ${d.sql} ORDER BY t.updated_at DESC`).iterate(...d.vals)) {
      if (n >= 10) break;
      const line = diffLine(f.diff, terms);
      if (!line) continue;
      n++;
      results.push({ kind: 'file', id: f.task_id, title: f.path, where: `Change by “${f.name}”`, snippet: line, at: f.updated_at, change: f.change });
    }
  }

  if (terms.length && only()) {
    const a1 = sqlFor(['name', 'prompt'], 'created_at');
    for (const a of db.prepare(`SELECT id, name, prompt, created_at FROM automations WHERE ${a1.sql} ORDER BY id DESC LIMIT 10`).all(...a1.vals)) {
      const inName = holds(a.name, terms);
      results.push({ kind: 'automation', id: a.id, title: a.name, where: inName ? 'Automation' : 'Automation prompt', snippet: inName ? null : matchIn(a.prompt, terms), at: a.created_at });
    }
    // Times one didn't run, and why. Its runs are tasks, found above.
    const l = sqlFor(['l.reason'], 'l.at');
    for (const x of db.prepare(`SELECT a.id, a.name, l.reason, MAX(l.at) AS at FROM automation_log l JOIN automations a ON a.id = l.automation_id
      WHERE ${l.sql} GROUP BY a.id ORDER BY at DESC LIMIT 5`).all(...l.vals)) {
      results.push({ kind: 'automation-history', id: x.id, title: x.name, where: 'Automation history', snippet: matchIn(x.reason, terms), at: x.at });
    }
    if (!fields.length) {
      const every = (text) => terms.every((t) => holds(text, [t])) && !p.not.some((t) => holds(text, [t]));
      const { ais, folders } = historyChoices();
      const count = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`;
      for (const a of ais.filter((x) => every(x.label))) results.push({ kind: 'ai', id: a.id, title: `Work by ${a.label}`, where: count(a.n), snippet: null, at: null });
      // A project by its folder's own name: a word in the path above it would match every project there.
      for (const f of folders.filter((x) => every(x.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop())).slice(0, 5)) results.push({ kind: 'project', id: f.folder, title: f.folder, where: `Project, ${count(f.n)}`, snippet: null, at: null });
      const st = standingView();
      for (const e of [{ folder: null, text: st.general }, ...st.projects]) {
        if (e.text && every(`${e.folder ?? ''}\n${e.text}`)) {
          results.push({ kind: 'standing', id: e.folder, title: e.folder ?? 'Standing instructions', where: e.folder ? 'Project instructions' : 'For every AI', snippet: matchIn(e.text, terms), at: null });
        }
      }
    }
  }
  return { q, terms, results };
}
