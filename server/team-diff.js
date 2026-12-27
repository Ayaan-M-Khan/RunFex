/**
 * What an AI team really changed, for its reviewer: the differences RunFex measured in the folder (changes.js) or in the
 * separate copy (workspace-review.js), so it doesn't have to take the builder's word for it. Capped in size. Files that
 * may hold secrets are only named, and values in other files that look like keys or passwords are blanked.
 */
import { diffSoFar } from './changes.js';
import { db } from './db.js';
import { diffsInCopy } from './workspace-review.js';

export const DIFF_LIMITS = { total: 40_000, file: 10_000, listed: 100 };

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
      .replace(/\b(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[abprs]|AIza|ya29|npm|hf)[-_.]?[A-Za-z0-9._-]{12,}/g, '[hidden]')
      .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[hidden]')
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[hidden]')
      .replace(/(:\/\/[^\s/:@]+:)[^\s/@]+@/g, '$1[hidden]@')
      .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[hidden]')
      .replace(/([\w-]*(?:token|secret|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)(["'])(?!\s*\2)[^"']{6,}\2/gi, '$1$2[hidden]$2')
      .replace(/^([+\- ]?\s*[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|ACCESS_KEY|PRIVATE_KEY)\s*=\s*)[^\s"'(]{6,}$/, '$1[hidden]');
  }).filter((l) => l !== null).join('\n');
}

const SIGN = { added: 'added', changed: 'changed', deleted: 'deleted' };

/** Files as text: every file named, then as many diffs as fit. */
function asText(rows, { more = 0, limits = DIFF_LIMITS } = {}) {
  const shown = rows.slice(0, limits.listed);
  const rest = rows.length - shown.length + more;
  const names = shown.map((r) => `- ${SIGN[r.change] ?? r.change}: ${r.path}${r.note ? ` (${r.note})` : ''}`).join('\n');
  let left = limits.total;
  let cut = 0;
  const parts = [];
  for (const r of shown) {
    if (!r.diff) continue;
    const text = hideSecrets(r.diff);
    const room = Math.min(limits.file, left);
    if (room < 200) {
      cut += 1;
      continue;
    }
    const end = text.length > room ? text.lastIndexOf('\n', room) : text.length;
    const body = text.length > room ? `${text.slice(0, end > 0 ? end : room)}\n… the rest of this file’s changes is left out for length` : text;
    left -= body.length;
    parts.push(`### ${r.path}\n${body}`);
  }
  return `${names}${rest ? `\n- and ${rest} more` : ''}${parts.length ? `\n\n${parts.join('\n\n')}` : ''}${cut ? `\n\nThe changes to ${cut} more file${cut === 1 ? '' : 's'} are left out for length. Read ${cut === 1 ? 'it' : 'them'} in the folder.` : ''}`;
}

/** Changes the attempts this one picks up from left in the folder, from what was kept of them. Oldest first. */
function earlierAttempts(d) {
  const out = [];
  for (let id = d.resumed_from, n = 0; Number.isInteger(id) && n < 5; n += 1) {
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

/** The section for the reviewer, or null without a folder. Never throws: it can always read the files itself. */
export async function measuredChanges(taskId, d) {
  if (!d.folder) return null;
  try {
    const now = d.workspace ? await diffsInCopy(d.workspace) : await diffSoFar(taskId);
    const earlier = d.workspace ? [] : earlierAttempts(d); // a copy is compared with what it started from, so it's all there
    const limits = { ...DIFF_LIMITS, total: Math.floor(DIFF_LIMITS.total / (earlier.length + 1)) };
    const parts = earlier.map((rows) => `From an earlier attempt this one picks up from:\n${asText(rows, { limits })}`);
    if (now.rows.length) parts.push(`${earlier.length ? 'In this attempt:\n' : ''}${asText(now.rows, { more: now.more, limits })}`);
    const none = now.known ? 'RunFex found no changed files. If the builder says it changed some, that’s a problem to point out.' : 'RunFex couldn’t compare the folder, so read the files yourself.';
    const gaps = [now.known && now.partial ? 'RunFex couldn’t read everything in the folder, so there may be more changes than these.' : null,
      now.left_out?.length ? `This project leaves these folders out: ${now.left_out.slice(0, 10).join(', ')}.` : null].filter(Boolean).join(' ');
    return `${parts.join('\n\n') || none}${gaps ? `\n\n${gaps}` : ''}`;
  } catch (err) {
    console.error('[acc] team changes:', err.message);
    return 'RunFex couldn’t compare the folder, so read the files yourself.';
  }
}
