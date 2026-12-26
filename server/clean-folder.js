/** Checks a folder someone asked work to run in, and gives its real path. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR } from './db.js';
import { HttpError } from './util.js';

export function cleanFolder(f) {
  if (f == null || f === '') return null;
  if (typeof f !== 'string') throw new HttpError(400, 'The folder must be a path.');
  const raw = f.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(raw)) throw new HttpError(400, 'Use the folder’s full path, for example C:\\Users\\you\\projects\\site.');
  const p = path.resolve(raw);
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    throw new HttpError(400, 'That folder doesn’t exist.');
  }
  if (!st.isDirectory()) throw new HttpError(400, 'That path is a file, not a folder.');
  return checkFolder(fs.realpathSync.native(p));
}

const realPath = (q) => {
  try {
    return fs.realpathSync.native(q);
  } catch {
    return path.resolve(q);
  }
};

function checkFolder(p) {
  if (p === path.parse(p).root || p === realPath(os.homedir())) throw new HttpError(400, 'Choose a project folder, not a whole drive or your home folder.');
  const data = realPath(DATA_DIR);
  if (p.startsWith(data) || data.startsWith(p + path.sep)) throw new HttpError(400, 'Choose a folder outside the app’s own data folder.');
  return p;
}
