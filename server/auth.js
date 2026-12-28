/**
 * Your account: sign-in with a password (and two-step verification if you turn it on) or with a linked Google
 * account, sessions, and the security settings.
 *
 * - Passwords are stored as salted scrypt hashes. New passwords need 12+ characters and can't be a common one.
 * - Sign-in takes the same time whether or not the username exists, so usernames can't be probed.
 * - Ten tries per address per 15 minutes; twenty wrong passwords lock the account for 15 minutes from everywhere.
 * - Session cookies are HttpOnly, SameSite=Strict, and Secure over HTTPS. Without "keep me signed in", a session
 *   ends when the app closes or after 12 hours without use; with it, after 30 days.
 * - An account made with Google can go without a password. Whatever asks others for their password then asks for a fresh
 *   Google sign-in instead, and Google can't be unlinked until there is a password.
 * - Each new sign-in raises a "New sign-in" alert, and you can see and end your sessions.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db, notify } from './db.js';
import { sha256, randomToken, safeEqual, encrypt, decrypt } from './crypto.js';
import { HttpError, nowIso } from './util.js';
import { noteNewInstall } from './disclosure.js';
import { APP_VERSION } from './version.js';
import { findRecovery, newRecoveryCodes, newSecret, otpauthUri, qrSvg, verifyCode } from './totp.js';
import {
  cancelGoogleFlow, callbackPage, endGoogleFlows, fetchGooglePicture, finishGoogleFlow, GOOGLE_ISSUER, googleFlowUrl, googleRegistration, googleStatus, pollGoogleFlow, removeGoogleClient, saveGoogleClient, startGoogleFlow,
} from './google-auth.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'acc_session';
const LONG_DAYS = 30;
const SHORT_HOURS = 12;
const TOTP_AAD = 'totp-secret';

// scrypt's cost: N = 2^17 (r 8, p 1), OWASP's recommended minimum. Hashes made before 1.33 used Node's default,
// 2^14, and say so by having no cost field; they still work and are redone at the new cost at the next sign-in.
const COST = 2 ** 17;
const OLD_COST = 2 ** 14;
const scryptAt = (password, salt, len, N) => scrypt(password, salt, len, { N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAt(password, salt, 64, COST);
  return `scrypt$${COST}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function parseHash(stored) {
  const parts = String(stored ?? '').split('$');
  if (parts[0] !== 'scrypt') return null;
  const [N, salt, hash] = parts.length === 3 ? [OLD_COST, parts[1], parts[2]] : parts.length === 4 ? [Number(parts[1]), parts[2], parts[3]] : [];
  // Only powers of two from 2^14 to today's cost: a stored cost can't make a check use more time or memory.
  if (!salt || !hash || !Number.isInteger(Math.log2(N)) || N < OLD_COST || N > COST) return null;
  return { N, salt, hash };
}

/** An account made with Google may have no password: this in place of a hash, which nothing you type matches. */
const NO_PASSWORD = 'none';
const hasPassword = (u) => parseHash(u?.pass_hash) !== null;

/** The account here was made with Google and has no password, so the sign-in page doesn't ask for one. */
const googleOnly = () => Boolean(db.prepare('SELECT 1 FROM users WHERE pass_hash = ?').get(NO_PASSWORD));

/** True when a stored hash is below today's cost, so the next sign-in should redo it. */
export const needsRehash = (stored) => (parseHash(stored)?.N ?? 0) < COST;

export async function verifyPassword(password, stored) {
  const h = parseHash(stored);
  if (!h) return false;
  const expected = Buffer.from(h.hash, 'base64');
  const actual = await scryptAt(String(password), Buffer.from(h.salt, 'base64'), expected.length, h.N);
  return crypto.timingSafeEqual(expected, actual);
}

// Checked against when the username doesn't exist, so a wrong username takes as long as a wrong password.
let dummyHash = null;
const dummy = async () => (dummyHash ??= await hashPassword(randomToken(12)));

export const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

let setupCode = null;

/** First run: a one-time code printed to the console, so nobody else on the network can claim the account. */
export function issueSetupCode() {
  setupCode = userCount() === 0 ? randomToken(6) : null;
  return setupCode;
}

// ── Passwords ────────────────────────────────────────────────────────────────────────────────────────────────────
const COMMON = new Set(('password password1 password123 passw0rd 123456789012 1234567890 12345678910 qwertyuiop qwerty123456 letmeinplease '
  + 'iloveyou123 administrator welcome123 trustno1trustno1 abc123abc123 football123 baseball123 monkey123456 dragon123456 sunshine123 '
  + 'princess123 superman123 starwars123 whatever123 changeme123 default12345 aicommandcenter commandcenter').split(' '));

/** Rules for a new password. Returns null when it's fine, or the reason it isn't. */
export function passwordProblem(password, username = '') {
  if (typeof password !== 'string' || password.length < 12) return 'Use at least 12 characters.';
  if (password.length > 200) return 'Use at most 200 characters.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password) || /^(?:0123456789|1234567890|abcdefghij|qwertyuiop)/.test(lower)) return 'That password is too common. Pick something only you would use.';
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) return 'Don’t include your username in the password.';
  if (new Set(password).size < 6) return 'Use a wider mix of characters.';
  return null;
}

function validateUsername(username) {
  if (typeof username !== 'string' || !/^[\w.@-]{3,64}$/.test(username.trim())) throw new HttpError(400, 'Username must be 3–64 letters, numbers, or . _ @ -');
}

// ── Cookies and sessions ─────────────────────────────────────────────────────────────────────────────────────────
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        /* a malformed cookie is ignored */
      }
    }
  }
  return out;
}

function setCookie(req, res, value, maxAgeSec) {
  const parts = [`${COOKIE}=${value}`, 'HttpOnly', 'SameSite=Strict', 'Path=/'];
  if (maxAgeSec != null) parts.push(`Max-Age=${maxAgeSec}`);
  // Secure over HTTPS, and always when ACC_SECURE_COOKIE=1 (a server reached over the network behind HTTPS).
  if (req.secure || process.env.ACC_SECURE_COOKIE === '1') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/** One cookie for each sign-in, so a late answer to an abandoned one can't replace the cookie of the next. */
const flowCookie = (state) => `acc_google_flow_${sha256(String(state ?? '')).slice(0, 16)}`;
/** Answers with Google's address; the browser that started keeps a cookie to finish with (Lax: Google sends it back). */
function sendGoogleFlow(req, res, { browser, ...flow }) {
  if (browser) {
    const secure = req.secure || process.env.ACC_SECURE_COOKIE === '1' || /^https:/i.test(process.env.ACC_PUBLIC_URL ?? '');
    res.setHeader('Set-Cookie', `${flowCookie(new URL(flow.url).searchParams.get('state'))}=${browser}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${secure ? '; Secure' : ''}`);
  }
  res.json(flow);
}

/** A short, readable description of where a session is, from its browser's user agent. */
export function deviceOf(ua = '') {
  const s = String(ua ?? '');
  if (!s) return 'Unknown device (signed in before 1.0)';
  const os = /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Linux/.test(s) ? 'Linux' : 'another system';
  if (/Electron\//.test(s) || /AI ?Command ?Center/i.test(s)) return `Desktop app on ${os}`;
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'A browser';
  return `${browser} on ${os}`;
}

export function startSession(req, res, userId, { method = 'password', remember = false } = {}) {
  const token = randomToken();
  const now = Date.now();
  // Signing in always makes a new session; one this browser already had ends.
  const old = tokenOf(req);
  if (old) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(old));
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen, user_agent, method, persistent) VALUES(?, ?, ?, ?, ?, ?, ?, ?)').run(
    sha256(token), userId, now + (remember ? LONG_DAYS * 86_400_000 : SHORT_HOURS * 3_600_000), now, now, String(req.get('user-agent') ?? '').slice(0, 300), method, remember ? 1 : 0,
  );
  db.prepare('UPDATE users SET last_sign_in_at = ? WHERE id = ?').run(nowIso(), userId);
  // Without "keep me signed in", the cookie lasts until the app or browser closes.
  setCookie(req, res, token, remember ? LONG_DAYS * 86_400 : null);
  const where = deviceOf(req.get('user-agent'));
  notify({ kind: 'security', severity: 'info', title: 'New sign-in', body: `${method === 'google' ? 'With Google' : method === 'google+2fa' ? 'With Google and a verification code' : method === 'password+2fa' ? 'With your password and a verification code' : 'With your password'}, from ${where}. If this wasn’t you, change your password and sign out other sessions in Sign-in & security.`, dedupe: `signin:${sha256(token).slice(0, 12)}` });
  return sha256(token);
}

/** Sign-ins with Google whose result was just collected: flow key hash -> the session or two-step challenge it made. */
const collected = new Map();
function noteCollected(flow, made) {
  for (const [k, c] of collected) if (Date.now() - c.at > 60_000) collected.delete(k);
  collected.set(sha256(String(flow)), { ...made, at: Date.now() });
}
/** Cancelled while its result was on the way to the window: what it had made is taken back. */
function undoCollected(flow) {
  const key = sha256(String(flow ?? ''));
  const c = collected.get(key);
  collected.delete(key);
  if (!c || Date.now() - c.at > 60_000) return;
  if (c.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(c.session);
  if (c.challenge) challenges.delete(c.challenge);
}

const tokenOf = (req) => parseCookies(req.headers.cookie)[COOKIE];

export function currentUser(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const hash = sha256(token);
  const row = db.prepare('SELECT u.id, u.username, u.display_name, s.expires_at, s.last_seen, s.persistent, s.method, s.created_at, s.confirmed_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(hash);
  const now = Date.now();
  if (!row || row.expires_at < now) return null;
  // Short sessions stay alive while you use them; record use at most once a minute.
  if (!row.last_seen || now - row.last_seen > 60_000) {
    const expires = row.persistent ? row.expires_at : now + SHORT_HOURS * 3_600_000;
    db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').run(now, expires, hash);
  }
  return { id: row.id, username: row.username, display_name: row.display_name ?? null, session: hash, method: row.method ?? 'password', started: row.created_at ?? 0, confirmed: row.confirmed_at ?? 0 };
}

export function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
  req.user = user;
  next();
}

export function pruneSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

// ── Throttling ───────────────────────────────────────────────────────────────────────────────────────────────────
const attempts = new Map(); // ip -> times
const failures = new Map(); // user id -> times of wrong passwords or codes
const WINDOW = 15 * 60_000;
// Keys whose times are all older than the window are dropped, at most once a minute, so the maps can't grow for ever.
let swept = 0;
function sweep(now) {
  if (now - swept < 60_000) return;
  swept = now;
  for (const m of [attempts, failures]) for (const [k, times] of m) if (!times.some((t) => now - t < WINDOW)) m.delete(k);
}
function throttle(key, max = 10, { count = true } = {}) {
  const now = Date.now();
  sweep(now);
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= max) throw new HttpError(429, 'Too many sign-in attempts. Wait 15 minutes, then try again.');
  if (!count) return;
  recent.push(now);
  attempts.set(key, recent);
}
function lockedOut(userId) {
  const now = Date.now();
  const recent = (failures.get(userId) ?? []).filter((t) => now - t < WINDOW);
  failures.set(userId, recent);
  return recent.length >= 20;
}
const failed = (userId) => userId && failures.set(userId, [...(failures.get(userId) ?? []), Date.now()]);
export const resetThrottleForTests = ({ keepFailures = false } = {}) => {
  attempts.clear();
  if (!keepFailures) failures.clear();
};

// ── Two-step verification ────────────────────────────────────────────────────────────────────────────────────────
const challenges = new Map(); // challenge token hash -> { userId, remember, created, tries }
const pendingTotp = new Map(); // user id -> { secret, created }

/** A verification code or an unused recovery code. Recovery codes work once. */
function checkSecondFactor(user, code) {
  // A secret that can't be opened (the encryption key changed or was lost) still leaves the recovery codes, which are
  // only hashes and need no key: they're the way back in, so they're tried either way.
  let secret = null;
  try {
    secret = decrypt(user.totp_secret_enc, `${TOTP_AAD}:${user.id}`);
  } catch (err) {
    console.error('[acc] two-step secret could not be decrypted:', err.message);
  }
  const step = secret == null ? null : verifyCode(secret, code, { after: user.totp_last_step ?? -1 });
  if (step != null) {
    db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
    return 'code';
  }
  const hashes = JSON.parse(user.recovery_hashes ?? '[]');
  const i = findRecovery(hashes, code);
  if (i >= 0) {
    const [h] = hashes.splice(i, 1);
    db.prepare('UPDATE users SET recovery_hashes = ? WHERE id = ?').run(JSON.stringify(hashes), user.id);
    notify({ kind: 'security', severity: 'warn', title: 'A recovery code was used', body: `${hashes.length} recovery code${hashes.length === 1 ? '' : 's'} left. Make new ones in Sign-in & security if you’re running low.`, dedupe: `recovery:${sha256(h).slice(0, 12)}` });
    return 'recovery';
  }
  return null;
}

const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
/** The account still has the password and authenticator it had when `row` was read. */
const sameCredentials = (row) => {
  const now = userRow(row.id);
  return Boolean(now) && now.pass_hash === row.pass_hash && now.totp_secret_enc === row.totp_secret_enc;
};

/** A second-factor challenge after a right password or a Google sign-in; it lasts 5 minutes and allows 5 tries. */
function newChallenge(userId, remember, via) {
  const token = randomToken();
  for (const [k, c] of challenges) if (Date.now() - c.created > 5 * 60_000) challenges.delete(k);
  const user = userRow(userId);
  challenges.set(sha256(token), { userId, passHash: user.pass_hash, totpSecret: user.totp_secret_enc, remember: Boolean(remember), created: Date.now(), tries: 0, via });
  return token;
}

const RECENT_MS = 10 * 60_000;
/** Signed in with Google (and its second factor, when that's on) in the last 10 minutes: may set a forgotten password. */
const viaGoogleRecently = (user) => ['google', 'google+2fa'].includes(user.method) && Date.now() - user.started < RECENT_MS && Boolean(userRow(user.id)?.google_sub);
/** For an account without a password: signed in, or confirmed it's them, with Google in the last 10 minutes. */
const confirmedRecently = (user) => viaGoogleRecently(user) || Date.now() - user.confirmed < RECENT_MS;
/** How much longer each of those counts, in ms, so the page stops saying so in time. */
const resetLeft = (user) => (viaGoogleRecently(user) ? user.started + RECENT_MS - Date.now() : 0);
const confirmedLeft = (user) => Math.max(0, resetLeft(user), user.confirmed + RECENT_MS - Date.now());

/** For other routes that ask for your password again: throttled, and wrong ones count toward the lockout. */
export async function confirmPassword(user, password) {
  const u = userRow(user.id);
  if (!u) throw new HttpError(403, 'That password isn’t right.');
  await requirePassword(u, password, user);
}

/** `session` is the signed-in user (req.user): an account without a password proves itself with a recent Google sign-in. */
async function requirePassword(user, password, session) {
  throttle(`confirm:${user.id}`);
  if (lockedOut(user.id)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong passwords.');
  if (!hasPassword(user)) {
    if (confirmedRecently(session)) return;
    throw Object.assign(new HttpError(403, 'Confirm it’s you with Google first. Your account has no password.'), { confirm_google: true });
  }
  if (typeof password !== 'string' || !(await verifyPassword(password, user.pass_hash))) {
    failed(user.id);
    throw new HttpError(403, 'That password isn’t right.');
  }
  if (!sameCredentials(user)) throw new HttpError(409, 'Your sign-in settings just changed. Try again.');
}

/** Wrong setup codes are throttled; without the right one, nobody can make the account. */
function requireSetupCode(req, code) {
  if (userCount() > 0) throw new HttpError(409, 'An account already exists. Sign in instead.');
  const key = `setup:${req.ip}`;
  throttle(key, 10, { count: false });
  if (setupCode && safeEqual(code ?? '', setupCode)) return;
  throttle(key);
  throw new HttpError(403, 'That setup code is wrong. Copy it from the server console.');
}

/**
 * Makes the one account, in a single statement that does nothing if there is one by now: two requests at once, one with
 * a password and one with Google, can't both succeed.
 */
function createAccount({ username, passHash, displayName = null, google = null }) {
  const at = nowIso();
  const made = setupCode && db.prepare(`INSERT INTO users(username, pass_hash, created_at, password_changed_at, display_name, google_iss, google_sub, google_email, google_picture)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`).run(username, passHash, at, passHash === NO_PASSWORD ? null : at, displayName, google ? GOOGLE_ISSUER : null, google?.sub ?? null, google?.email ?? null, google?.picture ?? null);
  if (!made?.changes) throw new HttpError(409, 'An account already exists. Sign in instead.');
  setupCode = null;
  noteNewInstall(); // nothing goes to an AI by itself before you've seen what's sent
  return Number(made.lastInsertRowid);
}

/** The name shown in RunFex, cleaned of control characters and anything that reorders text. Null when there's none. */
export function cleanDisplayName(v) {
  if (v == null) return null;
  if (typeof v !== 'string') throw new HttpError(400, 'Your name must be text.');
  const s = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if ([...s].length > 60) throw new HttpError(400, 'Use at most 60 characters for your name.');
  return s || null;
}

/** A username to start from, made from the part of an email before the @. */
export function usernameFrom(email) {
  const s = String(email ?? '').split('@')[0].replace(/[^\w.-]/g, '').slice(0, 64);
  return s.length >= 3 ? s : 'owner';
}

async function keepGooglePicture(userId, address) {
  const p = await fetchGooglePicture(address);
  db.prepare('UPDATE users SET avatar = ? WHERE id = ? AND google_picture = ?').run(`${p.type};${p.data}`, userId, address);
}

// ── Public routes: status, setup, sign-in, Google ────────────────────────────────────────────────────────────────
export function authRoutes(app) {
  /** What the page needs to ask for a password, or for Google instead, and to show your picture. */
  const signsInWith = (u, session) => ({ has_password: hasPassword(u), confirmed_ms: hasPassword(u) ? 0 : confirmedLeft(session), picture: Boolean(u.avatar) });
  app.get('/api/auth/status', (req, res) => {
    const g = googleStatus();
    const user = currentUser(req);
    const setup = userCount() === 0;
    res.json({
      setupRequired: setup, user: user && { username: user.username, display_name: user.display_name, ...signsInWith(userRow(user.id), user) }, version: APP_VERSION,
      // Continue with Google is offered on the first run, then only to an account that has linked one.
      google: g.configured && (setup || g.linked), google_reason: g.reason, google_only: googleOnly(), desktop: Boolean(globalThis.accDesktop),
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    const { username, password, setupCode: code, remember } = req.body ?? {};
    requireSetupCode(req, code);
    validateUsername(username);
    const problem = passwordProblem(password, username.trim());
    if (problem) throw new HttpError(400, problem);
    const id = createAccount({ username: username.trim(), passHash: await hashPassword(password) });
    startSession(req, res, id, { remember: Boolean(remember) });
    res.json({ ok: true });
  });

  app.post('/api/auth/login', async (req, res) => {
    throttle(req.ip);
    const { username, password, remember } = req.body ?? {};
    const row = typeof username === 'string' ? db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) : null;
    // Wrong passwords count against a username that doesn't exist too, so being locked out doesn't show that one does.
    const who = row?.id ?? (typeof username === 'string' && username.trim() ? `name:${username.trim().toLowerCase().slice(0, 64)}` : null);
    if (who && lockedOut(who)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong passwords.');
    const ok = typeof password === 'string' && (await verifyPassword(password, hasPassword(row) ? row.pass_hash : await dummy())) && hasPassword(row);
    if (!ok) {
      failed(who);
      throw new HttpError(401, 'Username or password is incorrect.');
    }
    if (needsRehash(row.pass_hash)) {
      const redone = await hashPassword(password);
      if (db.prepare('UPDATE users SET pass_hash = ? WHERE id = ? AND pass_hash = ?').run(redone, row.id, row.pass_hash).changes) row.pass_hash = redone;
    }
    // Checking takes a moment: a password or two-step change made meanwhile counts, not what was true before it.
    if (!sameCredentials(row)) throw new HttpError(401, 'Your sign-in settings changed. Sign in again.');
    if (row.totp_secret_enc) {
      return res.json({ ok: true, twoFactor: true, challenge: newChallenge(row.id, Boolean(remember), 'password') });
    }
    startSession(req, res, row.id, { remember: Boolean(remember) });
    res.json({ ok: true });
  });

  app.post('/api/auth/login/verify', (req, res) => {
    throttle(req.ip);
    const { challenge, code } = req.body ?? {};
    const key = sha256(String(challenge ?? ''));
    const c = challenges.get(key);
    if (!c || Date.now() - c.created > 5 * 60_000) {
      challenges.delete(key);
      throw new HttpError(401, 'That took too long. Sign in again.');
    }
    const user = userRow(c.userId);
    // Proof from old credentials cannot complete sign-in after a password or authenticator change.
    if (!user || user.pass_hash !== c.passHash || user.totp_secret_enc !== c.totpSecret) {
      challenges.delete(key);
      throw new HttpError(401, 'Your sign-in settings changed. Sign in again.');
    }
    if (lockedOut(user.id)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong codes.');
    const used = checkSecondFactor(user, code);
    if (!used) {
      failed(user.id);
      c.tries += 1;
      if (c.tries >= 5) challenges.delete(key);
      throw new HttpError(401, c.tries >= 5 ? 'Too many wrong codes. Sign in again.' : 'That code isn’t right. Use the newest code from your authenticator app, or a recovery code.');
    }
    challenges.delete(key);
    startSession(req, res, user.id, { method: c.via === 'google' ? 'google+2fa' : 'password+2fa', remember: c.remember });
    res.json({ ok: true, recovery: used === 'recovery' });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = tokenOf(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    setCookie(req, res, '', 0);
    res.json({ ok: true });
  });

  // Google: start from the sign-in page, finish in the browser, collect the session in the window that started it.
  // On the first run it makes the account instead of signing in, which needs the setup code like any other way.
  app.post('/api/auth/google/start', async (req, res) => {
    throttle(`google:${req.ip}`, 20);
    const first = userCount() === 0;
    if (first) requireSetupCode(req, req.body?.setupCode);
    sendGoogleFlow(req, res, await startGoogleFlow(req, { purpose: first ? 'register' : 'login', remember: Boolean(req.body?.remember) }));
  });
  /** The desktop app opens Google's page in your default browser. `opened: false` when Windows couldn't. */
  app.post('/api/auth/google/open', async (req, res) => {
    const url = googleFlowUrl(req.body?.flow);
    if (!url || typeof globalThis.accOpenSignIn !== 'function') throw new HttpError(400, 'That sign-in has ended. Start again.');
    res.json({ opened: await globalThis.accOpenSignIn(url).then(() => true, () => false) });
  });
  /** Finishes a first run with Google: the identity Google confirmed, a name, and a password if you want one. */
  app.post('/api/auth/google/register', async (req, res) => {
    throttle(`register:${req.ip}`, 30);
    const { flow, username, password, display_name: name, use_picture: usePicture, remember } = req.body ?? {};
    const who = googleRegistration(flow);
    if (!who) throw new HttpError(401, 'That took too long. Continue with Google again.');
    const user = typeof username === 'string' && username.trim() ? username.trim() : usernameFrom(who.email);
    validateUsername(user);
    const displayName = cleanDisplayName(name);
    let passHash = NO_PASSWORD;
    if (password) {
      const problem = passwordProblem(password, user);
      if (problem) throw new HttpError(400, problem);
      passHash = await hashPassword(password);
    }
    if (!googleRegistration(flow)) throw new HttpError(401, 'That took too long. Continue with Google again.');
    const id = createAccount({ username: user, passHash, displayName, google: who });
    endGoogleFlows();
    startSession(req, res, id, { method: 'google', remember: Boolean(remember) });
    if (usePicture === true && who.picture) await keepGooglePicture(id, who.picture).catch(() => {}); // it can be added later
    res.json({ ok: true });
  });
  app.get('/api/auth/google/callback', async (req, res) => {
    const out = await finishGoogleFlow({ state: req.query.state, code: req.query.code, error: req.query.error, iss: req.query.iss, browser: parseCookies(req.headers.cookie)[flowCookie(req.query.state)] });
    res.status(out.ok ? 200 : 400).type('html').send(callbackPage(out));
  });
  app.post('/api/auth/google/poll', (req, res) => {
    const r = pollGoogleFlow(req.body?.flow);
    if (r.status === 'done' && r.purpose === 'login') {
      // Two-step verification is asked for after Google too: Google proves who you are to Google, not your second factor here.
      if (userRow(r.userId)?.totp_secret_enc) {
        const challenge = newChallenge(r.userId, r.remember, 'google');
        noteCollected(req.body.flow, { challenge: sha256(challenge) });
        return res.json({ status: 'two_factor', challenge });
      }
      noteCollected(req.body.flow, { session: startSession(req, res, r.userId, { method: 'google', remember: r.remember }) });
      return res.json({ status: 'done' });
    }
    if (r.status === 'done' && r.purpose === 'register') return res.json({ status: 'register', email: r.email, name: r.name, picture: r.picture, username: usernameFrom(r.email) });
    if (r.status === 'done') return res.json({ status: r.purpose === 'confirm' ? 'confirmed' : 'linked', email: r.email });
    res.json({ status: r.status, error: r.error });
  });
  app.post('/api/auth/google/cancel', (req, res) => {
    cancelGoogleFlow(req.body?.flow);
    undoCollected(req.body?.flow);
    res.json({ ok: true });
  });
}

// ── Signed-in routes: Sign-in & security ─────────────────────────────────────────────────────────────────────────
export function securityRoutes(app) {
  app.get('/api/security', (req, res) => {
    const u = userRow(req.user.id);
    const sessions = db.prepare('SELECT token_hash, created_at, last_seen, user_agent, method, persistent, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen DESC').all(u.id, Date.now());
    res.json({
      username: u.username,
      display_name: u.display_name,
      created_at: u.created_at,
      last_sign_in_at: u.last_sign_in_at,
      has_password: hasPassword(u),
      confirmed_ms: hasPassword(u) ? 0 : confirmedLeft(req.user), // without a password: how long Google's word that it's you still counts
      picture: { shown: Boolean(u.avatar), available: Boolean(u.google_picture) },
      reset_ms: hasPassword(u) ? resetLeft(req.user) : 0, // how long a new password can be set without the old one
      password_changed_at: hasPassword(u) ? u.password_changed_at ?? u.created_at : null,
      two_factor: Boolean(u.totp_secret_enc),
      recovery_left: u.totp_secret_enc ? JSON.parse(u.recovery_hashes ?? '[]').length : null,
      google: googleStatus(u.id),
      sessions: sessions.map((s) => ({
        id: s.token_hash.slice(0, 16),
        current: s.token_hash === req.user.session,
        device: deviceOf(s.user_agent),
        method: s.method ?? 'password',
        created_at: s.created_at ? new Date(s.created_at).toISOString() : null,
        last_seen: s.last_seen ? new Date(s.last_seen).toISOString() : null,
        expires_at: new Date(s.expires_at).toISOString(),
        persistent: Boolean(s.persistent),
      })),
    });
  });

  app.post('/api/security/password', async (req, res) => {
    throttle(`pw:${req.user.id}`);
    const u = userRow(req.user.id);
    const { current, next } = req.body ?? {};
    // A forgotten password: right after signing in with your linked Google account, you can set a new one without it.
    const viaGoogle = viaGoogleRecently(req.user) && !current;
    // The page thought it could still leave the old one out: not a wrong guess, so it doesn't count toward the lockout.
    if (!viaGoogle && hasPassword(u) && !current) throw Object.assign(new HttpError(403, 'Enter your current password. Setting a new one without it only works for 10 minutes after signing in with Google.'), { need_password: true });
    if (!viaGoogle) await requirePassword(u, current, req.user);
    const problem = passwordProblem(next, u.username);
    if (problem) throw new HttpError(400, problem);
    if (await verifyPassword(next, u.pass_hash)) throw new HttpError(400, 'Choose a password you haven’t used here.');
    const nextHash = await hashPassword(next);
    if (!sameCredentials(u)) throw new HttpError(409, 'Your sign-in settings just changed. Try again.');
    db.prepare('UPDATE users SET pass_hash = ?, password_changed_at = ? WHERE id = ?').run(nextHash, nowIso(), u.id);
    endGoogleFlows();
    // Everyone else signed in with the old password is signed out.
    const ended = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, req.user.session).changes;
    notify({ kind: 'security', severity: 'info', title: hasPassword(u) ? 'Password changed' : 'You added a password', body: ended ? `${ended} other session${ended === 1 ? ' was' : 's were'} signed out.` : 'Your other sessions, if any, were signed out.', dedupe: `pw:${Date.now()}` });
    res.json({ ok: true, signed_out: Number(ended) });
  });

  app.post('/api/security/sessions/:id/end', (req, res) => {
    const id = String(req.params.id);
    if (!/^[0-9a-f]{16}$/.test(id)) throw new HttpError(400, 'Unknown session.');
    if (req.user.session.startsWith(id)) throw new HttpError(400, 'To end this session, sign out.');
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?').run(req.user.id, id);
    res.json({ ok: true, ended: Number(r.changes) });
  });
  app.post('/api/security/sessions/end-all', (req, res) => {
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    endGoogleFlows();
    setCookie(req, res, '', 0);
    res.json({ ok: true, ended: Number(r.changes) });
  });
  app.post('/api/security/sessions/end-others', (req, res) => {
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.user.session);
    res.json({ ok: true, ended: Number(r.changes) });
  });

  // Two-step verification: start (secret + QR), confirm with a code and your password, turn off, new recovery codes.
  app.post('/api/security/2fa/start', (req, res) => {
    const u = userRow(req.user.id);
    if (u.totp_secret_enc) throw new HttpError(400, 'Two-step verification is already on.');
    const secret = newSecret();
    pendingTotp.set(u.id, { secret, created: Date.now() });
    const uri = otpauthUri(secret, u.username);
    res.json({ secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: qrSvg(uri) });
  });
  app.post('/api/security/2fa/confirm', async (req, res) => {
    throttle(`2fa:${req.user.id}`);
    const u = userRow(req.user.id);
    const p = pendingTotp.get(u.id);
    if (!p || Date.now() - p.created > 15 * 60_000) throw new HttpError(400, 'Start again: the setup expired.');
    await requirePassword(u, req.body?.password, req.user);
    const step = verifyCode(p.secret, req.body?.code);
    if (step == null) throw new HttpError(400, 'That code doesn’t match. Check the time on your phone, and use the newest code.');
    const { codes, hashes } = newRecoveryCodes();
    db.prepare('UPDATE users SET totp_secret_enc = ?, totp_last_step = ?, recovery_hashes = ? WHERE id = ?').run(encrypt(p.secret, `${TOTP_AAD}:${u.id}`), step, JSON.stringify(hashes), u.id);
    pendingTotp.delete(u.id);
    notify({ kind: 'security', severity: 'info', title: 'Two-step verification is on', body: 'Signing in with your password now also needs a code from your authenticator app.', dedupe: `2fa-on:${Date.now()}` });
    res.json({ ok: true, recovery_codes: codes });
  });
  app.post('/api/security/2fa/disable', async (req, res) => {
    throttle(`2fa:${req.user.id}`);
    const u = userRow(req.user.id);
    if (!u.totp_secret_enc) throw new HttpError(400, 'Two-step verification is already off.');
    await requirePassword(u, req.body?.password, req.user);
    if (!checkSecondFactor(userRow(u.id), req.body?.code)) throw new HttpError(400, 'That code isn’t right.');
    db.prepare('UPDATE users SET totp_secret_enc = NULL, totp_last_step = NULL, recovery_hashes = NULL WHERE id = ?').run(u.id);
    notify({ kind: 'security', severity: 'warn', title: 'Two-step verification is off', body: 'Signing in now needs only your password.', dedupe: `2fa-off:${Date.now()}` });
    res.json({ ok: true });
  });
  app.post('/api/security/2fa/recovery', async (req, res) => {
    throttle(`2fa:${req.user.id}`);
    const u = userRow(req.user.id);
    if (!u.totp_secret_enc) throw new HttpError(400, 'Turn on two-step verification first.');
    await requirePassword(u, req.body?.password, req.user);
    // New codes can turn two-step verification off, so making them needs the second step too.
    if (!checkSecondFactor(userRow(u.id), req.body?.code)) {
      failed(u.id);
      throw new HttpError(400, 'That code isn’t right.');
    }
    const { codes, hashes } = newRecoveryCodes();
    notify({ kind: 'security', severity: 'info', title: 'New recovery codes were made', body: 'The old ones no longer work. If this wasn’t you, change your password.', dedupe: `recovery-new:${Date.now()}` });
    db.prepare('UPDATE users SET recovery_hashes = ? WHERE id = ?').run(JSON.stringify(hashes), u.id);
    res.json({ ok: true, recovery_codes: codes });
  });

  // Sign in with Google: your OAuth client, then linking your Google account.
  // Both need your password: the client decides which Google sign-in this app trusts.
  // Without a password, Google is the only way in: the client can't change until there is one, so a mistake in it can't
  // lock you out.
  const needsPasswordFirst = (u, what) => {
    if (!hasPassword(u)) throw new HttpError(400, `Set a password first. ${what}, and without a password Google is your only way in.`);
  };
  app.put('/api/security/google-client', async (req, res) => {
    throttle(`gclient:${req.user.id}`);
    const u = userRow(req.user.id);
    if (lockedOut(u.id)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong passwords.');
    await requirePassword(u, req.body?.password, req.user);
    needsPasswordFirst(u, 'This changes how Google sign-in works');
    saveGoogleClient(req.body ?? {});
    endGoogleFlows();
    res.json(googleStatus(req.user.id));
  });
  app.delete('/api/security/google-client', async (req, res) => {
    throttle(`gclient:${req.user.id}`);
    const u = userRow(req.user.id);
    if (lockedOut(u.id)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong passwords.');
    await requirePassword(u, req.body?.password, req.user);
    needsPasswordFirst(u, 'This changes how Google sign-in works');
    removeGoogleClient();
    endGoogleFlows();
    res.json(googleStatus(req.user.id));
  });
  // Linking asks for your password: a linked Google account can sign in and set a new password without the old one.
  app.post('/api/security/google/link', async (req, res) => {
    throttle(`glink:${req.user.id}`);
    const u = userRow(req.user.id);
    if (lockedOut(u.id)) throw new HttpError(429, 'This account is locked for 15 minutes after too many wrong passwords.');
    await requirePassword(u, req.body?.password, req.user);
    sendGoogleFlow(req, res, await startGoogleFlow(req, { purpose: 'link', userId: u.id, session: req.user.session }));
  });
  /** An account without a password proves it's you with the linked Google account. Lasts 10 minutes, for this session. */
  app.post('/api/security/google/confirm', async (req, res) => {
    throttle(`gconfirm:${req.user.id}`);
    if (hasPassword(userRow(req.user.id))) throw new HttpError(400, 'Use your password to confirm it’s you.');
    sendGoogleFlow(req, res, await startGoogleFlow(req, { purpose: 'confirm', userId: req.user.id, session: req.user.session, hint: userRow(req.user.id).google_email }));
  });
  app.post('/api/security/google/unlink', async (req, res) => {
    const u = userRow(req.user.id);
    needsPasswordFirst(u, 'This removes Google sign-in');
    await requirePassword(u, req.body?.password, req.user);
    db.prepare('UPDATE users SET google_iss = NULL, google_sub = NULL, google_email = NULL, google_picture = NULL, avatar = NULL WHERE id = ?').run(u.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND method LIKE 'google%' AND token_hash != ?").run(u.id, req.user.session);
    endGoogleFlows();
    notify({ kind: 'security', severity: 'info', title: 'Your Google account was unlinked', body: 'It can no longer sign in to RunFex here, and other sessions it opened were signed out.', dedupe: `gunlink:${Date.now()}` });
    res.json(googleStatus(u.id));
  });

  // ── Your account: the name and picture shown here, and a copy of what's kept about it ──
  app.put('/api/account', (req, res) => {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(cleanDisplayName(req.body?.display_name), req.user.id);
    res.json({ ok: true, display_name: userRow(req.user.id).display_name });
  });
  app.get('/api/account/picture', (req, res) => {
    const m = /^(image\/(?:jpeg|png|webp));(.+)$/s.exec(userRow(req.user.id).avatar ?? '');
    if (!m) throw new HttpError(404, 'There’s no picture.');
    res.type(m[1]).send(Buffer.from(m[2], 'base64'));
  });
  /** Your Google picture, downloaded once and kept here, or removed. Only when you ask. */
  app.put('/api/account/picture', async (req, res) => {
    throttle(`picture:${req.user.id}`, 20);
    if (req.body?.use === true) await keepGooglePicture(req.user.id, userRow(req.user.id).google_picture);
    else db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/account/export', async (req, res) => {
    const u = userRow(req.user.id);
    await requirePassword(u, req.body?.password, req.user);
    const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
    res.json({
      format: 'runfex-account', exported_at: nowIso(), username: u.username, display_name: u.display_name, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
      password: hasPassword(u) ? { set: true, changed_at: u.password_changed_at } : { set: false },
      two_step_verification: Boolean(u.totp_secret_enc),
      google: u.google_sub ? { issuer: u.google_iss, account_id: u.google_sub, email: u.google_email, picture_address: u.google_picture, picture_kept: Boolean(u.avatar) } : null,
      sessions: db.prepare('SELECT * FROM sessions WHERE user_id = ?').all(u.id).map((t) => ({ device: deviceOf(t.user_agent), method: t.method, started_at: iso(t.created_at), last_seen_at: iso(t.last_seen), expires_at: iso(t.expires_at) })),
    });
  });
}
