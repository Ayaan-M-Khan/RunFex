/**
 * Opening a project in a code editor. Only the editors listed here, found where they install themselves, and only with
 * the project's folder as the one argument: there is no way to give RunFex a program or options of your own to run.
 * On Windows the editor's own .exe is used, never its .cmd launcher, which would need a shell.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IS_WIN, NO_FOLDER_PROGRAMS, childEnv, findOnPath } from './local/cli.js';
import { HttpError } from './util.js';

const mac = (app, bin) => `/Applications/${app}.app/Contents/${bin}`;
export const EDITORS = {
  vscode: { label: 'Visual Studio Code', bin: 'code', win: ['%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe', '%ProgramFiles%\\Microsoft VS Code\\Code.exe'], mac: mac('Visual Studio Code', 'Resources/app/bin/code') },
  cursor: { label: 'Cursor', bin: 'cursor', win: ['%LOCALAPPDATA%\\Programs\\cursor\\Cursor.exe', '%ProgramFiles%\\cursor\\Cursor.exe'], mac: mac('Cursor', 'Resources/app/bin/cursor') },
  windsurf: { label: 'Windsurf', bin: 'windsurf', win: ['%LOCALAPPDATA%\\Programs\\Windsurf\\Windsurf.exe', '%ProgramFiles%\\Windsurf\\Windsurf.exe'], mac: mac('Windsurf', 'Resources/app/bin/windsurf') },
  zed: { label: 'Zed', bin: 'zed', win: ['%LOCALAPPDATA%\\Programs\\Zed\\Zed.exe'], mac: mac('Zed', 'MacOS/cli') },
  sublime: { label: 'Sublime Text', bin: 'subl', win: ['%ProgramFiles%\\Sublime Text\\sublime_text.exe', '%ProgramFiles%\\Sublime Text 3\\sublime_text.exe'], mac: mac('Sublime Text', 'SharedSupport/bin/subl') },
};

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
/** A Windows location with its variables filled in, or null when one isn't set. */
const filled = (p) => {
  const out = p.replace(/%([^%]+)%/g, (m, v) => process.env[v] ?? m);
  return out.includes('%') || !path.win32.isAbsolute(out) ? null : out;
};

function find(id) {
  const e = EDITORS[id];
  if (IS_WIN) return e.win.map(filled).find((p) => p && isFile(p)) ?? null;
  return findOnPath(e.bin) ?? (process.platform === 'darwin' && isFile(e.mac) ? e.mac : null);
}
let findImpl = find;
/** Tests say which editors are installed. */
export const setEditorFinderForTests = (fn) => (findImpl = fn ?? find);

export const listEditors = () => Object.entries(EDITORS).map(([id, e]) => ({ id, label: e.label, installed: Boolean(findImpl(id)) }));

/** Opens a folder in an editor. Resolves once the editor's program has started. `folder` has been through cleanFolder. */
export function openInEditor(id, folder) {
  if (!Object.hasOwn(EDITORS, id)) throw new HttpError(400, 'Choose an editor for this project first.');
  const { label } = EDITORS[id];
  const program = findImpl(id);
  if (!program) throw new HttpError(400, `${label} isn’t installed on this computer, or RunFex couldn’t find it.`);
  return new Promise((resolve, reject) => {
    const failed = (err) => reject(new HttpError(500, `Couldn’t open ${label}: ${err.message}`));
    try {
      const child = spawn(program, [folder], { cwd: os.homedir(), env: childEnv(NO_FOLDER_PROGRAMS), detached: true, stdio: 'ignore' });
      child.once('error', failed);
      child.once('spawn', () => {
        child.unref();
        resolve({ ok: true, editor: label });
      });
    } catch (err) {
      failed(err);
    }
  });
}
