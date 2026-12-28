/**
 * What you type in a search box, on Tasks and in Ctrl+P, read the same way in both:
 *   invoice export      both words, anywhere in the same thing (case doesn't matter)
 *   "invoice export"    that exact phrase
 *   -draft              leaves out what has this word
 *   tag:client-a  ai:codex  status:failed  folder:website  file:app.js  is:pinned  before:2026-12-01  after:2026-11-01
 * A word with a colon that isn't one of these (a web address, C:\work) is searched for as it is.
 */
import { storedTags } from './util.js';

const MAX_Q = 200;
const MAX_TERMS = 8;
const FIELDS = ['tag', 'ai', 'status', 'folder', 'file', 'is', 'before', 'after'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VALID = {
  status: (v) => ['running', 'upcoming', 'queued', 'scheduled', 'completed', 'failed', 'cancelled', 'interrupted', 'stopped'].includes(v),
  is: (v) => ['pinned', 'changed', 'session', 'team'].includes(v),
  before: (v) => DAY.test(v) && !Number.isNaN(Date.parse(v)),
  after: (v) => DAY.test(v) && !Number.isNaN(Date.parse(v)),
};

/** { q, terms: ['…'], not: ['…'], fields: { tag: ['…'] } }: `q` is the text as searched, tidied and cut to length. */
export function parseQuery(text) {
  const q = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_Q);
  const out = { q, terms: [], not: [], fields: {} };
  for (const [, minus, key, quoted, plain] of q.matchAll(/(-(?=[^\s-]))?(?:([a-z]+):(?=\S))?(?:"([^"]+)"|(\S+))/gi)) {
    const v = (quoted ?? plain).trim();
    const field = key?.toLowerCase();
    if (!v || out.terms.length + out.not.length >= MAX_TERMS) continue;
    if (!minus && FIELDS.includes(field) && (VALID[field]?.(v.toLowerCase()) ?? true)) (out.fields[field] ??= []).push(field === 'folder' || field === 'file' ? v : v.toLowerCase());
    else (minus ? out.not : out.terms).push(key ? `${key}:${v}` : v);
  }
  return out;
}

/** A LIKE pattern for text that has `s` in it. % and _ in it are only themselves (use with ESCAPE '\\'). */
export const likeOf = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A short piece of text from just before the first match, for the result's second line (shown two lines long). */
export function snippet(text, q, width = 140) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const start = Math.max(0, i - Math.min(36, Math.floor((width - q.length) / 2)));
  const end = Math.min(flat.length, start + width);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** Whether `text` has one of the terms, whatever their case. */
export function holds(text, terms) {
  const s = String(text ?? '').toLowerCase();
  return terms.some((t) => s.includes(t.toLowerCase()));
}
/** The piece of `text` around the first term it has, or null. */
export const matchIn = (text, terms) => {
  for (const t of terms) {
    const s = snippet(text, t);
    if (s) return s;
  }
  return null;
};

/**
 * Where in a task its search terms are: { where, snippet }, or null when one of them is only in an AI team's bookkeeping
 * (its detail is searched as stored) and not in anything you'd read. `more` is text that also counts, shown elsewhere.
 */
export function taskMatch(t, terms, more = []) {
  let stages = [];
  if (t.runner === 'team') {
    try {
      stages = JSON.parse(t.detail ?? 'null')?.stages;
    } catch {
      /* no stages */
    }
    stages = (Array.isArray(stages) ? stages : []).filter((s) => s && typeof s === 'object');
  }
  const parts = [['Name', t.name], ['Tag', storedTags(t.tags).join(', ')], ['Result', t.result], [t.kind === 'session' ? 'Session' : 'Instructions', t.description], ['Error', t.error], ['Your note', t.note],
    ...stages.map((s) => [`${s.label} · ${s.engine_label}`, s.output])];
  if (!terms.every((x) => parts.some(([, v]) => holds(v, [x])) || holds(more.join('\n'), [x]))) return null;
  const at = parts.find(([, v]) => holds(v, terms));
  return { where: at?.[0] ?? null, snippet: !at || at[0] === 'Name' ? null : matchIn(at[1], terms) };
}
