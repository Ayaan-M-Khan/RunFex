/**
 * RunFex's own git commands, for separate working copies (workspaces.js). A repository can come from anywhere, and git
 * runs programs its settings name, so every command here:
 *
 * - runs git itself by its full path, without a shell, and without anything RunFex keeps in its environment;
 * - has no hooks, file-system monitor, pager, editor, signing program, credential helper or network protocol;
 * - has every content filter (filter.<name>.clean, smudge, process) switched off, wherever it was set. Git has no single
 *   switch for that, so the names are read from the settings first, in the folder and on the branch the command is for,
 *   since a setting can apply to one branch only;
 * - has the hooks that newer versions of Git read from settings (hook.<name>.command) switched off the same way;
 * - never fetches: objects a partial clone doesn't have are an error, not a download.
 *
 * The settings go in through the environment (GIT_CONFIG_COUNT), which git before 2.31 ignores, so an older git isn't used.
 */
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db.js';
import { NO_FOLDER_PROGRAMS, childEnv, findAllOnPath } from './cli.js';

const MAX_OUTPUT = 64 * 1024 * 1024;

export class GitError extends Error {}

/** The git program: a real one, never a script. */
const program = () => findAllOnPath('git').find((p) => !/\.(cmd|bat)$/i.test(p)) ?? null;

let known = { path: null, ok: false };
/** Whether there's a git here that can be kept to these rules: { ok } or { ok: false, why }. */
export function gitReady() {
  const p = program();
  if (!p) return { ok: false, why: 'Git isn’t installed on this computer.' };
  if (known.path !== p) {
    const m = /(\d+)\.(\d+)/.exec(spawnSync(p, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10_000, env: baseEnv() }).stdout ?? '');
    known = { path: p, ok: Boolean(m) && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 31)) };
  }
  return known.ok ? { ok: true } : { ok: false, why: 'This needs Git 2.31 or newer. Update Git to use it.' };
}

function baseEnv() {
  const env = childEnv(NO_FOLDER_PROGRAMS);
  // Another git's settings (GIT_DIR, GIT_EXTERNAL_DIFF, GIT_SSH_COMMAND…) aren't for this one.
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  return env;
}

const noHooks = () => {
  const dir = path.join(DATA_DIR, 'workspaces', '.no-hooks');
  fs.mkdirSync(dir, { recursive: true });
  return dir.replace(/\\/g, '/');
};

function safeEnv({ filters, hooks }, extra) {
  const set = [
    ['core.hooksPath', noHooks()], ['core.fsmonitor', 'false'], ['core.pager', 'cat'], ['core.editor', 'true'], ['core.askPass', ''],
    ['core.sshCommand', 'false'], ['core.gitProxy', ''], ['credential.helper', ''], ['protocol.allow', 'never'], ['diff.external', ''], ['commit.gpgSign', 'false'],
    ['gc.auto', '0'], ['maintenance.auto', 'false'], ['submodule.recurse', 'false'], ['core.safecrlf', 'false'],
    ['core.symlinks', 'false'], // a link would lead out of the copy
    ['core.longpaths', 'true'], ['worktree.useRelativePaths', 'false'], ['core.quotePath', 'false'],
    ...filters.flatMap((f) => [[`filter.${f}.clean`, ''], [`filter.${f}.smudge`, ''], [`filter.${f}.process`, ''], [`filter.${f}.required`, 'false']]),
    ...hooks.flatMap((h) => [[`hook.${h}.enabled`, 'false'], [`hook.${h}.event`, '']]), // an empty event clears the ones before it
  ];
  const env = {
    ...baseEnv(), GIT_CONFIG_COUNT: String(set.length), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LITERAL_PATHSPECS: '1',
    GIT_PAGER: 'cat', GIT_EDITOR: 'true', LC_ALL: 'C', LANGUAGE: '', ...extra,
  };
  set.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

const listPrograms = ['config', '--null', '--name-only', '--get-regexp', '^(filter|hook)\\.'];
const namesOf = (kind, keys) => [...new Set(keys.map((k) => new RegExp(`^${kind}\\.([\\s\\S]+)\\.[^.]+$`, 'i').exec(k)?.[1]).filter(Boolean))];
const programsIn = (out) => {
  const keys = out.split('\0');
  return { filters: namesOf('filter', keys), hooks: namesOf('hook', keys) };
};

/** git's own words, short, for a person to read. */
const said = (stderr) => String(stderr ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(hint|warning):/i.test(l)).slice(0, 2).join(' ').replace(/^(fatal|error):\s*/i, '').slice(0, 300);

function plain(stderr, fallback) {
  const text = said(stderr);
  if (/dubious ownership/i.test(text)) return 'Git doesn’t trust this repository, because it belongs to another user account on this computer.';
  if (/index\.lock|\.lock'?: File exists/i.test(text)) return 'Another Git command is using this repository. Try again when it’s done.';
  if (/could not fetch|promisor|lazy fetch|unable to read (sha1|tree)|missing (blob|object)/i.test(text)) return 'This repository doesn’t have all its files on this computer (a partial clone), and RunFex doesn’t download them.';
  return `Git said: ${text || fallback}`;
}

function once(args, { cwd, env, input, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    const child = execFile(program(), args, { cwd, env, encoding: 'utf8', maxBuffer: MAX_OUTPUT, timeout: timeoutMs, windowsHide: true, signal }, (err, stdout, stderr) => {
      if (err && typeof err.code !== 'number') {
        if (err.name === 'AbortError') return reject(Object.assign(new Error('Stopped.'), { name: 'AbortError' }));
        return reject(new GitError(err.killed ? 'Git took too long and was stopped.' : `Couldn’t run Git: ${err.message.split('\n')[0]}`));
      }
      resolve({ code: err ? err.code : 0, stdout, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

/**
 * Runs one git command and resolves its output. Throws GitError with a readable reason, or resolves null with
 * `allowFail`. `gitDir` and `workTree` name the repository outright, so a .git file in the copy can't point elsewhere.
 */
export async function git(cwd, args, { input, timeoutMs = 120_000, signal, allowFail = false, gitDir = null, workTree = null, env = {} } = {}) {
  const ready = gitReady();
  if (!ready.ok) throw new GitError(ready.why);
  const where = { ...env, ...(gitDir ? { GIT_DIR: gitDir } : {}), ...(workTree ? { GIT_WORK_TREE: workTree } : {}) };
  const f = await once(listPrograms, { cwd, env: safeEnv({ filters: [], hooks: [] }, where), timeoutMs: 20_000, signal });
  if (f.code > 1) {
    if (allowFail) return null;
    throw new GitError(plain(f.stderr, 'its settings couldn’t be read'));
  }
  const r = await once(args, { cwd, env: safeEnv(programsIn(f.stdout), where), input, timeoutMs, signal });
  if (r.code === 0) return r.stdout;
  if (allowFail) return null;
  throw new GitError(plain(r.stderr, `it stopped with code ${r.code}`));
}
