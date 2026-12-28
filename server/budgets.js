/**
 * Limits you can set on what your AIs use, all off until you add one. A limit covers everything RunFex starts, one AI
 * tool, one project, one automation, or each AI team task; for a day, a month or (AI teams) one task; and counts what
 * is really reported for that:
 *
 *   runs     tasks RunFex started (run-usage.js); for an AI team task, its AI steps. Always known exactly.
 *   tokens   for a project, automation or team, what the AIs reported at the end of those runs, which not every AI
 *            does; for a tool or everything, its daily usage (usage_daily).
 *   usd      only what a provider's cost report, your scripts or you say. No AI says what one run cost, and a
 *            subscription has no price per token, so projects, automations, teams and those tools can't have one.
 *
 * A figure that isn't reported is null, and a limit on it never warns or stops anything. Reaching a limit never
 * interrupts an AI at work: it's looked at before a task starts and between an AI team's steps. The monthly dollar
 * budgets of a tool and of all tools together are older settings (alerts.js) and stay there.
 */
import { adapters } from './adapters/index.js';
import { cleanFolder } from './clean-folder.js';
import { db, getSettings, notify } from './db.js';
import { nearestProject, realFolder } from './folders.js';
import { folderId, ranIn, summed } from './run-usage.js';
import { counting, enabledTools, firstDays, usageBetween } from './usage.js';
import { COUNT_MAX, HttpError, isNetworkPath, nowIso, rowTokens, startOfLocalDay, startOfUtcDay, startOfUtcMonth, sumField, sumNullable, utcDay } from './util.js';

export const SCOPES = ['overall', 'tool', 'project', 'automation', 'team'];
const MEASURES = ['runs', 'tokens', 'usd'];
const ACTIONS = ['tell', 'pause', 'ask', 'stages'];
const MAX = 100; // limits you can have

// ── What can be counted ──
const NO_USD = 'No AI reports what one run cost, and a subscription has no price per token, so this can’t be counted in dollars.';
const PLAN = 'It runs on a subscription, which has no price per token, so there are no dollars to limit.';

/** For a tool, why each measure can't be counted; null when it can. `r`: its integrations row. */
function toolMeasures(r) {
  const a = adapters[r.adapter];
  const c = a?.capabilities ?? {};
  return {
    runs: a?.engine || r.adapter === 'claude-assistant' ? null : 'RunFex doesn’t start runs with this tool.',
    tokens: !c.usage || c.usage === 'none' ? 'This tool doesn’t report tokens.' : null,
    usd: a?.engine ? PLAN : !c.cost || c.cost === 'none' ? 'This tool doesn’t report cost.' : null,
  };
}
const engineOf = (r) => (r.adapter === 'claude-assistant' ? 'claude-api' : r.adapter);
const typedIn = (r) => ['manual', 'webhook'].includes(adapters[r.adapter]?.capabilities?.usage);

/** The actions a limit can take: `runs` counts whole tasks, so it can't be passed partway through one. */
function actionsFor({ scope, measure, tool = null }) {
  if (scope === 'team') return ['tell', 'stages'];
  if (tool && toolMeasures(tool).runs) return ['tell']; // RunFex starts nothing with it, so there's nothing to hold back
  return ['tell', ...(scope === 'tool' ? [] : ['pause']), 'ask', ...(measure === 'runs' ? [] : ['stages'])];
}

// ── Setting them ──
const pickOne = (v, list, message) => {
  if (!list.includes(v)) throw new HttpError(400, message);
  return v;
};

/** A checked limit from a form or a backup. `restoring`: its folder may be gone since. */
function clean(b, { restoring = false } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Choose what the limit covers.');
  const scope = pickOne(b.scope, SCOPES, 'Choose what the limit covers.');
  const measure = pickOne(b.measure, MEASURES, 'Choose what the limit counts.');
  const period = scope === 'team' ? 'task' : pickOne(b.period, ['day', 'month'], 'Choose a day or a month.');
  let folder = null;
  let automation = null;
  let tool = null;
  if (scope === 'project') {
    if (typeof b.folder !== 'string' || !b.folder.trim() || b.folder.length > 1000 || isNetworkPath(b.folder)) throw new HttpError(400, 'Choose the project’s folder.');
    folder = restoring ? realFolder(b.folder) : cleanFolder(b.folder);
  } else if (scope === 'automation') {
    automation = Number.isInteger(b.automation_id) ? db.prepare('SELECT id, name FROM automations WHERE id = ?').get(b.automation_id) : null;
    if (!automation) throw new HttpError(400, 'Choose one of your automations.');
  } else if (scope === 'tool') {
    tool = Number.isInteger(b.integration_id) ? db.prepare('SELECT * FROM integrations WHERE id = ?').get(b.integration_id) : null;
    if (!tool || !Object.hasOwn(adapters, tool.adapter)) throw new HttpError(400, 'Choose one of your tools.');
    const why = toolMeasures(tool)[measure];
    if (why) throw new HttpError(400, why);
  }
  if (measure === 'usd') {
    if (['project', 'automation', 'team'].includes(scope)) throw new HttpError(400, NO_USD);
    if (period === 'month') throw new HttpError(400, scope === 'overall' ? 'Set the monthly dollar ceiling for all tools under Budgets and syncing.' : 'Set a tool’s monthly dollar budget on its own page.');
  }
  const amount = Number(b.amount);
  if (typeof b.amount === 'boolean' || !(amount > 0) || amount > (measure === 'usd' ? 1_000_000 : COUNT_MAX) || (measure !== 'usd' && !Number.isInteger(amount))) {
    throw new HttpError(400, measure === 'usd' ? 'Enter an amount above $0.' : 'Enter a whole number above 0.');
  }
  const action = pickOne(b.action ?? 'tell', ACTIONS, 'Choose what happens at the limit.');
  if (!actionsFor({ scope, measure, tool }).includes(action)) throw new HttpError(400, 'That can’t be done for this kind of limit. Choose another action.');
  return { scope, folder, automation_id: automation?.id ?? null, integration_id: tool?.id ?? null, period, measure, amount, action };
}

const FIELDS = ['scope', 'folder', 'automation_id', 'integration_id', 'period', 'measure', 'amount', 'action'];
const all = () => db.prepare('SELECT * FROM budgets ORDER BY id').all();
const one = (id) => {
  const b = /^\d{1,12}$/.test(String(id)) ? db.prepare('SELECT * FROM budgets WHERE id = ?').get(Number(id)) : null;
  if (!b) throw new HttpError(404, 'That limit no longer exists.');
  return b;
};
/** Another limit that covers and counts the same thing for the same time. */
function twin(b, id = 0) {
  return all().some((x) => x.id !== id && ['scope', 'folder', 'automation_id', 'integration_id', 'period', 'measure'].every((k) => x[k] === b[k]));
}

function insert(b, at = nowIso()) {
  return Number(db.prepare(`INSERT INTO budgets(${FIELDS.join(', ')}, created_at) VALUES(${FIELDS.map(() => '?').join(', ')}, ?)`).run(...FIELDS.map((f) => b[f]), at).lastInsertRowid);
}

export function createBudget(input) {
  const b = clean(input);
  if (twin(b)) throw new HttpError(409, 'There’s already a limit like that. Change that one instead.');
  if (all().length >= MAX) throw new HttpError(400, `You can have up to ${MAX} limits. Remove one first.`);
  const id = insert(b);
  evaluateBudgets();
  return budgetView(one(id));
}

export function updateBudget(id, patch) {
  const was = one(id);
  // What it covers stays; a folder that's gone since doesn't stop you from changing its limit.
  const b = clean({ ...was, ...Object.fromEntries(['period', 'measure', 'amount', 'action'].filter((k) => patch && k in patch).map((k) => [k, patch[k]])) }, { restoring: true });
  b.folder = was.folder;
  if (twin(b, was.id)) throw new HttpError(409, 'There’s already a limit like that. Change that one instead.');
  db.prepare('UPDATE budgets SET period = ?, measure = ?, amount = ?, action = ? WHERE id = ?').run(b.period, b.measure, b.amount, b.action, was.id);
  evaluateBudgets();
  return budgetView(one(id));
}

export function deleteBudget(id) {
  db.prepare('DELETE FROM budgets WHERE id = ?').run(one(id).id);
  return { ok: true };
}

// ── Counting ──
/** Usage a provider reports is kept by UTC day; runs count by this computer's day. */
const usesDays = (b) => ['overall', 'tool'].includes(b.scope) && b.measure !== 'runs';
const startOfLocalMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

/** { from, resets }: when the period under way began and when the next one does. */
function periodOf(b, now) {
  if (b.period === 'task') return { from: null, resets: null };
  if (usesDays(b)) {
    const from = b.period === 'day' ? startOfUtcDay(now) : startOfUtcMonth(now);
    return { from, resets: b.period === 'day' ? new Date(from.getTime() + 86_400_000) : new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1)) };
  }
  const from = b.period === 'day' ? startOfLocalDay(now) : startOfLocalMonth(now);
  return { from, resets: b.period === 'day' ? new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1) : new Date(from.getFullYear(), from.getMonth() + 1, 1) };
}

/** Tasks an AI is working on now, or waits to start: its run is only noted once it ends (run-usage.js), but counts already. */
function underWay(engine, from) {
  const alone = db.prepare(`SELECT external_id FROM tasks WHERE status IN ('queued', 'running') AND runner = ? AND created_at >= ? AND kind IS NOT 'session'
    AND EXISTS (SELECT 1 FROM run_usage u WHERE u.task_key = external_id)`).all(engine, from.toISOString());
  const teams = db.prepare("SELECT external_id, detail FROM tasks WHERE status = 'running' AND runner = 'team' AND created_at >= ? AND json_valid(detail)").all(from.toISOString())
    .filter((t) => JSON.parse(t.detail).stages?.some((s) => s.engine === engine && s.status === 'running'));
  return [...alone, ...teams].map((t) => t.external_id);
}
const runsSince = (from) => db.prepare('SELECT * FROM run_usage WHERE at >= ?').all(from.toISOString());

/** Tokens the AIs of these runs reported. */
function runTokens(rows) {
  const s = summed(rows.filter((r) => r.engine));
  if (!s.runs) return { used: 0, quality: 'exact', why: null };
  if (!s.reported) return { used: null, quality: null, why: 'None of the AIs that ran reported their tokens. Limit the number of runs instead.' };
  const missing = s.runs - s.reported;
  return missing ? { used: s.tokens, quality: 'partial', why: `${missing} of ${s.runs} AI runs didn’t report their tokens, so the real figure is higher.` } : { used: s.tokens, quality: 'exact', why: null };
}

/**
 * { used, quality, why }. used null: nothing reports it. quality 'exact' (everything it covers is counted), 'partial'
 * (something isn't, so the real figure is higher) or 'info' (what you typed in or your scripts sent, which RunFex can't check).
 */
export function usedOf(b, now = new Date(), taskKey = null) {
  const { from } = periodOf(b, now);
  if (b.scope === 'team') {
    const rows = taskKey ? db.prepare("SELECT * FROM run_usage WHERE task_key = ? AND engine != ''").all(taskKey) : [];
    return b.measure === 'runs' ? { used: summed(rows).runs, quality: 'exact', why: null } : runTokens(rows);
  }
  if (!usesDays(b)) {
    const tool = b.scope === 'tool' ? db.prepare('SELECT adapter FROM integrations WHERE id = ?').get(b.integration_id) : null;
    const project = b.scope === 'project' ? folderId(b.folder) : null;
    const rows = runsSince(from).filter((r) => (project ? ranIn(r, project) : b.scope === 'automation' ? r.automation_id === b.automation_id : tool ? r.engine === engineOf(tool) : true));
    return b.measure === 'runs' ? { used: new Set([...rows.map((r) => r.task_key), ...(tool ? underWay(engineOf(tool), from) : [])]).size, quality: 'exact', why: null } : runTokens(rows);
  }
  const usage = usageBetween(utcDay(from), utcDay(now));
  if (b.scope === 'tool') {
    const r = db.prepare('SELECT * FROM integrations WHERE id = ?').get(b.integration_id);
    if (!r.enabled) return { used: null, quality: null, why: 'This tool is turned off, so nothing is counted.' };
    const rows = usage.filter((u) => u.integration_id === b.integration_id);
    const used = b.measure === 'usd' ? sumField(rows, 'cost_usd') : sumNullable(rows.map(rowTokens));
    const how = adapters[r.adapter]?.capabilities?.[b.measure === 'usd' ? 'cost' : 'usage'];
    if (used == null && !r.last_sync_at && how !== 'app') return { used: null, quality: null, why: 'Nothing has been reported for it yet.' };
    if (['manual', 'webhook'].includes(how)) return { used, quality: 'info', why: 'Figures you typed in or your scripts sent. RunFex can’t check them.' };
    if (how === 'local') return { used: used ?? 0, quality: 'partial', why: 'What the app recorded on this computer. Use on other devices isn’t in it.' };
    return { used: used ?? 0, quality: 'exact', why: how === 'api' ? 'As the provider reports it, which can take a while.' : null };
  }
  const tools = enabledTools();
  const counted = counting({ tools, firsts: firstDays() }, now);
  const used = b.measure === 'usd' ? sumField(usage, 'cost_usd') : sumNullable(usage.filter(counted).map(rowTokens));
  const silent = tools.filter((t) => toolMeasures(t)[b.measure]).length;
  if (silent === tools.length) return { used: null, quality: null, why: b.measure === 'usd' ? 'None of your tools reports cost.' : 'None of your tools reports tokens.' };
  const why = b.measure === 'usd' ? 'Only tools that report cost. Subscriptions aren’t in it.' : 'Only what your tools report. For AI apps that’s this computer’s use.';
  if (used == null && !tools.some((t) => !toolMeasures(t)[b.measure] && !typedIn(t))) return { used: null, quality: null, why: 'Nothing has been reported yet.' };
  return { used: used ?? 0, quality: silent || b.measure === 'tokens' ? 'partial' : 'exact', why };
}

const n = (v) => Math.round(v).toLocaleString('en-US');
const amountText = (b, v) => (b.measure === 'usd' ? `$${v.toFixed(2)}` : b.measure === 'tokens' ? `${n(v)} tokens` : `${n(v)} ${b.scope === 'team' ? 'AI step' : 'run'}${v === 1 ? '' : 's'}`);
const PER = { day: 'a day', month: 'a month', task: 'per task' };
const nameOf = (folder) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

/** What a limit covers, in a few words. */
function coverText(b) {
  if (b.scope === 'overall') return b.measure === 'runs' ? 'All runs' : 'All tools';
  if (b.scope === 'team') return 'Each AI team task';
  if (b.scope === 'project') return nameOf(b.folder);
  if (b.scope === 'automation') return db.prepare('SELECT name FROM automations WHERE id = ?').get(b.automation_id)?.name ?? 'Automation';
  return db.prepare('SELECT name FROM integrations WHERE id = ?').get(b.integration_id)?.name ?? 'Tool';
}

export function budgetView(b, now = new Date()) {
  const u = b.scope === 'team' ? { used: null, quality: b.measure === 'runs' ? 'exact' : 'partial', why: b.measure === 'runs' ? 'Counted for each task as it runs.' : 'Counted for each task as it runs, from the AIs that report their tokens.' } : usedOf(b, now);
  const pct = u.used == null ? null : (u.used / b.amount) * 100;
  return { ...b, covers: coverText(b), limit_text: `${amountText(b, b.amount)} ${PER[b.period]}`, used_text: u.used == null ? null : amountText(b, u.used), ...u, pct, reached: pct != null && pct >= 100, resets_at: periodOf(b, now).resets?.toISOString() ?? null };
}
export const listBudgets = (now = new Date()) => all().map((b) => budgetView(b, now));

/** What the form can offer: for each tool, and for the rest, which measures can't be counted and why. */
export function budgetOptions() {
  const tools = db.prepare('SELECT * FROM integrations WHERE enabled = 1 ORDER BY name').all().filter((r) => Object.hasOwn(adapters, r.adapter))
    .map((r) => ({ id: r.id, name: r.name, no: toolMeasures(r) })).filter((t) => MEASURES.some((m) => !t.no[m]));
  return { tools, no_usd: NO_USD, automations: db.prepare('SELECT id, name FROM automations ORDER BY name').all() };
}

// ── Saying so ──
/** Tells you once for each level, limit and period: only the highest level that was passed. */
function warn(b, u, key, now) {
  if (u.used == null) return;
  const pct = (u.used / b.amount) * 100;
  const levels = [...getSettings().budget_warn, 100];
  const at = levels.filter((l) => pct >= l).pop();
  if (!at) return;
  const dedupe = (l) => `budget:${b.id}:${key}:${b.measure}:${b.amount}:${l}`;
  const told = db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?');
  if (levels.some((l) => l > at && told.get(dedupe(l)))) return; // a corrected figure went down again
  const what = `${coverText(b)}: ${amountText(b, u.used)} of ${amountText(b, b.amount)} ${b.period === 'day' ? 'today' : b.period === 'month' ? 'this month' : 'in this task'}.`;
  const next = { tell: '', pause: ' Its scheduled automations wait until the next period.', ask: ' RunFex asks before starting another run that counts.', stages: ' AI teams don’t start another step.' }[b.action];
  notify({
    kind: at === 100 ? 'limit_reached' : 'usage_warning', severity: at === 100 ? 'err' : 'warn',
    title: at === 100 ? `Limit reached: ${coverText(b)}` : `${coverText(b)} is at ${Math.floor(pct)}% of its limit`,
    body: `${what}${u.quality === 'partial' ? ' The real figure may be higher.' : ''}${at === 100 ? next : ''}`, dedupe: dedupe(at),
  });
}

/** Looks at every limit. Safe to run often. AI team limits are looked at by the team itself (teamStop). */
export function evaluateBudgets(now = new Date()) {
  for (const b of all()) {
    if (b.scope === 'team') continue;
    try {
      warn(b, usedOf(b, now), utcDay(new Date(periodOf(b, now).from.getTime() - (usesDays(b) ? 0 : now.getTimezoneOffset() * 60_000))).slice(0, b.period === 'day' ? 10 : 7), now);
    } catch (err) {
      console.error(`[acc] limit ${b.id}:`, err.message); // one that can't be counted doesn't hold up the others
    }
  }
}

// ── Holding back ──
/** Whether a run counts toward a limit. `engines`: the AIs it would use. */
function counts(b, { engines, folder, automationId }) {
  if (b.scope === 'overall') return true;
  if (b.scope === 'project') return Boolean(folder) && nearestProject(folder, [{ folder: b.folder }]) != null;
  if (b.scope === 'automation') return automationId === b.automation_id;
  if (b.scope !== 'tool') return false;
  const r = db.prepare('SELECT adapter FROM integrations WHERE id = ?').get(b.integration_id);
  return Boolean(r) && engines.includes(engineOf(r));
}
const reached = (run, actions, now) => all().filter((b) => actions.includes(b.action) && counts(b, run)).map((b) => budgetView(b, now)).filter((v) => v.reached);
const sentence = (v) => `${v.covers} has reached its limit of ${v.limit_text} (${v.used_text} so far).`;

/** A run that wasn't started because of a limit. */
export class BudgetError extends HttpError {
  constructor(message, limits) {
    super(409, message);
    this.over_budget = limits.map((v) => ({ id: v.id, covers: v.covers, limit: v.limit_text, used: v.used_text, resets_at: v.resets_at }));
  }
}

/**
 * Called before a task is created. `by`: 'you', 'ai' (an AI asked for it), or 'schedule' / 'chain' (an automation).
 * `agreed`: you were asked and said yes. Throws BudgetError when a limit holds it back; otherwise returns the ids of
 * limits you agreed to pass, so the task isn't stopped at its next step by the same ones.
 */
export function checkBudgets({ by = 'you', agreed = false, team = false, engines = [], folder = null, automationId = null }, now = new Date()) {
  const run = { engines, folder, automationId };
  const alone = by === 'schedule' || by === 'chain';
  const over = reached(run, ['ask', ...(alone ? ['pause'] : []), ...(team ? ['stages'] : [])], now);
  if (!over.length) return [];
  if (by === 'you' && agreed) return over.map((v) => v.id);
  const tail = alone ? ' It didn’t start.' : by === 'ai' ? ' Only the person can start it now, on the Tasks page.' : '';
  throw new BudgetError(`${over.map(sentence).join(' ')}${tail}`, over);
}

/** The AIs whose own limit says to ask you first: work isn't handed over to them by itself. */
export const askFirst = (engines, now = new Date()) => engines.filter((e) => reached({ engines: [e] }, ['ask'], now).some((v) => v.scope === 'tool'));

/**
 * Called before each step of an AI team. Returns why no further step may start, or null. `passed`: limits you agreed
 * to pass when you started it.
 */
export function teamStop({ key, engine, folder = null, automationId = null, passed = [] }, now = new Date()) {
  const mine = [];
  for (const b of all().filter((x) => x.scope === 'team')) {
    const u = usedOf(b, now, key);
    warn(b, u, key, now);
    if (b.action === 'stages' && u.used != null && u.used >= b.amount) mine.push(`It reached your limit of ${amountText(b, b.amount)} for an AI team task (${amountText(b, u.used)} so far).`);
  }
  const wide = reached({ engines: [engine], folder, automationId }, ['stages'], now).filter((v) => !passed.includes(v.id)).map(sentence);
  const why = [...mine, ...wide];
  return why.length ? `${STOPPED} ${why.join(' ')} Finished steps are kept.` : null;
}
const STOPPED = 'Stopped before the next step because of a limit you set.';

// ── Backups ──
export const backupBudgets = () => all().map(({ created_at, ...b }) => b);

/**
 * A backup's limits replace yours, each checked like one you add. Tools keep their ids in a restore; automations get
 * new ones (`newId`). A backup from before limits leaves yours, apart from those on tools and automations it replaced.
 */
export function restoreBudgets(list, newId) {
  if (!Array.isArray(list)) return;
  db.prepare('DELETE FROM budgets').run();
  for (const x of list.slice(0, MAX)) {
    try {
      const b = clean({ ...x, automation_id: newId.get(x?.automation_id) }, { restoring: true });
      if (!twin(b)) insert(b);
    } catch {
      /* one that breaks a rule is left out */
    }
  }
}
