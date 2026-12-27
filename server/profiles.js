/**
 * Project profiles: what you usually want in one folder, over your general settings. Everything in one is optional:
 * the AI and model it prefers, how a task may change its files, who does what in an AI team, an editor to open it in,
 * and folders change tracking leaves alone. A folder follows its own profile, or that of the nearest folder around it
 * (like standing instructions). A choice made for one request always comes before the profile.
 *
 * It never widens anything. The AIs a project allows (sending.js) still decide who may work there, and a preferred AI
 * that isn't ready, allowed or fit for the work is passed over, with the reason. Nothing here is read from the
 * project's own files, and nothing here is a program to run: the editor is one of a fixed list (editors.js). The
 * project's check command and its standing instructions have their own places (checks.js, standing.js).
 */
import { MODEL_NAME, getRaw, setRaw } from './db.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { checkFor, parseCommand, saveCheck } from './checks.js';
import { EDITORS } from './editors.js';
import { IS_WIN } from './local/cli.js';
import { folderKey, nearestProject, realFolder } from './folders.js';
import { ROLES } from './team-roles.js';
import { cleanFolder } from './clean-folder.js';
import { HttpError, isNetworkPath } from './util.js';
import { ISOLATION, cleanIsolation, quickBranchCheck } from './workspaces.js';

const KEY = 'project_profiles'; // [{ folder, engine, model, way, roles, skip, editor }]
const MAX_PROJECTS = 200;
const MAX_SKIP = 20;
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const works = (id) => LOCAL_ADAPTERS.some((a) => a.id === id); // the Claude API can't work in a folder

/** A folder to leave out, written from the project's folder with "/" ("data/cache"). */
function cleanSkip(list) {
  if (list == null || list === '') return [];
  const lines = typeof list === 'string' ? list.split(/\r?\n/) : list;
  if (!Array.isArray(lines) || lines.some((x) => typeof x !== 'string')) throw new HttpError(400, 'Write the folders to leave out, one on each line.');
  const out = [];
  for (const line of lines) {
    const raw = line.trim().replace(/\\/g, '/');
    if (!raw) continue;
    const parts = raw.split('/').filter((p) => p && p !== '.');
    if (raw.startsWith('/') || /^[a-z]:/i.test(raw) || parts.includes('..') || !parts.length || raw.length > 200 || /[\u0000-\u001f*?"<>|]/.test(raw)) {
      throw new HttpError(400, `“${raw.slice(0, 60)}” isn’t a folder inside this project. Write it from the project’s folder, like data/cache.`);
    }
    const rel = parts.join('/');
    if (!out.some((x) => x.toLowerCase() === rel.toLowerCase())) out.push(rel);
  }
  if (out.length > MAX_SKIP) throw new HttpError(400, `Up to ${MAX_SKIP} folders can be left out.`);
  return out;
}

/** One profile, checked. Null when nothing in it is set. */
function clean(p) {
  if (!isObj(p)) throw new HttpError(400, 'Nothing to save.');
  const out = {};
  if (p.engine != null && p.engine !== '') {
    if (!works(p.engine)) throw new HttpError(400, 'Choose one of the AI apps on this computer. Only those can work in a folder.');
    out.engine = p.engine;
  }
  const model = typeof p.model === 'string' ? p.model.trim() : p.model ?? '';
  if (model !== '') {
    if (!out.engine) throw new HttpError(400, 'Choose the AI this model is for.');
    if (typeof model !== 'string' || !MODEL_NAME.test(model)) throw new HttpError(400, 'A model name has only letters, numbers, dots, dashes, slashes and colons.');
    out.model = model;
  }
  if (p.way != null && p.way !== '') out.way = p.way === 'direct' ? 'direct' : cleanIsolation(p.way);
  if (p.roles != null) {
    if (!isObj(p.roles)) throw new HttpError(400, 'Choose one of the listed AIs for each role.');
    const roles = {};
    for (const [role, id] of Object.entries(p.roles)) {
      if (id == null || id === '') continue;
      if (!Object.hasOwn(ROLES, role) || !(id === 'auto' || works(id))) throw new HttpError(400, 'Choose one of the listed AIs for each role.');
      roles[role] = id;
    }
    if (Object.keys(roles).length) out.roles = roles;
  }
  const skip = cleanSkip(p.skip);
  if (skip.length) out.skip = skip;
  if (p.editor != null && p.editor !== '') {
    if (!Object.hasOwn(EDITORS, p.editor)) throw new HttpError(400, 'Choose one of the listed editors.');
    out.editor = p.editor;
  }
  return Object.keys(out).length ? out : null;
}

/** What's saved. One that no longer passes the checks (an AI this version doesn't have, say) counts for nothing. */
function read() {
  const raw = getRaw(KEY);
  const out = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    try {
      const c = typeof p?.folder === 'string' && p.folder ? clean(p) : null;
      if (c) out.push({ folder: p.folder, ...c });
    } catch {
      /* left out */
    }
  }
  return out;
}
export const profiles = read;

/** The profile that counts in a folder, or null. */
export const profileFor = (folder) => (folder ? nearestProject(realFolder(folder), read()) : null);

const own = (hit, folder) => folderKey(hit.folder, IS_WIN) === folderKey(realFolder(folder), IS_WIN);

/** For the pages and forms: the profile that counts, whether it's this folder's own, and the check command here. */
export function profileView(folder) {
  const hit = profileFor(folder);
  return { profile: hit ? { ...hit, own: own(hit, folder) } : null, check: checkFor(folder) };
}

/** Saves a folder's profile and, when it's given, its check command. `profile` null removes the profile. */
export function saveProfile({ folder, profile, check }) {
  if (typeof folder !== 'string' || !folder.trim()) throw new HttpError(400, 'Choose the project’s folder.');
  if (profile === undefined) throw new HttpError(400, 'Nothing to save.');
  const next = profile === null ? null : clean(profile);
  const command = check === undefined ? undefined : parseCommand(check);
  // Removing works for a folder that's gone; setting takes only a folder a task could work in.
  const dir = next || command ? cleanFolder(folder) : realFolder(folder);
  if (next?.way === 'branch') quickBranchCheck(dir);
  const key = folderKey(dir, IS_WIN);
  const rest = read().filter((p) => folderKey(p.folder, IS_WIN) !== key);
  if (next && rest.length >= MAX_PROJECTS) throw new HttpError(400, `Up to ${MAX_PROJECTS} projects can have their own settings. Remove some you no longer need first.`);
  setRaw(KEY, next ? [...rest, { folder: dir, ...next }] : rest);
  if (command !== undefined) saveCheck(dir, command ? check.trim() : null);
  return profileView(dir);
}

// ── What a request gets when it doesn't say ──

/** How it may change the folder: null (directly) or one of ISOLATION. An AI team can't be read only, so it's reviewed. */
export function usualWay(folder, { team = false } = {}) {
  const way = profileFor(folder)?.way;
  return !way || way === 'direct' ? null : way === 'read' && team ? 'review' : way;
}

/** The model an AI uses in a folder, when the project prefers that AI with one of its models. */
export function projectModel(engineId, folder) {
  const p = profileFor(folder);
  return p?.engine === engineId ? p.model ?? null : null;
}

/**
 * The folders change tracking leaves alone when a task works in `folder`, relative to it. Work inside one of them is
 * tracked as usual: you sent it there.
 */
export function skippedIn(folder) {
  const p = profileFor(folder);
  if (!p?.skip) return [];
  const key = (f) => folderKey(f, IS_WIN).replace(/\\/g, '/').replace(/\/$/, '');
  const from = key(p.folder);
  const at = key(realFolder(folder));
  const sub = at.slice(from.length).replace(/^\//, '');
  return p.skip.map((s) => (IS_WIN ? s.toLowerCase() : s))
    .filter((s) => !sub || s.startsWith(`${sub}/`)).map((s) => (sub ? s.slice(sub.length + 1) : s));
}

// ── Backups ──
export const backupProfiles = () => read();

const STRICT = { direct: 0, review: 1, branch: 1, read: 2 };
/**
 * A backup's profiles replace yours, each checked as when you save one. Where you now review changes, or only allow
 * reading, a file can't loosen that. A backup from before they existed leaves yours as they are. Returns how many came back.
 */
export function restoreProfiles(list) {
  if (!Array.isArray(list)) return 0;
  const was = read();
  const out = new Map();
  for (const p of list.slice(0, MAX_PROJECTS)) {
    try {
      if (!isObj(p) || typeof p.folder !== 'string' || !p.folder.trim() || isNetworkPath(p.folder)) continue;
      const c = clean(p);
      if (!c) continue;
      const dir = cleanFolder(p.folder);
      const now = nearestProject(dir, was)?.way;
      if ((STRICT[now] ?? 0) > (STRICT[c.way] ?? 0)) c.way = now;
      out.set(folderKey(dir, IS_WIN), { folder: dir, ...c });
    } catch {
      /* left out: it breaks a rule, or its folder isn't on this computer */
    }
  }
  const back = out.size;
  // A folder the file doesn't name keeps the stricter way you chose for it.
  for (const p of was) {
    const key = folderKey(p.folder, IS_WIN);
    if (!out.has(key) && STRICT[p.way]) out.set(key, { folder: p.folder, way: p.way });
  }
  setRaw(KEY, [...out.values()]);
  return back;
}

/** How a profile's way reads in a sentence. */
export const wayLabel = (way) => ISOLATION[way] ?? 'Apply directly';
