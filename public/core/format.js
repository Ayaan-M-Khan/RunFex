/**
 * Turning values into what the page shows: text safe for HTML, money, counts, times and dates. Nothing here reads or
 * changes the page.
 */

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fmtUsd = (n) => (n == null ? null : n >= 1000 ? `$${Math.round(n).toLocaleString()}` : `$${n.toFixed(2)}`);
export const fmtNum = (n) =>
  n == null ? null : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n));
export const fmtPct = (n) => (n == null ? null : `${Math.round(n)}%`);
export const or = (v, label = 'Not available') => (v == null ? `<span class="faint">${esc(label)}</span>` : esc(v));

export const cap1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export function rel(iso) {
  if (!iso) return null;
  const s = (Date.now() - Date.parse(iso)) / 1000;
  const a = Math.abs(s);
  if (a < 60) return 'just now';
  const v = a < 3600 ? `${Math.round(a / 60)}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
  return s < 0 ? `in ${v}` : `${v} ago`;
}
export const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
/** "December 2026", from "2026-12". */
export const longMonth = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const utcToday = () => new Date().toISOString().slice(0, 10);
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const reportingCost = (n) => (n ? `From ${plural(n, 'tool')}` : 'No tool reports it');
export const sumOrNull = (xs) => (xs.some((v) => v != null) ? xs.reduce((a, v) => a + (v ?? 0), 0) : null);

/**
 * One CSV cell, by the same rules as csvCell in server/stats.js. Text that starts like a formula (= + - @, tab, return) gets a leading ' so a spreadsheet shows it
 * as text instead of running it: a tool's name comes from you or from what a connected tool reports.
 */
export function csvCell(v) {
  if (v == null) return '';
  let t = String(v);
  if (typeof v === 'string' && /^\s*[=+\-@＝＋－＠\t\r\n]/.test(t)) t = `'${t}`;
  return /[",;\t\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Groups a newest-first list under Today, Yesterday and then each earlier day ("Monday, December 1"), in order. */
export function byDay(list, at) {
  const key = (iso) => new Date(iso).toDateString();
  const today = key(Date.now());
  const yesterday = key(Date.now() - 86_400_000);
  const out = [];
  for (const it of list) {
    const k = key(at(it));
    const label = k === today ? 'Today' : k === yesterday ? 'Yesterday' : new Date(at(it)).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    if (out.at(-1)?.[0] === label) out.at(-1)[1].push(it);
    else out.push([label, [it]]);
  }
  return out;
}

/** A duration in words: "40 s", "8 min", "2 h 5 min". */
export function dur(ms) {
  if (ms < 59_500) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

export const fmtBytes = (n) => (n == null ? 'size unknown' : n < 1024 ? `${n} bytes` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

/** A day in this computer's local time, as a date box wants it ("2026-11-28"). */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

/** A name as part of a file's name: "Weekly report: May" becomes "weekly-report-may". */
export const fileSlug = (name, fallback) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || fallback;
