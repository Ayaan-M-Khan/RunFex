/** Pieces that several pages draw the same way: status pills, bars, figures, a tool’s state and a task’s timing. */
import { cap1, dur, esc, fmtPct, rel, sumOrNull, when } from '../core/format.js';
import { EYE, GOOGLE_G, ICON } from '../core/icons.js';
import { methodName } from './billing.js';
import { taskStatus } from './tasks.js';

export const SEVERITY_ICON = { err: 'x', warn: 'warn', ok: 'check', info: 'info' };
export const CAP_NAME = { usage: 'Usage', cost: 'Cost', limits: 'Limits', tasks: 'Tasks', control: 'Controls' };
export const CAP_SHORT = { api: 'API', local: 'This computer', manual: 'You log it', webhook: 'Your scripts', app: 'This app', none: 'None' };
export const CAP_LONG = {
  api: 'Read automatically from the provider’s official API',
  local: 'Read from the app’s own files on this computer',
  manual: 'Entered by you in this app',
  webhook: 'Reported by your own scripts with the ingest token',
  app: 'Measured or controlled by this app itself',
  none: 'Not available for this service',
};

export const KIND_LABEL = { local: 'App on this computer', api: 'API key', manual: 'Tracked manually', builtin: 'Built in' };

/** How a tool's recent syncs went: "19 of the last 20 worked · usually 1.4 s · last failed 1d ago". */
export function syncRecordText(t) {
  const r = t.sync_record;
  const ms = r.typical_ms == null ? null : r.typical_ms < 1000 ? `${r.typical_ms} ms` : `${(r.typical_ms / 1000).toFixed(1)} s`;
  const what = t.kind === 'local' ? 'checks' : 'syncs';
  return [r.of > 1 ? `${r.ok} of the last ${r.of} ${what} worked` : r.ok ? `Its last ${what.slice(0, -1)} worked` : `Its last ${what.slice(0, -1)} failed`, ms && `usually ${ms}`, r.last_fail_at && r.ok ? `last failed ${rel(r.last_fail_at)}` : null].filter(Boolean).join(' · ');
}

/** Whether that record is worth a colour: 'warn' when the last sync failed or fewer than 90% worked, else ''. */
export function syncRecordTone(t) {
  const r = t.sync_record;
  return r?.of && (t.status === 'error' || t.last_error || r.ok / r.of < 0.9) ? 'warn' : '';
}

/** The same as HTML, with only its count colored, and only when syncRecordTone says so. */
export function syncRecordHtml(t) {
  const [count, ...rest] = syncRecordText(t).split(' · ');
  return [syncRecordTone(t) ? `<span class="warn-text">${esc(count)}</span>` : esc(count), ...rest.map(esc)].join(' · ');
}

export const statusIcon = (t) => `<div class="status-ico ${taskStatus(t).pill}">${ICON[taskStatus(t).icon]}</div>`;
export const pill = (cls, label) => `<span class="pill ${cls}">${esc(label)}</span>`;
export const barCls = (pct, warnAt) => (pct >= 100 ? 'err' : pct >= warnAt ? 'warn' : '');
export const bar = (pct, cls = '', thin = false) => `<div class="bar ${cls} ${thin ? 'thin' : ''}"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;

export function toolStatus(t) {
  const local = t.kind === 'local';
  return {
    ok: { label: local ? 'Signed in' : 'Synced', cls: 's-ok', dot: 'ok' },
    pending: { label: 'Checking…', cls: 's-info', dot: 'info' },
    signin: { label: 'Needs sign-in', cls: 's-warn', dot: 'warn' },
    missing: { label: 'Not installed', cls: 's-warn', dot: 'warn' },
    error: { label: local ? 'Problem' : 'Sync failed', cls: 's-err', dot: 'err' },
    tracked: { label: t.kind === 'builtin' ? 'Built in' : 'Tracked manually', cls: 's-queued', dot: 'idle' },
    disabled: { label: 'Off', cls: 's-queued', dot: 'off' },
  }[t.status] ?? { label: t.status, cls: 's-queued', dot: 'idle' };
}

export function accountLine(t) {
  const a = t.account;
  if (t.kind !== 'local') return null;
  if (t.status === 'missing') return `${t.adapter_name} isn’t installed on this computer`;
  if (!a) return t.status === 'signin' ? `Not signed in to your ${t.account_kind ?? 'account'}` : null;
  const who = a.email || a.user ? `Signed in as ${a.email ?? a.user}` : `Signed in${a.method ? ` with ${methodName(a.method)}` : ''}`;
  return `${who}${a.plan ? ` · ${cap1(a.plan)} plan` : ''}`;
}

/** Whose account a signed-in app uses, without repeating that it's signed in: "you@example.com · Max plan". */
export function accountWho(t) {
  const a = t.kind === 'local' && t.status !== 'missing' && t.status !== 'signin' ? t.account : null;
  if (!a) return null;
  return [a.email ?? a.user ?? (a.method && `with ${methodName(a.method)}`), a.plan && `${cap1(a.plan)} plan`].filter(Boolean).join(' · ') || null;
}

export function capShort(key, level) {
  if (key === 'limits' && level === 'manual') return 'Your budget';
  return CAP_SHORT[level] ?? level;
}

export function taskWhen(t) {
  if (t.kind === 'session') return t.status === 'running' ? `Active ${rel(t.updated_at)}` : `Last active ${rel(t.updated_at)}`;
  if (t.status === 'running') return t.started_at ? `Started ${rel(t.started_at)}` : 'Running';
  if (t.status === 'scheduled' && t.scheduled_for && Date.parse(t.scheduled_for) < Date.now()) return `Was due ${when(t.scheduled_for)}, no update since`;
  if (t.status === 'scheduled') return t.scheduled_for ? `Scheduled ${when(t.scheduled_for)}` : 'Scheduled';
  if (t.status === 'queued') return `Queued ${rel(t.updated_at)}`;
  return t.finished_at ? `${taskStatus(t).label} ${rel(t.finished_at)}` : taskStatus(t).label;
}

export const ETA_BASIS = { reported: 'reported by the task', progress: 'estimated from its progress', history: 'based on earlier runs' };

/** What the ETA watcher knows about a running task, as one short line. */
export function etaInfo(t) {
  if (t.status !== 'running') return null;
  if (t.kind === 'session') return { text: 'Interactive session', basis: 'no set end, so no finish estimate', cls: 'none' };
  if (t.stalled) return { text: `No progress for ${dur(Date.now() - Date.parse(t.updated_at))}`, basis: 'it may be stuck', cls: 'err' };
  if (t.overdue) return { text: `Past its expected finish of ${when(t.eta_at)}`, basis: ETA_BASIS[t.eta_source], cls: 'warn' };
  if (t.eta_at) {
    const left = Date.parse(t.eta_at) - Date.now();
    return { text: left < 60_000 ? 'Finishing now' : `About ${dur(left)} left`, basis: ETA_BASIS[t.eta_source], cls: 'info' };
  }
  if (t.longer_than_usual) return { text: 'Running longer than usual', basis: `earlier runs took about ${dur(t.typical_ms)}`, cls: 'warn' };
  return { text: 'No finish estimate yet', basis: 'it hasn’t reported progress or an ETA', cls: 'none' };
}
export const etaLine = (t) => {
  const e = etaInfo(t);
  return e ? `<div class="eta ${e.cls}">${esc(e.text)}${e.basis ? `<span> · ${esc(e.basis)}</span>` : ''}</div>` : '';
};

export function emptyBlock(title, text, action = '') {
  return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}${action ? `<div class="empty-action">${action}</div>` : ''}</div>`;
}

/** A tiny trend line for a stat tile. Missing days are gaps, never zeros. */
function sparkline(values) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 4) return ''; // too few days to show a trend
  const max = Math.max(...pts.map(([, v]) => v), 1);
  const w = 100;
  const h = 28;
  const x = (i) => (i / (values.length - 1)) * w;
  const y = (v) => h - 2 - (v / max) * (h - 4);
  const d = pts.map(([i, v], k) => `${k && pts[k - 1][0] === i - 1 ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}

export function tile(label, value, sub, { cls = '', na = 'Not reported', icon = null, trend = null } = {}) {
  return `<div class="tile ${cls}"><div class="tile-top"><span class="tile-label">${esc(label)}</span>${icon ? `<span class="tile-ico">${ICON[icon]}</span>` : ''}</div>
    ${value == null ? `<div class="tile-value na">${esc(na)}</div>` : `<div class="tile-value">${esc(value)}</div>`}
    <div class="tile-sub">${esc(sub)}</div>${trend && value != null ? sparkline(trend) : ''}</div>`;
}

export const dailyTotal = (d, key, n = 14) => d.usage.days.slice(-n).map((_, i) => sumOrNull(d.usage.series.map((s) => s[key][s[key].length - n + i])));

export function limitMeters(t) {
  const L = t.limits;
  if (!L) return '';
  const win = (w, fallback) => {
    if (!w) return '';
    const name = w.window_minutes ? (w.window_minutes >= 1440 ? `${Math.round(w.window_minutes / 1440)}-day limit` : `${Math.round(w.window_minutes / 60)}-hour limit`) : fallback;
    return `<div class="meter"><div class="meter-top"><span>${esc(name)}</span><b>${esc(fmtPct(w.used_percent))} used</b></div>${bar(w.used_percent, barCls(w.used_percent, 75))}
      ${w.resets_at ? `<div class="meter-sub">Resets ${esc(Date.parse(w.resets_at) > Date.now() ? rel(w.resets_at) : 'soon')}</div>` : ''}</div>`;
  };
  return `${win(L.primary, 'Short-term limit')}${win(L.secondary, 'Longer-term limit')}
    <p class="fine">${L.plan ? `${esc(cap1(L.plan))} plan · ` : ''}As of ${esc(rel(L.observed_at) ?? 'the last session')}, from ${esc(t.adapter_name)}’s own logs.</p>`;
}

/** A password box with a button that shows what's typed. */
export const pwField = (id, name, label, auto, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="si-pass"><input class="input" id="${id}" name="${name}" type="password" autocomplete="${auto}" required maxlength="200" ${extra}><button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false">${EYE}</button></div></div>`;

// ── Confirming it's you ──
// Most accounts confirm with their password. One made with Google and no password confirms with Google instead, which
// the server then accepts for ten minutes.
const CONFIRM_MS = 10 * 60_000;
const me = { password: true, until: 0, timer: null };
/** Until when Google's confirmation counts, a little early. The forms on the page then ask again; what you typed stays. */
function confirmedFor(ms) {
  clearTimeout(me.timer);
  const left = ms - 15_000;
  me.until = left > 0 ? Date.now() + left : 0;
  if (left > 0) me.timer = setTimeout(confirmEnded, left);
}
/** It wore off, or the server says it did: offers the Google button again. */
export function confirmEnded() {
  confirmedFor(0);
  document.querySelectorAll('.confirm-google').forEach((el) => {
    if (el.querySelector('.cg-ok')) el.innerHTML = confirmHtml();
  });
}
/** What the server said about how you sign in: { has_password, confirmed_ms }. */
export function setSignInWith(u) {
  me.password = u?.has_password !== false;
  confirmedFor(u?.confirmed_ms ?? 0);
}
export const noteConfirmed = () => confirmedFor(CONFIRM_MS);
export const hasPassword = () => me.password;
const CONFIRMED = `<span class="cg-ok" role="status">${ICON.check}Google confirmed it’s you</span>`;
export const confirmHtml = (state = null) => (state === 'waiting' ? '<span class="cg-wait" role="status"><span class="spin"></span>Waiting for Google in your browser…</span><button class="btn small ghost" type="button" data-action="google-confirm-cancel">Cancel</button>'
  : Date.now() < me.until ? CONFIRMED
    : `<button class="btn google-btn" type="button" data-action="google-confirm">${GOOGLE_G}<span>Continue with Google</span></button>`);

/** The field that asks for your password before something important, or the Google button in its place. */
export const ownerField = (id, label, name = 'password') => (me.password ? pwField(id, name, label, 'current-password')
  : `<div class="field"><label for="${id}">Confirm it’s you</label><input type="hidden" id="${id}" name="${name}" value=""><div class="confirm-google">${confirmHtml()}</div></div>`);

/** Your picture, if you chose to keep one, or your first letter. `v` changes when the picture does. */
export const avatarHtml = (u, cls = '') => `<span class="avatar ${cls}" aria-hidden="true">${u.picture ? `<img src="/api/account/picture?v=${u.pictureAt ?? 0}" alt="">` : esc(([...(u.display_name ?? u.username)][0] ?? '').toUpperCase())}</span>`;
