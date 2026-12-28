import { isUpdateInstalling, assertTaskStartAllowed } from './update-state.js';
/**
 * Automations: saved prompts that run on a schedule, as an assistant task, an AI team task or Ask all.
 *
 * Schedules: every hour, day, weekday or week, on chosen days of the week, or monthly; once, on a date and at a time;
 * or only when you run it (a saved prompt you start with Run now or from Ctrl+P), which can have blanks it asks you to
 * fill in (blanks.js). Times are in this computer's local time. Runs happen while the app is running
 * (keep it in the tray to be sure). A run that was due while the app was closed is skipped and noted, instead of
 * firing late or many times at once. "Pause all" stops every scheduled run until you resume; runs that came due in
 * between are skipped, not caught up. Each run goes through smart routing like any other request, and its task
 * notifies you when it finishes.
 */
import { checkBlanks, fillBlanks, fillBuiltIns, findBlanks, savedValues } from './blanks.js';
import { db, getRaw, getSettings, notify, setRaw, tx } from './db.js';
import { startClaudeTask } from './runner.js';
import { finishedHooks } from './ingest.js';
import { cleanFolder, startTeamTask } from './team.js';
import { HttpError, median, notCancelledSql, nowIso, runMs } from './util.js';
import { ISOLATION, cleanIsolation, quickBranchCheck } from './workspaces.js';
import { usualWay } from './profiles.js';
import { BudgetError } from './budgets.js';
import { BillingError, SignInError } from './provider-rules.js';
import { mainRateable, ratingOf } from './ratings.js';
import { adapters } from './adapters/index.js';
import { skippedAutomation } from './disclosure.js';
import { DisclosureError, LOCAL_ONLY, localOnly, stoppedByYou } from './sending.js';

export const MODES = { task: 'Assistant task', team: 'AI team', compare: 'Ask all' };
export const EVERY = ['manual', 'once', 'hour', 'day', 'weekday', 'week', 'days', 'month'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LATE_LIMIT_MS = 30 * 60_000;

/** A date and time in this computer's local time ("2026-11-28", "21:00"), or null if it isn't a real one. */
const localTime = (date, at) => {
  const d = new Date(`${date}T${at}:00`);
  if (Number.isNaN(d.getTime())) return null;
  // No rolling over: "2026-02-30" isn't a date.
  const back = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return back === date ? d : null;
};

export function cleanSchedule(s) {
  if (!s || typeof s !== 'object' || !EVERY.includes(s.every)) throw new HttpError(400, 'Choose how often it runs.');
  if (s.every === 'manual') return { every: 'manual' };
  const at = typeof s.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.at) ? s.at : null;
  if (!at) throw new HttpError(400, 'Choose a time, like 09:00.');
  if (s.every === 'once') {
    const date = typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : null;
    const d = date && localTime(date, at);
    if (!d || d.getFullYear() > 2100) throw new HttpError(400, 'Choose the date it runs on.');
    return { every: 'once', at, date };
  }
  if (s.every === 'days') {
    const days = Array.isArray(s.days) && s.days.length <= 7 && s.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? [...new Set(s.days)].sort((a, b) => a - b) : [];
    if (!days.length) throw new HttpError(400, 'Choose at least one day of the week.');
    return { every: 'days', at, days };
  }
  if (s.every === 'month') {
    if (s.date !== 'last' && !(Number.isInteger(s.date) && s.date >= 1 && s.date <= 31)) throw new HttpError(400, 'Choose a day of the month, 1 to 31, or the last day.');
    return { every: 'month', at, date: s.date };
  }
  const day = Number(s.day);
  if (s.every === 'week' && !(Number.isInteger(day) && day >= 0 && day <= 6)) throw new HttpError(400, 'Choose a day of the week.');
  return { every: s.every, at, ...(s.every === 'week' ? { day } : {}) };
}

/** The next time a schedule fires after `after`, in this computer's local time. Null: it doesn't fire on its own. */
export function nextRun(schedule, after = new Date()) {
  if (schedule.every === 'manual') return null;
  if (schedule.every === 'once') {
    const d = localTime(schedule.date, schedule.at);
    return d && d > after ? d : null;
  }
  const [h, m] = schedule.at.split(':').map(Number);
  if (schedule.every === 'hour') {
    // Counted in real minutes, so the hour that repeats when clocks go back gets its run too.
    const d = new Date(after);
    const wait = (m - d.getMinutes() + 60) % 60 || 60;
    d.setTime(Math.floor(d.getTime() / 60_000) * 60_000 + wait * 60_000);
    return d;
  }
  if (schedule.every === 'month') {
    for (let i = 0; i < 3; i++) {
      // Day 0 of the month after is this one's last day, which stands in for a 29th, 30th or 31st it doesn't have.
      const last = new Date(after.getFullYear(), after.getMonth() + i + 1, 0).getDate();
      const d = new Date(after.getFullYear(), after.getMonth() + i, schedule.date === 'last' ? last : Math.min(schedule.date, last), h, m);
      if (d > after) return d;
    }
    return null;
  }
  for (let i = 0; i < 9; i++) {
    const d = new Date(after);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    if (d <= after) continue;
    const wd = d.getDay();
    if (schedule.every === 'weekday' && (wd === 0 || wd === 6)) continue;
    if (schedule.every === 'week' && wd !== schedule.day) continue;
    if (schedule.every === 'days' && !schedule.days.includes(wd)) continue;
    return d;
  }
  return null;
}

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export function describeSchedule(s) {
  if (s.every === 'manual') return 'When you run it';
  if (s.every === 'once') {
    const d = localTime(s.date, s.at);
    return `Once, ${d ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : s.date} at ${s.at}`;
  }
  if (s.every === 'hour') return `Every hour at :${s.at.slice(3)}`;
  if (s.every === 'day') return `Every day at ${s.at}`;
  if (s.every === 'weekday') return `Every weekday at ${s.at}`;
  if (s.every === 'month') {
    return s.date === 'last' ? `Monthly on the last day at ${s.at}` : `Monthly on the ${ordinal(s.date)}${s.date > 28 ? ' (or the last day)' : ''} at ${s.at}`;
  }
  if (s.every === 'days') {
    if (s.days.length === 7) return `Every day at ${s.at}`;
    if (s.days.length === 1) return `Every ${DAYS[s.days[0]]} at ${s.at}`;
    const names = [...s.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d].slice(0, 3)); // Monday first
    return `Every ${names.slice(0, -1).join(', ')} and ${names.at(-1)} at ${s.at}`;
  }
  return `Every ${DAYS[s.day]} at ${s.at}`;
}

export function clean({ name, prompt, mode, schedule, folder, isolation = null }, { branch = true } = {}) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new HttpError(400, 'Give it a name of 1–80 characters.');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) throw new HttpError(400, 'Write what it should do, up to 4,000 characters.');
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) throw new HttpError(400, 'Choose how it runs.');
  // An assistant task or an AI team can work in a folder (a git request there runs git); Ask all gives a text result.
  const dir = mode === 'compare' ? null : cleanFolder(folder);
  const way = cleanIsolation(isolation, { folder: Boolean(dir), team: mode === 'team' });
  if (way === 'branch' && branch) quickBranchCheck(dir);
  return { name: name.trim(), prompt: prompt.trim(), mode, schedule: cleanSchedule(schedule), folder: dir, isolation: way };
}

/** A run that starts by itself can't ask you anything, so a prompt with blanks of its own only runs when you run it. */
export function checkCanAsk(prompt, schedule, id = null) {
  const blanks = checkBlanks(prompt);
  if (!blanks.length) return;
  const named = blanks.map((b) => `{{${b}}}`).join(', ');
  if (schedule.every !== 'manual') throw new HttpError(400, `A scheduled run can’t ask you to fill in ${named}. Choose “Only when I run it”, or take the blanks out.`);
  const from = id == null ? null : db.prepare('SELECT name FROM automations WHERE then_id = ? LIMIT 1').get(id);
  if (from) throw new HttpError(400, `“${from.name}” runs this one next, and a chained run can’t ask you to fill in ${named}. Take the blanks out, or end that chain first.`);
}

function row(id) {
  const r = db.prepare('SELECT * FROM automations WHERE id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'That automation no longer exists.');
  return r;
}

/**
 * The part of a finished task to ask about (Ask all's combined answer, an AI team's work, or the result), who did it,
 * and your rating of it so far; null for work that failed, was stopped or is still going. Used on automation cards and
 * on the Alerts page's "finished" notices. `unrated`: the caller knows the task has no ratings, so it isn't looked up.
 */
export function finishedRate(t, { unrated = false } = {}) {
  const main = t?.status === 'completed' ? mainRateable(t) : null;
  if (!main) return null;
  const engine_label = adapters[main.engine]?.engine?.label ?? (main.engine === 'claude-api' ? 'Claude API' : main.engine);
  return { ...main, engine_label, current: unrated ? null : ratingOf(t.id, main.part, main.engine) };
}

/**
 * Whether a completed run has a part to rate. That's in what comes after the task's result, which can be long and is
 * slow to read past for every run; it never changes once the run is done, so each is read once and remembered with its
 * finish time (a restored backup can give its ID to another task).
 */
const ratable = new Map();
function canRate({ id, finished_at }) {
  const known = ratable.get(id);
  if (known && known.at === finished_at) return known.ok;
  const ok = Boolean(mainRateable(db.prepare('SELECT status, runner, detail FROM tasks WHERE id = ?').get(id)));
  if (ratable.size >= 50_000) ratable.clear();
  ratable.set(id, { at: finished_at, ok });
  return ok;
}

/**
 * How you rated automations' runs: runs you rated Good, runs with a Not good (any part), and finished ones you haven't
 * rated, by automation ID. Counts the runs RunFex still has; deleting a task takes it out.
 */
function runRatings(id = null) {
  const out = new Map();
  const of = (a) => out.get(a) ?? out.set(a, { good: 0, poor: 0, to_rate: 0 }).get(a);
  const mine = id == null ? '' : 'WHERE ar.automation_id = ?';
  const runs = db.prepare(`SELECT ar.automation_id AS a, t.id, t.status, t.finished_at, r.up, r.down FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id
    LEFT JOIN (SELECT task_id, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE task_id IS NOT NULL GROUP BY task_id) r ON r.task_id = t.id ${mine}`);
  for (const t of id == null ? runs.iterate() : runs.iterate(id)) {
    if (t.down) of(t.a).poor++;
    else if (t.up) of(t.a).good++;
    else if (t.status === 'completed' && canRate(t)) of(t.a).to_rate++;
  }
  return out;
}

/** Its last 10 finished runs: how many completed, and how long a completed one usually takes (the median). Null: none yet. */
function runRecord(automationId) {
  const runs = db.prepare(`SELECT t.status, t.started_at, t.finished_at FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id
    WHERE ar.automation_id = ? AND t.status IN ('completed', 'failed') AND ${notCancelledSql('t')} ORDER BY ar.task_id DESC LIMIT 10`).all(automationId);
  if (!runs.length) return null;
  const completed = runs.filter((t) => t.status === 'completed');
  return { completed: completed.length, of: runs.length, typical_ms: median(completed.map(runMs)) };
}

const repeats = (schedule) => schedule.every !== 'once' && schedule.every !== 'manual';
/** You skipped its next run: the one it would have had from now is earlier than the one it has. */
const isSkipped = (r, schedule, now = new Date()) => Boolean(r.enabled && r.next_run_at && repeats(schedule) && (nextRun(schedule, now)?.toISOString() ?? '') < r.next_run_at);

const view = (r, ratings = runRatings(r.id)) => {
  const schedule = JSON.parse(r.schedule);
  const last = r.last_task_id ? db.prepare('SELECT id, status, outcome, finished_at, runner, detail, category FROM tasks WHERE id = ?').get(r.last_task_id) : null;
  // Its last run, once finished: the part to rate on the card, who did it, and your rating of it so far.
  const rate = last ? finishedRate(last) : null;
  return {
    id: r.id, name: r.name, prompt: r.prompt, mode: r.mode, mode_label: MODES[r.mode], folder: r.folder ?? null, isolation: r.isolation ?? null, isolation_label: ISOLATION[r.isolation] ?? null, schedule, schedule_text: describeSchedule(schedule),
    manual: schedule.every === 'manual',
    // What it asks for when you run it, with what you last filled in.
    blanks: (() => { const last = savedValues(r.blank_values, r.prompt); return findBlanks(r.prompt).map((name) => ({ name, last: last[name] ?? null })); })(),
    // A one-time automation that has had its run: kept, with its result, until you delete it or give it a new time.
    done: schedule.every === 'once' && !r.enabled && Boolean(r.last_run_at) && !(localTime(schedule.date, schedule.at) > new Date()),
    enabled: Boolean(r.enabled), next_run_at: r.enabled ? r.next_run_at : null, last_run_at: r.last_run_at, last_error: r.last_error,
    last_task: last ? { id: last.id, status: last.status, outcome: last.outcome ?? null, finished_at: last.finished_at, rate } : null, created_at: r.created_at,
    skipped: isSkipped(r, schedule),
    may_bill: r.billed_ok === 1, // when it runs by itself, it may use AIs billed per use (provider-rules.js)
    run_ratings: ratings.get(r.id) ?? { good: 0, poor: 0, to_rate: 0 },
    run_record: runRecord(r.id),
    // Chained: the automation that runs when one of this one's runs completes.
    then: (() => { const t = r.then_id ? db.prepare('SELECT id, name FROM automations WHERE id = ?').get(r.then_id) : null; return t ? { id: t.id, name: t.name } : null; })(),
    // Its runs Meridian still has, newest first (the latest 50), for its History.
    run_ids: db.prepare('SELECT task_id FROM automation_runs WHERE automation_id = ? ORDER BY task_id DESC LIMIT 50').all(r.id).map((x) => x.task_id),
  };
};

// Saved prompts you run yourself first, then by when they next run, then paused and finished ones.
export function listAutomations() {
  const ratings = runRatings();
  return db.prepare(`SELECT * FROM automations
  ORDER BY CASE WHEN json_extract(schedule, '$.every') = 'manual' THEN 0 WHEN enabled = 1 THEN 1 ELSE 2 END, next_run_at, id`).all().map((r) => view(r, ratings));
}

export const MISSES = ['missed', 'skipped', 'paused', 'chain', 'failed'];
const LOG_KEPT = 100; // entries per automation
/**
 * Notes a time an automation didn't run, and why, for its History (automation-timeline.js): 'missed' (RunFex wasn't
 * running), 'skipped' (you skipped it), 'paused' (it came due while they were all paused), 'chain' (the one before it
 * completed, but it couldn't follow) or 'failed' (it couldn't start). Runs themselves are in automation_runs.
 */
function logMiss(id, kind, reason, { due = null, now = new Date() } = {}) {
  db.prepare('INSERT INTO automation_log(automation_id, at, due_at, kind, reason) VALUES(?, ?, ?, ?, ?)').run(id, now.toISOString(), due, kind, String(reason).slice(0, 300));
  db.prepare('DELETE FROM automation_log WHERE automation_id = ? AND id NOT IN (SELECT id FROM automation_log WHERE automation_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, LOG_KEPT);
}

/** A new automation that doesn't say how it may change its folder works the way that project usually does (profiles.js). */
export const withUsualWay = (input) => (input.isolation !== undefined || typeof input.folder !== 'string' || !input.folder.trim() ? input
  : { ...input, isolation: usualWay(cleanFolder(input.folder), { team: input.mode === 'team' }) });

export const PASSED = 'Choose a time that hasn’t passed yet.';

export function createAutomation(input) {
  const a = clean(withUsualWay(input));
  checkCanAsk(a.prompt, a.schedule);
  const now = nowIso();
  const next = nextRun(a.schedule)?.toISOString() ?? null;
  if (a.schedule.every === 'once' && !next) throw new HttpError(400, PASSED);
  // Together, so one whose chain is refused isn't left saved behind the message.
  return tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO automations(name, prompt, mode, folder, isolation, schedule, enabled, next_run_at, created_at) VALUES(?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(a.name, a.prompt, a.mode, a.folder, a.isolation, JSON.stringify(a.schedule), next, now);
    if (input.may_bill === true) setBilling(lastInsertRowid, true);
    if ('then_id' in input) setChain(lastInsertRowid, input.then_id);
    return view(row(lastInsertRowid));
  });
}

const setBilling = (id, on) => db.prepare('UPDATE automations SET billed_ok = ? WHERE id = ?').run(on ? 1 : 0, id);

const CHAIN_MAX = 5; // automations one finished run can set off in a row

/**
 * "Then run": when one of this automation's runs completes, another automation starts. null removes it. Refused when
 * it would come back round to this one (a loop), the chain would be longer than CHAIN_MAX, or the next one has blanks.
 */
export function setChain(id, thenId) {
  checkChain(id, thenId);
  db.prepare('UPDATE automations SET then_id = ? WHERE id = ?').run(thenId ?? null, Number(id));
}

/** Whether `thenId` may run after this automation. id null: one that isn't saved yet. */
export function checkChain(id, thenId) {
  if (thenId == null) return;
  if (!Number.isInteger(thenId) || thenId <= 0) throw new HttpError(400, 'Choose one of your automations to run next.');
  if (thenId === Number(id)) throw new HttpError(400, 'An automation can’t run itself next.');
  const target = row(thenId); // it exists
  const blanks = findBlanks(target.prompt);
  if (blanks.length) throw new HttpError(400, `“${target.name}” asks you to fill in ${blanks.map((b) => `{{${b}}}`).join(', ')}, so it can’t run by itself after another one.`);
  // How many come before this one (the longest way in), and how many after: the whole chain stays short.
  const before = (at, seen = new Set()) => {
    if (seen.has(at)) return CHAIN_MAX;
    seen.add(at);
    const ins = db.prepare('SELECT id FROM automations WHERE then_id = ? AND id != ?').all(at, Number(id));
    return ins.length ? 1 + Math.max(...ins.map((r) => before(r.id, seen))) : 0;
  };
  let after = 0;
  for (let at = thenId; at != null && after <= CHAIN_MAX; after++) {
    if (at === Number(id)) throw new HttpError(400, 'That would make a loop: the chain comes back round to this automation.');
    at = db.prepare('SELECT then_id FROM automations WHERE id = ?').get(at)?.then_id ?? null;
  }
  if (before(Number(id)) + 1 + after > CHAIN_MAX) throw new HttpError(400, `A chain can be up to ${CHAIN_MAX} automations long.`);
}

// How far along a chain each run started by one is, so a chain can never run on without end.
const chainDepth = new Map();

/** A run of an automation completed: start the one it's chained to, unless automations are paused. */
function runChained(taskId, t) {
  const depth = chainDepth.get(Number(taskId)) ?? 0;
  chainDepth.delete(Number(taskId));
  if (t.status !== 'completed') return;
  const a = db.prepare('SELECT a.id, a.name, a.then_id FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = ?').get(Number(taskId));
  if (!a?.then_id || depth + 1 >= CHAIN_MAX) return;
  const next = db.prepare('SELECT id, enabled FROM automations WHERE id = ?').get(a.then_id);
  if (!next) return;
  if (getSettings().automations_paused) return logMiss(next.id, 'chain', `“${a.name}” completed while automations were paused.`);
  if (!next.enabled) return logMiss(next.id, 'chain', `“${a.name}” completed while this one was off.`); // or a one-time run that's done
  // After the finishing task has settled, not inside it.
  setImmediate(() => {
    try {
      // A pause, edit or deletion may have happened since the completion hook.
      if (getSettings().automations_paused || !db.prepare('SELECT 1 FROM automations a JOIN automations b ON b.id = a.then_id WHERE a.id = ? AND b.id = ? AND b.enabled = 1').get(a.id, next.id)) return;
      const r = runAutomation(next.id, { chained: true });
      if (r.task_id) chainDepth.set(Number(r.task_id), depth + 1);
    } catch (err) {
      console.error('[acc] chain:', err.message); // runAutomation has already alerted and noted it on the card
      if (isUpdateInstalling()) logMiss(next.id, 'chain', `“${a.name}” completed while RunFex was installing an update.`);
    }
  });
}
finishedHooks.push(runChained);

export const FAIL_LIMIT = 3;
/**
 * A repeating automation whose last FAIL_LIMIT runs all failed is turned off, with an alert and a note on its card, so
 * it doesn't keep spending on runs that fail. Turning it back on clears the note. Stopped runs don't count.
 */
function stopAfterFailures(taskId, t) {
  if (t.status !== 'failed' || t.outcome) return;
  const a = db.prepare('SELECT a.* FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = ?').get(Number(taskId));
  if (!a?.enabled) return;
  const every = JSON.parse(a.schedule).every;
  if (every === 'manual' || every === 'once') return;
  // Runs your own settings stopped (local-only mode, an AI you no longer allow) aren't failures of the automation.
  if (stoppedByYou(t.error)) return;
  const before = db.prepare(`SELECT t.status, t.error FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id
    WHERE ar.automation_id = ? AND ar.task_id != ? AND t.status IN ('completed', 'failed') AND ${notCancelledSql('t')} ORDER BY ar.task_id DESC LIMIT ?`).all(a.id, Number(taskId), FAIL_LIMIT - 1);
  if (before.length < FAIL_LIMIT - 1 || before.some((r) => r.status !== 'failed' || stoppedByYou(r.error))) return;
  db.prepare('UPDATE automations SET enabled = 0, next_run_at = NULL, last_error = ? WHERE id = ?')
    .run(`Turned off after ${FAIL_LIMIT} failed runs in a row. Look at the last one, then turn it back on.`, a.id);
  notify({ kind: 'my_task_done', severity: 'err', title: `Automation turned off: ${a.name}`,
    body: `Its last ${FAIL_LIMIT} runs failed, so it won’t run again until you turn it back on.`, dedupe: `auto-off:${a.id}:${taskId}` });
}
finishedHooks.push(stopAfterFailures);

export function updateAutomation(id, patch) {
  const cur = row(id);
  const merged = { name: cur.name, prompt: cur.prompt, mode: cur.mode, folder: cur.folder, isolation: cur.isolation, schedule: JSON.parse(cur.schedule), ...patch };
  // Changed to an AI team without saying how it may change the folder: read only doesn't carry over.
  if (!('isolation' in patch) && merged.mode === 'team' && merged.isolation === 'read') merged.isolation = 'review';
  // Whether a branch can still be made is looked at when that could matter: turning one off always works.
  const a = clean(merged, { branch: 'isolation' in patch || 'folder' in patch || Boolean(patch.enabled) });
  // Turning one off, or renaming it, always works, even one from before blanks existed.
  if ('prompt' in patch || 'schedule' in patch || patch.enabled) checkCanAsk(a.prompt, a.schedule, cur.id);
  // The editor always posts a schedule, even when only the name or prompt changed.
  const changed = 'schedule' in patch && JSON.stringify(a.schedule) !== cur.schedule;
  const rescheduled = changed && a.schedule.every === 'once';

  // A saved prompt has no switch: once you've saved it as one, it's on.
  const enabled = 'enabled' in patch ? (patch.enabled ? 1 : 0) : rescheduled || ('schedule' in patch && a.schedule.every === 'manual') ? 1 : cur.enabled;
  // Preserve a skipped run and don't silently advance a run that is due this minute. One that's off keeps its next time
  // too, so a run you skipped stays skipped when you turn it back on before then.
  const keepNext = !changed && (cur.enabled || !enabled || Date.parse(cur.next_run_at) > Date.now()) ? cur.next_run_at : null;
  const next = enabled ? keepNext ?? nextRun(a.schedule)?.toISOString() ?? null : keepNext;
  if (enabled && a.schedule.every === 'once' && !next) throw new HttpError(400, PASSED);
  return tx(() => {
    db.prepare('UPDATE automations SET name = ?, prompt = ?, mode = ?, folder = ?, isolation = ?, schedule = ?, enabled = ?, next_run_at = ?, last_error = CASE WHEN ? THEN NULL ELSE last_error END WHERE id = ?')
      .run(a.name, a.prompt, a.mode, a.folder, a.isolation, JSON.stringify(a.schedule), enabled, next, enabled && !cur.enabled ? 1 : 0, cur.id);
    if (typeof patch.may_bill === 'boolean') setBilling(cur.id, patch.may_bill);
    if ('then_id' in patch) setChain(cur.id, patch.then_id);
    return view(row(cur.id));
  });
}

/**
 * After "Pause all" is turned off: every scheduled automation waits for its next time from now, so nothing that came
 * due while paused runs all at once. A one-time automation whose time passed is turned off, with a note saying so.
 */
export function resumeAutomations(now = new Date()) {
  for (const r of db.prepare('SELECT id, schedule, next_run_at FROM automations WHERE enabled = 1').all()) {
    const s = JSON.parse(r.schedule);
    if (s.every === 'manual') continue;
    // A future run may already account for Skip next run. Only advance missed times.
    if (Date.parse(r.next_run_at) > now.getTime()) continue;
    const next = nextRun(s, now)?.toISOString() ?? null;
    logMiss(r.id, 'paused', 'It came due while automations were paused.', { due: r.next_run_at, now });
    if (s.every === 'once' && !next) {
      db.prepare('UPDATE automations SET enabled = 0, next_run_at = NULL, last_error = ? WHERE id = ?').run('Its time passed while automations were paused, so it didn’t run.', r.id);
    } else {
      db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(next, r.id);
    }
  }
}

/**
 * Skips the next run of a repeating automation: it next runs at the time after. With undo, it puts the next run back to its
 * usual time from now. One-time and run-yourself automations have nothing to skip. Asked twice, it skips one run.
 */
export function skipNextRun(id, { undo = false, now = new Date() } = {}) {
  const r = row(id);
  const schedule = JSON.parse(r.schedule);
  if (!repeats(schedule) || !r.enabled || !r.next_run_at) throw new HttpError(400, 'Only a repeating automation that is on has a next run to skip.');
  if (!undo && isSkipped(r, schedule, now)) return view(r);
  const from = undo ? now : new Date(Math.max(Date.parse(r.next_run_at), now.getTime()) + 60_000);
  const next = nextRun(schedule, from)?.toISOString() ?? null;
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(next, r.id);
  if (undo) db.prepare("DELETE FROM automation_log WHERE automation_id = ? AND kind = 'skipped' AND due_at > ?").run(r.id, now.toISOString());
  else logMiss(r.id, 'skipped', 'You skipped this run.', { due: r.next_run_at, now });
  return view(row(r.id));
}

export function deleteAutomation(id) {
  const r = row(id);
  db.prepare('UPDATE automations SET then_id = NULL WHERE then_id = ?').run(r.id); // chains to it end there
  db.prepare('DELETE FROM automations WHERE id = ?').run(r.id);
}

/**
 * Starts one run now. Scheduled runs also move the next run forward. `values`: what you filled its blanks in with. A
 * scheduled or chained run has nobody to ask: only the date is filled in, and any other {{…}} (in a prompt saved before
 * blanks existed) stays as you wrote it.
 */
export function runAutomation(id, { scheduled = false, chained = false, values = null, agreed = false, billingAgreed = false, now = new Date() } = {}) {
  assertTaskStartAllowed();
  const r = row(id);
  const schedule = JSON.parse(r.schedule);
  const next = !scheduled ? r.next_run_at : schedule.every === 'once' ? null : nextRun(schedule, now)?.toISOString() ?? null;
  if (localOnly()) {
    // Nothing may be sent: a run you start says so, and one that starts by itself is skipped with a note (disclosure.js).
    if (!scheduled && !chained) throw new DisclosureError(LOCAL_ONLY);
    skippedAutomation(chained ? { ...r, next_run_at: null } : r, next, scheduled && schedule.every === 'once', now);
    logMiss(r.id, 'paused', scheduled ? 'It came due while local-only mode was on.' : 'The one before it completed while local-only mode was on.', { due: scheduled ? r.next_run_at : null, now });
    return { ok: false, skipped: true };
  }
  // A blank you left out is for you to fix in the dialog, not a failed start to note on the card.
  const filled = scheduled || chained ? null : fillBlanks(r.prompt, values, now);
  // A one-time automation is done once its scheduled run starts (Run now beforehand leaves its time as it is).
  const done = scheduled && schedule.every === 'once' ? 1 : 0;
  // A scheduled run is used up before it starts: if RunFex stops right here, that run is lost rather than done twice.
  if (scheduled) db.prepare('UPDATE automations SET next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?').run(next, done, r.id);
  try {
    const prompt = filled?.text ?? fillBuiltIns(r.prompt, now);
    const by = { by: scheduled ? 'schedule' : chained ? 'chain' : 'you', agreed, automationId: r.id, billingAgreed, mayBill: r.billed_ok === 1 };
    const t = r.mode === 'task'
      ? startClaudeTask({ name: r.name, instructions: prompt, folder: r.folder ?? null, isolation: r.isolation ?? null, ...by })
      : startTeamTask({ goal: prompt, mode: r.mode, name: r.name, folder: r.mode === 'team' ? r.folder : null, isolation: r.mode === 'team' ? r.isolation ?? null : null, ...by });
    db.prepare('UPDATE automations SET last_run_at = ?, last_task_id = ?, last_error = NULL, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
      .run(now.toISOString(), t.id, next, done, r.id);
    if (filled && Object.keys(filled.used).length) db.prepare('UPDATE automations SET blank_values = ? WHERE id = ?').run(JSON.stringify(filled.used), r.id);
    db.prepare('INSERT OR IGNORE INTO automation_runs(automation_id, task_id, due_at, started_by) VALUES(?, ?, ?, ?)')
      .run(r.id, t.id, scheduled ? r.next_run_at : null, scheduled ? 'schedule' : chained ? 'chain' : 'you');
    return { ok: true, task_id: t.id, status: t.status };
  } catch (err) {
    if (err instanceof BillingError) throw err; // you're asked first
    if (err instanceof SignInError && (scheduled || chained)) {
      heldBySignInRules(r, err, { next, done, due: scheduled ? r.next_run_at : null, now });
      return { ok: false, skipped: true };
    }
    if (err instanceof BudgetError) {
      if (!scheduled && !chained) throw err; // you're asked first
      heldBack(r, err, { next, done, due: scheduled ? r.next_run_at : null, now });
      return { ok: false, skipped: true };
    }
    db.prepare('UPDATE automations SET last_run_at = ?, last_error = ?, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
      .run(now.toISOString(), err.message, next, done, r.id);
    logMiss(r.id, 'failed', err.message, { due: scheduled ? r.next_run_at : null, now });
    notify({ kind: 'my_task_done', severity: 'err', title: `Automation couldn’t start: ${r.name}`, body: err.message, dedupe: `auto:${r.id}:${now.toISOString().slice(0, 16)}` });
    if (!scheduled) throw err;
    return { ok: false, error: err.message };
  }
}

/**
 * A run that would have started by itself, held back because no AI's sign-in covers that or because its AI is billed per
 * use and you haven't allowed it here (provider-rules.js). It isn't a failure: the automation stays as you set it, and
 * you can still run it yourself. One alert until it runs again or the reason changes; every time is in its History.
 */
function heldBySignInRules(r, err, { next, done, due, now }) {
  const note = `${err.message} ${done ? 'You can still run it yourself with Run now.' : 'It stays on, and you can still run it yourself with Run now.'}`;
  db.prepare('UPDATE automations SET last_error = ?, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?').run(note, next, done, r.id);
  logMiss(r.id, 'paused', err.message, { due, now });
  if (r.last_error !== note) notify({ kind: 'my_task_done', severity: 'warn', title: `Automation didn’t run: ${r.name}`, body: note, dedupe: `auto:${r.id}:${now.toISOString().slice(0, 16)}` });
}

/**
 * A scheduled or chained run that a limit held back (budgets.js). It isn't a failure: the automation stays on and runs
 * again at its next time with room. One alert for each limit's period; every time is in its History.
 */
function heldBack(r, err, { next, done, due, now }) {
  const note = `${err.message} ${done ? 'Give it a new time to run it.' : 'It stays on, and can run again once the limit has room.'}`;
  db.prepare('UPDATE automations SET last_error = ?, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?').run(note, next, done, r.id);
  logMiss(r.id, 'paused', err.message, { due, now });
  notify({ kind: 'limit_reached', severity: 'warn', title: `Automation waiting for a limit: ${r.name}`, body: note, dedupe: `budget-held:${r.id}:${err.over_budget.map((b) => `${b.id}@${b.resets_at}`).join()}` });
}

/** The date and time an instant had on the clock in a time zone, as [year, month - 1, day, hour, minute]. */
function clockIn(zone, iso) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(iso));
  const n = (type) => Number(parts.find((p) => p.type === type).value);
  return [n('year'), n('month') - 1, n('day'), n('hour'), n('minute')];
}

/**
 * Keeps the next runs right when the computer's clock moved. In a new time zone each run keeps its time of day (09:00
 * stays 09:00), and a run you skipped stays skipped. A clock that was set far ahead and then corrected would leave a
 * repeating automation waiting for a date that's years away, so one further off than a skip explains starts over.
 * Going west, the day's run can already be done though its time is still to come here, so all but hourly runs get a day more.
 */
function followClock(now) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const was = getRaw('automations_zone');
  const save = db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?');
  const rows = db.prepare('SELECT id, schedule, next_run_at FROM automations WHERE next_run_at > ?').all(now.toISOString());
  for (const r of rows) {
    try {
      const schedule = JSON.parse(r.schedule);
      let next = new Date(r.next_run_at);
      if (zone && was && was !== zone) {
        const moved = new Date(...clockIn(was, r.next_run_at));
        // Its time today has already gone by here: a repeating one waits for its next, a one-time one keeps its moment.
        if (moved > now) next = moved;
        else if (repeats(schedule)) {
          next = nextRun(schedule, now);
          logMiss(r.id, 'missed', 'The computer’s time zone changed, and its time had already passed there.', { now });
        }
      }
      if (repeats(schedule)) {
        const from = schedule.every === 'hour' ? now : new Date(now.getTime() + 86_400_000);
        if (next > nextRun(schedule, nextRun(schedule, from))) next = nextRun(schedule, now);
      }
      if (next.toISOString() !== r.next_run_at) save.run(next.toISOString(), r.id);
    } catch (err) {
      console.error(`[acc] automation ${r.id}:`, err.message);
    }
  }
  if (zone && was !== zone) setRaw('automations_zone', zone);
}

/** Runs automations that are due. Called every minute by the scheduler. Nothing runs while they're all paused. */
export function runDueAutomations(now = new Date()) {
  if (isUpdateInstalling()) return;
  followClock(now);
  if (getSettings().automations_paused) return;
  const due = db.prepare('SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?').all(now.toISOString());
  for (const r of due) {
    try {
      const late = now.getTime() - Date.parse(r.next_run_at);
      if (late > LATE_LIMIT_MS) {
        const schedule = JSON.parse(r.schedule);
        const next = nextRun(schedule, now)?.toISOString() ?? null;
        const missed = new Date(r.next_run_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
        db.prepare('UPDATE automations SET next_run_at = ?, last_error = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
          .run(next, `Skipped the run due ${missed} because the app wasn’t running then, or the computer was asleep.`, schedule.every === 'once' ? 1 : 0, r.id);
        logMiss(r.id, 'missed', 'RunFex wasn’t running then, or the computer was asleep.', { due: r.next_run_at, now });
        continue;
      }
      runAutomation(r.id, { scheduled: true, now });
    } catch (err) {
      // One that can't be read doesn't hold up the others.
      console.error(`[acc] automation ${r.id}:`, err.message);
    }
  }
}
