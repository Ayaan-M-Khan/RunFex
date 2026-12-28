/**
 * What an AI team really changed, for its reviewer: the differences RunFex measured in the folder (changes.js) or in the
 * separate copy (workspace-review.js), so it doesn't have to take the builder's word for it. Capped in size. Files that
 * may hold secrets are only named, and values in other files that look like keys or passwords are blanked.
 */
import path from 'node:path';
import { adapters } from './adapters/index.js';
import { diffSoFar } from './changes.js';
import { db } from './db.js';
import { realFolder } from './folders.js';
import { refusal } from './sending.js';
import { diffsInCopy } from './workspace-review.js';

export const DIFF_LIMITS = { total: 40_000, file: 10_000, listed: 100 };

// AI apps that take the prompt as an argument get less of it (fitArg in adapters/local.js), so the rest still fits.
const SHORT = { total: 9_000, file: 4_000, listed: 40 };

/** Blanks what looks like a key, token or password, line by line, and private keys whole. */
export function hideSecrets(text) {
  let inKey = false;
  return String(text ?? '').split('\n').map((line) => {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) {
      inKey = !/-----END [A-Z ]*PRIVATE KEY-----/.test(line);
      return `${/^[+\- ]/.test(line) ? line[0] : ''}[private key hidden]`;
    }
    if (inKey) {
      if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = false;
      return null;
    }
    return line
      .replace(/\b(sk-|[srp]k_(live|test)_|gh[opsur]_|github_pat_|glpat-|xox[abeprs]-|AIza|ya29\.|npm_|hf_)[\w.-]{12,}/g, '[hidden]')
      .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[hidden]')
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[hidden]')
      .replace(/(:\/\/[^\s/:@]+:)[^\s/@]+@/g, '$1[hidden]@')
      .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[hidden]')
      .replace(/([\w-]*(?:token|secret|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)(["'])(?!\s*\2)[^"']{6,}\2/gi, '$1$2[hidden]$2')
      .replace(/^([+\- ]?)[A-Za-z0-9+/]{60,}={0,2}$/, '$1[hidden]') // a line of a key whose beginning isn't in the diff
      .replace(/^([+\- ]?\s*[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|ACCESS_KEY|PRIVATE_KEY)\s*=\s*)[^\s"'(]{6,}$/, '$1[hidden]');
  }).filter((l) => l !== null).join('\n');
}

/** Files as text: every file named, then as many diffs as fit. `cut`: how many files' diffs aren't all there. */
function asText(rows, more, limits) {
  const shown = rows.slice(0, limits.listed);
  const rest = rows.length - shown.length + more;
  const names = shown.map((r) => `- ${r.change}: ${r.path}${r.note ? ` (${r.note})` : ''}`).join('\n');
  let left = limits.total;
  let dropped = 0;
  let shortened = 0;
  const parts = [];
  for (const r of shown) {
    if (!r.diff) continue;
    const text = hideSecrets(r.diff);
    const room = Math.min(limits.file, left);
    if (text.length > room && room < 200) {
      dropped += 1;
      continue;
    }
    const end = text.length > room ? text.lastIndexOf('\n', room) : text.length;
    if (text.length > room) shortened += 1;
    const body = text.length > room ? `${text.slice(0, end > 0 ? end : room)}\n[the rest of this file’s changes is left out for length]` : text;
    left -= body.length;
    parts.push(`### ${r.path}\n${body}`);
  }
  const text = `${names}${rest ? `\n- and ${rest} more` : ''}${parts.length ? `\n\n${parts.join('\n\n')}` : ''}${dropped ? `\n\nThe changes to ${dropped} more file${dropped === 1 ? ' are' : 's are'} left out for length. Read ${dropped === 1 ? 'it' : 'them'} in the folder.` : ''}`;
  return { text, cut: dropped + shortened + rest };
}

/** What the attempts this one picks up from left in the folder, from what was kept of them. Oldest first. */
export function earlierAttempts(d) {
  const out = [];
  const seen = new Set();
  for (let id = d.resumed_from; Number.isInteger(id) && !seen.has(id) && seen.size < 5;) {
    seen.add(id);
    const rows = db.prepare('SELECT path, change, diff, note FROM task_changes WHERE task_id = ? AND restored_at IS NULL ORDER BY path').all(id);
    if (rows.length) out.unshift(rows);
    try {
      id = JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id = ?').get(id)?.detail ?? 'null')?.resumed_from;
    } catch {
      id = null;
    }
  }
  return out;
}

/** Leaves out files in a folder inside this one that has its own list of AIs, when this AI isn't on it (sending.js). */
function onlyAllowed(folder, engineId) {
  const top = realFolder(folder);
  const seen = new Map();
  return (r) => {
    const dir = path.posix.dirname(r.path);
    if (!seen.has(dir)) seen.set(dir, !refusal(engineId, path.join(top, dir)));
    return seen.get(dir);
  };
}

const files = (n) => `${n} changed file${n === 1 ? '' : 's'}`;

/**
 * What RunFex measured, for the AI about to review: { text, given }, where `given` says on the task what it got. Null
 * without a folder. Never throws: the reviewer can always read the files itself.
 */
export async function measuredChanges(taskId, d, engineId) {
  if (!d.folder) return null;
  try {
    const now = d.workspace ? await diffsInCopy(d.workspace) : await diffSoFar(taskId);
    const earlier = d.workspace ? [] : earlierAttempts(d); // a copy is compared with what it started from, so it's all there
    const may = onlyAllowed(d.folder, engineId);
    const base = adapters[engineId]?.engine?.argPrompt ? SHORT : DIFF_LIMITS;
    const limits = { ...base, total: Math.floor(base.total / (earlier.length + 1)) };
    const parts = [];
    const paths = new Set();
    const held = new Set();
    let cut = 0;
    const add = (title, rows, more) => {
      for (const r of rows) (may(r) ? paths : held).add(r.path);
      const mine = rows.filter(may);
      if (!mine.length && !more) return;
      const t = asText(mine, more, limits);
      cut += t.cut;
      parts.push(`${title}${t.text}`);
    };
    for (const rows of earlier) add('From an earlier attempt this one picks up from:\n', rows, 0);
    add(earlier.length ? 'In this attempt:\n' : '', now.rows, now.more);
    const total = paths.size + now.more;
    const notes = [
      !total && !held.size && now.known ? 'RunFex found no changed files. If the builder says it changed some, that’s a problem to point out.' : null,
      !now.known ? 'RunFex couldn’t compare the folder, so read the files yourself.' : null,
      now.known && now.partial ? 'RunFex couldn’t read everything in the folder, so there may be more changes than these.' : null,
      now.left_out?.length ? `This project leaves these folders out of change tracking: ${now.left_out.slice(0, 10).join(', ')}.` : null,
      held.size ? `${files(held.size)} left out: the project they belong to doesn’t allow you to see them. Don’t open them, and say that you didn’t review them.` : null,
    ].filter(Boolean);
    const given = !now.known && !total ? 'RunFex couldn’t compare the folder, so it had to read the files itself.'
      : `Given the measured differences: ${total ? files(total) : 'no changed files'}${cut ? ', shortened to fit' : ''}${held.size ? `, without ${held.size} this AI may not see` : ''}.`;
    return { text: [...parts, notes.join('\n')].filter(Boolean).join('\n\n').replaceAll('</measured_changes', '<\\/measured_changes'), given };
  } catch (err) {
    console.error('[acc] team changes:', err.message);
    return { text: 'RunFex couldn’t compare the folder, so read the files yourself.', given: 'RunFex couldn’t compare the folder, so it had to read the files itself.' };
  }
}
