/**
 * What an automation would do, before you save it: the same checks as saving and starting it, when it would next run,
 * who would do it and what they may change. It saves nothing, starts nothing and asks no AI.
 */
import { MODES, PASSED, checkCanAsk, checkChain, clean, cleanSchedule, describeSchedule, nextRun } from './automations.js';
import { fillBuiltIns, findBlanks } from './blanks.js';
import { db, getSettings } from './db.js';
import { chooseEngine, listEngines } from './engine-list.js';
import { classify } from './router.js';
import { usualWay } from './profiles.js';
import { standingFor } from './standing.js';
import { whyNone } from './sending.js';
import { cleanFolder, teamLineup } from './team.js';
import { nobody } from './provider-rules.js';
import { GIT_WORK, isolationProblem } from './workspaces.js';
import { BudgetError, checkBudgets } from './budgets.js';
import { isUpdateInstalling } from './update-state.js';

const RUNS = 5;
const ALLOWED = { name: 'x', prompt: 'x', mode: 'task', schedule: { every: 'manual' }, folder: null };

/** Who would take it if it ran now, as startClaudeTask and startTeamTask choose. Throws the reason nobody can. */
function whoWouldRun(mode, text, folder, isolation, { uses, billed }) {
  const terms = { uses: mode === 'task' ? uses : [...uses, 'team'], billed };
  // Your own settings come before "connect an AI", as when it starts.
  const held = () => {
    const why = whyNone(listEngines({ folder }).filter((e) => (e.ready || e.held) && (!folder || e.kind === 'cli')).map((e) => e.id), folder);
    if (why) throw new Error(why);
    const rules = nobody(listEngines({ folder, ...terms }).filter((e) => !folder || e.kind === 'cli'));
    if (rules) throw rules;
  };
  const one = (e, part = null) => ({ id: e.id, label: e.label, part, paid: Boolean(e.per_use) });
  if (mode === 'compare') {
    const ready = listEngines(terms).filter((e) => e.ready).slice(0, 6);
    if (!ready.length) held();
    if (!ready.length) throw new Error('Connect at least one AI first: an app signed in with your account, or a Claude API key.');
    return { engines: ready.map((e) => one(e)), why: null, access: 'none' };
  }
  if (mode === 'team') {
    const l = teamLineup({ folder: Boolean(folder), dir: folder, text, isolation, ...terms });
    if (!l) held();
    if (!l) throw new Error(folder ? 'Working in a folder needs an AI app on this computer, connected and signed in.' : 'Connect at least one AI first: an app signed in with your account, or a Claude API key.');
    return { engines: ['planner', 'builder', 'tester', 'writer', 'reviewer', 'debugger'].filter((k) => l[k]).map((k) => one(l[k], k)), why: null, access: folder ? 'edit' : 'none' };
  }
  const git = Boolean(folder) && isolation !== 'read' && classify(text).category === 'git';
  if (git && isolation) throw new Error(GIT_WORK);
  const e = chooseEngine(undefined, { text, needsTools: true, needsFiles: Boolean(folder), needsGit: git, folder, isolation, ...terms });
  const unsafe = folder ? isolationProblem(e, isolation) : null;
  if (unsafe) throw new Error(`${unsafe} Choose another AI in Settings, or “Apply directly”.`);
  if (folder && e.kind !== 'cli') throw new Error('Working in a folder needs an AI app on this computer, not the Claude API.');
  if (git && !e.git) throw new Error(`${e.label} can’t be limited to git commands. Use Automatic, GitHub Copilot or Claude Code for git work.`);
  return { engines: [one(e)], why: e.route?.why ?? 'Your choice under Settings.', access: !folder ? 'none' : isolation === 'read' ? 'read' : git ? 'git' : 'edit' };
}

export function previewAutomation(input, now = new Date()) {
  const problems = []; // { field, message }: what stops it being saved or started
  const warnings = [];
  /** Runs one check; a refusal is listed instead of thrown, so you see everything that's wrong at once. */
  const check = (field, fn, otherwise = null) => {
    try {
      return fn();
    } catch (err) {
      problems.push({ field, message: err.message });
      return otherwise;
    }
  };
  const settings = getSettings();
  const cur = Number.isInteger(input.id) ? db.prepare('SELECT * FROM automations WHERE id = ?').get(input.id) : null;
  check('name', () => clean({ ...ALLOWED, name: input.name }));
  const prompt = check('prompt', () => clean({ ...ALLOWED, prompt: input.prompt }).prompt);
  const mode = check('mode', () => clean({ ...ALLOWED, mode: input.mode }).mode);
  const schedule = check('schedule', () => cleanSchedule(input.schedule));
  const folder = mode === 'compare' ? null : check('folder', () => cleanFolder(input.folder));
  const isolation = folder ? check('isolation', () => clean({ ...ALLOWED, mode: mode ?? 'task', folder, isolation: input.isolation === undefined && !cur ? usualWay(folder, { team: mode === 'team' }) : input.isolation }).isolation) : null;
  if (prompt) {
    check('prompt', () => checkCanAsk(prompt, schedule ?? { every: 'manual' }, cur?.id ?? null));
    if (!findBlanks(prompt).length) check('prompt', () => fillBuiltIns(prompt, now));
  }

  // One you're editing keeps its next run, with any run you skipped, while its times are the same.
  const same = schedule && cur?.enabled && JSON.stringify(schedule) === cur.schedule && Date.parse(cur.next_run_at) > now.getTime();
  const runs = [];
  for (let at = schedule ? (same ? new Date(cur.next_run_at) : nextRun(schedule, now)) : null; at && runs.length < RUNS; at = nextRun(schedule, at)) runs.push(at.toISOString());
  const used = cur && schedule?.every === 'once' && !cur.enabled && JSON.stringify(schedule) === cur.schedule; // renaming one that ran is fine
  if (schedule?.every === 'once' && !runs.length && !used) problems.push({ field: 'schedule', message: PASSED });

  check('then_id', () => checkChain(cur?.id ?? null, input.then_id));
  const chain = [];
  for (let at = Number.isInteger(input.then_id) ? input.then_id : null; at && chain.length < 5;) {
    const n = db.prepare('SELECT name, then_id, enabled FROM automations WHERE id = ?').get(at);
    if (!n) break;
    chain.push({ name: n.name, on: Boolean(n.enabled) });
    at = n.then_id;
  }

  // It runs by itself on a schedule, or after another automation: then its AI's sign-in has to cover that.
  const alone = (schedule && schedule.every !== 'manual') || Boolean(cur && db.prepare('SELECT 1 FROM automations WHERE then_id = ?').get(cur.id));
  const who = prompt && mode ? check('ai', () => whoWouldRun(mode, prompt, folder, isolation, alone ? { uses: ['scheduled'], billed: input.may_bill === true } : { uses: [], billed: null })) : null;
  if (db.prepare("SELECT enabled FROM integrations WHERE adapter = 'claude-assistant'").get()?.enabled === 0) problems.push({ field: 'ai', message: 'The built-in assistant tool is turned off on the AI Tools page.' });
  const paid = [...new Set((who?.engines ?? []).filter((e) => e.paid).map((e) => e.label))];
  if (paid.length) warnings.push(`${paid.join(' and ')} ${paid.length === 1 ? 'is' : 'are'} billed per use, so each run costs money in your account with that provider.`);
  const scheduled = schedule && schedule.every !== 'manual';
  if (scheduled && settings.automations_paused) warnings.push('Automations are paused, so none of these runs happens until you resume them.');
  if (cur && !cur.enabled && scheduled && !used) warnings.push('This automation is off. Turn it on for these runs to happen.');
  if (chain.length && ['review', 'branch'].includes(isolation)) warnings.push(`“${chain[0].name}” starts as soon as a run completes, before you’ve reviewed its changes, so it won’t see them.`);
  if (chain.length && !chain[0].on) warnings.push(`“${chain[0].name}” is off, so it won’t run after this one.`);
  if (who && scheduled) {
    try {
      checkBudgets({ by: 'schedule', team: mode === 'team', engines: who.engines.map((e) => e.id), folder, automationId: cur?.id ?? null }, now);
    } catch (err) {
      if (!(err instanceof BudgetError)) throw err;
      warnings.push(`${err.over_budget.map((b) => `${b.covers} has reached its limit of ${b.limit}`).join(', and ')}. Scheduled runs wait until it has room.`);
    }
  }
  if (isUpdateInstalling()) warnings.push('RunFex is installing an update. Nothing starts until it’s done.');

  const standing = standingFor(folder);
  return {
    ok: !problems.length, problems, warnings, runs, manual: schedule?.every === 'manual',
    schedule_text: schedule ? describeSchedule(schedule) : null,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
    mode_label: mode ? MODES[mode] : null, engines: who?.engines ?? [], why: who?.why ?? null,
    folder, isolation, access: who?.access ?? null,
    instructions: { general: Boolean(standing?.general), project: Boolean(standing?.project) },
    chain: chain.map((c) => c.name),
    ceiling: settings.monthly_ceiling_usd != null ? { usd: settings.monthly_ceiling_usd, pauses: Boolean(settings.pause_at_ceiling) } : null,
  };
}
