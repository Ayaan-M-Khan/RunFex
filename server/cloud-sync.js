/**
 * Cloud sync: an encrypted copy of RunFex's data, kept in your Cloud Runner (your own app in Google AI Studio, which
 * stores it in your own Google Cloud project), so another computer signed in to the same runner can restore it.
 *
 * - The copy holds what a backup file holds (backup.js): never your password, API keys or ingest tokens.
 * - It's compressed and encrypted on this computer with a key made from your passphrase (scrypt, then AES-256-GCM).
 *   The passphrase never leaves this computer and isn't stored; what's kept is the key made from it, encrypted like
 *   your API keys. The runner only ever holds data it can't read.
 * - It uses the Cloud Runner connection's access key, so there's nothing new to paste. A change you make here goes up
 *   a couple of minutes after you stop making changes (at most ten minutes after the first one), anything else within
 *   the hour, and a last copy when the app quits or installs an update. Nothing goes up when nothing changed. The
 *   runner keeps the newest five copies and one a day for the week before.
 * - A failure that may pass by itself (no connection, a busy runner) is tried again after 5, 15, 30, then 60 minutes,
 *   and only raises an alert once it has lasted an hour. One that needs you (a revoked key, say) alerts at once.
 * - A change that hasn't gone up yet is remembered across restarts (pending_since), so one made just before the app
 *   closed, or during an upload that failed, goes up a few minutes after the next start.
 * - Several computers can share one runner. Each keeps its own data: nothing is merged, and restoring a copy replaces
 *   what's on that computer. If the others' copies push this one's out, it's sent again within a day.
 *
 * The runner's backup storage sits next to its feed and takes the same access key:
 *   PUT    …/api/meridian/backups      {format, version, device, app_version, created_at, sha256, data} → 201 details
 *   GET    …/api/meridian/backups      → { backups: [{ id, device, app_version, created_at, uploaded_at, size, sha256 }] }
 *   GET    …/api/meridian/backups/:id  → the details and data
 *   DELETE …/api/meridian/backups      → { deleted }
 *
 * A copy (data, base64) is: "MCS1", scrypt's log2(N), r and p, the salt's length, the salt, a 12-byte IV, the 16-byte
 * GCM tag, then the gzipped backup JSON encrypted. Everything before the IV is bound in as associated data.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { db, getRaw, setRaw, addEvent, notify } from './db.js';
import { encrypt, decrypt, sha256 } from './crypto.js';
import { parseConnection } from './adapters/cloud-runner.js';
import { makeBackup, previewBackup, restoreBackup } from './backup.js';
import { APP_VERSION } from './version.js';
import { checkCloud, localOnly, withCut } from './sending.js';
import { AdapterError, HttpError, nowIso, utcDay } from './util.js';
import { readLimitedText, ResponseTooLargeError } from './http-limits.js';

const scrypt = promisify(crypto.scrypt);
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const CONFIG = 'cloud_sync'; // its own settings row, so restoring a backup never changes it
const KEY_AAD = 'cloud-sync';
const MAGIC = Buffer.from('MCS1');
export const EVERY_MINUTES = 60;
export const SOON = { quietMs: 2 * 60_000, maxMs: 10 * 60_000, gapMs: 5 * 60_000 }; // after a change you make
export const RETRY_MINUTES = [5, 15, 30, 60]; // after a failure that may pass by itself
const ALERT_AFTER_MS = 60 * 60_000; // such a failure alerts only once it has lasted this long
export const MIN_PASSPHRASE = 10;
const MAX_PASSPHRASE = 1024;
export const KDF = { logN: 15, r: 8, p: 1 }; // 32 MB of memory and a fraction of a second, per guess
const MAX_COPY = 16 * 1024 * 1024; // what the runner stores at most
const MAX_REPLY = 24 * 1024 * 1024; // a copy in base64, with its details
const MAX_UNPACKED = 256 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const CHECK_CLOUD_MS = 24 * 60 * 60_000; // how often an unchanged computer checks its copy is still there
const NEAR_LIMIT = 0.8; // the share of MAX_COPY from which the card warns
const ID = /^[A-Za-z0-9_-]{1,200}$/;

// ── Encryption ──

export function deriveKey(passphrase, salt, { logN, r, p } = KDF) {
  return scrypt(String(passphrase).normalize('NFKC'), salt, 32, { N: 2 ** logN, r, p, maxmem: 256 * 1024 * 1024 });
}

const headerOf = (salt, { logN, r, p }) => Buffer.concat([MAGIC, Buffer.from([logN, r, p, salt.length]), salt]);

export function seal(plain, key, salt, kdf = KDF) {
  const head = headerOf(salt, kdf);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(head);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([head, iv, c.getAuthTag(), body]);
}

/** The salt and scrypt settings a copy's key was made with. */
export function readHeader(copy) {
  if (!Buffer.isBuffer(copy) || copy.length < 8 || !copy.subarray(0, 4).equals(MAGIC)) throw new HttpError(400, 'That isn’t a RunFex cloud backup.');
  const [logN, r, p, saltLen] = copy.subarray(4, 8);
  const ok = logN >= 14 && logN <= 17 && r >= 1 && r <= 8 && p >= 1 && p <= 4 && saltLen >= 16 && saltLen <= 64;
  if (!ok || copy.length < 8 + saltLen + 28) throw new HttpError(400, 'This version of RunFex can’t read that backup. Update the app, then try again.');
  return { kdf: { logN, r, p }, salt: copy.subarray(8, 8 + saltLen), headLen: 8 + saltLen };
}

/** Decrypts a copy. Throws if the key is wrong or a single byte was changed. */
export function unseal(copy, key) {
  const { headLen } = readHeader(copy);
  const d = crypto.createDecipheriv('aes-256-gcm', key, copy.subarray(headLen, headLen + 12));
  d.setAAD(copy.subarray(0, headLen));
  d.setAuthTag(copy.subarray(headLen + 12, headLen + 28));
  return Buffer.concat([d.update(copy.subarray(headLen + 28)), d.final()]);
}

// ── Settings and the runner connection ──

const config = () => getRaw(CONFIG) ?? null;
const isOn = (c = config()) => Boolean(c?.key_enc);

const DEVICE_NAMES = { win32: 'Windows PC', darwin: 'Mac', linux: 'Linux computer' };
export const defaultDevice = () => DEVICE_NAMES[process.platform] ?? 'Computer';

function cleanDevice(v) {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (s.length > 80) throw new HttpError(400, 'Name this computer in 80 characters or fewer.');
  return s || defaultDevice();
}

function checkPassphrase(p, { creating = false } = {}) {
  if (typeof p !== 'string' || !p.length) throw new HttpError(400, 'Enter your passphrase.');
  if (p.length > MAX_PASSPHRASE) throw new HttpError(400, `A passphrase can be up to ${MAX_PASSPHRASE} characters.`);
  if (creating && p.normalize('NFKC').length < MIN_PASSPHRASE) throw new HttpError(400, `Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
}

/** The Cloud Runner connection sync uses: the first one with a key, switched-on ones first. */
export function runnerRow() {
  return db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner' AND secret_enc IS NOT NULL ORDER BY enabled DESC, id LIMIT 1").get() ?? null;
}

/**
 * One of the runner's addresses next to its feed (backups, stats) and the access key, read from the Cloud Runner
 * connection.
 */
export function runnerEndpoint(name) {
  checkCloud(); // local-only mode: every request to the runner's storage and stats gets its address and key here
  const row = runnerRow();
  if (!row) throw needs(new HttpError(409, 'Connect your Cloud Runner first: Connect a tool, then Cloud Runner (AI Studio).'), CONNECT);
  let conn;
  try {
    conn = parseConnection(decrypt(row.secret_enc, row.id));
  } catch (err) {
    throw new HttpError(409, err instanceof AdapterError ? err.message : 'The Cloud Runner connection’s key can’t be read. Add it again on the Cloud Runner tool’s page.');
  }
  const url = new URL(conn.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/feed')) throw new HttpError(409, 'The Cloud Runner connection’s feed URL should end in /feed. Copy it again from the runner’s desktop connection panel.');
  url.pathname = `${path.slice(0, -'/feed'.length)}/${name}`;
  return { row, base: url.toString(), key: conn.key, host: url.host };
}

const connection = () => runnerEndpoint('backups');

const REPUBLISH = 'Your runner doesn’t store backups yet. Open it in Google AI Studio and publish its newest version.';

/** An error that may pass by itself, so it's tried again soon rather than in an hour. */
const passing = (err) => Object.assign(err, { transient: true });
/** An error only you can fix, with the one thing to do about it (the card shows it). */
const needs = (err, action) => Object.assign(err, { action });
const TOO_LARGE = () => needs(new HttpError(413, 'Your data is too large for the runner to keep (over 16 MB once compressed).'),
  'Keep finished work for less time (Privacy & data), or delete large tasks and conversations. Until then, make a backup on this computer in Settings → Backup.');
const SIGN_IN = 'Sign in to your runner again on this card.';
const CONNECT = 'Connect your Cloud Runner again: Connect a tool, then Cloud Runner (AI Studio).';

/** One request to the runner's backup storage. Errors say what to do; the key never appears in them. */
async function call(conn, method, path = '', body, signal = null) {
  let res;
  try {
    res = await fetch(conn.base + path, {
      method,
      headers: { Authorization: `Bearer ${conn.key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', // the key only ever goes to the address you gave
      signal: withCut(signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS)),
    });
  } catch {
    throw passing(new HttpError(424, `Couldn’t reach the runner at ${conn.host}. Check that it’s published, then try again.`));
  }
  if (res.status === 401 || res.status === 403) throw needs(new HttpError(424, 'The runner refused the access key. Sign in to your runner again here, or add a new key on the Cloud Runner tool’s page.'), SIGN_IN);
  if (res.status === 404) throw path ? new HttpError(404, 'That backup is no longer in the cloud.') : new HttpError(424, REPUBLISH);
  if (res.status === 413) throw Object.assign(TOO_LARGE(), { status: 424 });
  if (res.status === 429) throw passing(new HttpError(424, 'The runner is limiting requests right now. RunFex tries again shortly.'));
  if (res.status >= 500) throw passing(new HttpError(424, `The runner returned an error (${res.status}). RunFex tries again shortly.`));
  if (!res.ok) throw new HttpError(424, `The runner returned an error (${res.status}). Try again later.`);
  let text;
  try {
    text = await readLimitedText(res, MAX_REPLY);
  } catch (err) {
    if (err instanceof ResponseTooLargeError) throw new HttpError(424, 'The runner’s reply is too large to read.');
    throw passing(new HttpError(424, 'The runner’s reply could not be read. Try again later.'));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(424, REPUBLISH); // an older runner answers unknown addresses with its web page
  }
}

const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** A backup's details as the runner reported them; one without a usable id is left out. */
function cleanDetails(b) {
  if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !ID.test(b.id)) return null;
  return {
    id: b.id,
    device: str(b.device, 80),
    app_version: str(b.app_version, 20),
    created_at: iso(b.created_at),
    uploaded_at: iso(b.uploaded_at),
    size: Number.isSafeInteger(b.size) && b.size >= 0 ? b.size : null,
  };
}

// ── Backing up ──

let inFlight = null; // the upload running now: { key (which setup it's for), ctrl, promise }
let following = null; // one more upload, asked for while that one runs
let lastCheck = 0; // when the hourly check last ran, including ones that found nothing new
let firstChangeAt = 0; // the first change you made here since the last check, and the latest one (0: none)
let lastChangeAt = 0;

/** Whether cloud sync is still set up as it was then: not turned off, or set up again with another passphrase. */
const stillSet = (then) => isOn() && config().key_enc === then?.key_enc;

/** Saves what a run found, unless sync was turned off or set up again while it ran. */
function record(started, patch) {
  if (stillSet(started)) setRaw(CONFIG, { ...config(), ...patch });
}

/** Stops the upload running now: it was for a setup that's gone. */
function stopUpload() {
  inFlight?.ctrl.abort();
  firstChangeAt = lastChangeAt = 0;
}

// What changed, not when it was made: an unchanged app isn't uploaded again.
export const hashOf = (backup) => sha256(JSON.stringify({ ...backup, exported_at: null }));

/** Whether this computer has anything the newest copy in the cloud doesn't. */
export function hasChanges(cfg = config()) {
  return isOn(cfg) && hashOf(makeBackup(APP_VERSION)) !== cfg.last_hash;
}

/**
 * Called after you change something here (the app's own requests that change data): the change goes up once you've
 * stopped making changes for a couple of minutes, or ten minutes after the first one if you keep going.
 */
export function noteChange(now = Date.now()) {
  if (!isOn()) return;
  if (!firstChangeAt) {
    firstChangeAt = now;
    keepPending(now);
  }
  lastChangeAt = now;
}

/** Remembers, across a restart too, that something here isn't in the cloud yet. */
function keepPending(at = Date.now()) {
  const cfg = config();
  if (isOn(cfg) && !cfg.pending_since) setRaw(CONFIG, { ...cfg, pending_since: new Date(at).toISOString() });
}

/** When the first change that hasn't gone up was made (0: none noted). */
const pendingSince = (cfg) => firstChangeAt || Date.parse(cfg?.pending_since ?? '') || 0;

/**
 * Whether the newest copy from this computer is gone from the cloud: other computers' copies pushed it out, or it was
 * deleted from one of them. Looked up at most once a day. When it can't be looked up, the copy counts as there.
 */
async function copyIsGone(conn, cfg, signal) {
  if (!cfg.last_backup_id || Date.now() - (Date.parse(cfg.checked_at ?? '') || 0) < CHECK_CLOUD_MS) return false;
  let list;
  try {
    list = (await call(conn, 'GET', '', undefined, signal))?.backups;
  } catch {
    return false;
  }
  if (!Array.isArray(list)) return false;
  record(cfg, { checked_at: nowIso() });
  return !list.some((b) => b?.id === cfg.last_backup_id || b?.device === cfg.device);
}

async function upload(cfg, { force, signal }) {
  const conn = connection();
  const backup = makeBackup(APP_VERSION);
  const hash = hashOf(backup);
  if (!force && hash === cfg.last_hash && !(await copyIsGone(conn, cfg, signal))) return { uploaded: false };
  const key = Buffer.from(decrypt(cfg.key_enc, KEY_AAD), 'base64');
  const copy = seal(await gzip(Buffer.from(JSON.stringify(backup))), key, Buffer.from(cfg.salt, 'base64'), cfg.kdf);
  if (copy.length > MAX_COPY) throw TOO_LARGE();
  const out = await call(conn, 'PUT', '', {
    format: 'meridian-backup',
    version: 1,
    device: cfg.device,
    app_version: String(APP_VERSION ?? 'unknown').slice(0, 20),
    created_at: backup.exported_at,
    sha256: sha256(copy),
    data: copy.toString('base64'),
  }, signal);
  return { uploaded: true, hash, id: cleanDetails(out)?.id ?? null, size: copy.length };
}

async function run({ force, signal }) {
  const started = config();
  if (!isOn(started)) throw new HttpError(409, 'Cloud sync is off.');
  const at = nowIso();
  const since = [firstChangeAt, lastChangeAt];
  firstChangeAt = lastChangeAt = 0; // this run takes every change so far; later ones start the clock again
  try {
    const out = await upload(started, { force, signal });
    record(started, {
      last_attempt_at: at, last_error: null, last_action: null, retry: false, fails: 0, failing_since: null, alerted: false,
      pending_since: firstChangeAt ? new Date(firstChangeAt).toISOString() : null,
      ...(out.uploaded ? { last_upload_at: nowIso(), last_hash: out.hash, last_backup_id: out.id, last_size: out.size, checked_at: nowIso() } : {}),
    });
    if (started.last_error && started.alerted) addEvent(null, 'connection', 'Cloud sync is backing up again');
    return out;
  } catch (err) {
    // Turned off or set up again meanwhile: not a failure to report, and the changes belong to the new setup.
    if (!stillSet(started)) throw new HttpError(409, 'Cloud sync was turned off or set up again, so this copy was stopped.');
    // What this run would have sent still waits.
    if (since[0]) [firstChangeAt, lastChangeAt] = [since[0], Math.max(since[1], lastChangeAt)];
    if (localOnly()) throw err; // stopped by local-only mode, which isn't a problem to record or alert about
    const message = err instanceof HttpError ? err.message : `Cloud sync failed: ${err.message}`;
    if (!(err instanceof HttpError)) console.error('[acc] cloud sync:', err);
    const failingSince = started.last_error ? started.failing_since ?? started.last_attempt_at ?? at : at;
    // One that may pass by itself is tried again soon and only alerts once it has lasted an hour; one that needs you
    // (a revoked key, an old runner) alerts at once.
    const alert = !err.transient || Date.parse(at) - Date.parse(failingSince) >= ALERT_AFTER_MS;
    record(started, {
      last_attempt_at: at, last_error: message, last_action: err.action ?? null, retry: Boolean(err.transient), fails: (started.last_error ? started.fails ?? 1 : 0) + 1,
      failing_since: failingSince, alerted: Boolean(started.alerted && started.last_error) || alert, pending_since: started.pending_since ?? at,
    });
    if (alert && !(started.last_error && started.alerted)) addEvent(null, 'connection', `Cloud sync couldn’t back up: ${message}`);
    if (alert) notify({ kind: 'connection', severity: 'err', title: 'Cloud sync couldn’t back up', body: message, dedupe: `cloud-sync:${utcDay()}` });
    throw err;
  }
}

function start({ force }) {
  const ctrl = new AbortController();
  const entry = { key: config()?.key_enc, ctrl };
  inFlight = entry;
  entry.promise = run({ force, signal: ctrl.signal }).finally(() => {
    if (inFlight === entry) inFlight = null;
  });
  return entry.promise;
}

/**
 * Backs up now. force uploads even if nothing changed since the last copy. While an upload is running, that one is the
 * answer, unless it can't be: it's for an earlier setup, or you asked for a copy (force) and changed something after it
 * read your data. Then one more follows it, shared by everyone who asks meanwhile.
 */
export function backUpNow({ force = false } = {}) {
  if (!inFlight) return start({ force });
  const { key, promise } = inFlight;
  if (!force && key === config()?.key_enc) return promise;
  following ??= promise.catch(() => null).then((r) => {
    following = null;
    if (inFlight) return inFlight.promise;
    if (r?.uploaded && key === config()?.key_enc && !hasChanges()) return r;
    return start({ force: true });
  });
  return following;
}

/** When the next check is due: soon after a change you made, sooner after a failure that may pass, else hourly. */
function nextCheckAt(cfg, now = null) {
  let last = Math.max(lastCheck, Date.parse(cfg.last_attempt_at ?? '') || 0);
  if (now != null && last > now + 60_000) last = 0; // the computer's clock was set back: don't wait for it to catch up
  if (cfg.last_error && cfg.retry) return last + RETRY_MINUTES[Math.min(Math.max(cfg.fails ?? 1, 1), RETRY_MINUTES.length) - 1] * 60_000 - 5_000;
  const hourly = last + EVERY_MINUTES * 60_000 - 5_000;
  const first = pendingSince(cfg);
  if (!first || cfg.last_error) return hourly; // a failure that needs you isn't helped by trying sooner
  const settled = Math.min((lastChangeAt || first) + SOON.quietMs, first + SOON.maxMs);
  return Math.min(hourly, Math.max(settled, last + SOON.gapMs));
}

/**
 * Called every minute by the scheduler: uploads a new copy if anything changed, when a check is due (see nextCheckAt).
 * Returns the run when one starts (it never rejects: a failure is recorded, and alerted when it needs you), or null.
 */
export function maybeCloudSync(now = Date.now()) {
  const cfg = config();
  if (inFlight || !isOn(cfg) || localOnly()) return null;
  if (now < nextCheckAt(cfg, now)) return null;
  lastCheck = now;
  return backUpNow().catch(() => null);
}

/**
 * Before the app quits or installs an update: uploads a copy if something changed since the last one, waiting at most
 * `ms` in all. Never throws. Returns 'off', 'unchanged', 'uploaded', 'failed' or 'timeout'. After the last two, the
 * change is remembered and goes up soon after the next start.
 */
export async function backUpBeforeExit({ ms = 6000 } = {}) {
  let timer;
  const deadline = Date.now() + ms;
  try {
    if (!isOn() || localOnly()) return 'off';
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), ms);
    });
    const wait = (run) => Promise.race([run.then((r) => (r.uploaded ? 'uploaded' : 'unchanged'), () => 'failed'), timeout]);
    let result = 'unchanged';
    // An upload already running read your data before you quit: wait for it, then look for changes made since. If it
    // failed, or was for an earlier setup, there's still one try left in the same few seconds.
    while (inFlight && result !== 'timeout') result = await wait(inFlight.promise);
    if (!isOn()) return 'off';
    if (result !== 'timeout' && hasChanges()) result = Date.now() < deadline ? await wait(backUpNow()) : 'timeout';
    if (!isOn()) return 'off';
    if (result === 'timeout' || result === 'failed') keepPending();
    return result;
  } catch (err) {
    console.error('[acc] cloud sync before exit:', err.message);
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

let compared = null; // the last full comparison: { writes, hash, changes }
/** hasChanges for the card, comparing again only after something was written to the database. */
function hasChangesCached(cfg) {
  const writes = db.prepare('SELECT total_changes() AS n').get().n;
  if (compared?.writes !== writes || compared.hash !== cfg.last_hash) compared = { writes, hash: cfg.last_hash, changes: hasChanges(cfg) };
  return compared.changes;
}

/**
 * How cloud sync stands, for the card: state is off, running, needs_you, retrying, pending or ok. `changes` compares
 * everything here with the last copy, so it's never "all backed up" when something isn't. `action` is what you need to
 * do, or null when nothing is.
 */
function cloudStatus(cfg) {
  if (!isOn(cfg)) return { state: 'off' };
  const failed = Boolean(cfg.last_error);
  const changes = hasChangesCached(cfg);
  const size = cfg.last_size ?? null;
  return {
    state: inFlight ? 'running' : failed ? (cfg.retry ? 'retrying' : 'needs_you') : changes || pendingSince(cfg) ? 'pending' : 'ok',
    running: Boolean(inFlight),
    failed,
    changes,
    last_success_at: cfg.last_upload_at ?? null,
    last_attempt_at: cfg.last_attempt_at ?? null,
    next_at: new Date(Math.max(Date.now(), nextCheckAt(cfg))).toISOString(),
    action: failed && !cfg.retry ? cfg.last_action ?? 'Fix the problem above, then press Back up now.' : null,
    size,
    max_size: MAX_COPY,
    near_limit: size != null && size >= MAX_COPY * NEAR_LIMIT,
  };
}

/**
 * The runner's address, to fill in when you sign in to it: from the Cloud Runner connection, or the last address you
 * signed in to. Not secret: it's the web address of your runner's page.
 */
function runnerAddress(row) {
  if (row) {
    try {
      const url = new URL(parseConnection(decrypt(row.secret_enc, row.id)).url);
      return url.protocol === 'https:' ? url.host : url.origin;
    } catch {
      /* fall back to the last address used */
    }
  }
  const saved = getRaw('cloud_runner_address');
  return typeof saved === 'string' ? saved : null;
}

/** Cloud sync as the Settings page shows it. */
export function cloudSyncView() {
  const cfg = config();
  const row = runnerRow();
  const on = isOn(cfg);
  return {
    connection: row ? { id: row.id, name: row.name, enabled: Boolean(row.enabled), status: row.status, error: row.status === 'error' ? row.last_error : null } : null,
    runner_address: runnerAddress(row),
    enabled: on,
    device: on ? cfg.device : defaultDevice(),
    last_upload_at: on ? cfg.last_upload_at ?? null : null,
    last_error: on ? cfg.last_error ?? null : null,
    retrying: on && Boolean(cfg.last_error && cfg.retry), // a failure that may pass by itself, tried again at next_at
    alerted: on && Boolean(cfg.last_error && cfg.alerted), // failing long enough (or badly enough) that you were told
    pending: on && pendingSince(cfg) > 0, // a change you made is waiting to go up
    next_at: on ? new Date(Math.max(Date.now(), nextCheckAt(cfg))).toISOString() : null,
    busy: Boolean(inFlight),
    status: cloudStatus(cfg),
    every_minutes: EVERY_MINUTES,
    min_passphrase: MIN_PASSPHRASE,
  };
}

/** The status bar's one line about cloud sync, from what's kept here (no request to the runner). */
export function cloudSyncBrief() {
  const cfg = config();
  if (!isOn(cfg)) return { enabled: false };
  return {
    enabled: true,
    busy: Boolean(inFlight),
    pending: pendingSince(cfg) > 0,
    last_upload_at: cfg.last_upload_at ?? null,
    next_at: new Date(Math.max(Date.now(), nextCheckAt(cfg))).toISOString(),
    error: cfg.last_error ? { retrying: Boolean(cfg.retry), needs_you: !cfg.retry, signin: /refused the access key/.test(cfg.last_error), alerted: Boolean(cfg.alerted) } : null,
  };
}

function keyConfig(device, salt, kdf, key) {
  return { device, salt: salt.toString('base64'), kdf, key_enc: encrypt(key.toString('base64'), KEY_AAD), enabled_at: nowIso(), last_upload_at: null, last_hash: null, last_attempt_at: null, last_error: null, pending_since: null };
}

export const MISMATCH = 'This passphrase doesn’t open the copies already in your Cloud Runner';

/**
 * Whether a passphrase opens the newest copy already in the cloud, so every computer uses the same one. Null when
 * there's no copy, or it can't be fetched to check; otherwise { ok, device, created_at }.
 */
async function checkAgainstCloud(passphrase) {
  let newest;
  let copy;
  try {
    [newest] = await listCloudBackups();
    if (!newest) return null;
    const r = await call(connection(), 'GET', `/${encodeURIComponent(newest.id)}`);
    if (typeof r?.data !== 'string') return null;
    copy = Buffer.from(r.data, 'base64');
  } catch {
    return null; // an older runner, or it can't be reached: turning on goes ahead, and the card shows any problem
  }
  const about = { device: newest.device, created_at: newest.created_at };
  let head;
  try {
    head = readHeader(copy);
  } catch {
    return null;
  }
  try {
    unseal(copy, await deriveKey(passphrase, head.salt, head.kdf));
    return { ok: true, ...about };
  } catch {
    return { ok: false, ...about };
  }
}

/**
 * Turns cloud sync on with a passphrase and uploads the first copy. When the runner already has copies, the
 * passphrase must open them (the same one on every computer), unless newPassphrase says to start over with this one.
 */
export async function enableCloudSync({ passphrase, device, newPassphrase = false } = {}) {
  checkPassphrase(passphrase, { creating: true });
  const name = cleanDevice(device);
  connection(); // there's a Cloud Runner connection to use
  if (!newPassphrase) {
    const cloud = await checkAgainstCloud(passphrase);
    if (cloud && !cloud.ok) {
      const from = cloud.device ? ` (the newest is from ${cloud.device})` : '';
      throw new HttpError(409, `${MISMATCH}${from}. Use the passphrase you set there, so your computers share one set of copies, or choose to start over with this one.`);
    }
  }
  const salt = crypto.randomBytes(16);
  const next = keyConfig(name, salt, KDF, await deriveKey(passphrase, salt, KDF));
  setRaw(CONFIG, next);
  stopUpload();
  addEvent(null, 'connection', 'Cloud sync turned on');
  try {
    await backUpNow({ force: true });
  } catch {
    /* the view shows why */
  }
  return cloudSyncView();
}

/** Turns cloud sync off and forgets the key. Copies already in the cloud stay until you delete them. */
export function disableCloudSync() {
  if (config()) {
    setRaw(CONFIG, undefined);
    stopUpload();
    addEvent(null, 'connection', 'Cloud sync turned off');
  }
  return cloudSyncView();
}

/** The copies in the cloud, newest first. */
export async function listCloudBackups() {
  const r = await call(connection(), 'GET');
  if (!Array.isArray(r?.backups)) throw new HttpError(424, REPUBLISH);
  return r.backups.slice(0, 50).map(cleanDetails).filter(Boolean).sort((a, b) => (b.uploaded_at ?? '').localeCompare(a.uploaded_at ?? ''));
}

/** Deletes every copy in the cloud. With sync still on, the next check uploads a new one. */
export async function deleteCloudBackups() {
  // One going up now would land after the rest were deleted.
  while (inFlight) await inFlight.promise.catch(() => {});
  const r = await call(connection(), 'DELETE');
  const n = Number.isSafeInteger(r?.deleted) ? r.deleted : null;
  const cfg = config();
  if (isOn(cfg)) record(cfg, { last_hash: null, last_backup_id: null, last_upload_at: null });
  addEvent(null, 'connection', n == null ? 'Deleted the cloud backups' : `Deleted ${n} cloud backup${n === 1 ? '' : 's'}`);
  return { deleted: n };
}

/** A connection kept through a restore, with its key (restoreBackup puts it back). */
function kept(row) {
  try {
    return { adapter: row.adapter, name: row.name, secret: decrypt(row.secret_enc, row.id), secret_hint: row.secret_hint, enabled: row.enabled, budget_usd: row.budget_usd };
  } catch {
    return null;
  }
}

/** Restoring a backup file keeps the Cloud Runner connection while cloud sync is on, so sync keeps working. */
export function keepThroughRestore() {
  const row = isOn() ? runnerRow() : null;
  return row ? [kept(row)].filter(Boolean) : [];
}

/** Fetches a copy, checks it arrived whole and opens it with its passphrase. */
async function openCopy({ id, passphrase }) {
  if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(400, 'Choose a backup to restore.');
  checkPassphrase(passphrase);
  const conn = connection();
  const r = await call(conn, 'GET', `/${encodeURIComponent(id)}`);
  if (typeof r?.data !== 'string') throw new HttpError(424, REPUBLISH);
  const copy = Buffer.from(r.data, 'base64');
  if (typeof r.sha256 === 'string' && sha256(copy) !== r.sha256.toLowerCase()) throw new HttpError(424, 'That backup arrived damaged. Try again.');
  const { salt, kdf } = readHeader(copy);
  const key = await deriveKey(passphrase, salt, kdf);
  let packed;
  try {
    packed = unseal(copy, key);
  } catch {
    throw new HttpError(400, 'That passphrase doesn’t open this backup. Use the passphrase set on the computer that made it.');
  }
  let backup;
  try {
    backup = JSON.parse((await gunzip(packed, { maxOutputLength: MAX_UNPACKED })).toString('utf8'));
  } catch {
    throw new HttpError(400, 'That backup can’t be read.');
  }
  return { backup, conn, salt, kdf, key, device: str(r.device, 80) };
}

/** What restoring a copy would bring and replace, without changing anything. */
export async function previewFromCloud({ id, passphrase } = {}) {
  const { backup, device } = await openCopy({ id, passphrase });
  return { ...previewBackup(backup), from: device };
}

/**
 * Replaces everything here with a copy from the cloud, like restoring a backup file, keeping the Cloud Runner
 * connection. keepSyncing turns sync on (or keeps it on) with the copy's passphrase. beforeReplace runs once the copy is
 * open and checked, just before anything here is replaced, and can refuse by throwing.
 */
export async function restoreFromCloud({ id, passphrase, keepSyncing = true, beforeReplace = () => {} } = {}) {
  const { backup, conn, salt, kdf, key, device } = await openCopy({ id, passphrase });
  await beforeReplace(backup);
  const counts = restoreBackup(backup, { keep: [kept(conn.row)].filter(Boolean) });
  if (keepSyncing) {
    const prev = config();
    setRaw(CONFIG, keyConfig(isOn(prev) ? prev.device : defaultDevice(), salt, kdf, key));
    stopUpload();
  }
  return { ...counts, from: device };
}
