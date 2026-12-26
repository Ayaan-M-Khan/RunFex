/**
 * "Over time" on Statistics: work your AIs did here and usage your tools reported, over a period you choose, next to the
 * period before it, split by AI, project, automation, AI team, tool or month. It loads on its own when that page opens.
 *
 * What counts: work this app ran (an assistant task, an AI team task, Ask all) that finished in the period. Work you
 * stopped is counted apart: it neither succeeded nor failed. Days are UTC, like the rest of Statistics. Usage follows
 * usage.js; providers don't say which project it was for, so with a project chosen there's none to show.
 */
import path from 'node:path';
import { db, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { CATEGORIES } from './router.js';
import { demoPeriod } from './demo-period.js';
import { csvCell, performanceOf } from './stats.js';
import { counting, enabledTools, firstDays, usageBetween } from './usage.js';
import { HttpError, addDays, mean, median, rowTokens, runMs, startOfUtcDay, storedTags, sumField, sumNullable, utcDay, wasCancelled } from './util.js';

export const PERIODS = [7, 30, 90, 365];
export const VIEWS = ['ais', 'projects', 'automations', 'teams', 'tools', 'months'];
const ROWS = 50; // rows per split, most work first
const MODE = { team: 'AI team', compare: 'Ask all' };

/** Folders that are the same place: Windows paths ignore case. */
const folderKey = (f) => (/^[a-z]:[\\/]|\\/i.test(f) ? f.toLowerCase().replace(/[\\/]+$/, '') : f.replace(/(.)\/+$/, '$1'));
const folderName = (f) => (/\\/.test(f) ? path.win32 : path.posix).basename(f) || f;

export function cleanPeriod(q = {}) {
  const days = Number(q.days ?? 30);
  if (!PERIODS.includes(days)) throw new HttpError(400, `Choose a period of ${PERIODS.join(', ')} days.`);
  const project = q.project == null || q.project === '' ? null : q.project;
  if (project != null && (typeof project !== 'string' || project.length > 1000)) throw new HttpError(400, 'Choose one of your projects.');
  return { days, project };
}

// A session's own times are its app's; what matters is when it was last used.
const COLUMNS = `id, name, status, kind, runner, category, error, started_at, finished_at, updated_at, tags,
  CASE WHEN json_valid(detail) THEN json_extract(detail, '$.folder') END AS folder,
  CASE WHEN runner = 'team' THEN detail END AS detail, CASE WHEN kind = 'session' AND json_valid(detail) THEN json_extract(detail, '$.tokens') END AS session_tokens`;
/** Finished work this app ran between two UTC days (the first included, the last not). */
const workBetween = (from, before) => db.prepare(`SELECT ${COLUMNS} FROM tasks WHERE finished_at >= ? AND finished_at < ? AND runner IS NOT NULL AND kind IS NOT 'session' AND status IN ('completed', 'failed')`)
  .all(`${from}T00:00:00.000Z`, `${before}T00:00:00.000Z`).map((t) => ({ ...t, folder: typeof t.folder === 'string' && t.folder ? t.folder : null }));

/** Runs, how they went and how long they took. A figure with nothing behind it is null. */
function record(tasks) {
  const ran = tasks.filter((t) => !wasCancelled(t));
  const ok = ran.filter((t) => t.status === 'completed');
  const ms = ok.map(runMs);
  return {
    runs: ran.length, ok: ok.length, failed: ran.length - ok.length, stopped: tasks.length - ran.length,
    success_pct: ran.length ? (100 * ok.length) / ran.length : null, failed_pct: ran.length ? (100 * (ran.length - ok.length)) / ran.length : null,
    median_ms: median(ms), mean_ms: mean(ms),
  };
}
const usageRecord = (rows, counts) => {
  const once = rows.filter(counts);
  return { tokens: sumNullable(once.map(rowTokens)), requests: sumField(once, 'requests'), cost_usd: sumField(rows, 'cost_usd') };
};

function groupBy(items, keyOf) {
  const out = new Map();
  for (const x of items) {
    const k = keyOf(x);
    if (k == null) continue;
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(x);
  }
  return out;
}
const most = (rows) => rows.sort((a, b) => b.runs - a.runs || String(a.name).localeCompare(String(b.name))).slice(0, ROWS);

/** The period cut into bars: days up to 30, weeks up to 90, calendar months beyond. */
function trendOf(tasks, from, days, end) {
  const unit = days <= 30 ? 'day' : days <= 90 ? 'week' : 'month';
  const points = [];
  if (unit === 'month') {
    for (let d = new Date(from); d < end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) points.push({ from: utcDay(d) });
  } else {
    for (let i = 0; i < days; i += unit === 'day' ? 1 : 7) points.push({ from: utcDay(addDays(from, i)) });
  }
  points.forEach((p, i) => {
    p.to = utcDay(addDays(points[i + 1] ? new Date(points[i + 1].from) : end, -1));
    Object.assign(p, { completed: 0, failed: 0 });
  });
  for (const t of tasks) {
    if (wasCancelled(t)) continue;
    const day = t.finished_at.slice(0, 10);
    const p = points.findLast((x) => x.from <= day);
    if (p) p[t.status]++;
  }
  return { unit, points };
}

/** The last 12 calendar months, this one included, with the change in runs from the month before. */
function monthsOf(project, tools, firsts, now) {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1)); // one more, to compare the oldest with
  const end = addDays(startOfUtcDay(now), 1);
  const work = groupBy(inProject(workBetween(utcDay(first), utcDay(end)), project), (t) => t.finished_at.slice(0, 7));
  const counts = counting({ tools, firsts }, now);
  const usage = project ? new Map() : groupBy(usageBetween(utcDay(first), utcDay(now)), (r) => r.day.slice(0, 7));
  const rows = Array.from({ length: 13 }, (_, i) => utcDay(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1))).slice(0, 7))
    .map((month) => ({ month, ...record(work.get(month) ?? []), ...usageRecord(usage.get(month) ?? [], counts) }));
  return rows.map((r, i) => ({ ...r, current: i === 12, runs_change: i ? r.runs - rows[i - 1].runs : null })).slice(1).reverse()
    .filter((r) => r.current || r.runs || r.tokens != null || r.cost_usd != null);
}

const inProject = (tasks, project) => (project ? tasks.filter((t) => t.folder && folderKey(t.folder) === folderKey(project)) : tasks);

export function buildPeriod({ days, project }, now = new Date()) {
  const end = addDays(startOfUtcDay(now), 1);
  const start = addDays(end, -days);
  const earlier = addDays(start, -days);
  const [from, to, prevFrom, prevTo] = [utcDay(start), utcDay(addDays(end, -1)), utcDay(earlier), utcDay(addDays(start, -1))];

  const everyone = workBetween(from, utcDay(end));
  const tasks = inProject(everyone, project);
  const before = inProject(workBetween(prevFrom, from), project);
  const tools = enabledTools();
  const firsts = firstDays();
  const counts = counting({ tools, firsts }, now);
  const usage = project ? [] : usageBetween(from, to);
  const prevUsage = project ? [] : usageBetween(prevFrom, prevTo);

  const sessions = db.prepare(`SELECT ${COLUMNS} FROM tasks WHERE updated_at >= ? AND kind = 'session' ORDER BY updated_at`).all(`${from}T00:00:00.000Z`)
    .filter((t) => typeof t.folder === 'string' && t.folder);
  const byFolder = groupBy(tasks, (t) => t.folder && folderKey(t.folder));
  const sessionsBy = groupBy(inProject(sessions, project), (t) => folderKey(t.folder));
  const projectRow = (k) => {
    const s = sessionsBy.get(k) ?? [];
    const folder = (byFolder.get(k) ?? s).at(-1).folder;
    return { folder, name: folderName(folder), ...record(byFolder.get(k) ?? []), sessions: s.length, session_tokens: sumNullable(s.map((x) => x.session_tokens)) };
  };

  const names = new Map(db.prepare('SELECT id, name FROM automations').all().map((a) => [a.id, a.name]));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const runs = groupBy(db.prepare('SELECT ar.automation_id AS a, ar.task_id AS t FROM automation_runs ar').all().filter((r) => byId.has(r.t)), (r) => r.a);
  const rated = new Map(db.prepare('SELECT task_id AS id, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE task_id IS NOT NULL GROUP BY task_id').all().map((r) => [r.id, r]));
  const ratings = (list) => ({ rated_good: list.filter((t) => rated.get(t.id)?.up && !rated.get(t.id).down).length, rated_poor: list.filter((t) => rated.get(t.id)?.down).length });

  const stagesOf = (t) => {
    try {
      const d = JSON.parse(t.detail ?? 'null');
      return { mode: d?.mode === 'compare' ? 'compare' : 'team', stages: Array.isArray(d?.stages) ? d.stages : [] };
    } catch {
      return { mode: 'team', stages: [] };
    }
  };
  const teamwork = tasks.filter((t) => t.runner === 'team').map((t) => ({ ...t, ...stagesOf(t) }));
  const teams = [...groupBy(teamwork, (t) => t.mode)].map(([mode, list]) => {
    const first = list.map((t) => t.stages.find((s) => s.key === 'review' && s.verdict && !s.kept)).filter(Boolean);
    const broke = groupBy(list.filter((t) => t.status === 'failed' && !wasCancelled(t)).map((t) => t.stages.find((s) => s.status === 'failed')).filter(Boolean), (s) => String(s.label ?? s.key));
    const top = [...broke].sort((a, b) => b[1].length - a[1].length)[0];
    return { mode, name: MODE[mode], ...record(list), ...ratings(list), reviewed: first.length, passed: first.filter((s) => s.verdict === 'approve').length, fails_at: top ? { step: top[0], n: top[1].length } : null };
  });

  const oldest = db.prepare("SELECT MIN(finished_at) AS at FROM tasks WHERE finished_at > '' AND runner IS NOT NULL").get().at?.slice(0, 10) ?? null;
  const starts = [oldest, ...firsts.map((f) => f.day)].filter(Boolean).sort()[0] ?? null;
  const keep = getSettings().privacy?.retention_days || null;
  const toolRow = (t) => {
    const rows = usage.filter((r) => r.integration_id === t.id);
    const prev = prevUsage.filter((r) => r.integration_id === t.id);
    const left = rows.length && rows.some((r) => !counts(r));
    const all = () => true;
    return { id: t.id, name: t.name, adapter: t.adapter, vendor: adapters[t.adapter]?.vendor ?? null, in_plan: adapters[t.adapter]?.kind === 'local', ...usageRecord(rows, all), before: usageRecord(prev, all), counted_elsewhere: Boolean(left) };
  };

  return {
    days, from, to, project,
    previous: { from: prevFrom, to: prevTo },
    // With less history than the period before needs, a fall or rise would only show when you started.
    history_from: starts,
    comparable: Boolean(starts && starts <= prevFrom && (!keep || keep >= days * 2)),
    kept_days: keep,
    projects_list: [...groupBy([...everyone.filter((t) => t.folder), ...sessions], (t) => folderKey(t.folder)).values()].map((l) => ({ folder: l.at(-1).folder, name: folderName(l.at(-1).folder), n: l.length })).sort((a, b) => b.n - a.n).slice(0, 100),
    totals: { ...record(tasks), ...ratings(tasks), ...usageRecord(usage, counts) },
    before: { ...record(before), ...ratings(before), ...usageRecord(prevUsage, counts) },
    trend: trendOf(tasks, start, days, end),
    ais: performanceOf(tasks.filter((t) => !wasCancelled(t)), from, utcDay(end)).ais.slice(0, ROWS).map((a) => ({ ...a, name: a.label, ...(project ? { rated_good: null, rated_poor: null } : {}) })),
    projects: most([...new Set([...byFolder.keys(), ...sessionsBy.keys()])].map(projectRow)),
    automations: most([...runs].map(([a, list]) => {
      const own = list.map((r) => byId.get(r.t));
      return { id: a, name: names.get(a), ...record(own), ...ratings(own), last_at: own.map((t) => t.finished_at).sort().at(-1) };
    })),
    teams,
    tools: project ? [] : tools.map(toolRow).filter((t) => t.tokens != null || t.requests != null || t.cost_usd != null).sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)),
    months: monthsOf(project, tools, firsts, now),
  };
}

const seconds = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);
const pct = (n) => (n == null ? null : Math.round(n * 10) / 10);
const money = (n) => (n == null ? null : Number(n.toFixed(6)));
const lines = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
const WORK = [['runs', (r) => r.runs], ['succeeded', (r) => r.ok], ['failed', (r) => r.failed], ['success_pct', (r) => pct(r.success_pct)], ['median_seconds', (r) => seconds(r.median_ms)], ['average_seconds', (r) => seconds(r.mean_ms)]];
const RATED = [['rated_good', (r) => r.rated_good], ['rated_not_good', (r) => r.rated_poor]];
const USED = [['tokens', (r) => r.tokens], ['requests', (r) => r.requests], ['cost_usd', (r) => money(r.cost_usd)]];
const COLS = {
  ais: [['ai', (r) => r.name], ...WORK, ...RATED],
  // The folder's name, not where it is on this computer.
  projects: [['project', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ['app_sessions', (r) => r.sessions], ['session_tokens', (r) => r.session_tokens]],
  automations: [['automation', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ...RATED, ['last_finished_utc', (r) => r.last_at]],
  teams: [['kind', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ...RATED, ['first_reviews', (r) => r.reviewed], ['approved_at_first_review', (r) => r.passed]],
  tools: [['tool', (r) => r.name], ...USED, ['counted_in_totals', (r) => (r.counted_elsewhere ? 'in the Claude API’s' : 'yes')]],
  months: [['month_utc', (r) => r.month], ...WORK, ['stopped', (r) => r.stopped], ...USED],
};

/** One split as CSV. An empty cell means there's no figure, never zero. */
export function periodCsv(p, view) {
  const cols = COLS[view];
  return lines([['from_utc', 'to_utc', ...cols.map(([name]) => name)], ...p[view].map((r) => [...(view === 'months' ? [`${r.month}-01`, null] : [p.from, p.to]), ...cols.map(([, get]) => get(r))])]);
}

// Shapes of keys and tokens people paste into a request, which can end up in a task's name.
const SECRETS = /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{12,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|mcr_\w{16,})/g;

/**
 * Task history as CSV, newest first: what ran, when and how it went. What you asked, results, errors, your notes and full
 * folder paths are left out, and sessions from your AI apps too, which are named after what you typed.
 */
export function historyCsv({ days, project }, now = new Date()) {
  const from = utcDay(addDays(startOfUtcDay(now), 1 - days));
  const rows = inProject(db.prepare(`SELECT t.id, t.name, t.status, t.runner, t.kind, t.category, t.error, t.started_at, t.finished_at, t.created_at, t.tags, i.name AS tool,
      CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.folder') END AS folder, CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.mode') END AS mode,
      CASE WHEN json_valid(t.changes) THEN json_extract(t.changes, '$.files') END AS files,
      (SELECT a.name FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = t.id LIMIT 1) AS automation,
      (SELECT SUM(value > 0) FROM ratings WHERE task_id = t.id) AS up, (SELECT SUM(value < 0) FROM ratings WHERE task_id = t.id) AS down
    FROM tasks t JOIN integrations i ON i.id = t.integration_id
    WHERE t.updated_at >= ? AND COALESCE(t.finished_at, t.updated_at) >= ? AND t.kind IS NOT 'session' ORDER BY COALESCE(t.finished_at, t.updated_at) DESC, t.id DESC LIMIT 100000`)
    .all(`${from}T00:00:00.000Z`, `${from}T00:00:00.000Z`), project);
  const clean = (s) => (s == null ? null : String(s).replace(SECRETS, '[key removed]'));
  const ai = (t) => (!t.runner ? null : t.runner === 'team' ? MODE[t.mode] ?? MODE.team : adapters[t.runner]?.engine?.label ?? (t.runner === 'claude-api' ? 'Claude API' : t.runner));
  return lines([['id', 'name', 'status', 'tool', 'ai', 'kind_of_work', 'project', 'automation', 'created_utc', 'started_utc', 'finished_utc', 'seconds', 'files_changed', 'tags', 'rating'],
    ...rows.map((t) => [t.id, clean(t.name), t.status === 'failed' && wasCancelled(t) ? 'stopped' : t.status, t.tool, ai(t), t.runner ? CATEGORIES[t.category] ?? null : null,
      typeof t.folder === 'string' && t.folder ? folderName(t.folder) : null, clean(t.automation), t.created_at, t.started_at, t.finished_at, seconds(runMs(t)), t.files, storedTags(t.tags).join('; '),
      t.down ? 'Not good' : t.up ? 'Good' : null])]);
}

export function periodRoutes(app) {
  const send = (res, name, csv) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    res.send(`\uFEFF${csv}`);
  };
  const serve = (base, build, tag) => {
    app.get(base, (req, res) => res.json(build(cleanPeriod(req.query))));
    app.get(`${base}/csv`, (req, res) => {
      const view = req.query.by;
      if (!VIEWS.includes(view)) throw new HttpError(400, 'Choose what to split by.');
      const p = build(cleanPeriod(req.query));
      send(res, `RunFex-statistics-${view}-${p.to}${tag}`, periodCsv(p, view));
    });
  };
  serve('/api/stats/period', buildPeriod, '');
  serve('/api/demo/stats/period', demoPeriod, '-demo');
  app.get('/api/stats/history/csv', (req, res) => {
    const q = cleanPeriod(req.query);
    send(res, `RunFex-tasks-${utcDay()}-last-${q.days}-days`, historyCsv(q));
  });
}
