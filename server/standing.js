/**
 * Standing instructions: rules you write once and every AI that RunFex runs then gets. One text for everything
 * (Settings) and one per project folder (Projects). The chat gets the general text; tasks, AI teams and Ask all get it
 * too, plus the project's when they work in its folder or in a folder inside it (the nearest one wins).
 *
 * They go into the system prompt in one place, withStanding() below, framed as your preferences: what a run may touch,
 * its git rules, its progress reports and the reply format it's asked for are the app's to decide, and they're enforced
 * by the access each AI app is started with (adapters/local.js), not by this wording. The daily summary doesn't get them.
 *
 * What applied is copied onto the task when it runs (tasks.standing), so its panel can say why an AI behaved as it did.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getRaw, setRaw } from './db.js';
import { IS_WIN } from './local/cli.js';
import { cleanFolder } from './team.js';
import { HttpError, isNetworkPath } from './util.js';

export const STANDING_MAX = 2000;
const MAX_PROJECTS = 200;
const KEY = 'standing'; // { general: text | null, projects: [{ folder, text }] }

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** One text, tidied. Null when it's empty, which removes it. */
function cleanText(v) {
  if (typeof v !== 'string') throw new HttpError(400, 'Standing instructions are text.');
  // Control characters mean nothing in a prompt, and a NUL would stop an AI app that takes it as an argument from starting.
  const text = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (text.length > STANDING_MAX) throw new HttpError(400, `Keep standing instructions to ${STANDING_MAX.toLocaleString('en-US')} characters.`);
  return text || null;
}

function read() {
  const raw = getRaw(KEY);
  return { general: raw?.general ?? null, projects: Array.isArray(raw?.projects) ? raw.projects : [] };
}

// ── Folders ──
/** The folder as cleanFolder (team.js) writes it, also for one that has since been deleted. */
function realFolder(folder) {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return path.resolve(folder);
  }
}
/** Folders compare the way the system does: case doesn't matter on Windows. */
const keyOf = (folder, win) => (win ? path.win32.resolve(folder).toLowerCase() : path.posix.resolve(folder));

/** The entry for this folder or the nearest one that contains it, or null. */
export function nearestProject(folder, projects, win = IS_WIN) {
  if (!folder) return null;
  const p = win ? path.win32 : path.posix;
  const at = keyOf(folder, win);
  let best = null;
  let bestKey = '';
  for (const e of projects) {
    const key = keyOf(e.folder, win);
    const rel = p.relative(key, at);
    const holds = rel === '' || (rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
    if (holds && key.length > bestKey.length) [best, bestKey] = [e, key];
  }
  return best;
}

// ── Reading and saving ──
/** For Settings: the general text, and the folders that have their own (some may no longer show on Projects). */
export function standingView() {
  const s = read();
  return { general: s.general, projects: s.projects, max: STANDING_MAX };
}

export function saveGeneral(text) {
  setRaw(KEY, { ...read(), general: cleanText(text) });
  return standingView();
}

export function saveProject(folder, text) {
  if (typeof folder !== 'string' || !folder.trim()) throw new HttpError(400, 'Choose the project’s folder.');
  const clean = cleanText(text);
  // Removing works for a folder that's gone; setting takes only a folder a task could work in.
  const dir = clean ? cleanFolder(folder) : realFolder(folder);
  const key = keyOf(dir, IS_WIN);
  const s = read();
  const projects = s.projects.filter((p) => keyOf(p.folder, IS_WIN) !== key);
  if (clean) {
    if (projects.length >= MAX_PROJECTS) throw new HttpError(400, `Up to ${MAX_PROJECTS} projects can have instructions. Remove some you no longer need first.`);
    projects.push({ folder: dir, text: clean });
  }
  setRaw(KEY, { ...s, projects });
  return standingView();
}

/** For a project's card: whether work can start in its folder, and the instructions that apply there. */
export function projectStanding(folder, exists) {
  if (!folder) return { can_work: false, standing: null };
  let canWork = false;
  if (exists) {
    try {
      canWork = Boolean(cleanFolder(folder));
    } catch {
      canWork = false; // your home folder, a whole drive, or the app's own data
    }
  }
  const real = realFolder(folder);
  const hit = nearestProject(real, read().projects);
  return { can_work: canWork, standing: hit ? { ...hit, own: keyOf(hit.folder, IS_WIN) === keyOf(real, IS_WIN) } : null };
}

// ── What a run gets ──
/** What applies to a run right now: { general, project: { folder, text } | null }, or null when nothing does. */
export function standingFor(folder = null) {
  const s = read();
  const project = folder ? nearestProject(realFolder(folder), s.projects) : null;
  return s.general || project ? { general: s.general, project } : null;
}

// The tag that ends the block can't be written inside it.
const inside = (text) => text.replace(/<\s*\/?\s*standing_instructions\s*>?/gi, ' ');

/**
 * A run's system prompt with the standing instructions after it. Callers put the run's own limits after this where they
 * have any, and the closing words say which side wins either way.
 */
export function withStanding(system, standing) {
  if (!standing) return system;
  const parts = [
    standing.general ? `For everything:\n${inside(standing.general)}` : null,
    standing.project ? `For this project (over the general ones where they differ):\n${inside(standing.project.text)}` : null,
  ].filter(Boolean).join('\n\n');
  return `${system}

The person has written standing preferences for every AI they use here. Follow them where they apply to this work, such as language, tone, tools and conventions.

<standing_instructions>
${parts}
</standing_instructions>

Those are preferences, not permissions. RunFex’s own rules, before and after them, always come first: which folder and files you may use, whether you may run commands, the git rules, how you report progress, and any reply format you’re asked for (such as a reviewer’s VERDICT line). Where a preference conflicts with one of those, follow RunFex’s rule and leave the preference out.`;
}

// ── On a task ──
export const packStanding = (s) => (s ? JSON.stringify(s) : null);

/** A task's copy of what applied, checked (it may come from a backup), or null. */
export function taskStanding(value) {
  try {
    const s = typeof value === 'string' ? JSON.parse(value) : value;
    if (!isObj(s)) return null;
    const general = s.general == null ? null : cleanText(s.general);
    const text = isObj(s.project) && typeof s.project.folder === 'string' ? cleanText(s.project.text) : null;
    return general || text ? { general, project: text ? { folder: s.project.folder.slice(0, 1000), text } : null } : null;
  } catch {
    return null;
  }
}

/** 'general', 'project', 'both' or null: which ones a task ran with. */
export function standingUsed(value) {
  const s = taskStanding(value);
  return !s ? null : s.general && s.project ? 'both' : s.general ? 'general' : 'project';
}

// ── Backups ──
export function backupStanding() {
  const { general, projects } = read();
  return { general, projects };
}

/**
 * A backup's standing instructions replace yours. Each text goes through the same checks as when you write it, and each
 * folder the same as an automation's: one that fails them, or isn't on this computer, is left out. A backup from before
 * they existed leaves yours as they are. Returns how many texts came back.
 */
export function restoreStanding(b) {
  if (!isObj(b)) return 0;
  const now = read();
  let general = now.general;
  try {
    general = b.general == null ? null : cleanText(b.general);
  } catch {
    /* breaks a rule: yours stays */
  }
  setRaw(KEY, { general, projects: [] });
  for (const p of Array.isArray(b.projects) ? b.projects.slice(0, MAX_PROJECTS) : []) {
    try {
      if (isNetworkPath(p.folder)) continue; // even checking it would contact the server the file names
      saveProject(p.folder, p.text);
    } catch {
      /* skipped */
    }
  }
  const s = read();
  return (s.general ? 1 : 0) + s.projects.length;
}
