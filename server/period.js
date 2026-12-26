/**
 * "Over time" on Statistics: work your AIs did here and usage your tools reported, over a period you choose, next to the
 * period before it, split by AI, project, automation, AI team, routing choice, tool or month. It loads on its own when that page opens.
 *
 * What counts: work this app ran (an assistant task, an AI team task, Ask all) that finished in the period. Work you
 * stopped is counted apart: it neither succeeded nor failed. Days are UTC, like the rest of Statistics. Usage follows
 * usage.js; providers don't say which project it was for, so with a project chosen there's none to show.
 */
import path from 'node:path';
import { db, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { CATEGORIES, ROUTES_KEPT } from './router.js';
import { demoSource } from './demo-period.js';
import { ENGINE_LABEL, ENGINE_VENDOR, csvCell, performanceOf, ratingTotals } from './stats.js';
import { counting, enabledTools, firstDays, usageBetween } from './usage.js';
import { HttpError, addDays, mean, median, rowTokens, runMs, startOfUtcDay, storedTags, sumField, sumNullable, utcDay, wasCancelled } from './util.js';

export const PERIODS = [7, 30, 90, 365];
export const VIEWS = ['ais', 'projects', 'automations', 'teams', 'routing', 'tools', 'months'];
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

/**
 * Finished work this app ran between two UTC days (the first included, the last not). A detail can be long, so the
 * folder and an AI team's stages are read only when they're needed.
 */
const workBetween = (from, before, { folder = true, stages = folder } = {}) => db.prepare(`SELECT id, status, runner, outcome, started_at, finished_at,
    ${folder ? "CASE WHEN json_valid(detail) THEN json_extract(detail, '$.folder') END" : 'NULL'} AS folder, ${stages ? "CASE WHEN runner = 'team' THEN detail END" : 'NULL'} AS detail
    FROM tasks WHERE finished_at >= ? AND finished_at < ? AND runner IS NOT NULL AND kind IS NOT 'session' AND status IN ('completed', 'failed')`)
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
function trendOf(tasks, usage, counts, from, days, end) {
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
  const at = (day) => points.findLast((x) => x.from <= day);
  for (const t of tasks) if (!wasCancelled(t)) at(t.finished_at.slice(0, 10))[t.status]++;
  const used = groupBy(usage, (r) => at(r.day));
  for (const p of points) {
    const { tokens, cost_usd } = usageRecord(used.get(p) ?? [], counts);
    Object.assign(p, { tokens, cost_usd });
  }
  return { unit, points };
}

/**
 * The last 12 calendar months, this one included, with the change in runs from the month before: only when that whole
 * month is on record (`since` is the first day that is), or the change would only show when you started.
 */
function monthsOf(source, project, counts, since, now) {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1)); // one more, to compare the oldest with
  const end = addDays(startOfUtcDay(now), 1);
  const work = groupBy(inProject(source.work(utcDay(first), utcDay(end), { folder: Boolean(project), stages: false }), project), (t) => t.finished_at.slice(0, 7));
  const usage = project ? new Map() : groupBy(source.usage(utcDay(first), utcDay(now)), (r) => r.day.slice(0, 7));
  const rows = Array.from({ length: 13 }, (_, i) => utcDay(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1))).slice(0, 7))
    .map((month) => ({ month, ...record(work.get(month) ?? []), ...usageRecord(usage.get(month) ?? [], counts) }));
  return rows.map((r, i) => ({ ...r, current: i === 12, runs_change: i && since && since <= `${rows[i - 1].month}-01` ? r.runs - rows[i - 1].runs : null })).slice(1).reverse()
    .filter((r) => r.current || r.runs || r.tokens != null || r.cost_usd != null);
}

const inProject = (tasks, project) => (project ? tasks.filter((t) => t.folder && folderKey(t.folder) === folderKey(project)) : tasks);

/** Where the figures come from: this app's database. The demo has its own (demo-period.js) and goes through the same counting. */
const live = {
  work: workBetween,
  usage: usageBetween,
  tools: enabledTools,
  firsts: firstDays,
  sessions: (from) => db.prepare(`SELECT updated_at, json_extract(detail, '$.folder') AS folder, json_extract(detail, '$.tokens') AS session_tokens
    FROM tasks WHERE updated_at >= ? AND kind = 'session' AND json_valid(detail) ORDER BY updated_at`).all(`${from}T00:00:00.000Z`),
  automations: () => db.prepare('SELECT id, name FROM automations').all(),
  automationRuns: () => db.prepare('SELECT automation_id AS a, task_id AS t FROM automation_runs').all(),
  taskRatings: () => db.prepare('SELECT task_id AS id, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE task_id IS NOT NULL GROUP BY task_id').all(),
  ratings: ratingTotals,
  routes: () => db.prepare('SELECT at, category, engine FROM routing_log').all(),
  firstWork: () => db.prepare("SELECT MIN(finished_at) AS at FROM tasks WHERE finished_at > '' AND runner IS NOT NULL").get().at?.slice(0, 10) ?? null,
  keep: () => getSettings().privacy?.retention_days || null,
};

export function buildPeriod({ days, project }, now = new Date(), source = live) {
  const end = addDays(startOfUtcDay(now), 1);
  const start = addDays(end, -days);
  const earlier = addDays(start, -days);
  const [from, to, prevFrom, prevTo] = [utcDay(start), utcDay(addDays(end, -1)), utcDay(earlier), utcDay(addDays(start, -1))];

  const everyone = source.work(from, utcDay(end));
  const tasks = inProject(everyone, project);
  const before = inProject(source.work(prevFrom, from, { folder: Boolean(project), stages: false }), project);
  const tools = source.tools();
  const firsts = source.firsts();
  const counts = counting({ tools, firsts }, now);
  const usage = project ? [] : source.usage(from, to);
  const prevUsage = project ? [] : source.usage(prevFrom, prevTo);

  const sessions = source.sessions(from).filter((t) => typeof t.folder === 'string' && t.folder);
  const byFolder = groupBy(tasks, (t) => t.folder && folderKey(t.folder));
  const sessionsBy = groupBy(inProject(sessions, project), (t) => folderKey(t.folder));
  const projectRow = (k) => {
    const s = sessionsBy.get(k) ?? [];
    const folder = (byFolder.get(k) ?? s).at(-1).folder;
    return { folder, name: folderName(folder), ...record(byFolder.get(k) ?? []), sessions: s.length, session_tokens: sumNullable(s.map((x) => x.session_tokens)) };
  };

  const names = new Map(source.automations().map((a) => [a.id, a.name]));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const runs = groupBy(source.automationRuns().filter((r) => byId.has(r.t)), (r) => r.a);
  const rated = new Map(source.taskRatings().map((r) => [r.id, r]));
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

  const starts = [source.firstWork(), ...firsts.map((f) => f.day)].filter(Boolean).sort()[0] ?? null;
  const keep = source.keep();
  const toolRow = (t) => {
    const rows = usage.filter((r) => r.integration_id === t.id);
    const prev = prevUsage.filter((r) => r.integration_id === t.id);
    const left = rows.length && rows.some((r) => !counts(r));
    const all = () => true;
    return { id: t.id, name: t.name, adapter: t.adapter, vendor: adapters[t.adapter]?.vendor ?? null, in_plan: adapters[t.adapter]?.kind === 'local', origin: [...new Set(rows.map((r) => r.source))], ...usageRecord(rows, all), before: usageRecord(prev, all), counted_elsewhere: Boolean(left) };
  };

  // Which AI Automatic chose, for each kind of request. Only the latest decisions are kept, for all projects together.
  const log = source.routes();
  const kept = log.map((r) => r.at).sort()[0]?.slice(0, 10) ?? null;
  const chosen = project ? new Map() : groupBy(log.filter((r) => r.at.slice(0, 10) >= from && r.at.slice(0, 10) <= to), (r) => r.category);
  const routing = [...chosen].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).flatMap(([category, list]) => [...groupBy(list, (r) => r.engine)]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([id, own]) => ({ category, kind: CATEGORIES[category] ?? category, id, name: ENGINE_LABEL(id), vendor: ENGINE_VENDOR(id), requests: own.length, share_pct: (100 * own.length) / list.length })));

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
    trend: trendOf(tasks, usage, counts, start, days, end),
    ais: performanceOf(tasks.filter((t) => !wasCancelled(t)), project ? [] : source.ratings(from, utcDay(end))).ais.slice(0, ROWS).map((a) => ({ ...a, name: a.label, ...(project ? { rated_good: null, rated_poor: null } : {}) })),
    projects: most([...new Set([...byFolder.keys(), ...sessionsBy.keys()])].map(projectRow)),
    automations: most([...runs].map(([a, list]) => {
      const own = list.map((r) => byId.get(r.t));
      return { id: a, name: names.get(a), ...record(own), ...ratings(own), last_at: own.map((t) => t.finished_at).sort().at(-1) };
    })),
    teams,
    routing,
    routing_from: log.length >= ROUTES_KEPT && kept > from ? kept : null, // earlier decisions in the period are gone
    tools: project ? [] : tools.map(toolRow).filter((t) => t.tokens != null || t.requests != null || t.cost_usd != null).sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)),
    months: monthsOf(source, project, counts, [starts, keep && utcDay(addDays(end, -keep))].filter(Boolean).sort().at(-1), now),
  };
}

const seconds = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);
const pct = (n) => (n == null ? null : Math.round(n * 10) / 10);
const money = (n) => (n == null ? null : Number(n.toFixed(6)));
const lines = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
const WORK = [['runs', (r) => r.runs], ['succeeded', (r) => r.ok], ['failed', (r) => r.failed], ['success_pct', (r) => pct(r.success_pct)], ['median_seconds', (r) => seconds(r.median_ms)], ['average_seconds', (r) => seconds(r.mean_ms)]];
const RATED = [['rated_good', (r) => r.rated_good], ['rated_not_good', (r) => r.rated_poor]];
const USED = [['tokens', (r) => r.tokens], ['requests', (r) => r.requests], ['cost_usd', (r) => money(r.cost_usd)]];
// Who counted a tool's usage: usage_daily.source.
const ORIGIN = { api: 'its provider', local: 'the app’s logs on this computer', app: 'RunFex, from each reply', webhook: 'your script', manual: 'you' };
const COLS = {
  ais: [['ai', (r) => r.name], ...WORK, ...RATED],
  // The folder's name, not where it is on this computer.
  projects: [['project', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ['app_sessions', (r) => r.sessions], ['session_tokens', (r) => r.session_tokens]],
  automations: [['automation', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ...RATED, ['last_finished_utc', (r) => r.last_at]],
  teams: [['kind', (r) => r.name], ...WORK, ['stopped', (r) => r.stopped], ...RATED, ['first_reviews', (r) => r.reviewed], ['approved_at_first_review', (r) => r.passed]],
  routing: [['kind_of_work', (r) => r.kind], ['ai', (r) => r.name], ['requests', (r) => r.requests], ['share_of_kind_pct', (r) => pct(r.share_pct)]],
  tools: [['tool', (r) => r.name], ['figures_from', (r) => r.origin.map((o) => ORIGIN[o]).filter(Boolean).join(' and ')], ...USED, ['counted_in_totals', (r) => (r.counted_elsewhere ? 'in the Claude API’s' : 'yes')]],
  months: [['month_utc', (r) => r.month], ...WORK, ['stopped', (r) => r.stopped], ...USED],
};

// Shapes of keys and tokens people paste into a request, which can end up in a task's name.
const SECRETS = /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{12,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|mcr_\w{16,})/g;
const clean = (v) => (typeof v === 'string' ? v.replace(SECRETS, '[key removed]') : v);

/** One split as CSV. An empty cell means there's no figure, never zero. */
export function periodCsv(p, view) {
  const cols = COLS[view];
  return lines([['from_utc', 'to_utc', ...cols.map(([name]) => name)], ...p[view].map((r) => [...(view === 'months' ? [`${r.month}-01`, null] : [p.from, p.to]), ...cols.map(([, get]) => clean(get(r)))])]);
}

/**
 * An AI team or Ask all task you didn't name is called by the first line of what you asked (team.js), and a follow-up by
 * the task before it. With that task gone, there's no telling, so its name counts as your request too.
 */
function namedByRequest(t, depth = 0) {
  if (!t.runner) return false;
  const line = (v) => String(v ?? '').trim().split('\n')[0].replace(/\s+/g, ' ');
  const base = t.name.replace(/^Follow-up: /, '');
  const asked = line(t.request);
  if (base && (asked === base || (base.length >= 60 && asked.startsWith(base)))) return true; // names are cut at 80 letters
  if (base === t.name) return false;
  const before = depth < 50 && t.previous ? db.prepare(`SELECT name, runner, substr(description, 1, 600) AS request,
    CASE WHEN name LIKE 'Follow-up: %' AND json_valid(detail) THEN json_extract(detail, '$.previous.task_id') END AS previous FROM tasks WHERE id = ?`).get(t.previous) : null;
  return before ? namedByRequest(before, depth + 1) : true;
}

/**
 * Task history as CSV, newest first: what ran, when and how it went. What you asked, results, errors, your notes and full
 * folder paths are left out, so is a name that is only the start of what you asked, and sessions from your AI apps too, which are named after what you typed.
 */
export function historyCsv({ days, project }, now = new Date()) {
  const from = utcDay(addDays(startOfUtcDay(now), 1 - days));
  const rows = inProject(db.prepare(`SELECT t.id, t.name, t.status, t.runner, t.kind, t.category, t.outcome, t.started_at, t.finished_at, t.created_at, t.tags, i.name AS tool, substr(t.description, 1, 600) AS request,
      CASE WHEN t.name LIKE 'Follow-up: %' AND json_valid(t.detail) THEN json_extract(t.detail, '$.previous.task_id') END AS previous,
      CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.folder') END AS folder, CASE WHEN json_valid(t.detail) THEN json_extract(t.detail, '$.mode') END AS mode,
      CASE WHEN json_valid(t.changes) THEN json_extract(t.changes, '$.files') END AS files,
      (SELECT a.name FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = t.id LIMIT 1) AS automation,
      (SELECT SUM(value > 0) FROM ratings WHERE task_id = t.id) AS up, (SELECT SUM(value < 0) FROM ratings WHERE task_id = t.id) AS down
    FROM tasks t JOIN integrations i ON i.id = t.integration_id
    WHERE t.updated_at >= ? AND COALESCE(t.finished_at, t.updated_at) >= ? AND t.kind IS NOT 'session' ORDER BY COALESCE(t.finished_at, t.updated_at) DESC, t.id DESC LIMIT 100000`)
    .all(`${from}T00:00:00.000Z`, `${from}T00:00:00.000Z`), project);
  const ai = (t) => (!t.runner ? null : t.runner === 'team' ? MODE[t.mode] ?? MODE.team : adapters[t.runner]?.engine?.label ?? (t.runner === 'claude-api' ? 'Claude API' : t.runner));
  return lines([['id', 'name', 'status', 'tool', 'ai', 'kind_of_work', 'project', 'automation', 'created_utc', 'started_utc', 'finished_utc', 'seconds', 'files_changed', 'tags', 'rating'],
    ...rows.map((t) => [t.id, namedByRequest(t) ? '(your request, left out)' : clean(t.name), t.status === 'failed' && wasCancelled(t) ? 'stopped' : t.status, t.tool, ai(t), t.runner ? CATEGORIES[t.category] ?? null : null,
      typeof t.folder === 'string' && t.folder ? clean(folderName(t.folder)) : null, clean(t.automation), t.created_at, t.started_at, t.finished_at, seconds(runMs(t)), t.files, clean(storedTags(t.tags).join('; ')),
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
  serve('/api/stats/period', (q) => buildPeriod(q), '');
  serve('/api/demo/stats/period', (q, now = new Date()) => ({ demo: true, ...buildPeriod(q, now, demoSource(now)) }), '-demo');
  app.get('/api/stats/history/csv', (req, res) => {
    const q = cleanPeriod(req.query);
    send(res, `RunFex-tasks-${utcDay()}-last-${q.days}-days`, historyCsv(q));
  });
}
