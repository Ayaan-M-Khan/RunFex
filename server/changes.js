/**
 * What a task changed in the folder it worked in.
 *
 * When a task that may change files starts (an assistant task given a folder, or an AI team working in one), the app
 * reads the folder: each file's size, time and contents, keeping the text of text files. When the task ends it reads
 * the folder again and keeps the difference: which files were added, changed or deleted, with a line-by-line diff of
 * text files. It only reads files. It runs no programs (not even git), so nothing written into the folder can make it
 * run one, and it never follows links out of the folder. Changes you or another program made in the folder while the
 * task ran are included; the task panel says so.
 *
 * Put back undoes a task's changes: each changed file gets its exact earlier contents (kept when the task ended), each
 * file it added is deleted, each file it deleted comes back, and a file it moved goes back where it was. A file is touched only if it's still exactly as the
 * task left it (by checksum), so anything you changed since is left alone. It writes only inside the task's folder,
 * never through a link, and never into .git or the other folders that aren't read.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { folderBusy } from './folders.js';
import { skippedIn } from './profiles.js';
import { addEvent, db, tx } from './db.js';
import { HttpError, nowIso } from './util.js';

/** Folders that hold generated or downloaded files, not the work itself. They're not read. */
export const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'bower_components', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.tox', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.cache', '.gradle', '.idea', '.vs',
  'dist', 'coverage', 'target',
]);

export const LIMITS = {
  files: 20_000, // files looked at per folder
  dirs: 5_000, // folders looked into
  hashBytes: 8 * 1024 * 1024, // larger files are compared by size and time only
  textBytes: 512 * 1024, // larger text files are listed without a diff
  totalText: 24 * 1024 * 1024, // text kept in memory while a task runs
  listed: 500, // files listed per task
  diffLines: 3_000, // diff lines kept per file
  diffBytes: 2 * 1024 * 1024, // diff text kept per task
  maxEdits: 2_000, // past this many edits in one file, the diff shows the changed part replaced as a whole
  keepBytes: 8 * 1024 * 1024, // earlier copies kept per task, so its changes can be put back
  newDirs: 200, // folders a task created, removed again by Put back once they're empty
};

/**
 * Files that often hold passwords, keys or tokens (.env, private keys, credential files). They're still listed when
 * they change, found by their checksum, but their text is never kept, so no diff of them lands in the app's data or
 * in a backup.
 */
export const isSecretFile = (rel) => {
  const name = rel.split('/').pop().toLowerCase();
  return /^\.env(\.|$)/.test(name) || ['.npmrc', '.pypirc', '.netrc', '.git-credentials', '.htpasswd'].includes(name)
    || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name) || /\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc|ppk)$/.test(name)
    // A whole word in the name ("client_secret.json", "aws-credentials"), not part of one ("tokenizer.js"),
    // nor a stylesheet ("tokens.css").
    || !/\.(css|scss|less)$/.test(name) && /(^|[._-])(secrets?|credentials?|passwords?|passwd|tokens?)([._-]|$)/.test(name);
};

// The order the folder is read in, as one comparable string: a folder's files before its subfolders, each by name.
// A NUL between parts sorts below any character a name can have, so comparing keys compares part by part.
const orderKey = (rel) => {
  const parts = rel.split('/');
  return parts.map((p, i) => `${i === parts.length - 1 ? '0' : '1'}${p}`).join('\0');
};

export const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

/**
 * Reads a folder: every file's size and time, a checksum of its contents, and the text of text files. `skip`: folders you
 * chose to leave out for this project (profiles.js), relative to it. `left_out` says which of them were there.
 */
export async function snapshot(root, limits = LIMITS, skip = []) {
  const leave = new Set(skip);
  const leftOut = [];
  const files = new Map();
  const folders = new Set();
  const unreadable = new Set(); // an unknown path is never evidence that a file was absent
  const unread = new Set(); // files seen, but whose contents couldn't be read (locked): compared by size and time
  const links = new Set(); // links and junctions: what's behind one isn't looked at, so it isn't known either
  let textLeft = limits.totalText;
  let dirs = 0;
  let stopped = false;
  let lastKey = null;
  const stack = [''];
  while (stack.length && !stopped) {
    const rel = stack.pop();
    if (++dirs > limits.dirs) {
      stopped = true;
      break;
    }
    let entries;
    try {
      entries = await fs.promises.readdir(rel ? path.join(root, ...rel.split('/')) : root, { withFileTypes: true });
    } catch {
      unreadable.add(rel);
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const subdirs = [];
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        links.add(r); // never followed: a link (or junction) could lead out of the folder
        continue;
      }
      if (e.isDirectory()) {
        if (leave.has(process.platform === 'win32' ? r.toLowerCase() : r)) leftOut.push(r);
        else if (!SKIP_DIRS.has(e.name)) {
          subdirs.push(r);
          folders.add(r);
        }
        continue;
      }
      if (!e.isFile()) continue;
      if (files.size >= limits.files) {
        stopped = true;
        break;
      }
      const full = path.join(root, ...r.split('/'));
      let st;
      try {
        st = await fs.promises.lstat(full);
      } catch {
        unreadable.add(r);
        continue;
      }
      if (!st.isFile()) {
        unreadable.add(r);
        continue;
      }
      const entry = { size: st.size, mtime: st.mtimeMs, hash: null, text: null, exact: false, binary: false, large: st.size > limits.hashBytes, secret: isSecretFile(r) };
      if (!entry.large) {
        try {
          const buf = await fs.promises.readFile(full);
          entry.hash = crypto.createHash('sha1').update(buf).digest('hex');
          entry.binary = isBinary(buf);
          if (!entry.binary && !entry.secret && buf.length <= limits.textBytes && buf.length <= textLeft) {
            entry.text = buf.toString('utf8');
            // Put back writes this text: only when it turns back into exactly these bytes (valid UTF-8).
            // The database would cut the text short at a NUL.
            entry.exact = !entry.text.includes('\0') && Buffer.from(entry.text, 'utf8').equals(buf);
            textLeft -= buf.length;
          }
        } catch {
          unread.add(r); // locked or unreadable right now: compared by size and time
        }
      }
      files.set(r, entry);
      lastKey = orderKey(r);
    }
    // Pushed in reverse so they're read in name order.
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]);
  }
  return { root, files, folders, unreadable, unread, links, partial: stopped || unreadable.size > 0, stopped, lastKey, skip, left_out: leftOut, at: nowIso() };
}

const splitLines = (s) => {
  if (!s) return [];
  const lines = s.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

/**
 * Myers' shortest edit script between two lists of lines: '=' keeps a line, '-' removes one from `a`, '+' adds one
 * from `b`. Returns null past `maxD` edits, when a minimal script would cost too much to find.
 */
function editScript(a, b, maxD) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  outer: for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice(off - d - 1, off + d + 2)); // the window this round reads: v[-d-1 .. d+1]
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) return null;
  const edits = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const w = trace[d];
    const at = (k) => w[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      edits.push({ op: '=', ax: x - 1, bx: y - 1 });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) edits.push({ op: '+', ax: x, bx: y - 1 });
      else edits.push({ op: '-', ax: x - 1, bx: y });
    }
    x = prevX;
    y = prevY;
  }
  return edits.reverse();
}

/** The edits between two texts: equal lines at both ends are matched first, then the middle is diffed. */
export function edits(a, b, maxD) {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  let mid = editScript(am, bm, maxD);
  if (!mid) mid = [...am.map((_, i) => ({ op: '-', ax: i, bx: 0 })), ...bm.map((_, i) => ({ op: '+', ax: am.length, bx: i }))];
  const out = [];
  for (let i = 0; i < pre; i++) out.push({ op: '=', ax: i, bx: i });
  for (const e of mid) out.push({ op: e.op, ax: e.ax + pre, bx: e.bx + pre });
  for (let i = 0; i < suf; i++) out.push({ op: '=', ax: a.length - suf + i, bx: b.length - suf + i });
  return out;
}

/**
 * A unified diff (3 lines of context) between two texts, with the lines added and removed. Line endings are ignored
 * when comparing; a change to line endings alone is reported as such, with no diff.
 */
export function diffText(before, after, { maxLines = LIMITS.diffLines, maxD = LIMITS.maxEdits, context = 3 } = {}) {
  const a = splitLines(before ?? '');
  const b = splitLines(after ?? '');
  const script = edits(a, b, maxD);
  let added = 0;
  let removed = 0;
  for (const e of script) {
    if (e.op === '+') added++;
    else if (e.op === '-') removed++;
  }
  if (!added && !removed) return { added: 0, removed: 0, diff: null, note: before === after ? null : 'Only line endings changed' };
  const changes = [];
  script.forEach((e, i) => e.op !== '=' && changes.push(i));
  const lines = [];
  let cut = 0;
  let full = false;
  for (let h = 0; h < changes.length; h++) {
    const start = Math.max(0, changes[h] - context);
    let end = changes[h];
    while (h + 1 < changes.length && changes[h + 1] - end <= 2 * context) end = changes[++h];
    end = Math.min(script.length - 1, end + context);
    const body = [];
    let oldCount = 0;
    let newCount = 0;
    for (let j = start; j <= end; j++) {
      const e = script[j];
      if (e.op === '=') {
        body.push(` ${a[e.ax]}`);
        oldCount++;
        newCount++;
      } else if (e.op === '-') {
        body.push(`-${a[e.ax]}`);
        oldCount++;
      } else {
        body.push(`+${b[e.bx]}`);
        newCount++;
      }
    }
    const first = script[start];
    const oldStart = oldCount ? first.ax + 1 : first.ax;
    const newStart = newCount ? first.bx + 1 : first.bx;
    const hunk = [`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...body];
    if (full) {
      cut += hunk.length;
      continue;
    }
    if (lines.length + hunk.length > maxLines) {
      // The diff stops here: as much of this hunk as fits, then a count of what's left out.
      const room = maxLines - lines.length;
      if (room > 1) lines.push(...hunk.slice(0, room));
      cut += hunk.length - Math.max(0, room > 1 ? room : 0);
      full = true;
      continue;
    }
    lines.push(...hunk);
  }
  if (cut) lines.push(`… ${cut.toLocaleString('en-US')} more diff lines not shown`);
  return { added, removed, diff: lines.join('\n'), note: null };
}

/** Which files differ between two readings of a folder. */
export function compare(before, after, limits = LIMITS) {
  const out = [];
  // When a reading stopped early, a path past where it stopped wasn't missing: it just wasn't looked at.
  const seen = (snap, p) => {
    for (let i = p.length; i > 0 && snap.links.size; i = p.lastIndexOf('/', i - 1)) {
      if (snap.links.has(p.slice(0, i))) return false; // it was there, as a link or behind one
    }
    if (!snap.partial) return true;
    if (snap.stopped && (snap.lastKey == null || orderKey(p) > snap.lastKey)) return false;
    // A failed directory read covers its descendants, but not similarly named siblings.
    if (snap.unreadable.has('')) return false;
    for (let i = p.length; i > 0; i = p.lastIndexOf('/', i - 1)) {
      if (snap.unreadable.has(p.slice(0, i))) return false;
    }
    return true;
  };
  const paths = [...new Set([...before.files.keys(), ...after.files.keys()])].sort();
  for (const p of paths) {
    const a = before.files.get(p);
    const b = after.files.get(p);
    if (a && b) {
      const same = a.hash && b.hash ? a.hash === b.hash : a.size === b.size && a.mtime === b.mtime;
      if (!same) out.push({ path: p, change: 'changed', a, b });
    } else if (b) {
      if (seen(before, p)) out.push({ path: p, change: 'added', a: null, b });
    } else if (seen(after, p)) {
      out.push({ path: p, change: 'deleted', a, b: null });
    }
  }
  return out;
}

/** Whether something in the folder couldn't be compared: a reading that isn't whole, or a link made or replaced. */
const isPartial = (before, after) => before.partial || after.partial
  || before.links.size !== after.links.size || [...before.links].some((l) => !after.links.has(l));

/** The folders you chose to leave out that were there: what happened in them isn't known. */
const leftOutOf = (before, after) => [...new Set([...(before.left_out ?? []), ...(after.left_out ?? [])])];

const UNREAD_NOTE = 'Its contents couldn’t be read, so it was compared by size and time';
const UNREAD = /^Its contents couldn’t be read/;

/**
 * The rows kept for a task: each file's change and its diff, within the size limits, with what Put back needs: the
 * file's checksum as the task left it, and (for a changed or deleted text file) its exact earlier contents.
 */
export function describeChanges(list, limits = LIMITS) {
  let budget = limits.diffBytes;
  let keep = limits.keepBytes;
  const rows = [];
  let added = 0;
  let removed = 0;
  for (const c of list) {
    const a = c.a;
    const b = c.b;
    const binary = Boolean((a && a.binary) || (b && b.binary));
    let row = { path: c.path, change: c.change, added: null, removed: null, binary, diff: null, note: null, before_hash: a?.hash ?? null, after_hash: b?.hash ?? null, before_text: null };
    // The earlier copy: never of a file that may hold secrets, a binary file, or text that wouldn't come back byte for byte.
    const size = a?.text != null ? Buffer.byteLength(a.text) : 0;
    if (c.change !== 'added' && a?.text != null && a.exact && !isSecretFile(c.path) && size <= keep) {
      row.before_text = a.text;
      keep -= size;
    }
    const textA = c.change === 'added' ? '' : a?.text;
    const textB = c.change === 'deleted' ? '' : b?.text;
    if (isSecretFile(c.path)) row.note = 'Contents not kept: files like this often hold passwords or keys';
    else if (binary) row.note = 'Binary file';
    else if ([a, b].some((x) => x && !x.large && x.hash == null)) row.note = UNREAD_NOTE;
    else if (textA == null || textB == null) row.note = 'Too large to compare line by line';
    else {
      const d = diffText(textA, textB, { maxLines: limits.diffLines, maxD: limits.maxEdits });
      row = { ...row, added: d.added, removed: d.removed, note: d.note };
      added += d.added;
      removed += d.removed;
      if (d.diff) {
        if (d.diff.length <= budget) {
          row.diff = d.diff;
          budget -= d.diff.length;
        } else {
          row.note = 'Diff left out: this task’s changes are too large to keep them all';
        }
      }
    }
    rows.push(row);
  }
  return { rows, added, removed };
}

const active = new Map(); // task id -> the folder's reading when the task started

/**
 * Reads the task's folder before it starts. Resolves once the reading is done, so the task starts afterwards and
 * every change it makes is seen. Never throws: a folder that can't be read just means no list of changes.
 */
export async function trackChanges(taskId, folder) {
  if (!folder) return;
  try {
    active.set(taskId, await snapshot(folder, LIMITS, skippedIn(folder)));
  } catch (err) {
    console.error('[acc] change tracking:', err.message);
  }
}

/** Reads the folder again when the task ends and keeps what changed. Returns the summary, or null. */
export async function recordChanges(taskId) {
  const before = active.get(taskId);
  active.delete(taskId);
  if (!before) return null;
  try {
    const after = await snapshot(before.root, LIMITS, before.skip);
    const list = compare(before, after);
    const shown = list.slice(0, LIMITS.listed);
    const { rows, added, removed } = describeChanges(shown);
    const partial = isPartial(before, after);
    // Folders the task created: Put back removes the ones its files were in, once they're empty (only when both readings were whole).
    const newDirs = partial ? [] : [...after.folders].filter((d) => !before.folders.has(d)).slice(0, LIMITS.newDirs);
    const summary = {
      folder: before.root, files: list.length, added, removed, more: list.length - shown.length,
      partial, from: before.at, to: after.at, new_dirs: newDirs, left_out: leftOutOf(before, after),
    };
    if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) return null; // deleted while it ran
    tx(() => {
      db.prepare('DELETE FROM task_changes WHERE task_id = ?').run(taskId);
      const ins = db.prepare('INSERT INTO task_changes(task_id, path, change, added, removed, binary, diff, note, before_hash, after_hash, before_text) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const r of rows) ins.run(taskId, r.path, r.change, r.added, r.removed, r.binary ? 1 : 0, r.diff, r.note, r.before_hash, r.after_hash, r.before_text);
      db.prepare('UPDATE tasks SET changes = ? WHERE id = ?').run(JSON.stringify(summary), taskId);
    });
    return summary;
  } catch (err) {
    console.error('[acc] change tracking:', err.message);
    return null;
  }
}

/** Include scan coverage so the team can ask before running a check on incomplete information. */
export async function changedSoFar(taskId) {
  const before = active.get(taskId);
  if (!before) return { paths: [], files: [], partial: true, unread: [] };
  const after = await snapshot(before.root, LIMITS, before.skip);
  const list = compare(before, after);
  // `files` also says what each file holds now, so two readings tell which files changed in between (team.js).
  const files = list.map((c) => ({ path: c.path, hash: c.b ? c.b.hash ?? `${c.b.size}:${c.b.mtime}` : 'deleted' }));
  return { paths: list.map((c) => c.path), files, partial: isPartial(before, after) || leftOutOf(before, after).length > 0, unread: [...new Set([...before.unread, ...after.unread])], left_out: leftOutOf(before, after) };
}

/** What has changed since the task started, with the differences, for an AI team's reviewer (team-diff.js). `known`: whether it could be compared. */
export async function diffSoFar(taskId) {
  const before = active.get(taskId);
  if (!before) return { rows: [], more: 0, partial: true, known: false, left_out: [] };
  const after = await snapshot(before.root, LIMITS, before.skip);
  const list = compare(before, after);
  const { rows } = describeChanges(list.slice(0, LIMITS.listed));
  return { rows, more: Math.max(0, list.length - LIMITS.listed), partial: isPartial(before, after), known: true, left_out: leftOutOf(before, after) };
}

/** Drops a reading without keeping anything, for a task that never ran (handed to another AI before it started). */
export const forgetChanges = (taskId) => active.delete(taskId);

const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};
export const samePath = (a, b) => (process.platform === 'win32' ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);

/** Why a task's changes can't be put back right now, or null when they can. */
function putBackBlocked(t, summary) {
  if (summary.imported) return 'Changes imported from a backup cannot be put back.';
  if (t.status === 'running' || t.status === 'queued') return 'It’s still running. Put back its changes when it finishes.';
  if (parse(t.detail)?.access === 'git') return 'It ran git, so its work may be committed or pushed. Undo it with git instead.';
  // The queue holds the folder during both scans as well as the run, including nested projects.
  try {
    if (folderBusy(summary.folder, { strict: true }) || [...active.values()].some((s) => samePath(s.root, summary.folder)))
      return 'Another task is working in this folder. Put back when it finishes.';
  } catch {
    return 'RunFex couldn’t check whether this folder is in use. Try again when it’s accessible.';
  }
  return null;
}

/** The task's folder, as long as it's still the same real folder; else null. */
export function folderNow(summary) {
  try {
    const root = fs.realpathSync.native(summary.folder);
    return samePath(root, summary.folder) && fs.statSync(root).isDirectory() ? root : null;
  } catch {
    return null;
  }
}

/** Every changed file of a task, for its panel, and whether its changes can be put back now. */
export function taskChanges(taskId) {
  const t = db.prepare('SELECT changes, detail, status FROM tasks WHERE id = ?').get(Number(taskId));
  const summary = parse(t?.changes);
  if (!summary) return null;
  let blocked = putBackBlocked(t, summary);
  const root = blocked ? null : folderNow(summary);
  if (!blocked && !root) blocked = 'Its folder isn’t there any more, or has moved.';
  // Each file is looked at as it is now, so one you've changed since says so before you choose Put back.
  const rows = db.prepare('SELECT * FROM task_changes WHERE task_id = ? ORDER BY path').all(Number(taskId));
  const steps = new Map(planPutBack(root, summary, rows, { budget: 64 * 1024 * 1024 }).map((s) => [s.path, s]));
  const files = rows.map((r) => {
    const s = steps.get(r.path);
    return {
      path: r.path, change: r.change, added: r.added, removed: r.removed, binary: Boolean(r.binary), diff: r.diff, note: r.note,
      restored_at: r.restored_at, can_put_back: Boolean(s && !s.why), put_back_note: s?.why ?? null, edited: Boolean(s?.edited),
    };
  });
  return { ...summary, list: files, put_back_ready: !blocked && files.some((f) => f.can_put_back), put_back_blocked: blocked };
}

const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const isInside = (root, p) => {
  const rel = path.relative(root, p);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** A changed file's full path inside the folder, or null when its recorded path could lead anywhere else. */
export function target(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1000 || /[\\\0:]/.test(rel)) return null;
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || SKIP_DIRS.has(p) || DEVICE.test(p))) return null;
  const full = path.join(root, ...parts);
  if (!isInside(root, full)) return null;
  // Nothing on the way may be a link or junction (which could point out of the folder), or a file.
  for (let dir = path.dirname(full); isInside(root, dir); dir = path.dirname(dir)) {
    try {
      const st = fs.lstatSync(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) return null;
    } catch (err) {
      if (err.code !== 'ENOENT') return null;
    }
  }
  return full;
}

const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
const checksum = (full, size) => (size > LIMITS.hashBytes ? null : sha1(fs.readFileSync(full)));
const EDITED = 'it has changed since the task ended';
const missing = (err) => err.code === 'ENOENT' || err.code === 'ENOTDIR';

/** Whether two names that differ only in upper and lower case are one file (as they are on Windows). */
const sameEntry = (a, b) => {
  if (!a || !b || a.toLowerCase() !== b.toLowerCase()) return false;
  const [x, y] = [a, b].map((p) => fs.lstatSync(p, { bigint: true }));
  return x.ino === y.ino && x.dev === y.dev;
};

/** The earlier copy kept of a file, as long as it's exactly what the file held. */
const earlier = (r) => {
  if (r.before_text == null) return null;
  const buf = Buffer.from(r.before_text, 'utf8');
  return r.before_hash && sha1(buf) !== r.before_hash ? null : buf;
};
const noCopy = (r) => (isSecretFile(r.path) ? 'files like this often hold passwords or keys, so their contents aren’t kept'
  : r.binary ? 'binary files aren’t kept'
    : UNREAD.test(r.note ?? '') && !r.before_hash ? 'it couldn’t be read before the task, so its earlier contents aren’t kept'
    : 'its earlier contents aren’t kept (too large, not plain text, or more than 30 days ago)');

/**
 * What Put back would do with each file now, without changing anything: one step per row, in the order to carry them
 * out. `do` is 'delete' (a file the task added), 'restore' (its earlier contents), 'recreate' (a deleted file), 'move'
 * (a file the task moved goes back; the file it became, `from`, goes with it), 'moved' (that other file) or 'none'
 * (already as it was). `why` says why a file is left alone, with `edited` when it isn't as the task left it any more.
 *
 * A file the task added can be the only copy of one whose earlier contents weren't kept: a picture it moved or renamed,
 * say. That one is never deleted: it's moved back with the file it was, or left.
 *
 * `want` limits it to those paths. Without `root` only what was kept is looked at. Past `budget` bytes read, files
 * aren't looked at (they are when putting back).
 */
export function planPutBack(root, summary, all, { want = null, budget = Infinity } = {}) {
  const open = all.filter((r) => !r.restored_at);
  const chosen = (r) => !want || want.has(r.path);
  const copies = new Map(open.filter((r) => r.change !== 'added').map((r) => [r, earlier(r)]));
  const steps = new Map();
  const step = (r, act, why = null, extra = {}) => steps.set(r, { path: r.path, do: why ? null : act, why, ...extra });
  let left = budget;

  /** The file as it is now: { st } (null when it isn't there), its checksum when needed, or { why }. */
  const look = (r) => {
    if (!root) return { skip: true };
    const full = target(root, r.path);
    if (!full) return { why: 'its path could lead outside the folder' };
    try {
      let st = null;
      try {
        st = fs.lstatSync(full);
      } catch (err) {
        if (!missing(err)) throw err;
      }
      if (!st) return { full, st: null };
      if (!st.isFile()) return { full, st, why: 'it isn’t a plain file now', edited: true };
      if (left <= 0) return { full, st, skip: true };
      left -= st.size;
      return { full, st, hash: checksum(full, st.size) };
    } catch {
      return { full, why: 'its current contents couldn’t be checked' };
    }
  };

  // Files the task added, first on their own.
  const added = new Map();
  for (const r of open.filter((x) => x.change === 'added')) {
    const now = look(r);
    const why = now.why ?? (!r.after_hash ? (UNREAD.test(r.note ?? '') ? 'its contents couldn’t be read when the task ended' : 'it’s too large to check it’s unchanged')
      : !now.skip && now.st && now.hash !== r.after_hash ? EDITED : null);
    added.set(r, { ...now, why, edited: now.edited || why === EDITED });
  }
  const goes = (p) => {
    // Whether what's at this path now goes when the added files do: the task put a file there, or a folder of its own.
    const under = [...added].filter(([r]) => r.path === p || r.path.startsWith(`${p}/`));
    return under.length > 0 && under.every(([r, now]) => chosen(r) && !now.why);
  };

  // Changed and deleted files, and which of the added files hold what they were.
  const used = new Set();
  const holds = new Map(); // added row -> the row it's the only copy of
  for (const r of open.filter((x) => x.change !== 'added')) {
    const copy = copies.get(r);
    let now = look(r);
    if (r.change === 'deleted' && root && !now.hash && now.why) {
      // In the way is only what the task put there itself (a folder where the file was, or a file where its folder was).
      const parts = r.path.split('/');
      const inWay = parts.map((_, i) => parts.slice(0, i + 1).join('/')).find((p) => goes(p));
      if (inWay && !/[\\\0:]/.test(r.path)) now = { st: null };
    }
    // On Windows, after a change of only upper and lower case the old name leads to the file under its new name.
    const renamed = r.change === 'deleted' && now.st ? [...added.keys()].find((a) => sameEntry(now.full, added.get(a).full)) : null;
    if (renamed && r.before_hash && !added.get(renamed).why && renamed.after_hash === r.before_hash) {
      used.add(renamed);
      holds.set(renamed, r);
      step(r, 'move', null, { from: renamed.path });
      continue;
    }
    if (!renamed && now.st && r.before_hash && now.hash === r.before_hash) {
      step(r, 'none');
      continue;
    }
    if (!copy) {
      const twins = [...added.keys()].filter((a) => (r.before_hash ? a.after_hash === r.before_hash
        // Recorded before checksums of earlier contents were: anything of the same kind could be it.
        : r.before_text == null && path.posix.extname(a.path).toLowerCase() === path.posix.extname(r.path).toLowerCase()));
      for (const a of twins) if (!holds.has(a)) holds.set(a, r);
      const from = r.change === 'deleted' && r.before_hash ? twins.find((a) => !used.has(a) && !added.get(a).why && (added.get(a).st || !root)) : null;
      const why = !from ? noCopy(r) : now.why ?? (now.st ? 'a file with this name is there again' : null);
      if (from && !why) used.add(from);
      step(r, 'move', why, why ? { edited: Boolean(from) } : { from: from.path });
      continue;
    }
    if (r.change === 'deleted') {
      const taken = now.st && !goes(r.path) && !(renamed && goes(renamed.path));
      const why = now.why ?? (taken ? 'a file with this name is there again' : null);
      step(r, 'recreate', why, { edited: Boolean(taken) });
      continue;
    }
    const why = now.why ?? (!r.after_hash ? 'it’s too large, or couldn’t be read, so RunFex can’t check it’s unchanged'
      : now.skip ? null : !now.st ? 'it was deleted after the task ended'
        : now.st.nlink > 1 ? 'it has hard links, so writing it could change another file' : now.hash !== r.after_hash ? EDITED : null);
    step(r, 'restore', why, { edited: why === EDITED || (Boolean(why) && !now.why && !now.st) });
  }

  for (const [r, now] of added) {
    const of = holds.get(r);
    const with_ = of && steps.get(of);
    if (now.why) step(r, null, now.why, { edited: now.edited });
    else if (root && !now.skip && !now.st) step(r, 'none');
    else if (with_?.do === 'move' && with_.from === r.path) {
      if (chosen(of) || (want && !want.has(r.path))) step(r, 'moved');
      else step(r, null, `it’s the only copy of ${of.path}, which the task moved here. Put back ${of.path} instead`);
    } else if (of && with_?.do !== 'none' && !(with_?.do === 'move' && chosen(of))) {
      step(r, null, of.before_hash ? `it’s the only copy of ${of.path} as it was before the task` : `it may be the only copy of ${of.path}, which the task ${of.change}`);
    } else step(r, 'delete');
  }
  const order = { move: 0, moved: 1, delete: 2, restore: 3, recreate: 4, none: 5 };
  return [...steps].filter(([r]) => chosen(r)).map(([, s]) => s).sort((a, b) => (order[a.do] ?? 9) - (order[b.do] ?? 9) || (a.path < b.path ? -1 : 1));
}

/** Folders the task made that held these files, deepest first: Put back removes them once they're empty. */
function madeFolders(summary, paths) {
  const mine = [...(summary.new_dirs ?? [])].filter((d) => paths.some((p) => p.startsWith(`${d}/`)));
  return mine.sort((a, b) => b.split('/').length - a.split('/').length);
}

export const PROBLEMS = {
  EEXIST: 'a file with this name is there again', EBUSY: 'it’s open in another program, or read-only', EPERM: 'it’s open in another program, or read-only',
  EACCES: 'RunFex isn’t allowed to change it', EROFS: 'its disk is read-only', ENOSPC: 'the disk is full',
};

/** A file that isn't what it was expected to be, so it isn't written. */
export class Conflict extends Error {}
export const currentHash = (full) => {
  const st = fs.lstatSync(full, { throwIfNoEntry: false });
  return !st ? null : st.isFile() ? sha1(fs.readFileSync(full)) : 'other';
};

/** Where a file is written before it's swapped in. Always the same for a file, so one left by a crash goes the next time. */
export const partOf = (full) => path.join(path.dirname(full), `.runfex-${sha1(full).slice(0, 12)}.tmp`);

/**
 * Swaps a file into one of your folders whole, so stopping partway never leaves half of it there. `expected`: the checksum
 * of what's there must still be this (null: nothing), looked at just before.
 */
export function writeWhole(full, buf, expected, mode) {
  const tmp = partOf(full);
  fs.rmSync(tmp, { force: true });
  const fd = fs.openSync(tmp, 'wx', mode);
  try {
    try {
      for (let at = 0; at < buf.length;) at += fs.writeSync(fd, buf, at);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (process.platform !== 'win32') fs.chmodSync(tmp, mode);
    if (currentHash(full) !== expected) throw new Conflict();
    if (expected == null) {
      try {
        fs.linkSync(tmp, full); // never replaces a file made in this instant
        return;
      } catch (err) {
        if (err.code === 'EEXIST') throw new Conflict();
        if (fs.lstatSync(full, { throwIfNoEntry: false })) throw new Conflict(); // a disk without hard links
      }
    }
    fs.renameSync(tmp, full);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Moves a file back without ever replacing one that's there. */
function moveBack(from, to) {
  if (fs.existsSync(to)) {
    if (!sameEntry(from, to)) return PROBLEMS.EEXIST;
    fs.renameSync(from, to); // only its upper and lower case differ: the same file
    return null;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.linkSync(from, to); // the whole file at once, and never over one that's there
  } catch (err) {
    if (err.code === 'EEXIST') return PROBLEMS.EEXIST;
    return copyBack(from, to); // a disk without hard links
  }
  try {
    fs.unlinkSync(from);
  } catch (err) {
    fs.unlinkSync(to); // open in another program: it stays where the task left it
    throw err;
  }
  return null;
}
function copyBack(from, to) {
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  if (!fs.readFileSync(from).equals(fs.readFileSync(to))) {
    fs.unlinkSync(to);
    return 'it couldn’t be copied back in full';
  }
  fs.unlinkSync(from);
  return null;
}

/** Carries out one step, looking at the file again just before. Returns null when done, else why it was left alone. */
function carryOut(root, s, r, source) {
  const full = target(root, r.path);
  if (full && r.change !== 'added') fs.rmSync(partOf(full), { force: true });
  if (s.do === 'none' || s.do === 'moved') return null;
  if (!full) return 'its path could lead outside the folder';
  if (s.do === 'move') {
    const from = target(root, source.path);
    if (!from || checksum(from, fs.lstatSync(from).size) !== r.before_hash) return EDITED;
    return moveBack(from, full);
  }
  if (s.do === 'delete') {
    if (checksum(full, fs.lstatSync(full).size) !== r.after_hash) return EDITED;
    fs.unlinkSync(full);
    return null;
  }
  const buf = earlier(r);
  const back = s.do === 'recreate';
  if (back) fs.mkdirSync(path.dirname(full), { recursive: true });
  try {
    writeWhole(full, buf, back ? null : r.after_hash, back ? 0o666 & ~process.umask() : fs.lstatSync(full).mode & 0o777);
  } catch (err) {
    if (err instanceof Conflict) return back ? PROBLEMS.EEXIST : EDITED;
    throw err;
  }
  return null;
}

/** What Put back works with: the task, its folder as it is now and its files that weren't put back yet. Throws when it can't run. */
function openPutBack(taskId, paths) {
  const t = db.prepare('SELECT id, name, integration_id, changes, detail, status FROM tasks WHERE id = ?').get(Number(taskId));
  if (!t) throw new HttpError(404, 'That task no longer exists.');
  const summary = parse(t.changes);
  if (!summary?.folder) throw new HttpError(400, 'This task didn’t change any files.');
  const blocked = putBackBlocked(t, summary);
  if (blocked) throw new HttpError(409, blocked);
  let root = null;
  try {
    root = fs.realpathSync.native(summary.folder);
    if (!fs.statSync(root).isDirectory()) root = null;
  } catch {
    root = null;
  }
  if (!root) throw new HttpError(400, 'Its folder isn’t there any more.');
  if (!samePath(root, summary.folder)) throw new HttpError(400, 'Its folder has moved or is now a link, so nothing was changed.');
  if (paths != null && (!Array.isArray(paths) || paths.length > LIMITS.listed || paths.some((p) => typeof p !== 'string'))) throw new HttpError(400, 'Choose files from this task’s changes.');
  const want = paths ? new Set(paths) : null;
  const rows = db.prepare('SELECT * FROM task_changes WHERE task_id = ? AND restored_at IS NULL ORDER BY path').all(t.id);
  if (want && !rows.some((r) => want.has(r.path))) throw new HttpError(404, 'That file isn’t in this task’s changes, or it was put back already.');
  return { t, summary, root, want, rows };
}

/**
 * What Put back would do right now, file by file, without changing anything: shown before you confirm. Every file is
 * looked at again when putting back, so one that changes in between is still left alone.
 */
export function previewPutBack(taskId) {
  const { summary, root, rows } = openPutBack(taskId, null);
  const steps = planPutBack(root, summary, rows);
  const of = (act) => steps.filter((s) => s.do === act).map((s) => s.path);
  return {
    folder: summary.folder,
    restore: of('restore'),
    remove: of('delete'),
    recreate: of('recreate'),
    move: steps.filter((s) => s.do === 'move').map((s) => ({ path: s.path, from: s.from })),
    same: of('none'),
    skip: steps.filter((s) => s.why).map((s) => ({ path: s.path, why: s.why })).sort((a, b) => (a.path < b.path ? -1 : 1)),
    more: summary.more ?? 0, // changed too, but past the number of files kept per task: not touched
  };
}

/**
 * Puts back what a task changed in its folder: all of it, or the files in `paths`. Changed files get their earlier
 * contents, added files are deleted (and the folders the task made for them, once empty), deleted files come back and
 * moved ones go back where they were. A file you changed since is left alone. Returns what was put back and what was
 * left alone, with why.
 */
export function putBack(taskId, { paths = null } = {}) {
  const { t, summary, root, want, rows } = openPutBack(taskId, paths);
  const byPath = new Map(rows.map((r) => [r.path, r]));
  // Noted file by file, so stopping partway leaves nothing uncertain. The earlier copy has done its job once it's back.
  const now = nowIso();
  const mark = db.prepare('UPDATE task_changes SET restored_at = ?, before_text = NULL WHERE task_id = ? AND path = ?');
  const done = [];
  const skipped = [];
  const failed = new Set();
  const tidy = () => {
    for (const d of madeFolders(summary, done)) {
      const full = target(root, d);
      try {
        if (full && fs.lstatSync(full).isDirectory() && !fs.readdirSync(full).length) fs.rmdirSync(full);
      } catch {
        /* gone already, or not empty */
      }
    }
  };
  const finish = (p) => {
    mark.run(now, t.id, p);
    done.push(p);
  };
  let tidied = false;
  for (const s of planPutBack(root, summary, rows, { want })) {
    // Folders the task made are out of the way before files that were in their place come back.
    if (!tidied && (s.do === 'recreate' || s.do === 'none' || !s.do)) {
      tidy();
      tidied = true;
    }
    let { why } = s;
    if (!why && s.do === 'moved' && failed.has(s.path)) why = 'the file it was moved from couldn’t be put back';
    if (!why) {
      try {
        why = carryOut(root, s, byPath.get(s.path), byPath.get(s.from));
      } catch (err) {
        why = PROBLEMS[err.code] ? (err.code === 'EEXIST' ? PROBLEMS.EEXIST : `Couldn’t change it: ${PROBLEMS[err.code]}`) : missing(err) ? EDITED : `Couldn’t change it: ${err.message}`;
      }
    }
    if (why) {
      skipped.push({ path: s.path, why });
      if (s.from) failed.add(s.from);
    } else {
      finish(s.path);
      if (s.from && want && !want.has(s.from)) finish(s.from); // it went with the file it was
    }
  }
  tidy();
  done.sort();
  skipped.sort((a, b) => (a.path < b.path ? -1 : 1));
  const total = db.prepare('SELECT COUNT(*) AS n FROM task_changes WHERE task_id = ? AND restored_at IS NOT NULL').get(t.id).n;
  if (done.length) {
    summary.put_back = { at: now, files: total };
    db.prepare('UPDATE tasks SET changes = ? WHERE id = ?').run(JSON.stringify(summary), t.id);
    addEvent(t.integration_id, 'task_put_back', `Put back ${done.length} file${done.length === 1 ? '' : 's'} changed by “${t.name}”`);
  }
  return { ok: true, put_back: done, skipped };
}

let copiesDropped = 0;
/**
 * Earlier copies kept so a task's changes can be put back are dropped 30 days after it finished, or after you last
 * accepted some of them; its diffs stay.
 */
export function dropOldCopies(now = Date.now()) {
  if (now - copiesDropped < 3_600_000) return 0;
  copiesDropped = now;
  const cutoff = new Date(now - 30 * 86_400_000).toISOString();
  return Number(db.prepare(`UPDATE task_changes SET before_text = NULL WHERE before_text IS NOT NULL
    AND task_id IN (SELECT id FROM tasks WHERE MAX(COALESCE(finished_at, updated_at),
      COALESCE(CASE WHEN json_valid(changes) AND json_extract(changes, '$.reviewed') THEN json_extract(changes, '$.to') END, '')) < ?)`).run(cutoff).changes);
}
