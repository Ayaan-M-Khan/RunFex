import fs from 'node:fs';
import path from 'node:path';

/**
 * Moves the app's folder from its old name to its new one (AI Command Center → Meridian), keeping everything in it:
 * your data, sign-in and window settings. Returns what happened, so the caller can keep using the old folder when
 * the move isn't possible. Never deletes anything except an empty new folder, and never overwrites data.
 */
export function moveAppFolder(legacy, current) {
  if (path.resolve(legacy) === path.resolve(current)) return 'same';
  if (!fs.existsSync(path.join(legacy, 'data'))) return 'nothing-to-move';
  if (fs.existsSync(path.join(current, 'data'))) return 'already-moved';
  try {
    if (fs.existsSync(current)) fs.rmdirSync(current); // only succeeds when it's empty
  } catch {
    /* not empty: move just the data folder below */
  }
  try {
    if (fs.existsSync(current)) {
      fs.renameSync(path.join(legacy, 'data'), path.join(current, 'data'));
      return 'moved-data';
    }
    fs.renameSync(legacy, current);
    return 'moved';
  } catch {
    return 'keep-legacy';
  }
}

/** A folder holds a file somewhere inside it (anything that isn't a folder counts, links included). */
function holdsFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || holdsFiles(path.join(dir, e.name))) return true;
  }
  return false;
}

/** Removes a tree of empty folders. rmdirSync refuses a folder with anything in it, so no file is ever deleted. */
function removeEmptyFolders(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) removeEmptyFolders(path.join(dir, e.name));
  fs.rmdirSync(dir);
}

/**
 * Gives the whole profile (data, sign-in, browser storage and window settings) its new folder name (Meridian → RunFex)
 * in one rename, so it is never split between two folders. Windows may create the new folder, empty, before the app
 * starts; only a folder with no files in it is cleared away first. Anything else in the way, or a rename Windows
 * refuses, leaves the profile exactly where it is ('keep-legacy'). If the new folder already has data, that data is
 * kept and the old folder is left alone. Never deletes a file and never overwrites data.
 */
export function moveProfile(legacy, current) {
  if (path.resolve(legacy) === path.resolve(current)) return 'same';
  if (fs.existsSync(path.join(current, 'data'))) return 'already-moved';
  if (!fs.existsSync(path.join(legacy, 'data'))) return 'nothing-to-move';
  try {
    if (fs.existsSync(current)) {
      if (holdsFiles(current)) return 'keep-legacy';
      removeEmptyFolders(current);
    }
    fs.renameSync(legacy, current);
    return 'moved';
  } catch {
    return 'keep-legacy';
  }
}
