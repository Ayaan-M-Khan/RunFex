/**
 * Separate working copies: a task in a folder can work in a copy of it, and your folder isn't touched until you accept
 * its changes (workspace-review.js). This file makes the copies, keeps track of them and removes them.
 *
 * Each copy has a folder of its own under the app's data folder, workspaces/<id>:
 *   <id>/         what the AI works in: a new Git worktree on a branch of its own, or a plain copy
 *   base/         the same files as they were when it started, to compare with
 *   rejected/     what you rejected, until you finish, so a rejection can be undone
 *   start.json    each file's size and time at the start, and what wasn't part of the copy
 *   info.json     enough to show the review again if the database doesn't know it any more
 *
 * In a Git repository the copy starts from the last commit, plus your uncommitted changes unless you leave them out;
 * reading those never writes to your index, stash or files. Elsewhere it's the files of the folder. Either way links,
 * the folders in SKIP_DIRS and files that may hold passwords and aren't in Git stay out, and the copy says so.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SKIP_DIRS, isSecretFile, samePath } from './changes.js';
import { DATA_DIR, db } from './db.js';
import { listEngines } from './engine-list.js';
import { GitError, git, gitReady } from './local/git.js';
import { throwIfStopped } from './outcome.js';
import { HttpError, nowIso } from './util.js';

export const WS_LIMITS = {
  files: 20_000,
  dirs: 10_000,
  bytes: 1024 ** 3, // of the folder worked in
  repoFiles: 100_000, // checked out around it, in a repository
  repoBytes: 2 * 1024 ** 3,
  fileBytes: 200 * 1024 ** 2,
};
const ROOT = path.join(DATA_DIR, 'workspaces');
const stopIf = (signal) => signal && throwIfStopped(signal);
const ID = /^[a-z0-9]{8}$/;

// ── How a task may work in a folder ──

/** Leaving `isolation` out means what tasks always did: they change the folder directly. */
export const ISOLATION = {
  read: 'Read only',
  review: 'Review before applying',
  branch: 'Separate Git branch and folder',
};

export function cleanIsolation(v, { folder = true, team = false } = {}) {
  if (v == null || v === '' || v === 'direct') return null;
  if (typeof v !== 'string' || !Object.hasOwn(ISOLATION, v)) throw new HttpError(400, 'Choose how it may change the folder.');
  if (!folder) return null; // nothing to keep apart
  if (v === 'read' && team) throw new HttpError(400, 'An AI team builds something in the folder, so it can’t be read only. Choose “Review before applying” to see the changes first.');
  return v;
}

/** Why this AI can't be kept to it, or null. */
export function isolationProblem(engine, isolation) {
  if (!isolation) return null;
  if (isolation === 'read') return engine.read_only ? null : `${engine.label} has no read-only mode RunFex can rely on.`;
  return engine.confined ? null : `RunFex can’t be sure ${engine.label} stays inside a separate copy.`;
}
/** The ids of the AIs that can't be kept to it. */
export const notFor = (isolation) => (isolation ? listEngines().filter((e) => isolationProblem(e, isolation)).map((e) => e.id) : []);

export const GIT_WORK = 'This is Git work, such as a commit or a push, and those can’t wait for a review. Choose “Apply directly” for it, or describe only the file changes.';

/** A quick look, before a task is made: whether there's a repository here at all. The rest is checked when it starts. */
export function quickBranchCheck(folder) {
  const ready = gitReady();
  if (!ready.ok) throw new HttpError(400, ready.why);
  for (let d = folder; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return;
    if (path.dirname(d) === d) throw new HttpError(400, 'A separate branch needs a Git repository, and this folder isn’t in one. “Review before applying” works in any folder.');
  }
}

// ── Rows ──

const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};
/** A workspace as the code uses it, or null. `data` holds what was learned while making the copy. */
export function getWorkspace(id) {
  if (typeof id !== 'string' || !ID.test(id)) return null;
  const r = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id);
  return r ? { ...r, data: parse(r.data) ?? {} } : null;
}
export function saveWorkspace(ws, fields = {}) {
  Object.assign(ws, fields);
  ws.updated_at = nowIso();
  db.prepare('UPDATE workspaces SET task_id = ?, kind = ?, state = ?, pending = ?, data = ?, updated_at = ? WHERE id = ?')
    .run(ws.task_id, ws.kind, ws.state, ws.pending, JSON.stringify(ws.data), ws.updated_at, ws.id);
}

export const LIVE = ['new', 'preparing', 'working', 'open'];
/** Something in it is still waiting for you, or for the AI. */
export const isUnresolved = (ws) => Boolean(ws) && (['new', 'preparing', 'working'].includes(ws.state) || (ws.state === 'open' && (ws.pending > 0 || Boolean(ws.data.unreviewed?.length))));

/** Notes that a task will work in a copy of `folder`. The copy itself is made when the task starts. */
export function createWorkspace({ folder, isolation, include = true, name }) {
  const now = nowIso();
  let id;
  do id = [...crypto.randomBytes(8)].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
  while (getWorkspace(id) || fs.existsSync(path.join(ROOT, id)));
  db.prepare("INSERT INTO workspaces(id, folder, mode, state, pending, data, created_at, updated_at) VALUES(?, ?, ?, 'new', 0, ?, ?, ?)")
    .run(id, folder, isolation, JSON.stringify({ name, include: include !== false }), now, now);
  return id;
}

// ── Places ──

/** The copy's own folder. Built only from a checked id, so nothing outside the app's workspaces is ever removed. */
export function placeOf(ws) {
  if (!ID.test(ws.id)) throw new Error('Not a workspace.');
  const dir = path.join(ROOT, ws.id);
  const tree = path.join(dir, ws.id);
  return {
    dir, tree, // the whole copy
    work: ws.data.sub ? path.join(tree, ...ws.data.sub.split('/')) : tree, // the part that stands for your folder
    base: path.join(dir, 'base'), rejected: path.join(dir, 'rejected'), start: path.join(dir, 'start.json'), info: path.join(dir, 'info.json'),
  };
}
/** Where the AI works. */
export const workFolder = (ws) => placeOf(ws).work;
export const inside = (root, rel) => path.join(root, ...rel.split('/'));
export const statOf = (st) => [st.size, st.mtimeMs, st.ctimeMs];

export function readStart(ws) {
  const s = JSON.parse(fs.readFileSync(placeOf(ws).start, 'utf8'));
  return { ...s, files: new Map(s.files), dirs: new Set(s.dirs) };
}
export function writeStart(ws, s) {
  const { start } = placeOf(ws);
  fs.writeFileSync(`${start}.new`, JSON.stringify({ ...s, files: [...s.files], dirs: [...s.dirs] }));
  fs.renameSync(`${start}.new`, start);
}

export async function sha1File(full, signal) {
  const h = crypto.createHash('sha1');
  for await (const chunk of fs.createReadStream(full, { signal })) h.update(chunk);
  return h.digest('hex');
}

/** Lists a folder's files without reading them. Links and SKIP_DIRS are named, not entered; `over` says it's too much. */
export async function walk(root, { files: maxFiles = WS_LIMITS.files, dirs: maxDirs = WS_LIMITS.dirs, signal = null } = {}) {
  const out = { files: new Map(), dirs: new Set(), links: [], skipped: [], unreadable: new Set(), bytes: 0, largest: null, over: null };
  const stack = [''];
  while (stack.length) {
    stopIf(signal);
    const rel = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(rel ? inside(root, rel) : root, { withFileTypes: true });
    } catch {
      out.unreadable.add(rel);
      continue;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === '.git') continue;
      if (e.isSymbolicLink()) out.links.push(r);
      else if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) {
          out.skipped.push(r);
          continue;
        }
        out.dirs.add(r);
        stack.push(r);
        if (out.dirs.size > maxDirs) out.over = 'dirs';
      } else if (e.isFile()) {
        let st;
        try {
          st = await fs.promises.lstat(inside(root, r));
        } catch {
          out.unreadable.add(r);
          continue;
        }
        if (!st.isFile()) continue;
        out.files.set(r, { size: st.size, stat: statOf(st), exec: Boolean(st.mode & 0o100) });
        out.bytes += st.size;
        if (!out.largest || st.size > out.largest.size) out.largest = { path: r, size: st.size };
        if (out.files.size > maxFiles) out.over = 'files';
      }
      if (out.over) return out;
    }
  }
  return out;
}

const gb = (n) => (n >= 1024 ** 3 ? `${Math.round((n / 1024 ** 3) * 10) / 10} GB` : `${Math.round(n / 1024 ** 2)} MB`);
const DIRECT = 'Choose “Apply directly”, or a smaller folder.';
function checkSize(w) {
  if (w.over) throw new HttpError(400, `This folder is too large for a separate copy (more than ${(w.over === 'files' ? WS_LIMITS.files : WS_LIMITS.dirs).toLocaleString('en-US')} ${w.over === 'files' ? 'files' : 'folders'}). ${DIRECT}`);
  if (w.bytes > WS_LIMITS.bytes) throw new HttpError(400, `This folder is too large for a separate copy (${gb(w.bytes)}; the limit is ${gb(WS_LIMITS.bytes)}). ${DIRECT}`);
  if (w.largest?.size > WS_LIMITS.fileBytes) throw new HttpError(400, `${w.largest.path} is too large for a separate copy (${gb(w.largest.size)}; the limit is ${gb(WS_LIMITS.fileBytes)} a file). ${DIRECT}`);
}

// ── Looking at a repository ──

/**
 * What git says about a folder: { git: true, top, sub, head, branch, links } when it can have a branch of its own, else
 * { git: false, repo, why }. `repo` says it is in a repository all the same.
 */
export async function inspectRepo(folder, { signal } = {}) {
  const no = (why, repo = true) => ({ git: false, repo, why });
  const ready = gitReady();
  if (!ready.ok) return no(ready.why, false);
  let top;
  try {
    top = (await git(folder, ['rev-parse', '--show-toplevel'], { signal })).replace(/\r?\n$/, '');
  } catch (err) {
    if (!(err instanceof GitError)) throw err;
    if (/not a git repository/i.test(err.message)) return no('This folder isn’t in a Git repository.', false);
    if (/must be run in a work tree/i.test(err.message)) return no('This is a repository’s own data folder, without files to work on.');
    return no(err.message);
  }
  // Both by their full names: on Windows one of them can come in the short form (RUNNER~1) or through a mapped drive.
  let here = folder;
  try {
    top = fs.realpathSync.native(top);
    here = fs.realpathSync.native(folder);
  } catch {
    top = '';
  }
  const rel = path.relative(top, here);
  if (!top || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return no('This repository’s settings point Git at another folder.');
  const sub = rel.split(path.sep).join('/');
  const head = (await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { signal, allowFail: true }))?.trim();
  if (!head) return no('This repository has no commits yet. Make a first commit to use a separate branch.');
  const branch = (await git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { signal, allowFail: true }))?.trim() || null;
  let list;
  try {
    list = await git(top, ['ls-tree', '-r', '-l', '-z', '--full-tree', head], { signal });
  } catch (err) {
    if (!(err instanceof GitError)) throw err;
    return no(err.message);
  }
  const links = [];
  const all = { files: 0, bytes: 0 };
  const mine = { files: 0, bytes: 0, largest: null };
  for (const line of list.split('\0')) {
    const m = /^(\d+) \w+ [0-9a-f]+ +(\d+|-)\t([\s\S]+)$/.exec(line);
    if (!m) continue;
    const size = Number(m[2]) || 0;
    if (m[1] === '160000') return no('This repository uses submodules, which a separate branch folder can’t include.');
    if (m[1] === '120000') links.push(m[3]);
    all.files++;
    all.bytes += size;
    if (!sub || m[3].startsWith(`${sub}/`)) {
      mine.files++;
      mine.bytes += size;
      if (!mine.largest || size > mine.largest.size) mine.largest = { path: m[3], size };
    }
  }
  if (sub && !mine.files) return no('This folder isn’t in the repository’s last commit.');
  if (all.files > WS_LIMITS.repoFiles || all.bytes > WS_LIMITS.repoBytes) return no(`This repository is too large for a separate branch folder (${all.files.toLocaleString('en-US')} files, ${gb(all.bytes)}).`);
  return { git: true, repo: true, top, sub, head, branch, links, size: mine };
}

/** Your uncommitted changes, for the whole repository. Read without taking git's lock or writing the index. */
async function uncommitted(top, signal) {
  const out = await git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all'], { signal });
  return out.split('\0').filter((l) => l.length > 3).map((l) => ({ code: l.slice(0, 2), path: l.slice(3) }));
}

/**
 * For the forms: what each way of working means in this folder, which are possible, and what you haven't committed.
 * It changes nothing.
 */
export async function describeOptions(folder, { team = false } = {}) {
  const engines = listEngines().filter((e) => e.ready && e.kind === 'cli');
  const able = (iso) => engines.filter((e) => !isolationProblem(e, iso)).map((e) => e.label);
  const repo = await inspectRepo(folder);
  let dirty = null;
  if (repo.git) {
    const list = await uncommitted(repo.top);
    dirty = { files: list.length, sample: list.slice(0, 5).map((x) => x.path) };
  }
  let tooLarge = null;
  try {
    checkSize(repo.git ? { bytes: repo.size.bytes, largest: repo.size.largest, over: repo.size.files > WS_LIMITS.files ? 'files' : null } : await walk(folder));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    tooLarge = err.message;
  }
  const none = (iso) => (engines.length && !able(iso).length ? `None of the AIs that are ready can be kept to this: ${isolationProblem(engines[0], iso)}` : null);
  const mode = (id, problem) => ({ id, problem, engines: able(id) });
  return {
    folder, git: repo.git, repo: repo.repo, branch: repo.branch ?? null, detached: Boolean(repo.git && !repo.branch), dirty,
    note: !repo.git && repo.repo ? repo.why : null, // reviewing still works, with a plain copy
    modes: [
      ...(team ? [] : [mode('read', none('read'))]),
      mode('review', none('review') ?? tooLarge),
      mode('branch', none('branch') ?? (repo.git ? tooLarge : repo.why)),
    ],
  };
}

// ── Making the copy ──

const slug = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'task';

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
  // A read-only file is still the AI's to change in the copy.
  const st = fs.statSync(to);
  if (!(st.mode & 0o200)) fs.chmodSync(to, st.mode | 0o200);
}
/** Whether nothing on the way to a file is a link. */
function plainWay(root, rel) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    const st = fs.lstatSync(path.join(root, ...parts.slice(0, i)), { throwIfNoEntry: false });
    if (!st) return true;
    if (!st.isDirectory()) return false;
  }
  return true;
}

async function addWorktree(ws, repo, signal) {
  const { tree } = placeOf(ws);
  const stem = `${slug(ws.data.name)}-${ws.id.slice(0, 4)}`;
  // Another branch may have the name already, or be called just "runfex", which leaves no room for "runfex/…".
  const names = [`runfex/${stem}`, `runfex/${stem}-2`, `runfex/${stem}-3`, `runfex-${stem}`, `runfex-${slug(ws.data.name)}-${ws.id}`];
  let branch = null;
  for (const n of names) {
    const taken = await git(repo.top, ['show-ref', '--verify', '--quiet', `refs/heads/${n}`], { signal, allowFail: true });
    const blocked = n.startsWith('runfex/') && (await git(repo.top, ['show-ref', '--verify', '--quiet', 'refs/heads/runfex'], { signal, allowFail: true })) !== null;
    if (taken === null && !blocked) {
      branch = n;
      break;
    }
  }
  if (!branch) throw new GitError('Couldn’t find a free name for the new branch.');
  // Noted before it exists, so whatever happens next it's cleaned up.
  Object.assign(ws.data, { top: repo.top, sub: repo.sub, branch, base_commit: repo.head });
  saveWorkspace(ws, { kind: 'git' });
  // Checked out in a second step: settings that apply only on this branch are read once it exists, and switched off too.
  await git(repo.top, ['worktree', 'add', '--no-checkout', '--no-track', '-b', branch, tree, repo.head], { signal });
  ws.data.git_dir = path.resolve(tree, (await git(tree, ['rev-parse', '--absolute-git-dir'], { signal })).trim());
  saveWorkspace(ws);
  await git(tree, ['-c', 'core.sparseCheckout=false', 'reset', '--hard', '--quiet', repo.head], { signal, gitDir: ws.data.git_dir, workTree: tree, timeoutMs: 600_000 });
  for (const l of repo.links) fs.rmSync(inside(tree, l), { force: true });
}

/** Files that hold something else in the copy than in your folder although git calls them unchanged (line endings, LFS). */
async function matchBytes(folder, mine, work, skip, signal) {
  let ignored = 0;
  for (const [rel, f] of mine.files) {
    stopIf(signal);
    if (skip.has(rel)) continue;
    const to = inside(work, rel);
    const st = fs.lstatSync(to, { throwIfNoEntry: false });
    if (!st?.isFile()) {
      ignored++;
      continue;
    }
    if (f.size > WS_LIMITS.fileBytes) throw new HttpError(400, `${rel} is too large for a separate copy (${gb(f.size)}). ${DIRECT}`);
    if (st.size !== f.size || (await sha1File(inside(folder, rel), signal)) !== (await sha1File(to, signal))) copyFile(inside(folder, rel), to);
  }
  return ignored;
}

async function copyFromGit(ws, repo, signal) {
  const { tree, work } = { ...placeOf(ws), work: repo.sub ? inside(placeOf(ws).tree, repo.sub) : placeOf(ws).tree };
  await addWorktree(ws, repo, signal);
  const dirty = await uncommitted(repo.top, signal);
  const left = { secret: [], links: repo.links.length, nested: 0 };
  const included = [];
  const present = (p) => fs.lstatSync(inside(repo.top, p), { throwIfNoEntry: false });
  let bytes = 0;
  if (ws.data.include) {
    const copies = [];
    for (const d of dirty) {
      if (d.path.endsWith('/')) left.nested++;
      else if (!plainWay(repo.top, d.path)) left.links++;
      else if (isSecretFile(d.path)) left.secret.push(d.path);
      else {
        const st = present(d.path);
        if (!st) {
          fs.rmSync(inside(tree, d.path), { force: true, recursive: true });
          included.push(d.path);
        } else if (st.isSymbolicLink()) left.links++;
        else if (st.isFile()) {
          bytes += st.size;
          copies.push([d.path, st]);
        } else {
          fs.rmSync(inside(tree, d.path), { force: true }); // a folder where the committed file was
          included.push(d.path);
        }
      }
    }
    checkSize({ bytes, largest: copies.map(([p, st]) => ({ path: p, size: st.size })).sort((a, b) => b.size - a.size)[0], over: copies.length > WS_LIMITS.files ? 'files' : null });
    for (const [p] of copies) {
      stopIf(signal);
      copyFile(inside(repo.top, p), inside(tree, p));
      included.push(p);
    }
  }
  fs.mkdirSync(work, { recursive: true }); // everything in it may be deleted, uncommitted
  const mine = await walk(ws.folder, { files: WS_LIMITS.repoFiles, dirs: WS_LIMITS.repoFiles, signal });
  const pre = repo.sub ? `${repo.sub}/` : '';
  const skip = new Set(dirty.filter((d) => d.path.startsWith(pre)).map((d) => d.path.slice(pre.length)));
  const ignored = await matchBytes(ws.folder, mine, work, skip, signal);
  Object.assign(ws.data, {
    from_branch: repo.branch, dirty: dirty.length, included: ws.data.include ? included.length : 0,
    left_out: { secret: left.secret.length, secret_names: left.secret.slice(0, 5), links: left.links, nested: left.nested, ignored, folders: mine.skipped.slice(0, 20) },
  });
  return { included };
}

async function copyPlain(ws, why, signal) {
  const { work } = placeOf(ws);
  const w = await walk(ws.folder, { signal });
  if (w.unreadable.has('')) throw new HttpError(400, 'RunFex couldn’t read this folder, so it can’t make a copy of it.');
  checkSize(w);
  saveWorkspace(ws, { kind: 'copy' });
  fs.mkdirSync(work, { recursive: true });
  for (const d of w.dirs) fs.mkdirSync(inside(work, d), { recursive: true });
  const secret = [];
  const unread = [...w.unreadable];
  for (const rel of w.files.keys()) {
    stopIf(signal);
    if (isSecretFile(rel)) {
      secret.push(rel);
      continue;
    }
    try {
      copyFile(inside(ws.folder, rel), inside(work, rel));
    } catch (err) {
      if (['ENOSPC', 'EDQUOT', 'EROFS'].includes(err.code)) throw err;
      fs.rmSync(inside(work, rel), { force: true });
      unread.push(rel); // open in another program, or gone meanwhile
    }
    await null;
  }
  Object.assign(ws.data, {
    plain_why: why, left_out: { secret: secret.length, secret_names: secret.slice(0, 5), links: w.links.length, unread: unread.length, unread_names: unread.slice(0, 5), folders: w.skipped.slice(0, 20) },
  });
  return { included: [] };
}

/** Keeps the files as the AI finds them, to compare with later. */
async function keepBase(ws, included, signal) {
  const { work, base } = placeOf(ws);
  const w = await walk(work, { signal });
  checkSize(w);
  fs.mkdirSync(base, { recursive: true });
  for (const d of w.dirs) fs.mkdirSync(inside(base, d), { recursive: true });
  const files = new Map();
  for (const [rel, f] of w.files) {
    stopIf(signal);
    copyFile(inside(work, rel), inside(base, rel));
    files.set(rel, f.stat);
    if (files.size % 200 === 0) await new Promise((r) => setImmediate(r));
  }
  writeStart(ws, { files, dirs: w.dirs, skipped: w.skipped, included, status: ws.kind === 'git' ? await copyStatus(ws, signal) : [] });
}

/** What git sees as changed in the copy itself, over all of it: paths from its top. */
export async function copyStatus(ws, signal = undefined) {
  const { tree } = placeOf(ws);
  const out = await git(tree, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all'], { signal, gitDir: ws.data.git_dir, workTree: tree });
  return out.split('\0').filter((l) => l.length > 3).map((l) => l.slice(3));
}

/** Whether your folder has to be free of other work before this task can start: only while its copy is made. */
export const needsFolder = (ws) => ws.state === 'new';

/** Makes the copy a task works in and resolves the workspace, ready for the AI. A failure leaves nothing behind. */
export async function makeCopy(ws, { signal } = {}) {
  const now = fs.realpathSync.native(ws.folder);
  if (!samePath(now, ws.folder)) throw new HttpError(400, 'This folder has moved or is now a link. Choose it again.');
  saveWorkspace(ws, { state: 'preparing' });
  const { dir, info } = placeOf(ws);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const repo = await inspectRepo(ws.folder, { signal });
    if (!repo.git && ws.mode === 'branch') throw new HttpError(400, `${repo.why} Nothing was changed. “Review before applying” works in any folder.`);
    if (repo.git) checkSize({ bytes: repo.size.bytes, largest: repo.size.largest, over: repo.size.files > WS_LIMITS.files ? 'files' : null });
    const { included } = repo.git ? await copyFromGit(ws, repo, signal) : await copyPlain(ws, repo.repo ? repo.why : null, signal);
    await keepBase(ws, included, signal);
    fs.writeFileSync(info, JSON.stringify({ id: ws.id, folder: ws.folder, mode: ws.mode, kind: ws.kind, created_at: ws.created_at, data: ws.data }));
    stopIf(signal);
    saveWorkspace(ws, { state: 'working' });
    return ws;
  } catch (err) {
    await removeCopy(ws).catch((e) => console.error('[acc] workspace:', e.message));
    saveWorkspace(ws, { state: 'none' });
    if (err.code === 'ENOSPC') throw new Error('The disk is full, so RunFex couldn’t make a separate copy of the folder. Nothing was changed.');
    throw err;
  }
}

// ── Removing it ──

/**
 * Removes a copy and, unless something was committed on it, its branch. Callers make sure nothing in it still waits
 * for you. A file another program holds open is tried again later (`leftover`).
 */
export async function removeCopy(ws) {
  const { dir, tree } = placeOf(ws);
  const d = ws.data;
  if (ws.kind === 'git' && d.top && fs.existsSync(d.top)) {
    const opts = { allowFail: true };
    if (d.git_dir && fs.existsSync(tree)) {
      try {
        fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${d.git_dir.replace(/\\/g, '/')}\n`); // as git wrote it, whatever became of it
      } catch {
        /* removed below without git's help */
      }
    }
    const remove = () => git(d.top, ['worktree', 'remove', '--force', '--force', tree], opts).catch(() => null);
    if ((await remove()) === null) {
      fs.rmSync(tree, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      await remove(); // now only git's own note of it is left
    }
    // Only while it's still where the copy started: a branch with commits on it stays.
    if (d.branch) await git(d.top, ['update-ref', '-d', `refs/heads/${d.branch}`, d.base_commit], opts).catch(() => null);
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch (err) {
    console.error('[acc] workspace:', err.message);
  }
  d.leftover = fs.existsSync(dir) || undefined;
}

/** Folders in `workspaces` the database has no row for: { id, info }. */
export function strayCopies() {
  let names = [];
  try {
    names = fs.readdirSync(ROOT);
  } catch {
    return [];
  }
  return names.filter((n) => ID.test(n) && !db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(n))
    .map((id) => ({ id, info: parse((() => { try { return fs.readFileSync(path.join(ROOT, id, 'info.json'), 'utf8'); } catch { return null; } })()) }))
    .filter((x) => x.info && typeof x.info.folder === 'string' && ['git', 'copy'].includes(x.info.kind));
}
