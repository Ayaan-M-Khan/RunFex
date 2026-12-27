/**
 * Which of your folders have work running in them right now (an assistant task or an AI team), so two never change the
 * same folder at once. A folder also counts as busy when work runs in a folder inside it, or in one that contains it.
 * Each queue (runner.js, team.js) starts a task only once its folder is free, and is woken when a folder frees up.
 *
 * Every run gets its own hold, released when that run ends, so a task that starts again (handed to another AI, say)
 * can't have its new run's hold freed by the old run finishing.
 */
import path from 'node:path';
import fs from 'node:fs';

const held = new Map(); // hold -> { folder (resolved), taskId }
const wakers = new Set();
let next = 0;

// Resolve existing ancestors too: a queued descendant may not exist yet. A folder that can't be looked at (an unplugged
// drive, no access) is taken by its name, so one such task can't stop a queue; `strict` throws instead, for Put back.
function canonical(folder, strict = false) {
  let current = path.resolve(folder);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...tail); }
    catch (err) {
      if (strict && !['ENOENT', 'ENOTDIR'].includes(err.code)) throw err;
      const parent = path.dirname(current);
      if (parent === current) {
        if (strict) throw err;
        return path.resolve(folder);
      }
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

// A name can start with two dots ("..notes"), so only a whole ".." part leads out.
const within = (rel) => rel === '' || !(rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel));
const overlaps = (a, b) => within(path.relative(a, b)) || within(path.relative(b, a));

/** The task working in this folder (or one inside it, or around it), or null. */
export function folderHolder(folder, { strict = false } = {}) {
  if (!folder) return null;
  const f = canonical(folder, strict);
  for (const h of held.values()) if (overlaps(h.folder, f)) return h.taskId;
  return null;
}
export const folderBusy = (folder, opts) => folderHolder(folder, opts) != null;

/** Holds a folder for one run of a task. Returns the hold to release, or null without a folder. */
export function claimFolder(folder, taskId) {
  if (!folder) return null;
  const hold = ++next;
  held.set(hold, { folder: canonical(folder), taskId });
  return hold;
}

/** Releases a run's hold when it ends, and lets every queue start what was waiting for that folder. */
export function releaseFolder(hold) {
  if (hold == null || !held.delete(hold)) return;
  for (const wake of wakers) setImmediate(wake);
}

/** A queue's start function, called when a folder frees up. */
export const onFolderFree = (fn) => wakers.add(fn);

// ── Projects: a setting kept per folder (standing.js, sending.js) ──
const IS_WIN = process.platform === 'win32';
/** The folder as cleanFolder (clean-folder.js) writes it, also for one that has since been deleted. */
export function realFolder(folder) {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return path.resolve(folder);
  }
}
/** Folders compare the way the system does: case doesn't matter on Windows. */
export const folderKey = (folder, win) => (win ? path.win32.resolve(folder).toLowerCase() : path.posix.resolve(folder));

/** The entry for this folder or the nearest one that contains it, or null. */
export function nearestProject(folder, projects, win = IS_WIN) {
  if (!folder) return null;
  const p = win ? path.win32 : path.posix;
  const at = folderKey(folder, win);
  let best = null;
  let bestKey = '';
  for (const e of projects) {
    const key = folderKey(e.folder, win);
    const rel = p.relative(key, at);
    const holds = rel === '' || (rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
    if (holds && key.length > bestKey.length) [best, bestKey] = [e, key];
  }
  return best;
}
