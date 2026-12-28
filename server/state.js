import { listReviews, reviewOfTask } from './workspace-review.js';
import { db, getSettings, getRaw } from './db.js';
import { adapters } from './adapters/index.js';
import { estimate, pastDurations, progressHistory } from './eta.js';
import { listEngines } from './engine-list.js';
import { EXTRA_ROLES, MAX_ROUNDS } from './team-roles.js';
import { ROLES, lineupView, recentFolders, resumePoint, teamView, whyNoTeam } from './team.js';
import { CATEGORIES } from './router.js';
import { finishedRate, listAutomations } from './automations.js';
import { comingUp } from './coming-up.js';
import { updateView } from './updates.js';
import { resumeInfo } from './projects.js';
import { isRateReason, rateable } from './ratings.js';
import { standingUsed } from './standing.js';
import { localOnly } from './sending.js';
import { billingView, signInRefusal } from './provider-rules.js';
import { countedOnce } from './usage.js';
import { listBudgets } from './budgets.js';
import { attention } from './attention.js';
import { alertCounts, currentAlerts, describeAlerts } from './alert-list.js';
import { localBackupBrief } from './local-backups.js';
import { notGoodCount, toRateCounts } from './history.js';
import { lastNDays, median, nowIso, notCancelledSql, rowTokens, startOfLocalDay, storedTags, startOfUtcMonth, sumField, sumNullable, utcDay } from './util.js';

/** A tool's recent syncs: how many of the last ones worked, how long one usually takes (median), and the last failure. */
function syncRecord(id) {
  const rows = db.prepare('SELECT at, ok, ms FROM sync_log WHERE integration_id = ? ORDER BY id DESC').all(id);
  if (!rows.length) return null;
  return { ok: rows.filter((r) => r.ok).length, of: rows.length, typical_ms: median(rows.filter((r) => r.ok).map((r) => r.ms)), last_fail_at: rows.find((r) => !r.ok)?.at ?? null };
}

const ACTIVE_WINDOW_MS = 15 * 60_000;
const RECENT = 500; // tasks listed whatever their state
const LIVE = "status IN ('running', 'queued', 'scheduled')"; // idx_tasks_live's own condition (db.js)
const EACH = 250; // and, of older ones, this many running, queued, scheduled (soonest first) and pinned

const sumTokens = (rows) => sumNullable(rows.map(rowTokens));
const parseMeta = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

export function publicSettings() {
  const enc = getRaw('summary_key_enc');
  return { ...getSettings(), summary_key_set: Boolean(enc), summary_key_hint: getRaw('summary_key_hint') ?? null };
}

/** The assistant engines and which one is in use, as the UI shows them. */
export function engineState(settings = getSettings()) {
  // Why each one that's ready isn't used for what runs by itself, or for AI teams and Ask all (provider-rules.js).
  const engines = listEngines().map((e) => ({ ...e, not_for: e.ready ? { scheduled: signInRefusal(e.id, ['scheduled']), team: signInRefusal(e.id, ['team']) } : null }));
  const want = settings.assistant_engine ?? 'auto';
  const current = want === 'auto' ? engines.find((e) => e.ready) ?? null : engines.find((e) => e.id === want && e.ready) ?? null;
  return { engines, engine: current, engine_choice: want };
}

/** One task as the UI and the assistant see it, with its finish estimate and the controls this app can offer. */
export function taskViewOf(t, history, durations, adapterOf, now = new Date()) {
  const builtin = adapterOf.get(t.integration_id) === 'claude-assistant';
  const session = t.kind === 'session';
  const team = t.kind === 'team' ? teamView(t) : null;
  const detail = builtin && t.detail ? parseMeta(t.detail) : null;
  const sessionDetail = session && t.detail ? parseMeta(t.detail) : null;
  const resume = session ? resumeInfo(t, adapterOf.get(t.integration_id)) : null;
  const prev = detail?.previous ?? null;
  // An interactive CLI session has no set end, so it never gets a finish estimate.
  const est = session
    ? estimate({ ...t, status: 'completed' })
    : estimate(t, history.get(t.id) ?? [], durations.get(`${t.integration_id}|${t.name}`) ?? [], now.getTime());
  return {
    id: t.id,
    integration_id: t.integration_id,
    tool_name: t.tool_name,
    external_id: t.external_id,
    name: t.name,
    description: t.description,
    status: t.status,
    outcome: t.outcome ?? null, // a 'failed' one you cancelled, or that was interrupted (outcome.js)
    stopping: Boolean(t.cancel_requested_at) && (t.status === 'running' || t.status === 'queued'),
    progress: t.progress,
    step: t.step ?? null,
    started_at: t.started_at,
    eta: t.eta,
    ...est,
    scheduled_for: t.scheduled_for,
    finished_at: t.finished_at,
    error: t.error,
    has_result: Boolean(t.result),
    pinned: Boolean(t.pinned),
    note: t.note ?? null, // yours; shown and searched here, never sent to an AI
    tags: storedTags(t.tags), // yours too, never sent to an AI
    remind_at: t.remind_at ?? null,
    updated_at: t.updated_at,
    kind: session ? 'session' : t.kind === 'team' ? 'team' : 'task',
    runner: builtin ? t.runner ?? 'claude-api' : null,
    runner_label: !builtin ? null : t.runner === 'team' ? (team?.mode === 'compare' ? 'Ask all' : 'AI team') : adapters[t.runner]?.engine?.label ?? 'Claude API',
    team,
    // An AI team that stopped partway: the step a new attempt would pick up from, keeping the ones before it.
    resume_from: t.kind === 'team' && t.status === 'failed' ? resumePoint(t) : null,
    follows: prev?.task_id ? { id: prev.task_id, name: prev.name } : null,
    folder: team?.folder ?? detail?.folder ?? sessionDetail?.folder ?? null,
    // Sessions: whether Resume can be offered (its app, ID and folder are known; the folder is checked on click).
    resume: resume?.ok ? { command: resume.command } : null,
    resume_why: resume && !resume.ok ? resume.reason : null,
    access: detail?.access ?? null,
    isolation: detail?.isolation ?? null, // how it may change its folder, when that isn't directly (workspaces.js)
    review: detail?.isolation ? reviewOfTask(t.id) : null,
    handoff: detail?.handoff ?? null,
    route_why: detail?.why ?? null,
    changes: changeSummary(t.changes),
    standing: standingUsed(t.standing), // which standing instructions it ran with; the texts load with the task
    controls: !builtin ? (session || t.status === 'running' || t.status === 'queued' ? [] : ['delete'])
      : t.status === 'running' || t.status === 'queued' ? (t.cancel_requested_at ? [] : ['cancel']) : ['retry', 'follow_up', 'delete'],
  };
}

/** How much a task changed in its folder (changes.js), for task lists; the files themselves load with the task. */
function changeSummary(s) {
  const c = parseMeta(s);
  return c ? { files: c.files ?? 0, added: c.added ?? 0, removed: c.removed ?? 0, put_back: c.put_back?.files ?? 0 } : null;
}

/**
 * Tasks as the UI shows them, with your ratings: for the state below and for the pages of older ones (history.js).
 * `result` in a row may be just whether there is one.
 */
export function viewTasks(tasks, now = new Date(), adapterOf = new Map(db.prepare('SELECT id, adapter FROM integrations').all().map((i) => [i.id, i.adapter]))) {
  const live = tasks.filter((t) => t.status === 'running' && t.kind !== 'session');
  const history = progressHistory(live.map((t) => t.id));
  // How long earlier runs of the live ones took, wherever those runs are in the history.
  const past = db.prepare(`SELECT integration_id, name, status, started_at, finished_at FROM tasks INDEXED BY idx_tasks_name
    WHERE name = ? AND integration_id = ? AND status = 'completed' AND kind IS NOT 'session' ORDER BY updated_at DESC LIMIT 5`);
  const durations = pastDurations([...new Map(live.map((t) => [`${t.integration_id}|${t.name}`, t])).values()].flatMap((t) => past.all(t.name, t.integration_id)));
  // How you rated each task here (any part of it), with the reasons you gave for a Not good, and whether a finished
  // one is still waiting for a rating.
  const ratedBy = new Map(db.prepare(`SELECT task_id, SUM(value > 0) AS up, SUM(value < 0) AS down,
      GROUP_CONCAT(DISTINCT CASE WHEN value < 0 THEN reason END) AS why FROM ratings
    WHERE task_id IN (SELECT value FROM json_each(?)) GROUP BY task_id`).all(JSON.stringify(tasks.map((t) => t.id)))
    .map((r) => {
      const why = String(r.why ?? '').split(',').filter((x) => isRateReason(x));
      return [r.task_id, why.length ? { up: r.up, down: r.down, why } : { up: r.up, down: r.down }];
    }));
  return tasks.map((t) => {
    const v = taskViewOf(t, history, durations, adapterOf, now);
    if (v.runner) {
      v.rated = ratedBy.get(t.id) ?? null;
      v.to_rate = !v.rated && t.status === 'completed' && rateable(t).length > 0;
      // Tasks → To rate asks about the same part the Alerts page and automation cards do.
      if (v.to_rate) v.rate = finishedRate(t, { unrated: true });
    }
    return v;
  });
}

/**
 * The tasks the UI lists: the latest, plus older ones that are live or pinned, so neither history nor a long queue hides
 * them. Each kind has its own limit, so hundreds of running tasks can't push out what you pinned. Totals never come
 * from this list. A result can be 100,000 characters and isn't shown here, so only whether there is one is read.
 */
function listedTasks() {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => (c.name === 'result' ? '(t.result IS NOT NULL) AS result' : `t.${c.name}`)).join(', ');
  return db.prepare(`
    SELECT ${cols}, i.name AS tool_name FROM tasks t JOIN integrations i ON i.id = t.integration_id
    WHERE t.id IN (
      SELECT id FROM (SELECT id FROM tasks ORDER BY updated_at DESC, id DESC LIMIT ${RECENT})
      UNION SELECT id FROM (SELECT id FROM tasks WHERE ${LIVE} AND status = 'running' ORDER BY updated_at DESC, id DESC LIMIT ${EACH})
      UNION SELECT id FROM (SELECT id FROM tasks WHERE ${LIVE} AND status = 'queued' ORDER BY created_at, id LIMIT ${EACH})
      UNION SELECT id FROM (SELECT id FROM tasks WHERE ${LIVE} AND status = 'scheduled' ORDER BY scheduled_for IS NULL, scheduled_for, id LIMIT ${EACH})
      UNION SELECT id FROM (SELECT id FROM tasks WHERE pinned = 1 ORDER BY updated_at DESC, id DESC LIMIT ${EACH}))
    ORDER BY t.updated_at DESC, t.id DESC`).all();
}

/** The last work that finished or failed, for Overview. Sessions only go idle, so they aren't in it. */
function recentlyFinished() {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => (c.name === 'result' ? '(t.result IS NOT NULL) AS result' : `t.${c.name}`)).join(', ');
  return db.prepare(`SELECT ${cols}, i.name AS tool_name FROM tasks t JOIN integrations i ON i.id = t.integration_id
    WHERE t.finished_at IS NOT NULL AND t.status IN ('completed', 'failed') AND t.kind IS NOT 'session' ORDER BY t.finished_at DESC, t.id DESC LIMIT 5`).all();
}

/** What each tool is doing, counted over all its tasks: { running (the latest one's name), sessions, last_at }. */
function toolActivity() {
  const out = new Map(db.prepare('SELECT i.id, (SELECT MAX(updated_at) FROM tasks t WHERE t.integration_id = i.id) AS last_at FROM integrations i').all()
    .map((r) => [r.id, { running: null, sessions: 0, last_at: r.last_at }]));
  // MAX picks the row the name comes from.
  for (const r of db.prepare(`SELECT integration_id AS id, name, MAX(updated_at) AS at, SUM(kind IS 'session') AS sessions FROM tasks WHERE ${LIVE} AND status = 'running' GROUP BY integration_id`).all()) {
    Object.assign(out.get(r.id), { running: r.name, sessions: r.sessions });
  }
  return out;
}

/** Everything the UI renders, in one payload. The demo payload (demo.js) has the same shape. */
export function buildState(now = new Date()) {
  const settings = getSettings();
  const today = utcDay(now);
  const monthStart = utcDay(startOfUtcMonth(now));
  const days = lastNDays(30, now);
  const from = days[0] < monthStart ? days[0] : monthStart;

  const ints = db.prepare('SELECT * FROM integrations ORDER BY id').all();
  const usage = db.prepare('SELECT * FROM usage_daily WHERE day >= ?').all(from);
  const tasks = listedTasks();
  const feed = db
    .prepare(`SELECT e.id, e.kind, e.message, e.created_at, i.name AS tool_name FROM events e LEFT JOIN integrations i ON i.id = e.integration_id ORDER BY e.id DESC LIMIT 40`)
    .all();
  // A "finished" notice for one of your tasks carries, once it completed, the part to rate right there.
  const taskForRate = db.prepare('SELECT id, status, finished_at, runner, detail, category FROM tasks WHERE id = ?');
  const alerts = alertCounts(nowIso());
  const notifications = describeAlerts(currentAlerts()).map((n) => (n.link?.type === 'task' && ['my_task_done', 'task_completed', 'reminder'].includes(n.kind)
    ? { ...n, task_id: n.link.id, rate: finishedRate(taskForRate.get(n.link.id)) } : n));

  const adapterOf = new Map(ints.map((i) => [i.id, i.adapter]));

  const activity = toolActivity();
  const tools = ints.map((i) => {
    const a = adapters[i.adapter];
    const rows = usage.filter((r) => r.integration_id === i.id);
    const mtd = rows.filter((r) => r.day >= monthStart);
    const td = rows.filter((r) => r.day === today);
    const act = activity.get(i.id);
    const lastUsageDay = rows.filter((r) => (rowTokens(r) ?? 0) > 0 || (r.requests ?? 0) > 0).map((r) => r.day).sort().pop() ?? null;
    const costMtd = sumField(mtd, 'cost_usd');
    const meta = parseMeta(i.meta);
    return {
      id: i.id,
      name: i.name,
      adapter: i.adapter,
      adapter_name: a?.name ?? i.adapter,
      vendor: a?.vendor ?? 'Unknown',
      kind: a?.kind ?? 'manual',
      account: meta?.account ?? null,
      account_kind: a?.account ?? null,
      version: meta?.version ?? null,
      limits: meta?.limits ?? null,
      engine: a?.engine ? { id: a.id, label: a.engine.label, via: a.engine.via, model: settings.engine_models?.[a.id] ?? null, model_hint: a.engine.modelHint ?? null } : null,
      replaced_by: a?.replacedBy ? { id: a.replacedBy, name: adapters[a.replacedBy]?.name ?? a.replacedBy } : null,
      cli: a?.cli ? { install: a.cli.install.text, install_url: a.cli.install.url, login: a.cli.login.text, login_help: a.cli.login.help } : null,
      sessions_running: act.sessions,
      can_sync: Boolean(a?.sync),
      enabled: Boolean(i.enabled),
      status: !i.enabled ? 'disabled' : a?.sync ? i.status : 'tracked',
      last_sync_at: i.last_sync_at,
      last_error: i.last_error,
      sync_record: a?.sync ? syncRecord(i.id) : null,
      data_refreshed_at: i.data_refreshed_at,
      secret_hint: i.secret_hint,
      has_ingest: Boolean(i.ingest_hash),
      capabilities: a?.capabilities ?? {},
      notes: a?.notes ?? [],
      active: act.running != null || Boolean(act.last_at && now - Date.parse(act.last_at) < ACTIVE_WINDOW_MS),
      current_activity: act.running,
      last_activity_at: act.last_at,
      last_usage_day: lastUsageDay,
      cost_mtd: costMtd,
      cost_today: sumField(td, 'cost_usd'),
      tokens_mtd: sumTokens(mtd),
      tokens_today: sumTokens(td),
      input_tokens_mtd: sumField(mtd, 'input_tokens'),
      output_tokens_mtd: sumField(mtd, 'output_tokens'),
      requests_mtd: sumField(mtd, 'requests'),
      budget_usd: i.budget_usd,
      budget_pct: i.budget_usd > 0 && costMtd != null ? (costMtd / i.budget_usd) * 100 : null,
    };
  });

  const enabled = tools.filter((t) => t.enabled);
  const enabledIds = new Set(enabled.map((t) => t.id));
  const counted = countedOnce(enabled);
  // Counted over every task, never over the listed ones. Live counts include enabled tools only; today's history (this
  // computer's day) includes tools since turned off. Work you stopped yourself didn't fail.
  const live = db.prepare(`
    SELECT COUNT(*) FILTER (WHERE t.status = 'running') AS running, COUNT(*) FILTER (WHERE t.status = 'queued') AS queued,
      COUNT(*) FILTER (WHERE t.status = 'scheduled') AS scheduled, COUNT(*) FILTER (WHERE t.status = 'running' AND t.kind = 'session') AS sessions_running
    FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE t.${LIVE} AND i.enabled = 1`).get();
  const midnight = startOfLocalDay(now);
  const tomorrow = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + 1);
  const finished = db.prepare(`
    SELECT COUNT(*) FILTER (WHERE status = 'completed' AND kind IS NOT 'session') AS completed_today,
      COUNT(*) FILTER (WHERE status = 'failed' AND ${notCancelledSql()}) AS failed_today
    FROM tasks WHERE finished_at >= ? AND finished_at < ?`).get(midnight.toISOString(), tomorrow.toISOString());

  const toRate = toRateCounts(now);
  const stats = {
    // The tools you connected, as the sidebar lists them: not the built-in assistant.
    connected: enabled.filter((t) => t.kind !== 'builtin').length,
    active: enabled.filter((t) => t.kind !== 'builtin' && t.active).length,
    needs_attention: enabled.filter((t) => ['error', 'signin', 'missing'].includes(t.status)).length,
    ...live,
    ...finished,
    to_rate: toRate.all,
    to_rate_recent: toRate.recent, // from the last two weeks
    not_good: notGoodCount(),
    cost_today: sumNullable(enabled.map((t) => t.cost_today)),
    cost_mtd: sumNullable(enabled.map((t) => t.cost_mtd)),
    tokens_today: sumNullable(counted.map((t) => t.tokens_today)),
    tokens_mtd: sumNullable(counted.map((t) => t.tokens_mtd)),
    requests_mtd: sumNullable(counted.map((t) => t.requests_mtd)),
    tools_reporting_cost: enabled.filter((t) => t.cost_mtd != null).length,
    ceiling_usd: settings.monthly_ceiling_usd,
  };

  const series = enabled
    .map((t) => {
      const rows = usage.filter((r) => r.integration_id === t.id);
      return {
        id: t.id,
        name: t.name,
        cost: days.map((d) => sumField(rows.filter((r) => r.day === d), 'cost_usd')),
        tokens: days.map((d) => sumTokens(rows.filter((r) => r.day === d))),
      };
    })
    .filter((s) => s.cost.some((v) => v != null) || s.tokens.some((v) => v != null));

  const models = new Map();
  for (const r of usage) {
    if (r.day < monthStart || !r.model || !enabledIds.has(r.integration_id)) continue;
    const m = models.get(r.model) ?? { model: r.model, tokens: null, cost_usd: null, requests: null };
    m.tokens = sumNullable([m.tokens, rowTokens(r)]);
    m.cost_usd = sumNullable([m.cost_usd, r.cost_usd]);
    m.requests = sumNullable([m.requests, r.requests]);
    models.set(r.model, m);
  }

  const taskView = viewTasks(tasks, now, adapterOf);

  const upcoming = taskView
    .filter((t) => (t.status === 'scheduled' || t.status === 'queued') && enabledIds.has(t.integration_id))
    .sort((a, b) => (a.scheduled_for ?? '9999').localeCompare(b.scheduled_for ?? '9999'));

  const automations = listAutomations();
  const reviews = listReviews();
  const budgets = listBudgets(now);
  const update = updateView();
  const backup = localBackupBrief();
  const lineup = lineupView({ settings });
  return {
    demo: false,
    generated_at: nowIso(),
    stats,
    tools,
    usage: { days, series, by_model: [...models.values()].sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)) },
    tasks: taskView,
    upcoming,
    feed,
    notifications,
    alerts, // how many there are, over all of them
    unread: alerts.unread,
    snoozed: alerts.snoozed,
    summary: getRaw('summary_cache') ?? null,
    settings: publicSettings(),
    desktop_app: Boolean(globalThis.accDesktop),
    shortcut: globalThis.accShortcutState ?? null,
    ...engineState(settings),
    team: { lineup, why: lineup ? null : whyNoTeam(), roles: Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, { title: r.title, does: r.does }])),
      extras: Object.fromEntries(Object.entries(EXTRA_ROLES).map(([k, r]) => [k, { title: r.title, does: r.does }])), max_rounds: MAX_ROUNDS },
    billing: billingView(),
    task_kinds: CATEGORIES,
    automations,
    coming_up: comingUp(automations, { paused: Boolean(settings.automations_paused) || localOnly(), now }),
    automations_paused: Boolean(settings.automations_paused),
    recent_folders: recentFolders(),
    attention: attention({ tools, reviews, budgets, stats, update, backup }, now),
    recent: viewTasks(recentlyFinished(), now, adapterOf),
    backup, // on this computer; cloud sync's own line is added in routes.js
    reviews, // changes waiting for you in separate copies (workspace-review.js)
    budgets,
    update,
  };
}
