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

// Resolve existing ancestors too: a queued descendant may not exist yet.
function canonical(folder) {
  let current = path.resolve(folder);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...tail); }
    catch (err) {
      if (!['ENOENT', 'ENOTDIR'].includes(err.code)) throw err;
      const parent = path.dirname(current);
      if (parent === current) throw err;
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

const overlaps = (a, b) => {
  const rel = path.relative(a, b);
  const back = path.relative(b, a);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) || (!back.startsWith('..') && !path.isAbsolute(back));
};

/** The task working in this folder (or one inside it, or around it), or null. */
export function folderHolder(folder) {
  if (!folder) return null;
  const f = canonical(folder);
  for (const h of held.values()) if (overlaps(h.folder, f)) return h.taskId;
  return null;
}
export const folderBusy = (folder) => folderHolder(folder) != null;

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
