export const nowIso = () => new Date().toISOString();

/** The longest note you can keep on a task. */
export const NOTE_MAX = 4000;

/** Quiet hours for desktop pop-ups, as "from-to" in whole local hours ("22-7" is 10 pm to 7 am). */
export const QUIET_HOURS = ['off', '21-7', '22-7', '23-8', '22-9'];

/** Your tags on a task: at most 5, each 1–24 letters, digits, spaces, - or _. Never sent to an AI. */
export const TAG_MAX = 5;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,23}$/u;
/** Cleans a list of tags (trimmed, spaces collapsed, duplicates ignoring case dropped). Throws on anything else. */
export function cleanTags(tags) {
  if (!Array.isArray(tags)) throw new HttpError(400, 'Tags are a list.');
  const out = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') throw new HttpError(400, 'A tag is text.');
    const t = raw.trim().replace(/\s+/g, ' ');
    if (!TAG_RE.test(t)) throw new HttpError(400, 'A tag is 1–24 letters, digits, spaces, - or _, starting with a letter or digit.');
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > TAG_MAX) throw new HttpError(400, `Up to ${TAG_MAX} tags on a task.`);
  return out;
}
/** Tags read back from the database or a backup: whatever's there, only what cleanTags would keep. */
export function storedTags(v) {
  try {
    return cleanTags(typeof v === 'string' ? JSON.parse(v) : []);
  } catch {
    return [];
  }
}
/** True when `at` (local time) falls inside the quiet hours `spec`. Anything not in QUIET_HOURS is never quiet. */
export function inQuietHours(spec, at = new Date()) {
  if (!QUIET_HOURS.includes(spec) || spec === 'off') return false;
  const [from, to] = spec.split('-').map(Number);
  const h = at.getHours();
  return from > to ? h >= from || h < to : h >= from && h < to;
}
export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
export const startOfUtcDay = (d = new Date()) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const startOfUtcMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000);

export function lastNDays(n, end = new Date()) {
  const t = startOfUtcDay(end);
  return Array.from({ length: n }, (_, i) => utcDay(addDays(t, i - (n - 1))));
}

/**
 * Counts wrong tokens per caller (by address) and answers 429 once there are `max` in `windowMs`, so a token can't be
 * guessed by trying many. Old entries are swept as it goes, so it never grows without bound.
 */
export function failureLimiter({ max = 20, windowMs = 15 * 60_000 } = {}) {
  const seen = new Map();
  const recent = (key, now) => (seen.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    check(key) {
      if (recent(key, Date.now()).length >= max) throw new HttpError(429, 'Too many wrong tokens. Wait 15 minutes, then try again.');
    },
    fail(key) {
      const now = Date.now();
      if (seen.size > 1000) for (const [k, times] of seen) if (!times.some((t) => now - t < windowMs)) seen.delete(k);
      seen.set(key, [...recent(key, now), now]);
    },
    clear: () => seen.clear(),
  };
}

/** The most tokens or requests one row may report. Far above real use, and low enough that totals always stay exact. */
export const COUNT_MAX = 1e12;
/** A reported count, or null when it isn't one the app can keep. */
export const cleanCount = (v) => (typeof v === 'number' && v >= 0 && v <= COUNT_MAX ? v : null);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class AdapterError extends Error {}

/** The middle value of a list (the average of the middle two for an even count); null for none. Only real numbers count. */
export function median(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The average of a list, or null for none; what isn't a real number is left out. */
export function mean(xs) {
  const s = xs.filter(Number.isFinite);
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
}

/**
 * How long a run took in ms, or null when its times can't say: one is missing, or it "ended" at or before its start
 * (a tool that reports the same time for both didn't time it, so that's no zero-length run).
 */
export function runMs({ started_at, finished_at }) {
  const ms = started_at && finished_at ? Date.parse(finished_at) - Date.parse(started_at) : NaN;
  return ms > 0 ? ms : null;
}

/**
 * Work you stopped: neither a success nor a failure in any count. Tools you connect report their own errors, so only
 * runs this app started (with a runner) are looked at. The SQL form is for a tasks table, aliased or not.
 */
export const wasCancelled = (t) => Boolean(t.runner) && /^Cancelled/.test(t.error ?? '');
export const notCancelledSql = (t = 'tasks') => `NOT (${t}.runner IS NOT NULL AND ${t}.error IS NOT NULL AND ${t}.error LIKE 'Cancelled%')`;

/** Midnight at the start of this computer's day, for "today" in what your AIs did. Usage stays in UTC days, as providers report it. */
export const startOfLocalDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Sums a field across rows; null when no row has a value, so "no data" never reads as zero. */
export function sumField(rows, field) {
  let any = false;
  let total = 0;
  for (const r of rows) {
    if (r[field] != null) {
      any = true;
      total += r[field];
    }
  }
  return any ? total : null;
}

export function sumNullable(values) {
  const known = values.filter((v) => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

export const TOKEN_FIELDS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'];

export function rowTokens(r) {
  return sumNullable(TOKEN_FIELDS.map((f) => r[f]));
}

/** A network path (\\server\share): merely looking at one contacts that server, and Windows signs in to it. */
export const isNetworkPath = (p) => typeof p === 'string' && /^\s*"?[\\/]{2}/.test(p);
