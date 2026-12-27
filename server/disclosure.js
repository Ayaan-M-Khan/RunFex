/**
 * The settings behind what may leave this computer (sending.js has the rules and where they're enforced): saving them,
 * what the pages show, what an AI may read of your other projects, skipped automations, and backups.
 */
import { db, addEvent, getRaw, notify, setRaw, taskOfAlert } from './db.js';
import { IS_WIN } from './local/cli.js';
import { folderKey, realFolder } from './folders.js';
import { POINT_LIMITS } from './recovery.js';
import { cleanFolder } from './team.js';
import { COMPANIES, ENGINE_IDS, allows, cleanList, cutNow, localOnly, projectFor, read, write } from './sending.js';
import { HttpError, isNetworkPath, nowIso } from './util.js';

const MAX_PROJECTS = 200;
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function turnOn() {
  write({ local_only: true });
  cutNow();
}

// ── What an AI may read about your other work ──
/**
 * The dashboard as this AI may see it: without the tasks of projects that don't allow it, so a project's work doesn't
 * reach an AI through the chat, the summary or another task. `hidden`: the ids left out.
 */
export function visibleTo(engineId, state) {
  const projects = engineId ? read().projects : [];
  if (!projects.length) return { ...state, hidden: new Set() };
  const may = new Map();
  const ok = (t) => {
    if (!t.folder) return true;
    if (!may.has(t.folder)) may.set(t.folder, projectFor(t.folder, projects)?.engines.includes(engineId) !== false);
    return may.get(t.folder);
  };
  const hidden = new Set(state.tasks.filter((t) => !ok(t)).map((t) => t.id));
  return {
    ...state,
    hidden,
    tasks: state.tasks.filter((t) => !hidden.has(t.id)),
    upcoming: state.upcoming.filter((t) => !hidden.has(t.id)),
    tools: state.tools.map((t) => (t.current_activity && state.tasks.some((x) => hidden.has(x.id) && x.integration_id === t.id && x.name === t.current_activity) ? { ...t, current_activity: null } : t)),
  };
}

/** The folders of tasks this AI may not read, for looking further back than the dashboard (history.js). */
export function hiddenFolders(engineId) {
  const projects = engineId ? read().projects : [];
  if (!projects.length) return [];
  return db.prepare("SELECT DISTINCT CASE WHEN json_valid(detail) THEN json_extract(detail, '$.folder') END AS folder FROM tasks WHERE detail IS NOT NULL").all()
    .map((r) => r.folder).filter((f) => typeof f === 'string' && f && projectFor(f, projects)?.engines.includes(engineId) === false);
}

/** Whether an AI may know about a task: not when the task is in a project that doesn't allow that AI. */
export function mayKnow(engineId, taskId) {
  const projects = engineId ? read().projects : [];
  const folder = projects.length ? db.prepare("SELECT CASE WHEN json_valid(detail) THEN json_extract(detail, '$.folder') END AS folder FROM tasks WHERE id = ?").get(Number(taskId))?.folder : null;
  return !(typeof folder === 'string' && projectFor(folder, projects)?.engines.includes(engineId) === false);
}

// Alerts about an automation carry its id: see automations.js and skippedAutomation below.
const ABOUT_AUTOMATION = /^(?:auto(?:-off|-local)?|budget-held):(\d+):/;
const ABOUT_LIMIT = /^budget:(\d+):/; // budgets.js: its title names the project or automation it covers
/**
 * Whether an AI may read an alert: not when it's about a task or an automation in a project that doesn't allow that AI,
 * nor when what it's about is gone, since its title still names it and nothing says which project it was in.
 */
export function mayRead(engineId, alertKey) {
  const projects = engineId ? read().projects : [];
  if (!projects.length) return true;
  const task = taskOfAlert(alertKey);
  if (task) return Boolean(db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(task)) && mayKnow(engineId, task);
  const limit = ABOUT_LIMIT.exec(alertKey ?? '')?.[1];
  if (limit) {
    const b = db.prepare('SELECT b.scope, COALESCE(b.folder, a.folder) AS folder FROM budgets b LEFT JOIN automations a ON a.id = b.automation_id WHERE b.id = ?').get(Number(limit));
    return Boolean(b) && (!b.folder || projectFor(b.folder, projects)?.engines.includes(engineId) !== false);
  }
  const automation = ABOUT_AUTOMATION.exec(alertKey ?? '')?.[1];
  if (!automation) return true;
  const a = db.prepare('SELECT folder FROM automations WHERE id = ?').get(Number(automation));
  return Boolean(a) && projectFor(a.folder, projects)?.engines.includes(engineId) !== false;
}

// ── Settings ──
/** For the pages: the settings, and the names of the companies behind each AI. */
export function disclosureView() {
  const s = read();
  return { allowed: s.allowed ?? ENGINE_IDS, projects: s.projects, local_only: s.local_only, confirm_many: s.confirm_many, same_company: s.same_company, seen: Boolean(s.seen_at), new_install: s.new_install, companies: COMPANIES };
}
/** The demo shows the notes with made-up data, so it never asks anything. */
export const demoDisclosure = () => ({ allowed: ENGINE_IDS, projects: [], local_only: false, confirm_many: false, same_company: false, seen: true, new_install: false, companies: COMPANIES });

const badList = (v) => !Array.isArray(v) || v.length > 50 || v.some((id) => !ENGINE_IDS.includes(id));

export function saveDisclosure(body) {
  if (!isObj(body)) throw new HttpError(400, 'Nothing to save.');
  const patch = {};
  for (const k of ['confirm_many', 'same_company', 'local_only']) {
    if (!(k in body)) continue;
    if (typeof body[k] !== 'boolean') throw new HttpError(400, 'Say whether it’s on: true or false.');
    if (k !== 'local_only') patch[k] = body[k];
  }
  if ('allowed' in body) {
    if (badList(body.allowed)) throw new HttpError(400, 'Choose from the listed AIs.');
    if (!body.allowed.length) throw new HttpError(400, 'Allow at least one AI. To stop sending to all of them, turn on local-only mode.');
    patch.allowed = cleanList(body.allowed);
  }
  if (body.seen === true) Object.assign(patch, { seen_at: read().seen_at ?? nowIso(), new_install: false });
  if (Object.keys(patch).length) write(patch);
  if ('local_only' in body && body.local_only !== localOnly()) {
    if (body.local_only) turnOn();
    else write({ local_only: false });
    addEvent(null, 'connection', body.local_only ? 'Local-only mode turned on' : 'Local-only mode turned off');
  }
  return disclosureView();
}

/** A project's own list. null (said outright) removes it, so the folder follows the general list (or a folder around it) again. */
export function saveProjectEngines(folder, engines) {
  if (typeof folder !== 'string' || !folder.trim()) throw new HttpError(400, 'Choose the project’s folder.');
  if (engines !== null && badList(engines)) throw new HttpError(400, 'Choose from the listed AIs.');
  // Removing works for a folder that's gone; setting takes only a folder a task could work in.
  const dir = engines ? cleanFolder(folder) : realFolder(folder);
  const key = folderKey(dir, IS_WIN);
  const projects = read().projects.filter((p) => folderKey(p.folder, IS_WIN) !== key);
  if (engines) {
    if (projects.length >= MAX_PROJECTS) throw new HttpError(400, `Up to ${MAX_PROJECTS} projects can have their own list. Remove some you no longer need first.`);
    projects.push({ folder: dir, engines: ENGINE_IDS.filter((id) => engines.includes(id)) });
  }
  write({ projects });
  return disclosureView();
}

/** For a project's card: the list that counts there, and whether it's the folder's own. */
export function projectEngines(folder) {
  const hit = projectFor(folder, read().projects);
  return hit ? { ...hit, own: folderKey(hit.folder, IS_WIN) === folderKey(realFolder(folder), IS_WIN) } : null;
}

// ── The notice about what's sent ──
/** Called when the account is made: a new install, so the notice comes with your first request. */
export const noteNewInstall = () => write({ new_install: true, seen_at: null });
/**
 * Whether something nobody asked for (the daily summary) may go to an AI: only once you've said OK to the notice, on a
 * new install and on one from before the notice alike. Automations don't wait for it: you set those up yourself.
 */
export const mayAct = () => {
  const s = read();
  return !s.local_only && Boolean(s.seen_at);
};

// ── Automations ──
/**
 * A scheduled automation came due in local-only mode: it's skipped, not failed. Its card says so, and there's one alert
 * per automation for each time you turn the mode on. A one-time automation is switched off, since its time has passed.
 */
export function skippedAutomation(r, next, once, now = new Date()) {
  const due = new Date(r.next_run_at ?? now).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const note = once ? `It didn’t run ${due} because local-only mode was on. Give it a new time to run it.` : `Skipped the run due ${due} because local-only mode was on.`;
  const first = !/local-only mode was on/.test(r.last_error ?? '');
  db.prepare('UPDATE automations SET next_run_at = ?, last_error = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?').run(next, note, once ? 1 : 0, r.id);
  if (first) notify({ kind: 'my_task_done', severity: 'warn', title: `Automation skipped: ${r.name}`, body: `${note}${once ? '' : ' It keeps its schedule, and runs again once you turn the mode off.'}`, dedupe: `auto-local:${r.id}:${now.toISOString().slice(0, 16)}` });
}

// ── Backups ──
export function backupDisclosure() {
  const { allowed, projects, local_only, confirm_many, same_company } = read();
  return { allowed, projects, local_only, confirm_many, same_company };
}

/**
 * A backup file can come from anyone, so it can only make this computer stricter: an AI stays allowed only if both
 * allow it, a switch that's on in either stays on, and a project's list from the file holds only AIs you allow in that
 * folder now. Your own lists stay. A backup from before these settings changes nothing.
 */
export function restoreDisclosure(b) {
  if (!isObj(b)) return;
  const was = read();
  const patch = {};
  for (const k of ['confirm_many', 'same_company']) if (b[k] === true) patch[k] = true;
  if (Array.isArray(b.allowed)) {
    const both = ENGINE_IDS.filter((id) => b.allowed.includes(id) && allows(was.allowed, id));
    if (both.length) patch.allowed = cleanList(both); // no AI in common: yours stays
  }
  const projects = [...was.projects];
  for (const p of Array.isArray(b.projects) ? b.projects.slice(0, MAX_PROJECTS) : []) {
    try {
      if (!isObj(p) || !Array.isArray(p.engines) || typeof p.folder !== 'string' || !p.folder.trim() || isNetworkPath(p.folder)) continue;
      const dir = cleanFolder(p.folder);
      const key = folderKey(dir, IS_WIN);
      const now = projectFor(dir, was.projects); // what counts there today, also from a folder around it
      const engines = ENGINE_IDS.filter((id) => p.engines.includes(id) && (!now || now.engines.includes(id)));
      const at = projects.findIndex((x) => folderKey(x.folder, IS_WIN) === key);
      if (at >= 0) projects[at] = { folder: dir, engines };
      else if (projects.length < MAX_PROJECTS) projects.push({ folder: dir, engines });
    } catch {
      /* a folder that isn't on this computer, or that a task couldn't work in, is left out */
    }
  }
  write({ ...patch, projects });
  if (b.local_only === true && !was.local_only) turnOn();
}

/** After going back to a recovery point (recovery.js): its own limits are added to the ones you have now, once. */
export function finishGoingBack() {
  const limits = getRaw(POINT_LIMITS);
  if (limits === undefined) return;
  restoreDisclosure(limits);
  setRaw(POINT_LIMITS, undefined);
}
