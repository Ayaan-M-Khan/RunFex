/**
 * How each AI connection is doing, and how RunFex itself is, for the Diagnostics page and its Copy button.
 *
 * Health says only what was checked. An app being installed doesn't mean you're signed in, a saved sign-in doesn't mean
 * the provider still accepts it, and a check that failed is "unknown", not "no". Nothing here asks an AI anything, so it
 * never costs a request: running diagnostics asks the apps on this computer about themselves, reads usage reports, and
 * for a Claude API key lists the models it can use.
 *
 * The copied report leaves out what's yours: no prompts, results, task, project or tool names, accounts, keys or
 * folders. Anything another program wrote (an error, say) goes through redact() first.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, db, getRaw, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { forgetResolved } from './local/cli.js';
import { claudeClient, claudeErrorMessage, hasClaudeApi } from './claude.js';
import { cloudSyncBrief } from './cloud-sync.js';
import { planUse, reliabilityByEngine } from './router.js';
import { COMPANIES, refusal, stoppedByYou } from './sending.js';
import { syncIntegration } from './sync.js';
import { updateView } from './updates.js';
import { APP_VERSION } from './version.js';
import { HttpError, nowIso } from './util.js';

/** "codex-cli 0.60.1" -> "0.60.1": some apps print their name first. */
const plainVersion = (v) => v?.replace(/^[a-z-]+ (?=\d)/i, '') ?? null;

const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};

// ── Health ──
/** Every state a connection can be in: its label, and whether RunFex can use it now (null: not known). */
export const HEALTH = {
  available: { label: 'Available', tone: 'ok', usable: true },
  signin: { label: 'Sign-in required', tone: 'warn', usable: false },
  missing: { label: 'Not installed', tone: 'idle', usable: false },
  detected: { label: 'Found, not connected', tone: 'idle', usable: false },
  limited: { label: 'At its limit', tone: 'warn', usable: null },
  offline: { label: 'Temporarily unavailable', tone: 'warn', usable: null },
  key: { label: 'Key not accepted', tone: 'err', usable: false },
  account: { label: 'Account can’t use it', tone: 'err', usable: false },
  error: { label: 'Problem', tone: 'err', usable: null },
  unknown: { label: 'Not known', tone: 'warn', usable: null },
  checking: { label: 'Checking', tone: 'idle', usable: null },
  disabled: { label: 'Turned off', tone: 'idle', usable: false },
  tracked: { label: 'Tracked by hand', tone: 'idle', usable: null },
};
const PROBLEM_STATE = { key: 'key', limit: 'limited', offline: 'offline', server: 'offline', reply: 'error' };

/** The state of a connection, from its saved row. */
export function healthState(row, adapter) {
  const meta = parse(row.meta) ?? {};
  if (!row.enabled) return 'disabled';
  if (!adapter?.sync) return 'tracked';
  if (row.status === 'pending') return 'checking';
  if (row.status === 'missing' || row.status === 'signin') return row.status;
  if (row.status === 'error') {
    if (adapter.kind !== 'local') return row.secret_enc ? PROBLEM_STATE[meta.problem] ?? 'error' : 'key';
    return meta.blocked ? 'account' : meta.unchecked ? 'unknown' : 'error';
  }
  return (planUse(meta.limits)?.used ?? 0) >= 100 ? 'limited' : 'available';
}

const SIGN_IN_BASIS = {
  asked: 'The app was asked, and says so itself.',
  found: 'A saved sign-in is on this computer. Whether the provider still accepts it shows when the app next runs.',
};
/** What kind of failure a run's error was. The error itself can quote your work, so the copied report has only this. */
export function errorKind(text) {
  const t = String(text ?? '');
  return /isn’t signed in|not (logged|signed) in|unauthori[sz]ed|api key/i.test(t) ? 'sign-in'
    : /rate.?limit|usage limit|quota|too many requests|\b429\b/i.test(t) ? 'limit'
      : /took longer than|timed? ?out/i.test(t) ? 'timeout'
        : /could(n’t| not) reach|network|ENOTFOUND|ECONN|fetch failed/i.test(t) ? 'connection'
          : /isn’t installed|couldn’t start/i.test(t) ? 'not started' : 'other';
}

/** What an AI can be used for here, from how its adapter runs it. */
function abilities(a) {
  if (!a.engine) return [];
  return [
    a.engine.mcp === false ? 'Chat, with a read-only snapshot of your dashboard' : 'Chat, with this app’s functions',
    'Read only: reads files in a folder you give it',
    'Edit: changes files in a folder you give it',
    ...(a.engine.gitAccess ? ['Git only: runs everyday git commands, nothing else'] : []),
  ];
}

function view(a, row, rel, extra = {}) {
  const meta = parse(row?.meta) ?? {};
  const state = extra.state ?? healthState(row, a);
  const runs = a.engine ? rel.get(a.id) ?? null : null;
  const limit = planUse(meta.limits);
  const lastOk = row ? db.prepare('SELECT MAX(at) AS at FROM sync_log WHERE integration_id = ? AND ok = 1').get(row.id).at : null;
  const local = a.kind === 'local';
  const signedIn = state === 'signin' ? false : ['available', 'limited', 'account'].includes(state) ? true : null;
  return {
    key: local ? a.id : `tool-${row.id}`,
    adapter: a.id,
    name: row?.name ?? a.name,
    kind: a.kind,
    vendor: a.vendor,
    integration_id: row?.id ?? null,
    state,
    ...HEALTH[state],
    detail: state === 'limited' && limit ? `Its plan limit is used up${limit.resets_at ? ' until it resets' : ''}.`
      : row?.last_error ?? (meta.unchecked ? `${meta.unchecked} It was signed in at the last check that worked.` : null),
    resets_at: state === 'limited' ? limit?.resets_at ?? null : null,
    installed: local ? (state === 'missing' ? false : state === 'checking' || state === 'disabled' ? null : true) : null,
    signed_in: local ? signedIn : null,
    signed_in_basis: local && signedIn ? SIGN_IN_BASIS[a.signIn] ?? null : null,
    version: plainVersion(meta.version),
    plan_used: limit?.used ?? null,
    last_check_at: row?.last_sync_at ?? null,
    last_ok_at: lastOk,
    runs: runs && { ok: runs.ok, failed: runs.failed, last_ok_at: runs.lastOkAt, last_fail_at: runs.lastFailAt, last_error: runs.lastError ? String(runs.lastError).slice(0, 300) : null },
    model: a.engine ? getSettings().engine_models?.[a.id] ?? null : null,
    abilities: abilities(a),
    can_run: Boolean(local || a.sync),
    install_url: local ? a.cli.install.url : null,
    path: null,
    ...extra.fields,
  };
}

/** The Claude API key from Settings, which no sync checks: only that it's there is known until you run diagnostics. */
let keyCheck = null; // { key, at, state, detail, models }: what the last check of this key found
const savedKey = () => getRaw('summary_key_enc') ?? null; // still encrypted: only to tell one key from the next
function apiView(rel) {
  const has = hasClaudeApi();
  const c = has && keyCheck?.key === savedKey() ? keyCheck : null;
  const runs = rel.get('claude-api') ?? null;
  const state = !has ? 'missing' : c?.state ?? 'unknown';
  return {
    key: 'claude-api', adapter: 'claude-api', name: 'Claude API key', kind: 'key', vendor: 'Anthropic', integration_id: null, state, ...HEALTH[state],
    ...(!has ? { label: 'No key' } : state === 'unknown' ? { label: 'Key saved, not checked' } : {}),
    detail: c?.detail ?? null, resets_at: null, installed: null, signed_in: null, signed_in_basis: null, version: null, plan_used: null,
    last_check_at: c?.at ?? null, last_ok_at: c?.state === 'available' ? c.at : null,
    runs: runs && { ok: runs.ok, failed: runs.failed, last_ok_at: runs.lastOkAt, last_fail_at: runs.lastFailAt, last_error: runs.lastError ? String(runs.lastError).slice(0, 300) : null },
    model: null, models: c?.models ?? null, abilities: has ? ['Chat, with this app’s functions. Paid per request.'] : [], can_run: has, install_url: null, path: null,
  };
}

/** Apps found by the last check of this computer but not connected yet; none are looked for here. */
const seen = new Map(); // adapter id -> status()

function providers() {
  const rel = reliabilityByEngine();
  const rows = db.prepare("SELECT * FROM integrations WHERE adapter != 'claude-assistant' ORDER BY id").all();
  const out = rows.filter((r) => adapters[r.adapter]).map((r) => view(adapters[r.adapter], r, rel, { fields: { path: seen.get(r.adapter)?.path ?? null } }));
  for (const a of LOCAL_ADAPTERS) {
    if (rows.some((r) => r.adapter === a.id)) continue;
    const st = seen.get(a.id);
    out.push(view(a, null, rel, {
      state: !st ? 'unknown' : st.installed ? 'detected' : 'missing',
      fields: {
        label: !st ? 'Not connected' : HEALTH[st.installed ? 'detected' : 'missing'].label, tone: 'idle',
        detail: st?.installed ? st.detail ?? null : null, installed: st ? st.installed : null, signed_in: st?.installed ? st.signed_in : null,
        signed_in_basis: st?.signed_in ? SIGN_IN_BASIS[a.signIn] ?? null : null, version: plainVersion(st?.version), path: st?.path ?? null, last_check_at: st?.checked_at ?? null,
      },
    }));
  }
  return [...out, apiView(rel)].map((p) => {
    // Working, but your own settings keep it from getting anything (sending.js).
    const why = p.state === 'available' && COMPANIES[p.adapter] ? refusal(p.adapter) : null;
    return why ? { ...p, label: 'Not allowed', tone: 'idle', usable: false, detail: why } : p;
  });
}

// ── Running it ──
const running = new Map();

/** Checks one connection now and gives its health afterwards. Costs nothing: no AI is asked. */
export function runDiagnostics(key) {
  if (!running.has(key)) running.set(key, check(key).finally(() => running.delete(key)));
  return running.get(key);
}

async function check(key) {
  if (key === 'claude-api') {
    if (!hasClaudeApi()) throw new HttpError(400, 'Add a Claude API key in Settings first.');
    const saved = savedKey();
    keyCheck = { key: saved, ...await checkKey() };
  } else {
    const a = LOCAL_ADAPTERS.find((x) => x.id === key);
    const row = a ? db.prepare('SELECT * FROM integrations WHERE adapter = ? ORDER BY id LIMIT 1').get(a.id)
      : db.prepare('SELECT * FROM integrations WHERE id = ?').get(Number(/^tool-(\d{1,15})$/.exec(key)?.[1] ?? 0));
    if (!a && !adapters[row?.adapter]?.sync) throw new HttpError(404, 'There’s nothing to check for that tool.');
    if (a) {
      forgetResolved();
      seen.set(a.id, await a.status({ fresh: true })); // the sync below uses this answer
    }
    if (row?.enabled) await syncIntegration(row.id);
  }
  return { provider: providers().find((p) => p.key === key), ...diagnostics() };
}

async function checkKey() {
  const at = nowIso();
  try {
    // Listing models needs a working key and isn't a paid request.
    const page = await claudeClient().models.list({ limit: 100 }, { timeout: 20_000, maxRetries: 1 });
    return { at, state: 'available', detail: null, models: page.data.map((m) => m.id) };
  } catch (err) {
    // Held back by your own settings: the key wasn't checked, so nothing is said about it.
    if (stoppedByYou(err.message)) throw new HttpError(403, err.message);
    const state = err?.status === 401 || err?.status === 403 ? 'key' : err?.status === 429 ? 'limited' : err?.status >= 500 || err?.name === 'APIConnectionError' || /reach the Claude API/.test(claudeErrorMessage(err)) ? 'offline' : 'error';
    return { at, state, detail: claudeErrorMessage(err).slice(0, 300), models: null };
  }
}

// ── RunFex itself ──
function system() {
  const n = (sql) => db.prepare(sql).get().n;
  const settings = getSettings();
  let bytes = null;
  for (const f of ['acc.db', 'acc.db-wal']) {
    try {
      bytes = (bytes ?? 0) + fs.statSync(path.join(DATA_DIR, f)).size;
    } catch {
      /* not there */
    }
  }
  const up = updateView();
  const cloud = cloudSyncBrief();
  return {
    version: APP_VERSION,
    desktop: Boolean(process.versions.electron),
    runtimes: { node: process.versions.node, electron: process.versions.electron ?? null, chromium: process.versions.chrome ?? null, sqlite: db.prepare('SELECT sqlite_version() AS v').get().v },
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    uptime_s: Math.round(process.uptime()),
    database_bytes: bytes,
    tasks: n("SELECT COUNT(*) AS n FROM tasks WHERE kind IS NULL OR kind != 'session'"),
    sessions: n("SELECT COUNT(*) AS n FROM tasks WHERE kind = 'session'"),
    conversations: n('SELECT COUNT(*) AS n FROM assistant_threads'),
    automations: { on: n('SELECT COUNT(*) AS n FROM automations WHERE enabled = 1'), total: n('SELECT COUNT(*) AS n FROM automations'), paused: Boolean(settings.automations_paused) },
    last_sync_at: db.prepare('SELECT MAX(at) AS at FROM sync_log WHERE ok = 1').get().at,
    cloud_backup: { on: cloud.enabled, last_at: cloud.last_upload_at ?? null, pending: Boolean(cloud.pending), failing: Boolean(cloud.error) },
    update: { available: up.available ? up.latest : null, checked_at: up.checked_at, error: up.error ? redact(up.error) : null },
  };
}

// ── The report ──
const KNOWN_HOSTS = /(^|\.)(anthropic\.com|openai\.com|github\.com|google\.com|googleapis\.com|cursor\.com)$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Takes out what could identify you or open something of yours: folders, addresses, emails, keys and account names. */
export function redact(text, { home = os.homedir(), names = [os.userInfo().username, ...db.prepare('SELECT username, display_name, google_email FROM users').all().flatMap((u) => [u.username, u.display_name, u.google_email]).filter(Boolean)] } = {}) {
  let t = String(text ?? '').replace(/[\r\n\t]+/g, ' ');
  if (home && home.length > 3) t = t.replace(new RegExp(`${esc(home).replace(/\\\\|\//g, '[\\\\/]+')}([\\\\/][^\\s"'<>|:;,)]*)*`, 'gi'), '[folder]');
  t = t
    .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, '[address]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b(bearer\s+|(?:token|key|secret|password|code)["']?\s*[:=]\s*)["']?[^\s"']{6,}/gi, '$1[hidden]')
    .replace(/\b(sk|ghp|gho|ghs|github_pat|mcr|acc|AIza|ya29|GOCSPX|xox[abp])[-_.]?[A-Za-z0-9._-]{8,}/g, '[hidden]')
    .replace(/(?<![\w.])(?:[A-Za-z]:[\\/]|\\\\|~[\\/]|\/(?=[\w.]))[^\s"'<>|:;,)]*(?: [^\s"'<>|:;,)\\/]*[\\/][^\s"'<>|:;,)]*)*/g, '[folder]')
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, (h) => (KNOWN_HOSTS.test(h) ? h : '[address]'))
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[hidden]');
  for (const name of names) if (name && name.length >= 3) t = t.replace(new RegExp(`(?<![\\w])${esc(name)}(?![\\w])`, 'gi'), '[name]');
  return t.slice(0, 300);
}

const ago = (iso) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : 'never');
const megabytes = (b) => (b == null ? 'not known' : `${(b / 1_048_576).toFixed(1)} MB`);
const yes = (v) => (v == null ? 'not known' : v ? 'yes' : 'no');

/** Plain text for a support request. Uses the adapters' own names, since you can rename a tool to anything. */
function report(sys, list) {
  const r = sys.runtimes;
  return [
    `RunFex ${sys.version ?? '(unknown version)'}${sys.desktop ? '' : ' (server only)'}`,
    `Made: ${ago(nowIso())}`,
    `System: ${sys.os}`,
    `Node ${r.node}${r.electron ? `, Electron ${r.electron}, Chromium ${r.chromium}` : ''}, SQLite ${r.sqlite}`,
    `Running for: ${Math.floor(sys.uptime_s / 3600)} h ${Math.floor((sys.uptime_s % 3600) / 60)} min`,
    `Database: ${megabytes(sys.database_bytes)}`,
    `Tasks: ${sys.tasks}, sessions: ${sys.sessions}, conversations: ${sys.conversations}`,
    `Automations: ${sys.automations.on} on of ${sys.automations.total}${sys.automations.paused ? ', all paused' : ''}`,
    `Last working sync: ${ago(sys.last_sync_at)}`,
    `Cloud backup: ${!sys.cloud_backup.on ? 'off' : `last ${ago(sys.cloud_backup.last_at)}${sys.cloud_backup.pending ? ', changes waiting' : ''}${sys.cloud_backup.failing ? ', failing' : ''}`}`,
    `Update: ${sys.update.available ? `${sys.update.available} is available` : 'none known'}, last looked ${ago(sys.update.checked_at)}${sys.update.error ? `, error: ${sys.update.error}` : ''}`,
    '',
    'AI connections',
    ...list.filter((p) => p.integration_id || p.state !== 'unknown').flatMap((p) => [
      `- ${adapters[p.adapter]?.name ?? p.name}: ${p.label}${p.version ? `, version ${redact(p.version)}` : ''}`,
      ...(p.installed != null ? [`    installed: ${yes(p.installed)}${p.installed ? `, signed in: ${yes(p.signed_in)}` : ''}`] : []),
      `    last check: ${ago(p.last_check_at)}, last one that worked: ${ago(p.last_ok_at)}`,
      ...(p.detail ? [`    detail: ${redact(p.detail)}`] : []),
      ...(p.runs ? [`    runs here in 7 days: ${p.runs.ok} worked, ${p.runs.failed} failed${p.runs.last_error ? ` (last failure: ${errorKind(p.runs.last_error)})` : ''}`] : []),
    ]),
  ].join('\n');
}

export function diagnostics() {
  const sys = system();
  const list = providers();
  return { system: sys, providers: list, report: report(sys, list) };
}
