/**
 * Reviewing what an AI changed in a separate copy (workspaces.js), and bringing over what you accept.
 *
 * What's waiting for you is always worked out from the files: whatever differs between the copy and `base`, the files
 * as they were when the AI started. Accepting a file (or one part of it) writes it into your folder and then into
 * `base`; rejecting puts the copy back to `base`. So nothing is lost or done twice if RunFex stops in between.
 *
 * A file in your folder is only written while it's still byte for byte what the AI started from. If it isn't, that's a
 * conflict, and you choose. Files are written whole, next to the old one, then swapped in. Every file that's applied
 * goes on the task's list of changes with its earlier contents (changes.js), so Put back works for it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Conflict, LIMITS, PROBLEMS, currentHash, describeChanges, diffText, forgetChanges, isBinary, isSecretFile, partOf, recordChanges, samePath, target, writeWhole } from './changes.js';
import { addEvent, db, tx } from './db.js';
import { listEngines } from './engine-list.js';
import { claimFolder, folderBusy, releaseFolder } from './folders.js';
import { hunksOf, patchOf, withHunk, withoutHunk } from './hunks.js';
import { git } from './local/git.js';
import {
  LIVE, WS_LIMITS, copyStatus, getWorkspace, inside, isUnresolved, makeCopy, needsFolder, placeOf, readStart, removeCopy, saveWorkspace, sha1File, statOf, strayCopies, walk, workFolder, writeStart,
} from './workspaces.js';
import { EDITS } from './team-roles.js';
import { HttpError, cleanTime, nowIso } from './util.js';

const SHOWN = 500; // files kept in a finished review's record
const RECORD_DIFF = 1024 * 1024; // diff text kept there
const HUNK_LINES = 6000; // diff lines sent for one file
const KEEP_BYTES = 32 * 1024 * 1024; // earlier copies kept per task for Put back
const DONE_FOR_MS = 24 * 3_600_000; // a copy with everything decided is kept this long, so a rejection can be undone

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};
/** What's at a path, or null: also when a file is where one of its folders would be. */
const lstat = (full) => {
  try {
    return fs.lstatSync(full, { throwIfNoEntry: false }) ?? null;
  } catch (err) {
    if (err.code === 'ENOTDIR') return null;
    throw err;
  }
};
/** A file's text, when it's an ordinary text file whose every byte the text carries; else null. */
function asText(buf) {
  if (!buf || buf.length > LIMITS.textBytes || isBinary(buf)) return null;
  const text = buf.toString('utf8');
  return !text.includes('\0') && Buffer.from(text, 'utf8').equals(buf) ? text : null;
}
const readSmall = (full) => {
  const st = lstat(full);
  return st?.isFile() && st.size <= LIMITS.textBytes ? fs.readFileSync(full) : null;
};

// ── What's waiting ──

const hashes = new Map(); // full path -> { stat, hash }, so a file is read again only once it changed
async function hashOf(full) {
  const st = lstat(full);
  if (!st?.isFile()) return null;
  const stat = statOf(st).join(':');
  const hit = hashes.get(full);
  if (hit?.stat === stat) return hit.hash;
  const hash = await sha1File(full);
  if (hashes.size > 20_000) hashes.clear();
  hashes.set(full, { stat, hash });
  return hash;
}

/** Every file that differs between the copy and its start: [{ path, change, before, after, v, secret }]. */
async function pendingOf(ws) {
  const p = placeOf(ws);
  if (!fs.existsSync(p.base) || !fs.existsSync(p.work)) throw new HttpError(410, 'The separate copy isn’t there any more, so its changes can’t be shown.');
  const start = readStart(ws);
  const now = await walk(p.work, { files: WS_LIMITS.files * 3, dirs: WS_LIMITS.dirs * 3 });
  const unseen = (rel) => {
    if (now.unreadable.has('') || now.unreadable.has(rel)) return true;
    for (let i = rel.lastIndexOf('/'); i > 0; i = rel.lastIndexOf('/', i - 1)) if (now.unreadable.has(rel.slice(0, i))) return true;
    return false;
  };
  const files = [];
  for (const rel of [...new Set([...start.files.keys(), ...now.files.keys()])].sort()) {
    const was = start.files.has(rel);
    const is = now.files.get(rel);
    if (was && is && start.files.get(rel)?.join(':') === is.stat.join(':')) continue;
    if (!is && (now.over || unseen(rel))) continue; // not seen isn't deleted
    const before = was ? await hashOf(inside(p.base, rel)) : null;
    const after = is ? await hashOf(inside(p.work, rel)) : null;
    if (before === after) continue;
    files.push({ path: rel, change: !before ? 'added' : !after ? 'deleted' : 'changed', before, after, v: `${before ?? '-'}:${after ?? '-'}`, secret: isSecretFile(rel) });
  }
  return { files, start, now, partial: Boolean(now.over || now.unreadable.size) };
}
const revOf = (files) => sha1(files.map((f) => `${f.path}\0${f.v}`).join('\n')).slice(0, 16);

/** How your folder's file stands to the one the AI started from: { ok }, { same } (already as the AI has it) or a conflict. */
async function standing(ws, f) {
  const full = target(ws.folder, f.path);
  if (!full) return { conflict: 'blocked', why: 'a link, or something else, is in the way of its place in your folder', now: null };
  const st = lstat(full);
  if (st && !st.isFile()) return { conflict: 'blocked', why: 'something else with this name is in your folder now', now: null, full };
  const now = st ? await hashOf(full) : null;
  if (st && f.change === 'added') {
    // On Windows a file the AI renamed only in upper and lower case is still there under its old name: not the same file
    // as the new one yet, or accepting the old name's removal afterwards would delete the only copy.
    const rel = path.relative(ws.folder, fs.realpathSync.native(full)).split(path.sep).join('/');
    if (rel !== f.path && rel.toLowerCase() === f.path.toLowerCase() && lstat(inside(placeOf(ws).base, rel))) {
      return { conflict: 'blocked', why: `your folder still has it as ${rel}. Decide on ${rel} first`, now: null, full };
    }
  }
  if (now === f.after) return { same: true, now, full };
  if (now === f.before) return { ok: true, now, full };
  const conflict = f.change === 'added' ? 'exists' : now ? 'changed' : 'gone';
  return { conflict, now, full, why: { exists: 'your folder already has a file with this name', changed: 'you or another program changed it since the AI started', gone: 'it’s no longer in your folder' }[conflict] };
}

const CONFLICT_TEXT = 'This file isn’t what the AI started from any more. Choose what to do with it.';

/** Before and after of one waiting file, as text when both are ordinary text. */
function textsOf(ws, f) {
  if (f.secret) return null;
  const p = placeOf(ws);
  const before = f.before ? asText(readSmall(inside(p.base, f.path))) : '';
  const after = f.after ? asText(readSmall(inside(p.work, f.path))) : '';
  return before == null || after == null ? null : { before, after };
}
const noDiff = (ws, f) => {
  if (f.secret) return 'Contents not shown: files like this often hold passwords or keys';
  const p = placeOf(ws);
  const big = [f.before && inside(p.base, f.path), f.after && inside(p.work, f.path)].some((x) => x && (lstat(x)?.size ?? 0) > LIMITS.textBytes);
  return big ? 'Too large to compare line by line' : 'Binary file, or not plain text';
};

const counted = new Map(); // v -> { added, removed, hunks }
function countsOf(ws, f) {
  const key = `${ws.id}:${f.path}:${f.v}`;
  if (counted.has(key)) return counted.get(key);
  const t = textsOf(ws, f);
  const hunks = t ? hunksOf(t.before, t.after) : null;
  const out = hunks ? { added: hunks.reduce((n, h) => n + h.added, 0), removed: hunks.reduce((n, h) => n + h.removed, 0), parts: hunks.length } : { added: null, removed: null, parts: 0, note: noDiff(ws, f) };
  if (counted.size > 5000) counted.clear();
  counted.set(key, out);
  return out;
}

const decidedRows = (id) => db.prepare('SELECT path, change, state, note, took, passed, can_undo, at FROM workspace_files WHERE workspace_id = ? ORDER BY path').all(id);

/** What changed in the copy outside the part that's reviewed: generated folders, or files beside the one worked in. */
async function outside(ws, scan) {
  const { start, now } = scan;
  const out = now.skipped.filter((d) => !start.skipped.includes(d)).map((d) => `${d}/`);
  if (ws.kind === 'git') {
    const known = new Set(start.status);
    const pre = ws.data.sub ? `${ws.data.sub}/` : '';
    for (const p of await copyStatus(ws)) {
      if (known.has(p)) continue;
      const rel = p.startsWith(pre) ? p.slice(pre.length) : null;
      if (rel != null && (start.files.has(rel) || now.files.has(rel))) continue; // reviewed
      if (rel != null && out.some((d) => rel.startsWith(d))) continue;
      if (now.links.includes(rel)) continue;
      out.push(rel ?? `(outside the folder) ${p}`);
    }
  }
  out.push(...now.links.map((l) => `${l} (a link)`));
  return out;
}

// ── The record kept with the task ──

const label = (ws) => ({ mode: ws.mode, kind: ws.kind, folder: ws.folder, branch: ws.data.branch ?? null, base: ws.data.base_commit ?? null });

/** Writes down how the review stands, to look at later and for backups. `scan` is reused when the caller has one. */
async function record(ws, scan = null) {
  let files = [];
  let more = 0;
  if (LIVE.includes(ws.state) || scan) {
    const s = scan ?? await pendingOf(ws);
    ws.pending = LIVE.includes(ws.state) ? s.files.length : 0;
    files = s.files.map((f) => ({ path: f.path, change: f.change, state: 'pending', f }));
  }
  const waiting = new Set(files.map((f) => f.path));
  files.push(...decidedRows(ws.id).filter((r) => !waiting.has(r.path)).map((r) => ({ path: r.path, change: r.change, state: r.state, note: r.note })));
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  if (files.length > SHOWN) {
    more = files.length - SHOWN;
    files = files.slice(0, SHOWN);
  }
  let room = RECORD_DIFF;
  const list = files.map(({ f, ...x }) => {
    if (!f) return x;
    const c = countsOf(ws, f);
    const t = room > 0 ? textsOf(ws, f) : null;
    const diff = t ? diffLines(hunksOf(t.before, t.after)) : null;
    const fits = diff != null && diff.length <= Math.min(room, 200_000);
    if (fits) room -= diff.length;
    return { ...x, added: c.added, removed: c.removed, note: c.note ?? null, diff: fits ? diff : null };
  });
  saveWorkspace(ws);
  if (ws.task_id) {
    // A diff already written down stays when its file is decided: that's what you decided on.
    const old = new Map((parse(db.prepare('SELECT data FROM reviews WHERE task_id = ?').get(ws.task_id)?.data)?.files ?? []).map((x) => [x.path, x]));
    const kept = list.map((x) => (x.state === 'pending' || !old.has(x.path) ? x : { ...x, added: x.added ?? old.get(x.path).added, removed: x.removed ?? old.get(x.path).removed, diff: old.get(x.path).diff ?? null }));
    writeRecord(ws, { ...label(ws), files: kept, more });
  }
}
function writeRecord(ws, data) {
  if (!ws.task_id) return;
  db.prepare(`INSERT INTO reviews(task_id, workspace_id, state, pending, data, updated_at) VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET workspace_id = excluded.workspace_id, state = excluded.state, pending = excluded.pending, data = excluded.data, updated_at = excluded.updated_at`)
    .run(ws.task_id, ws.id, ws.state, ws.pending, JSON.stringify(data), nowIso());
}
const diffLines = (hunks) => hunks.map((h) => [h.header, ...h.lines.map((l) => `${l.op}${l.text}`)].join('\n')).join('\n');

/** Ends a review: its copy is removed and what became of it stays on the task. */
async function finalize(ws, state) {
  ws.state = state;
  ws.pending = 0;
  await record(ws);
  await removeCopy(ws);
  if (ws.data.branch && state !== 'kept') ws.data.branch_gone = true;
  saveWorkspace(ws);
}

// ── A run's start and end ──

/** The AI goes on in a copy it (or an earlier task) already worked in. What you rejected stays out. */
export function continueIn(ws) {
  const p = placeOf(ws);
  if (!fs.existsSync(p.work) || !fs.existsSync(p.base)) throw new HttpError(410, 'The separate copy this task was to go on in isn’t there any more.');
  fs.rmSync(p.rejected, { recursive: true, force: true });
  db.prepare('UPDATE workspace_files SET can_undo = 0 WHERE workspace_id = ?').run(ws.id);
  saveWorkspace(ws, { state: 'working' });
}

/** The folder a task needs to itself: the one it changes, which for a separate copy is that copy once it's made. */
export function folderToHold(work) {
  const ws = work?.workspace ? getWorkspace(work.workspace) : null;
  return !ws ? work?.folder ?? null : needsFolder(ws) ? ws.folder : workFolder(ws);
}

/**
 * Makes the copy a task works in, or goes on in the one it was given, and passes the hold on your folder to the copy:
 * from then on your folder is free for other work. Resolves the folder the AI works in.
 */
export async function enterCopy(work, taskId, lock, signal) {
  const ws = getWorkspace(work.workspace);
  if (!ws) throw new HttpError(410, 'The separate copy this task was to work in isn’t there any more.');
  if (ws.state === 'open') continueIn(ws);
  else if (ws.state !== 'working') { // 'working': handed over from an AI that couldn't start
    await makeCopy(ws, { signal });
    const mine = claimFolder(workFolder(ws), taskId);
    releaseFolder(lock.hold);
    lock.hold = mine;
  }
  return workFolder(ws);
}

/** What a run changed: in a separate copy it waits for your review, in your folder it's listed (changes.js). */
export function keepResults(taskId, work) {
  if (!work.workspace) return recordChanges(taskId);
  forgetChanges(taskId);
  return finishRun(work.workspace);
}

/** When the AI has stopped, however it ended: what it changed waits for you. Nothing changed: the copy goes. */
export async function finishRun(id) {
  const ws = getWorkspace(id);
  if (!ws || !['working', 'new', 'preparing'].includes(ws.state)) return null;
  if (ws.state !== 'working') {
    // It never got as far as working: no copy, or one only half made.
    await removeCopy(ws);
    saveWorkspace(ws, { state: 'none' });
    return ws;
  }
  try {
    ws.state = 'open';
    const scan = await pendingOf(ws);
    ws.data.partial = scan.partial || undefined;
    ws.data.unreviewed = await outside(ws, scan).then((l) => l.slice(0, 50), (err) => {
      console.error('[acc] review:', err.message);
      return ['(RunFex couldn’t check what else is in the copy)'];
    });
    if (!ws.data.unreviewed.length) delete ws.data.unreviewed;
    ws.pending = scan.files.length;
    if (!scan.files.length && !scan.partial && !ws.data.unreviewed && !decidedRows(ws.id).length) await finalize(ws, 'none');
    else await record(ws, scan);
  } catch (err) {
    // The copy is kept: what's in it may be worth having even if it can't be listed now.
    console.error('[acc] review:', err.message);
    ws.pending = Math.max(1, ws.pending);
    ws.data.problem = 'RunFex couldn’t list the changes when the task ended. Opening the review tries again.';
    saveWorkspace(ws);
    writeRecord(ws, { ...label(ws), files: [], more: 0 });
  }
  return ws;
}

/** A queued task cancelled before it started: its copy was never made, or goes back to waiting for you. */
export function neverRan(id) {
  const ws = getWorkspace(id);
  if (ws?.state === 'new') saveWorkspace(ws, { state: 'none' });
  else if (ws) (ws.state === 'open' ? record(ws) : finishRun(id)).catch((err) => console.error('[acc] review:', err.message));
}

/** After a start: runs that were cut off are looked at, and copies nothing is waiting in are removed. */
export async function recoverWorkspaces() {
  for (const { id, info } of strayCopies()) {
    // Made while an earlier copy of the database was in use (a recovery point, say): shown again, not lost.
    const now = nowIso();
    db.prepare("INSERT INTO workspaces(id, task_id, folder, mode, kind, state, pending, data, created_at, updated_at) VALUES(?, NULL, ?, ?, ?, 'working', 0, ?, ?, ?)")
      .run(id, info.folder, info.mode === 'branch' ? 'branch' : 'review', info.kind, JSON.stringify(info.data ?? {}), String(info.created_at ?? now), now);
  }
  for (const { id } of db.prepare("SELECT id FROM workspaces WHERE state IN ('new', 'preparing', 'working')").all()) await finishRun(id);
  for (const { id } of db.prepare("SELECT id FROM workspaces WHERE state = 'open'").all()) {
    const ws = getWorkspace(id);
    if (fs.existsSync(placeOf(ws).tree)) {
      // A follow-up that was still waiting to start took the review over without a record of its own.
      if (ws.task_id && !db.prepare('SELECT 1 FROM reviews WHERE task_id = ?').get(ws.task_id)) await record(ws).catch((err) => console.error('[acc] review:', err.message));
      continue;
    }
    saveWorkspace(ws, { state: 'gone', pending: 0 });
    db.prepare("UPDATE reviews SET state = 'gone', pending = 0 WHERE workspace_id = ?").run(id);
  }
  await tidyCopies();
}

/** Removes copies in which everything is decided, a day after the last decision, and ones that couldn't be removed before. */
export async function tidyCopies(now = Date.now()) {
  for (const { id } of db.prepare("SELECT id FROM workspaces WHERE state = 'open' AND pending = 0 AND updated_at < ?").all(new Date(now - DONE_FOR_MS).toISOString())) {
    const ws = getWorkspace(id);
    if (busy.has(id) || isUnresolved(ws) || ws.data.problem) continue;
    try {
      if ((await pendingOf(ws)).files.length) await record(ws); // changed by hand since
      else await finalize(ws, endState(ws));
    } catch (err) {
      console.error('[acc] review:', err.message);
    }
  }
  for (const { id } of db.prepare("SELECT id FROM workspaces WHERE json_extract(data, '$.leftover') = 1").all()) {
    const ws = getWorkspace(id);
    if (LIVE.includes(ws.state)) continue;
    await removeCopy(ws);
    saveWorkspace(ws);
  }
}

const endState = (ws) => {
  const rows = decidedRows(ws.id);
  return ws.data.kept ? 'kept' : rows.some((r) => ['applied', 'partly', 'beside'].includes(r.state)) ? 'applied' : rows.length ? 'rejected' : 'none';
};

// ── Showing it ──

const engineNote = (ws) => {
  const t = ws.task_id ? db.prepare('SELECT id, name, status, runner, detail FROM tasks WHERE id = ?').get(ws.task_id) : null;
  if (!t) return null;
  const d = parse(t.detail);
  const labels = t.runner === 'team' ? [...new Set((d?.stages ?? []).filter((s) => EDITS.includes(s.role) && s.status === 'done').map((s) => s.engine_label))] : [];
  return { id: t.id, name: t.name, status: t.status, by: t.runner === 'team' ? labels.join(' and ') || 'AI team' : listEngines().find((e) => e.id === t.runner)?.label ?? t.runner };
};

function open(id, { idle = true } = {}) {
  const ws = getWorkspace(id);
  if (!ws) throw new HttpError(404, 'That review no longer exists.');
  if (idle && ['new', 'preparing', 'working'].includes(ws.state)) throw new HttpError(409, 'An AI is still working in this copy. Review its changes when it’s done.');
  return ws;
}

/** The review as the panel shows it. The lines themselves come file by file (reviewFile). */
export async function getReview(id) {
  const ws = open(id, { idle: false });
  const out = {
    id: ws.id, state: ws.state, task: engineNote(ws), name: ws.data.name ?? null, created_at: ws.created_at, updated_at: ws.updated_at, ...label(ws),
    from_branch: ws.data.from_branch ?? null, detached: ws.kind === 'git' && !ws.data.from_branch, include: ws.data.include !== false, dirty: ws.data.dirty ?? 0, included: ws.data.included ?? 0,
    plain_why: ws.data.plain_why ?? null, left_out: ws.data.left_out ?? null, commit: ws.data.commit ?? null,
    copy: LIVE.includes(ws.state) && ws.state !== 'new' ? placeOf(ws).work : null,
    working: ['new', 'preparing', 'working'].includes(ws.state), unreviewed: ws.data.unreviewed ?? [], partial: Boolean(ws.data.partial), files: [], decided: decidedRows(ws.id), rev: null, blocked: null,
  };
  if (ws.state !== 'open') {
    const kept = ws.task_id ? parse(db.prepare('SELECT data FROM reviews WHERE task_id = ?').get(ws.task_id)?.data) : null;
    if (!out.working && kept) out.record = { files: kept.files ?? [], more: kept.more ?? 0 };
    return out;
  }
  if (!folderThere(ws)) out.blocked = 'Your folder isn’t there any more, or has moved, so nothing can be applied. You can still save the changes as a patch.';
  const scan = await pendingOf(ws);
  for (const f of scan.files) {
    const s = out.blocked ? { ok: true } : await standing(ws, f);
    const c = countsOf(ws, f);
    out.files.push({
      path: f.path, change: f.change, v: f.v, secret: f.secret, added: c.added, removed: c.removed, parts: c.parts, note: c.note ?? null,
      same: Boolean(s.same), conflict: s.conflict ? { kind: s.conflict, why: s.why, seen: s.now, kept: !s.now || (Boolean(ws.task_id) && canKeep(f, s.full)) } : null,
      put_back: Boolean(ws.task_id) && (f.change === 'added' || canKeep(f, inside(placeOf(ws).base, f.path))),
    });
  }
  out.rev = revOf(scan.files);
  if (scan.files.length !== ws.pending || ws.data.problem) {
    delete ws.data.problem;
    await record(ws, scan);
  }
  return out;
}
/** Whether what's in this file now could be kept, so that replacing it can be undone. */
const canKeep = (f, full) => !f.secret && Boolean(full) && asText(readSmall(full)) != null;

function folderThere(ws) {
  try {
    const real = fs.realpathSync.native(ws.folder);
    return samePath(real, ws.folder) && fs.statSync(real).isDirectory();
  } catch {
    return false;
  }
}

async function oneFile(ws, rel, v = null) {
  const f = (await pendingOf(ws)).files.find((x) => x.path === rel);
  if (!f) throw new HttpError(409, 'This file isn’t waiting for a decision any more. Look at the review again.');
  if (v != null && v !== f.v) throw new HttpError(409, 'This file changed while you were looking at it. Look at it again before you decide.');
  return f;
}

/** One waiting file: its diff in parts, or with `side` the whole original or proposed text. */
export async function reviewFile(id, rel, side = null) {
  const ws = open(id);
  if (ws.state !== 'open') throw new HttpError(409, 'This review is finished.');
  const f = await oneFile(ws, String(rel));
  const texts = textsOf(ws, f);
  if (side) {
    if (!['original', 'proposed'].includes(side)) throw new HttpError(400, 'Choose the original or the proposed file.');
    if (!(side === 'original' ? f.before : f.after)) throw new HttpError(404, side === 'original' ? 'The AI added this file, so there’s no original.' : 'The AI deleted this file.');
    if (!texts) throw new HttpError(400, `${noDiff(ws, f)}.`);
    return { path: f.path, side, text: side === 'original' ? texts.before : texts.after };
  }
  if (!texts) return { path: f.path, v: f.v, change: f.change, hunks: [], note: noDiff(ws, f) };
  let left = HUNK_LINES;
  const hunks = hunksOf(texts.before, texts.after).map((h, i) => {
    left -= h.lines.length;
    return left >= 0 || i === 0 ? { i, header: h.header, added: h.added, removed: h.removed, lines: h.lines.slice(0, HUNK_LINES).map((l) => [l.op, l.text, l.end]), cut: h.lines.length > HUNK_LINES } : { i, header: h.header, added: h.added, removed: h.removed, lines: [], cut: true };
  });
  return { path: f.path, v: f.v, change: f.change, hunks, note: hunks.length ? null : 'An empty file' };
}

// ── Writing into your folder ──

const entry = (buf, rel) => {
  if (!buf) return null;
  const text = isSecretFile(rel) ? null : asText(buf);
  return { size: buf.length, hash: buf.length > LIMITS.hashBytes ? null : sha1(buf), text, exact: text != null, binary: isBinary(buf), large: buf.length > LIMITS.hashBytes };
};

/**
 * Puts a file on the task's list of changes, with what it held before the first time it was touched. `yours`: you edited
 * it after a part of it was applied, and it's being replaced all the same, so your version is what Put back returns.
 */
function noteChange(taskId, rel, before, after, yours = false) {
  const old = db.prepare('SELECT * FROM task_changes WHERE task_id = ? AND path = ?').get(taskId, rel);
  let a = entry(before, rel);
  if (old && !old.restored_at && !(yours && a?.exact)) {
    a = old.change === 'added' ? null : { size: 0, hash: old.before_hash, text: old.before_text, exact: old.before_text != null, binary: Boolean(old.binary), large: old.before_text == null && !old.binary };
  }
  const b = entry(after, rel);
  db.prepare('DELETE FROM task_changes WHERE task_id = ? AND path = ?').run(taskId, rel);
  if (!a && !b) return old ?? null;
  const used = db.prepare('SELECT COALESCE(SUM(LENGTH(CAST(before_text AS BLOB))), 0) AS kept, COALESCE(SUM(LENGTH(diff)), 0) AS diffs FROM task_changes WHERE task_id = ?').get(taskId);
  const { rows } = describeChanges([{ path: rel, change: !a ? 'added' : !b ? 'deleted' : 'changed', a, b }], { ...LIMITS, keepBytes: KEEP_BYTES - used.kept, diffBytes: LIMITS.diffBytes - used.diffs });
  const r = rows[0];
  db.prepare('INSERT INTO task_changes(task_id, path, change, added, removed, binary, diff, note, before_hash, after_hash, before_text) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(taskId, r.path, r.change, r.added, r.removed, r.binary ? 1 : 0, r.diff, r.note, r.before_hash, r.after_hash, r.before_text);
  return old ?? null;
}
function undoNote(taskId, rel, old) {
  db.prepare('DELETE FROM task_changes WHERE task_id = ? AND path = ?').run(taskId, rel);
  if (!old) return;
  const keys = Object.keys(old);
  db.prepare(`INSERT INTO task_changes(${keys.join(', ')}) VALUES(${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => old[k]));
}
/** The task's summary of changes, from the files on its list. */
function noteSummary(ws, newDirs = []) {
  const t = db.prepare('SELECT changes FROM tasks WHERE id = ?').get(ws.task_id);
  if (!t) return;
  const old = parse(t.changes);
  const n = db.prepare('SELECT COUNT(*) AS files, COALESCE(SUM(added), 0) AS added, COALESCE(SUM(removed), 0) AS removed, COUNT(restored_at) AS back FROM task_changes WHERE task_id = ?').get(ws.task_id);
  const now = nowIso();
  db.prepare('UPDATE tasks SET changes = ? WHERE id = ?').run(!n.files ? null : JSON.stringify({
    folder: ws.folder, files: n.files, added: n.added, removed: n.removed, more: 0, partial: false, from: old?.from ?? now, to: now, reviewed: true,
    new_dirs: [...new Set([...(old?.new_dirs ?? []), ...newDirs])].slice(0, LIMITS.newDirs), ...(n.back ? { put_back: { ...(old?.put_back ?? { at: now }), files: n.back } } : {}),
  }), ws.task_id);
}

/** Makes the folders a new file needs and names the ones that weren't there. */
function makeFolders(root, full) {
  const made = [];
  for (let d = path.dirname(full); d !== root && !lstat(d); d = path.dirname(d)) made.unshift(d);
  for (const d of made) fs.mkdirSync(d);
  return made.map((d) => path.relative(root, d).split(path.sep).join('/'));
}

/**
 * Writes one file's new contents (null deletes it) into your folder. `expected` is the checksum it must still have.
 * The note for Put back is made first: if RunFex stops in between, a note too many does no harm, one too few would.
 */
function putInFolder(ws, rel, buf, expected, mode, yours = false) {
  const full = target(ws.folder, rel);
  if (!full) throw new Conflict();
  const st = lstat(full);
  const was = st?.isFile() ? fs.readFileSync(full) : null;
  if ((st && !st.isFile()) || (was ? sha1(was) : null) !== expected) throw new Conflict();
  const made = buf ? makeFolders(ws.folder, full) : [];
  const old = ws.task_id ? tx(() => noteChange(ws.task_id, rel, was, buf, yours)) : null;
  try {
    if (buf) writeWhole(full, buf, expected, st ? st.mode & 0o777 : mode);
    else {
      if (currentHash(full) !== expected) throw new Conflict();
      if (st) fs.unlinkSync(full);
    }
  } catch (err) {
    if (ws.task_id) tx(() => undoNote(ws.task_id, rel, old));
    for (const d of made.reverse()) {
      try {
        fs.rmdirSync(inside(ws.folder, d));
      } catch {
        /* in use by now */
      }
    }
    throw err;
  }
  return made;
}

/** Folders of yours the AI deleted along with everything in them go too, once they're empty. */
function dropEmptied(ws, rel, start) {
  const { work } = placeOf(ws);
  for (let i = rel.lastIndexOf('/'); i > 0; i = rel.lastIndexOf('/', i - 1)) {
    const d = rel.slice(0, i);
    if (!start.dirs.has(d) || lstat(inside(work, d))?.isDirectory()) return;
    try {
      const full = inside(ws.folder, d);
      if (!target(ws.folder, `${d}/x`) || fs.readdirSync(full).length) return;
      fs.rmdirSync(full);
    } catch {
      return;
    }
  }
}

/** From now on this is what the copy is compared with. `buf` null: the file isn't there. */
function setBase(ws, start, rel, buf) {
  const p = placeOf(ws);
  const b = inside(p.base, rel);
  if (buf) {
    if (lstat(b)?.isDirectory()) fs.rmSync(b, { recursive: true }); // a file where a folder was, which is empty by now
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.writeFileSync(`${b}.runfex-new`, buf);
    fs.renameSync(`${b}.runfex-new`, b);
    const st = lstat(inside(p.work, rel));
    start.files.set(rel, st?.isFile() && currentHash(inside(p.work, rel)) === sha1(buf) ? statOf(st) : null);
  } else {
    fs.rmSync(b, { force: true });
    start.files.delete(rel);
  }
}

// ── Deciding ──

const busy = new Set();
/** One thing at a time per review, with your folder held while files are written into it. */
async function alone(id, fn, { folder = false } = {}) {
  const ws = open(id);
  if (ws.state !== 'open') throw new HttpError(409, 'This review is finished.');
  if (busy.has(id)) throw new HttpError(409, 'RunFex is still working on this review. Try again in a moment.');
  let hold = null;
  if (folder) {
    if (!folderThere(ws)) throw new HttpError(400, 'Your folder isn’t there any more, or has moved, so nothing was changed.');
    let taken;
    try {
      taken = folderBusy(ws.folder, { strict: true });
    } catch {
      throw new HttpError(409, 'RunFex couldn’t check whether this folder is in use. Try again when it’s accessible.');
    }
    if (taken) throw new HttpError(409, 'Another task is working in this folder. Apply these changes when it finishes.');
    hold = claimFolder(ws.folder, ws.task_id);
  }
  busy.add(id);
  try {
    return await fn(ws);
  } finally {
    busy.delete(id);
    releaseFolder(hold);
  }
}

function decided(ws, f, state, { note = null, undo = false, took = null, passed = null } = {}) {
  db.prepare(`INSERT INTO workspace_files(workspace_id, path, change, state, note, took, passed, can_undo, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id, path) DO UPDATE SET change = excluded.change, state = excluded.state, note = excluded.note, took = excluded.took, passed = excluded.passed, can_undo = excluded.can_undo, at = excluded.at`)
    .run(ws.id, f.path, f.change, state, note, took ?? 0, passed ?? 0, undo ? 1 : 0, nowIso());
}
const rowOf = (ws, rel) => db.prepare('SELECT * FROM workspace_files WHERE workspace_id = ? AND path = ?').get(ws.id, rel);

const reason = (err) => (err instanceof Conflict ? CONFLICT_TEXT : PROBLEMS[err.code] ? `Couldn’t change it: ${PROBLEMS[err.code]}.` : err.message);

/** Takes a whole file over. `expected`: what your folder has to hold for that. */
function applyFile(ws, start, f, expected) {
  const { work } = placeOf(ws);
  const buf = f.after ? fs.readFileSync(inside(work, f.path)) : null;
  if (buf && sha1(buf) !== f.after) throw new HttpError(409, 'This file changed while you were looking at it. Look at it again before you decide.');
  const made = putInFolder(ws, f.path, buf, expected, f.after ? fs.statSync(inside(work, f.path)).mode & 0o777 : 0, expected !== f.before);
  if (!buf) dropEmptied(ws, f.path, start);
  finishFile(ws, start, f, buf);
  return made;
}
function finishFile(ws, start, f, buf) {
  const full = target(ws.folder, f.path);
  if (full) fs.rmSync(partOf(full), { force: true }); // left when RunFex stopped just after writing it
  setBase(ws, start, f.path, buf);
  const r = rowOf(ws, f.path);
  decided(ws, f, r?.passed ? 'partly' : 'applied', { took: (r?.took ?? 0) + 1, passed: r?.passed ?? 0, undo: Boolean(r?.can_undo) });
}

/** Keeps what's rejected aside (the first time, so all of it comes back with Undo), then puts the copy back. */
function setAside(ws, rel) {
  const p = placeOf(ws);
  const from = inside(p.work, rel);
  const to = inside(p.rejected, rel);
  if (!lstat(from)?.isFile() || lstat(to)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}
/** Removes a link or junction itself, never what it points to. */
function dropLink(at) {
  if (!lstat(at)?.isSymbolicLink()) return;
  try {
    fs.unlinkSync(at);
  } catch {
    fs.rmdirSync(at); // a junction, where unlink doesn't take one
  }
}
function writeCopy(ws, start, rel, buf) {
  const { work } = placeOf(ws);
  const full = inside(work, rel);
  // Reviewed files are never links, so one in the way was made by the AI and could lead out of the copy.
  for (let i = rel.indexOf('/'); i > 0; i = rel.indexOf('/', i + 1)) dropLink(inside(work, rel.slice(0, i)));
  dropLink(full);
  if (buf) {
    // The AI can have put a file where one of its folders was, or a folder where the file was.
    const parts = rel.split('/');
    const inWay = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')).find((d) => lstat(inside(work, d))?.isFile()) ?? (lstat(full)?.isDirectory() ? rel : null);
    if (inWay) throw new HttpError(409, inWay === rel ? `A folder called ${rel} is in its place. Decide on what’s in it first.` : `A file called ${inWay} is in its place. Decide on that one first.`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buf);
  } else {
    if (lstat(full)) fs.rmSync(full, { force: true });
    // A folder that only held this goes too.
    for (let i = rel.lastIndexOf('/'); i > 0 && !start.dirs.has(rel.slice(0, i)); i = rel.lastIndexOf('/', i - 1)) {
      try {
        fs.rmdirSync(inside(work, rel.slice(0, i)));
      } catch {
        break; // something else is in it
      }
    }
  }
  if (start.files.has(rel)) start.files.set(rel, null); // compared by contents from here on
}
function rejectFile(ws, start, f, note = null) {
  setAside(ws, f.path);
  writeCopy(ws, start, f.path, f.before ? fs.readFileSync(inside(placeOf(ws).base, f.path)) : null);
  const r = rowOf(ws, f.path);
  decided(ws, f, r?.took ? 'partly' : 'rejected', { note, took: r?.took ?? 0, passed: (r?.passed ?? 0) + 1, undo: true });
}

/** A free name next to the file: "notes (RunFex).txt". */
function besideName(ws, rel) {
  const at = rel.lastIndexOf('/') + 1;
  const { name, ext } = path.posix.parse(rel.slice(at));
  for (let n = 1; n < 100; n++) {
    const p = `${rel.slice(0, at)}${name} (RunFex${n > 1 ? ` ${n}` : ''})${ext}`;
    const full = target(ws.folder, p);
    if (!full) throw new HttpError(409, 'A link, or something else, is in the way of its place in your folder.');
    if (!lstat(full)) return p;
  }
  throw new HttpError(409, 'There are too many copies of this file next to it already.');
}

/** After any decision: writes it down, and ends the review when nothing is left that you could still change. */
async function settle(ws, start) {
  writeStart(ws, start);
  const scan = await pendingOf(ws);
  const rows = decidedRows(ws.id);
  if (!scan.files.length && !scan.partial && !ws.data.unreviewed?.length && rows.length && !rows.some((r) => r.can_undo)) {
    await finalize(ws, endState(ws));
    return;
  }
  await record(ws, scan);
}
const DECISIONS = ['accept', 'reject', 'undo', 'mine', 'theirs', 'beside'];

/**
 * Your decision on one file. `v` is the version of it you were looking at; `hunk` limits accept or reject to one part.
 * For a conflict: 'mine' keeps your file, 'theirs' takes the AI's over the one you were shown (`seen`), 'beside' saves
 * the AI's next to it.
 */
export function decide(id, { path: rel, v, hunk = null, action, seen = null } = {}) {
  if (typeof rel !== 'string' || !DECISIONS.includes(action)) throw new HttpError(400, 'Choose a file and what to do with it.');
  if (hunk != null && (!Number.isInteger(hunk) || hunk < 0 || !['accept', 'reject'].includes(action))) throw new HttpError(400, 'Choose a part of the file to accept or reject.');
  const writes = ['accept', 'theirs', 'beside'].includes(action);
  return alone(id, async (ws) => {
    const start = readStart(ws);
    if (action === 'undo') {
      const r = rowOf(ws, rel);
      const saved = inside(placeOf(ws).rejected, r ? rel : 'x');
      if (!r?.can_undo) throw new HttpError(409, 'There’s nothing to undo for this file.');
      if (r.change === 'deleted') writeCopy(ws, start, rel, null);
      else {
        if (!lstat(saved)) throw new HttpError(409, 'What you rejected isn’t kept any more.');
        writeCopy(ws, start, rel, fs.readFileSync(saved));
        fs.rmSync(saved, { force: true });
      }
      if (r.took) decided(ws, r, 'applied', { took: r.took });
      else db.prepare('DELETE FROM workspace_files WHERE workspace_id = ? AND path = ?').run(ws.id, rel);
      await settle(ws, start);
      return getReview(id);
    }
    if (typeof v !== 'string') throw new HttpError(400, 'Look at the file first.');
    const f = await oneFile(ws, rel, v);
    let made = [];
    if (action === 'reject' || action === 'mine') {
      if (hunk == null) rejectFile(ws, start, f, action === 'mine' ? 'You kept your version' : null);
      else {
        const { t, h } = part(ws, f, hunk);
        setAside(ws, rel);
        writeCopy(ws, start, rel, Buffer.from(withoutHunk(t.before, t.after, h), 'utf8'));
        const r = rowOf(ws, rel);
        decided(ws, f, r?.took ? 'partly' : 'rejected', { took: r?.took ?? 0, passed: (r?.passed ?? 0) + 1, undo: true });
      }
      await settle(ws, start);
      return getReview(id);
    }
    const s = await standing(ws, f);
    try {
      if (action === 'accept') {
        if (s.conflict) throw new Conflict();
        if (hunk != null && !s.same) {
          const { t, h } = part(ws, f, hunk);
          const merged = Buffer.from(withHunk(t.before, t.after, h), 'utf8');
          made = putInFolder(ws, rel, merged, f.before, 0o644);
          setBase(ws, start, rel, merged);
          const r = rowOf(ws, rel);
          decided(ws, f, r?.passed ? 'partly' : 'applied', { took: (r?.took ?? 0) + 1, passed: r?.passed ?? 0, undo: Boolean(r?.can_undo) });
        } else if (s.same) finishFile(ws, start, f, f.after ? fs.readFileSync(inside(placeOf(ws).work, rel)) : null);
        else made = applyFile(ws, start, f, f.before);
      } else if (s.conflict === 'blocked') throw new HttpError(409, `Couldn’t write it: ${s.why}. Keep yours, or move that out of the way first.`);
      else if (action === 'theirs') {
        if ((seen ?? null) !== s.now) throw new HttpError(409, 'Your file changed again while you were looking. Look at it again before you decide.');
        made = applyFile(ws, start, f, s.now);
      } else {
        if (!f.after) throw new HttpError(400, 'The AI deleted this file, so there’s nothing to save next to yours.');
        const name = besideName(ws, rel);
        const { work } = placeOf(ws);
        const buf = fs.readFileSync(inside(work, rel));
        made = putInFolder(ws, name, buf, null, fs.statSync(inside(work, rel)).mode & 0o777);
        setBase(ws, start, rel, buf);
        decided(ws, f, 'beside', { note: `Saved as ${name}` });
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(409, reason(err));
    } finally {
      if (ws.task_id) noteSummary(ws, made);
    }
    await settle(ws, start);
    return getReview(id);
  }, { folder: writes });
}

function part(ws, f, i) {
  const t = f.change === 'changed' ? textsOf(ws, f) : null;
  const h = t ? hunksOf(t.before, t.after)[i] : null;
  if (!h) throw new HttpError(400, 'This file can only be accepted or rejected as a whole.');
  return { t, h };
}

/** What has to go goes first, so a folder can take a file's place and the other way round. The other way round to undo that. */
const ORDER = { deleted: 0, changed: 1, added: 2 };
const goneFirst = (a, b) => ORDER[a.change] - ORDER[b.change] || (a.path < b.path ? -1 : 1);

/** Accepts or rejects everything still waiting. `rev` is the review you were looking at. Conflicts stay for you to decide. */
export function decideAll(id, { action, rev } = {}) {
  if (!['accept', 'reject'].includes(action)) throw new HttpError(400, 'Choose to accept or reject.');
  return alone(id, async (ws) => {
    const start = readStart(ws);
    const { files } = await pendingOf(ws);
    if (rev !== revOf(files)) throw new HttpError(409, 'Something in this review changed while you were looking at it. Look at it again before you decide.');
    const left = [];
    let done = 0;
    let made = [];
    try {
      for (const f of [...files].sort(action === 'accept' ? goneFirst : (a, b) => goneFirst(b, a))) {
        try {
          if (action === 'reject') rejectFile(ws, start, f);
          else {
            const s = await standing(ws, f);
            if (s.conflict) {
              left.push({ path: f.path, why: s.why });
              continue;
            }
            if (s.same) finishFile(ws, start, f, f.after ? fs.readFileSync(inside(placeOf(ws).work, f.path)) : null);
            else made = made.concat(applyFile(ws, start, f, f.before));
          }
          done++;
        } catch (err) {
          left.push({ path: f.path, why: reason(err) });
          if (['ENOSPC', 'EROFS'].includes(err.code)) break;
        }
      }
    } finally {
      if (action === 'accept' && ws.task_id) noteSummary(ws, made);
    }
    if (action === 'accept' && done) {
      const integ = ws.task_id ? db.prepare('SELECT integration_id AS i FROM tasks WHERE id = ?').get(ws.task_id)?.i : null;
      addEvent(integ ?? null, 'review', `Applied ${done} reviewed file${done === 1 ? '' : 's'}${ws.data.name ? ` from “${ws.data.name}”` : ''}`);
    }
    await settle(ws, start);
    return { ...(await getReview(id)), done, left };
  }, { folder: action === 'accept' });
}

// ── The other ways out ──

/**
 * Commits what the AI made on the copy's own branch, and removes the copy so you can switch to the branch. Your branch,
 * index and files stay as they are, and nothing is pushed. No hooks, signing or filters run.
 */
export function keepAsBranch(id) {
  return alone(id, async (ws) => {
    if (ws.kind !== 'git') throw new HttpError(400, 'Only a copy made from a Git repository can be kept as a branch.');
    const { tree } = placeOf(ws);
    const d = ws.data;
    const opts = { gitDir: d.git_dir, workTree: tree };
    const start = readStart(ws);
    const scan = await pendingOf(ws);
    const at = (rel) => (d.sub ? `${d.sub}/${rel}` : rel);
    const waiting = scan.files.filter((f) => !f.secret);
    const paths = new Set([
      ...waiting.map((f) => at(f.path)),
      ...decidedRows(ws.id).filter((r) => ['applied', 'partly', 'beside', 'kept'].includes(r.state) && !isSecretFile(r.path)).map((r) => at(r.path)),
      ...start.included,
    ]);
    if (!paths.size) throw new HttpError(400, scan.files.length ? 'Only files that may hold passwords or keys changed, and RunFex doesn’t commit those.' : 'There’s nothing to keep as a branch.');
    const list = `${[...paths].join('\0')}\0`;
    const filtered = (await git(tree, ['check-attr', '-z', '--stdin', 'filter'], { ...opts, input: list })).split('\0');
    for (let i = 0; i + 2 < filtered.length; i += 3) {
      if (!['unspecified', 'unset'].includes(filtered[i + 2])) throw new HttpError(400, `${filtered[i]} goes through a Git filter (${filtered[i + 2]}), which RunFex doesn’t run. Accept the changes and commit them yourself instead.`);
    }
    const head = (await git(tree, ['symbolic-ref', '--quiet', 'HEAD'], { ...opts, allowFail: true }))?.trim();
    if (head !== `refs/heads/${d.branch}`) throw new HttpError(409, `The separate folder is no longer on ${d.branch}. Commit there yourself, or accept the changes.`);
    const parent = (await git(tree, ['rev-parse', '--verify', head], opts)).trim();
    await git(tree, ['read-tree', parent], opts);
    await git(tree, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { ...opts, input: list });
    const made = (await git(tree, ['write-tree'], opts)).trim();
    if (made === (await git(tree, ['rev-parse', '--verify', `${parent}^{tree}`], opts)).trim()) throw new HttpError(400, 'There’s nothing to keep as a branch: it would be the same as the last commit.');
    const by = engineNote(ws)?.by ?? 'an AI';
    const title = String(d.name ?? 'Changes made by an AI').replace(/\s+/g, ' ').trim().slice(0, 72);
    const message = `${title}\n\nMade by ${by} through RunFex and not checked by it.${start.included.length ? `\nAlso holds ${start.included.length} file${start.included.length === 1 ? '' : 's'} that weren’t committed yet when the task started.` : ''}\n`;
    const known = await git(tree, ['var', 'GIT_AUTHOR_IDENT'], { ...opts, allowFail: true });
    const env = known === null ? { GIT_AUTHOR_NAME: 'RunFex', GIT_AUTHOR_EMAIL: 'runfex@localhost', GIT_COMMITTER_NAME: 'RunFex', GIT_COMMITTER_EMAIL: 'runfex@localhost' } : {};
    const commit = (await git(tree, ['commit-tree', made, '-p', parent, '-F', '-'], { ...opts, input: message, env })).trim();
    await git(tree, ['update-ref', '-m', 'RunFex: keep as a branch', head, commit, parent], opts);
    Object.assign(d, { kept: true, commit });
    for (const f of [...waiting].sort(goneFirst)) {
      setBase(ws, start, f.path, f.after ? fs.readFileSync(inside(placeOf(ws).work, f.path)) : null);
      decided(ws, f, 'kept', { note: `In ${d.branch}` });
    }
    db.prepare('UPDATE workspace_files SET can_undo = 0 WHERE workspace_id = ?').run(ws.id);
    await settle(ws, start);
    return { ...(await getReview(id)), kept_branch: d.branch, commit, secrets: scan.files.length - waiting.length, no_name: known === null };
  });
}

/** What's still waiting, as a patch file `git apply` takes in the folder. Files that can't be in one are named at its top. */
export async function reviewPatch(id) {
  const ws = open(id);
  if (ws.state !== 'open') throw new HttpError(409, 'This review is finished.');
  const p = placeOf(ws);
  const { files } = await pendingOf(ws);
  if (!files.length) throw new HttpError(400, 'Nothing is waiting, so there’s nothing to put in a patch.');
  const parts = [];
  const left = [];
  for (const f of files) {
    const t = textsOf(ws, f);
    if (!t) left.push(f.path);
    else parts.push(patchOf(f.path, f.before ? t.before : null, f.after ? t.after : null, { exec: Boolean(fs.statSync(inside(f.after ? p.work : p.base, f.path)).mode & 0o100) }));
  }
  if (!parts.length) throw new HttpError(400, 'None of these files can go in a patch: they’re binary, very large, or may hold passwords.');
  const line = (s) => String(s).replace(/[\r\n]+/g, ' ');
  const head = [`Made with RunFex${ws.data.name ? `: ${line(ws.data.name)}` : ''}`, ...(left.length ? [`Not in this patch (binary, very large, or may hold passwords): ${left.map(line).join(', ')}`] : [])];
  return { text: `${head.join('\n')}\n\n${parts.join('')}`, left, name: `runfex-${ws.id}.patch` };
}

/** Removes the copy with everything still waiting in it. Only when you said so (`confirm`). */
export function discard(id, { confirm = false } = {}) {
  if (confirm !== true) throw new HttpError(400, 'Confirm that the changes still waiting should be thrown away.');
  return alone(id, async (ws) => {
    const waiting = await pendingOf(ws).then((s) => s.files, () => []);
    for (const f of waiting) decided(ws, f, 'discarded');
    await finalize(ws, 'discarded');
    return getReview(id);
  });
}

/** Ends a review in which every file is decided. `confirm`: also when the copy holds something that wasn't reviewed. */
export function finish(id, { confirm = false } = {}) {
  return alone(id, async (ws) => {
    if ((await pendingOf(ws)).files.length) throw new HttpError(409, 'Some files are still waiting for a decision.');
    if (ws.data.unreviewed?.length && confirm !== true) throw new HttpError(409, 'The copy also holds files that weren’t part of the review. Confirm that they can go.');
    await finalize(ws, endState(ws));
    return getReview(id);
  });
}

// ── For the rest of the app ──

/** For a task's row and panel: { id, state, pending, … }, or null when it didn't work in a copy. */
export function reviewOfTask(taskId, { full = false } = {}) {
  const r = db.prepare(`SELECT r.workspace_id, r.state, r.pending, w.task_id AS held${full ? ', r.data' : ''} FROM reviews r LEFT JOIN workspaces w ON w.id = r.workspace_id WHERE r.task_id = ?`).get(Number(taskId));
  if (!r) return null;
  const live = r.held === Number(taskId);
  const next = !live && r.held ? db.prepare('SELECT id, name FROM tasks WHERE id = ?').get(r.held) : null;
  return {
    id: live ? r.workspace_id : null, state: live ? r.state : r.state === 'open' ? 'moved' : r.state, pending: live ? r.pending : 0,
    moved_to: r.state === 'open' && next ? next : null, imported: !r.workspace_id,
    ...(full ? { record: parse(r.data) } : {}),
  };
}

const STATES = ['open', 'applied', 'kept', 'rejected', 'discarded', 'none', 'gone'];
const FILE_STATES = ['pending', 'applied', 'partly', 'rejected', 'beside', 'kept', 'discarded'];
/** For a backup: how each task's review stood. Nothing in it leads back to a copy. */
export const backupReviews = () => db.prepare('SELECT task_id, state, pending, data, updated_at FROM reviews ORDER BY task_id').all();

/** A backup's reviews, to look at only: each part checked, and nothing kept that could act on a folder. */
export function restoreReviews(rows, taskIds) {
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  const add = db.prepare('INSERT OR IGNORE INTO reviews(task_id, workspace_id, state, pending, data, updated_at) VALUES(?, NULL, ?, 0, ?, ?)');
  for (const r of rows) {
    const d = typeof r?.data === 'string' ? parse(r.data) : r?.data;
    if (!r || !taskIds.has(r.task_id) || !STATES.includes(r.state) || !d || typeof d !== 'object') continue;
    let room = RECORD_DIFF * 2;
    const files = (Array.isArray(d.files) ? d.files : []).slice(0, SHOWN)
      .filter((f) => f && typeof f.path === 'string' && f.path && ['added', 'changed', 'deleted'].includes(f.change) && FILE_STATES.includes(f.state))
      .map((f) => {
        const diff = typeof f.diff === 'string' && f.diff.length <= Math.min(room, 200_000) ? f.diff : null;
        room -= diff?.length ?? 0;
        return { path: f.path.slice(0, 1000), change: f.change, state: f.state, added: n(f.added), removed: n(f.removed), note: text(f.note, 300), diff };
      });
    add.run(r.task_id, r.state, JSON.stringify({
      mode: d.mode === 'branch' ? 'branch' : 'review', kind: d.kind === 'git' ? 'git' : 'copy', folder: text(d.folder, 1000), branch: text(d.branch, 200), base: null, files, more: n(d.more) ?? 0,
    }), cleanTime(r.updated_at, nowIso()) ?? nowIso());
  }
}

/** Reviews waiting for you, newest first, including ones whose task is gone. */
export function listReviews() {
  return db.prepare("SELECT w.id, w.folder, w.mode, w.pending, w.updated_at, w.data, t.id AS task_id, t.name AS task FROM workspaces w LEFT JOIN tasks t ON t.id = w.task_id WHERE w.state = 'open' ORDER BY w.updated_at DESC").all()
    .map(({ data, task, ...w }) => ({ ...w, name: task ?? parse(data)?.name ?? 'A task that’s no longer here' }));
}

/** Whether a task can't be deleted yet because changes it made still wait for you. */
export const holdsReview = (taskId) => db.prepare('SELECT id FROM workspaces WHERE task_id = ?').all(Number(taskId)).some(({ id }) => isUnresolved(getWorkspace(id)));

/** Everything the AIs changed in a copy so far that you haven't taken over yet, for deciding whether a check may run. */
export async function changedInCopy(id) {
  const { files, partial } = await pendingOf(getWorkspace(id));
  return { paths: files.map((f) => f.path), partial };
}

/** Every change waiting in a copy, with the differences from what it started from, for an AI team's reviewer (team-diff.js). */
export async function diffsInCopy(id) {
  const ws = getWorkspace(id);
  const { files, partial } = await pendingOf(ws);
  const rows = files.slice(0, SHOWN).map((f) => {
    const t = textsOf(ws, f);
    const d = t ? diffText(t.before, t.after) : null;
    return { path: f.path, change: f.change, diff: d?.diff ?? null, note: d ? d.note : noDiff(ws, f) };
  });
  return { rows, more: files.length - rows.length, partial, known: true, left_out: [] };
}

/** Hands a review over to the task that goes on in it. The earlier task keeps its record. */
export function handTo(id, taskId) {
  const ws = getWorkspace(id);
  saveWorkspace(ws, { task_id: taskId });
}

/** When everything is erased: every copy goes, with git's note of it. */
export async function removeAllCopies() {
  for (const { id } of db.prepare('SELECT id FROM workspaces').all()) await removeCopy(getWorkspace(id)).catch(() => {});
}
