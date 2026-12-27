/**
 * Sign in with Google (OpenID Connect, authorization code flow with PKCE).
 *
 * Which Google client is used, first match wins:
 *   own       one you registered yourself and pasted into Sign-in & security (kept encrypted in the database)
 *   server    ACC_GOOGLE_CLIENT_ID (and _SECRET), for a RunFex server you run
 *   built-in  the one an official build carries (google-client.json, written by scripts/google-client.mjs). It is a
 *             desktop client, which Google treats as public: nothing here relies on its secret staying secret.
 * With none of them, or with ACC_GOOGLE_SIGNIN=off, RunFex works with local accounts only.
 *
 * Google's page opens in your normal browser, since Google doesn't allow sign-in inside embedded app windows. Desktop
 * sign-ins come back to a one-time address on this computer (127.0.0.1, a free port) that exists only for that attempt;
 * your own client, and a server with a public address, come back to /api/auth/google/callback. RunFex checks the state,
 * PKCE verifier and nonce, exchanges the code directly with Google, and has `jose` verify the ID token. Google's
 * tokens are never stored. The window that started sign-in collects the result itself, so the browser tab that
 * finished it never holds a session.
 *
 * What a finished sign-in may do depends on why it was started (`purpose`):
 *   register  make the first account here. Needs the setup code, and only works while there is no account.
 *   login     sign in to the account this Google identity is linked to. It never links or creates one.
 *   link      link it to the account that is signed in and has just confirmed it's you.
 *   confirm   prove again that it's you, for an account without a password.
 * Identities are matched by issuer and Google's own account ID, never by email.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import { db, getRaw, notify, setRaw } from './db.js';
import { decrypt, encrypt, randomToken, secretHint, sha256 } from './crypto.js';
import { readLimitedBytes, readLimitedText } from './http-limits.js';
import { HttpError } from './util.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUER = 'https://accounts.google.com';
const ISSUERS = [GOOGLE_ISSUER, 'accounts.google.com'];
const FLOW_TTL_MS = 10 * 60_000;
const CLIENT_AAD = 'google-oauth-client';
const CLIENT_ID = /^[\w-]{6,120}\.apps\.googleusercontent\.com$/;
const CLIENT_SECRET = /^[\w-]{10,120}$/;
const EXPIRED = 'This sign-in link has expired or was already used. Start again from RunFex.';

const flows = new Map(); // state -> flow
let fetchImpl = fetch;
export const setGoogleFetchForTests = (f) => {
  fetchImpl = f ?? fetch;
  jwks = null;
};

// ── The Google client ────────────────────────────────────────────────────────────────────────────────────────────
const publicUrl = () => process.env.ACC_PUBLIC_URL?.replace(/\/+$/, '') || null;
const turnedOff = () => /^(off|0|false)$/i.test(process.env.ACC_GOOGLE_SIGNIN ?? '');

function checked(id, secret, source) {
  if (typeof id !== 'string' || !CLIENT_ID.test(id)) return null;
  return { source, id, secret: typeof secret === 'string' && CLIENT_SECRET.test(secret) ? secret : null };
}

/** The client an official build carries, or null: a build from source has none unless you give it one. */
function readBuiltIn() {
  try {
    const c = JSON.parse(fs.readFileSync(new URL('./google-client.json', import.meta.url), 'utf8'));
    return checked(c.client_id, c.client_secret, 'built-in');
  } catch {
    return null;
  }
}
let builtIn = readBuiltIn();
export const setBuiltInClientForTests = (c) => (builtIn = c && checked(c.client_id, c.client_secret, 'built-in'));

function ownClient() {
  const c = getRaw('google_oauth');
  if (!c?.client_id) return null;
  try {
    return { source: 'own', id: c.client_id, secret: c.secret_enc ? decrypt(c.secret_enc, CLIENT_AAD) : null };
  } catch {
    return null; // the encryption key changed: the secret can't be read, so it has to be entered again
  }
}

/** The client to sign in with now, or null. A desktop client can't return to a public address, so a server needs its own. */
export function googleClient() {
  if (turnedOff()) return null;
  return ownClient() ?? checked(process.env.ACC_GOOGLE_CLIENT_ID, process.env.ACC_GOOGLE_CLIENT_SECRET, 'server') ?? (publicUrl() ? null : builtIn);
}

export function saveGoogleClient({ client_id, client_secret }) {
  const id = String(client_id ?? '').trim();
  const secret = String(client_secret ?? '').trim();
  if (!CLIENT_ID.test(id)) throw new HttpError(400, 'The client ID ends with .apps.googleusercontent.com. Copy it from Google Cloud → Credentials.');
  if (!CLIENT_SECRET.test(secret)) throw new HttpError(400, 'Paste the client secret shown next to the client ID (it often starts with GOCSPX-).');
  setRaw('google_oauth', { client_id: id, secret_enc: encrypt(secret, CLIENT_AAD), secret_hint: secretHint(secret) });
}
export const removeGoogleClient = () => setRaw('google_oauth', undefined);

/**
 * `configured`: Continue with Google can be used in this copy of RunFex. `own`: the client you added yourself, if any.
 * `reason`: why it can't be used, to show instead of the button.
 */
export function googleStatus(userId = null) {
  const own = getRaw('google_oauth');
  const client = googleClient();
  const linked = db.prepare('SELECT google_email FROM users WHERE google_sub IS NOT NULL' + (userId ? ' AND id = ?' : ' LIMIT 1')).get(...(userId ? [userId] : []));
  const reason = client ? null
    : turnedOff() ? 'Sign in with Google is turned off for this copy of RunFex.'
      : own?.client_id ? 'The Google client saved here can’t be read any more. Add its secret again in Sign-in & security.'
        : 'This copy of RunFex was built without Google sign-in.';
  return {
    configured: Boolean(client), source: client?.source ?? null, reason, own: Boolean(own?.client_id),
    client_id: own?.client_id ?? null, secret_hint: own?.secret_hint ?? null, linked: Boolean(linked), email: userId ? linked?.google_email ?? null : null,
  };
}

// ── The flow ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** Forgets a sign-in, and closes the address on this computer that was waiting for it. */
function endFlow(f) {
  if (flows.get(f.state) === f) flows.delete(f.state);
  clearTimeout(f.timer);
  f.listener?.close();
  f.listener = null;
}
function prune(now = Date.now()) {
  for (const f of [...flows.values()]) if (now > f.expires) endFlow(f);
}
/** The flow whose key this is. Only the window that started it has the key. */
function flowOf(key) {
  prune();
  const hash = Buffer.from(sha256(String(key ?? '')));
  return [...flows.values()].find((x) => crypto.timingSafeEqual(Buffer.from(x.keyHash), hash)) ?? null;
}

const ELSEWHERE = 'To use it from elsewhere, set ACC_PUBLIC_URL to your HTTPS address, and use a Google client of type “Web application” with that address followed by /api/auth/google/callback as its redirect.';

/** Where Google returns to for your own client or a public address. Without a public address that's a loopback one. */
export function redirectUri(req) {
  const base = publicUrl();
  if (base) return `${base}/api/auth/google/callback`;
  const host = String(req.get('host') ?? '');
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(host)) throw new HttpError(400, `Sign in with Google works on this computer’s own address (127.0.0.1). ${ELSEWHERE}`);
  return `http://${host}/api/auth/google/callback`;
}

/**
 * The return address for one desktop sign-in: a listener on 127.0.0.1 with a port the system picks, as Google asks of
 * desktop apps. It answers only a request that carries this sign-in's state, once, and closes when the sign-in ends.
 */
async function openReturnAddress(f) {
  const server = http.createServer(async (req, res) => {
    const send = (status, out) => {
      res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(callbackPage(out));
    };
    const url = URL.parse(req.url ?? '', 'http://127.0.0.1');
    if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${server.address()?.port}` || url?.pathname !== '/') {
      res.writeHead(404, { connection: 'close' });
      return res.end();
    }
    const q = url.searchParams;
    const one = (k) => (q.getAll(k).length === 1 ? q.get(k) : undefined);
    if (one('state') !== f.state) return send(400, { ok: false, message: EXPIRED });
    const out = await finishGoogleFlow({ state: one('state'), code: one('code'), error: one('error'), iss: one('iss') });
    res.once('close', () => server.close());
    send(out.ok ? 200 : 400, out);
  });
  server.requestTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  f.listener = server;
  f.redirect = `http://127.0.0.1:${server.address().port}`;
}

/** Starts a sign-in for one of the purposes above. Returns Google's URL and a flow key the caller keeps. */
export async function startGoogleFlow(req, { purpose, userId = null, session = null, remember = false, hint = null }) {
  // Without a public address Google returns to the server's own computer, so only someone there may start: a sign-in
  // started elsewhere would hand that person the session of whoever finishes it here.
  if (!publicUrl() && !/^(::ffff:)?127\.|^::1$/.test(req.socket?.remoteAddress ?? '')) throw new HttpError(400, `Sign in with Google works on the computer RunFex runs on. ${ELSEWHERE}`);
  const client = googleClient();
  if (!client) throw new HttpError(400, `${googleStatus().reason} Use a local account instead.`);
  if (purpose === 'login' && !googleStatus().linked) throw new HttpError(400, 'No Google account is linked yet. Sign in with your password, then link one in Sign-in & security.');
  prune();
  if (flows.size > 20) throw new HttpError(429, 'Too many sign-ins in progress. Wait a few minutes.');
  const key = randomToken(32);
  // On a public address the sign-in must finish in the browser that started it. (The desktop app starts in its own
  // window and finishes in your browser, on this computer.)
  const browser = publicUrl() && !globalThis.accDesktop ? randomToken(24) : null;
  const f = {
    state: randomToken(24), verifier: randomToken(48), nonce: randomToken(24), keyHash: sha256(key), browserHash: browser && sha256(browser),
    client, purpose, userId, session, remember: Boolean(remember), expires: Date.now() + FLOW_TTL_MS, status: 'pending', listener: null,
  };
  if (publicUrl() || client.source === 'own') f.redirect = redirectUri(req);
  else await openReturnAddress(f);
  flows.set(f.state, f);
  f.timer = setTimeout(prune, FLOW_TTL_MS + 1000);
  f.timer.unref();
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: f.redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state: f.state,
    nonce: f.nonce,
    code_challenge: crypto.createHash('sha256').update(f.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    ...(hint ? { login_hint: hint } : {}),
  });
  f.url = `${AUTH_URL}?${q}`;
  return { url: f.url, flow: key, ...(browser ? { browser } : {}) };
}

/** Google's page for a sign-in this window started, for the desktop app to open. */
export const googleFlowUrl = (key) => {
  const f = flowOf(key);
  return f?.status === 'pending' ? f.url : null;
};

let jwks = null; // Google's published keys, fetched when needed and again when Google changes them
const googleKeys = () => (jwks ??= createRemoteJWKSet(new URL(CERTS_URL), { timeoutDuration: 15_000, [customFetch]: (url, opts) => fetchImpl(String(url), opts) }));

const CLAIM_PROBLEMS = { iss: 'The sign-in token didn’t come from Google.', aud: 'The sign-in token was meant for a different app.', sub: 'Google didn’t say which account signed in.' };

/** Checks the ID token Google returned: signature, issuer, audience, expiry, authorized party, nonce and a verified email. */
export async function verifyIdToken(idToken, { clientId, nonce, now = Date.now() }) {
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(String(idToken ?? ''), googleKeys(), { algorithms: ['RS256'], issuer: ISSUERS, audience: clientId, requiredClaims: ['sub', 'exp'], clockTolerance: 60, currentDate: new Date(now) }));
  } catch (err) {
    if (err instanceof errors.JWTExpired) throw new Error('The sign-in token has expired. Try again.');
    if (err instanceof errors.JWTClaimValidationFailed) throw new Error(CLAIM_PROBLEMS[err.claim] ?? 'Google’s sign-in token isn’t valid. Try again.');
    if (err instanceof errors.JWSSignatureVerificationFailed) throw new Error('Google’s sign-in token failed its signature check.');
    if (err instanceof errors.JWKSNoMatchingKey) throw new Error('Google’s sign-in token was signed with an unknown key.');
    if (err instanceof errors.JOSEAlgNotAllowed) throw new Error('Google’s sign-in token uses an unexpected signature.');
    if (err instanceof errors.JWTInvalid || err instanceof errors.JWSInvalid) throw new Error('Google sent an unreadable sign-in token.');
    throw new Error('RunFex couldn’t get Google’s signing keys to check the sign-in. Check your internet connection and try again.');
  }
  // One audience, us, and no other app asking on our behalf.
  if (claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId)) throw new Error(CLAIM_PROBLEMS.aud);
  if (!nonce || claims.nonce !== nonce) throw new Error('The sign-in didn’t match this request. Try again.');
  if (typeof claims.email !== 'string' || claims.email_verified !== true) throw new Error('That Google account’s email isn’t verified.');
  return { sub: claims.sub, email: claims.email, name: typeof claims.name === 'string' ? claims.name : null, picture: pictureUrl(claims.picture) };
}

/** Swaps the one-time code for an ID token. Google's access token is left out of the result, and so never kept. */
async function exchangeCode(f, code) {
  let res;
  let body;
  try {
    res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: String(code ?? ''), client_id: f.client.id, ...(f.client.secret ? { client_secret: f.client.secret } : {}), redirect_uri: f.redirect, grant_type: 'authorization_code', code_verifier: f.verifier }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    body = JSON.parse(await readLimitedText(res, 64 * 1024).catch(() => '{}'));
  } catch (err) {
    if (err instanceof SyntaxError) body = {};
    else throw new Error(err?.name === 'TimeoutError' ? 'Google didn’t answer in time. Try again.' : 'RunFex couldn’t reach Google. Check your internet connection and try again.');
  }
  if (res.status >= 500) throw new Error('Google’s sign-in service isn’t working right now. Try again in a few minutes.');
  if (res.ok && body?.id_token) return body.id_token;
  if (body?.error === 'invalid_client' || /client_secret/.test(body?.error_description ?? '')) {
    throw new Error(f.client.source === 'own' ? 'Google didn’t accept the client ID and secret. Check them in Sign-in & security.'
      : 'Google didn’t accept this copy of RunFex. Update RunFex, or sign in another way.');
  }
  throw new Error('Google didn’t complete the sign-in. Try again.');
}

/** What a verified Google identity does, by why the sign-in was started. Throws the reason it may not. */
function applyIdentity(f, who) {
  const holder = db.prepare('SELECT id FROM users WHERE google_sub = ? AND google_iss = ?').get(who.sub, GOOGLE_ISSUER);
  if (f.purpose === 'register') {
    if (db.prepare('SELECT 1 FROM users').get()) throw new Error('An account already exists here. Sign in to it instead.');
    return 'Google confirmed your account. Return to RunFex to finish.';
  }
  if (f.purpose === 'link') {
    if (holder && holder.id !== f.userId) throw new Error('That Google account is already linked to another account here.');
    const before = db.prepare('SELECT google_sub FROM users WHERE id = ?').get(f.userId);
    if (!before) throw new Error('That account no longer exists.');
    const changed = before.google_sub && before.google_sub !== who.sub;
    db.prepare('UPDATE users SET google_iss = ?, google_sub = ?, google_email = ?, google_picture = ?, avatar = CASE WHEN ? THEN NULL ELSE avatar END WHERE id = ?').run(GOOGLE_ISSUER, who.sub, who.email, who.picture, changed ? 1 : 0, f.userId);
    // Someone still signed in with the Google account that was replaced is signed out.
    if (changed) db.prepare("DELETE FROM sessions WHERE user_id = ? AND method LIKE 'google%' AND token_hash != ?").run(f.userId, f.session ?? '');
    notify({ kind: 'security', severity: 'warn', title: changed ? 'Your linked Google account was changed' : 'A Google account was linked', body: `${who.email} can now sign in to RunFex on this computer. If this wasn’t you, unlink it in Sign-in & security and change your password.`, dedupe: `glink:${Date.now()}` });
    return `Linked ${who.email}. You can close this tab and return to RunFex.`;
  }
  if (!holder) throw new Error(`${who.email} isn’t linked to the account on this computer. Sign in another way, then link it in Sign-in & security.`);
  if (f.purpose === 'confirm') {
    if (holder.id !== f.userId) throw new Error('That isn’t the Google account linked to your account here.');
    if (!db.prepare('UPDATE sessions SET confirmed_at = ? WHERE token_hash = ? AND user_id = ?').run(Date.now(), f.session, f.userId).changes) throw new Error('You were signed out meanwhile. Sign in again.');
    return 'Thanks, it’s you. You can close this tab and return to RunFex.';
  }
  db.prepare('UPDATE users SET google_email = ?, google_picture = ? WHERE id = ?').run(who.email, who.picture, holder.id);
  f.userId = holder.id;
  return 'You’re signed in. You can close this tab and return to RunFex.';
}

/** Google sends the browser here. Completes the flow; the waiting app window picks up the result. */
export async function finishGoogleFlow({ state, code, error, iss, browser = null }) {
  prune();
  const f = flows.get(String(state ?? ''));
  if (!f || f.status !== 'pending') return { ok: false, message: EXPIRED };
  if (f.browserHash && sha256(String(browser ?? '')) !== f.browserHash) return { ok: false, message: 'This sign-in was started in another browser. Start again from RunFex in this one.' };
  f.status = 'working'; // from here on, a second copy of the same answer is refused
  let out;
  try {
    if (iss !== undefined && !ISSUERS.includes(iss)) throw new Error('That answer didn’t come from Google.');
    if (error) throw new Error(error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google reported a problem: ${String(error).slice(0, 80)}.`);
    if (typeof code !== 'string' || !code) throw new Error('Google’s answer was incomplete. Try again.');
    const who = await verifyIdToken(await exchangeCode(f, code), { clientId: f.client.id, nonce: f.nonce });
    // Cancelled, or ended by a change to your sign-in settings, while Google was answering.
    if (flows.get(f.state) !== f) return { ok: false, message: 'This sign-in was cancelled. Start again from RunFex.' };
    const message = applyIdentity(f, who);
    Object.assign(f, { status: 'done', who, email: who.email });
    if (f.purpose === 'register') f.expires = Date.now() + 2 * FLOW_TTL_MS; // time to choose a name and a password
    out = { ok: true, message };
  } catch (err) {
    Object.assign(f, { status: 'error', error: err.message });
    out = { ok: false, message: err.message };
  }
  try {
    if (flows.get(f.state) === f) globalThis.accSignInFinished?.(); // the desktop app brings its window forward
  } catch {
    /* the window is closing */
  }
  return out;
}

/** The app window asks whether its sign-in finished. Only the holder of the flow key gets the result. */
export function pollGoogleFlow(key) {
  const f = flowOf(key);
  if (!f) return { status: 'expired' };
  if (f.status === 'pending' || f.status === 'working') return { status: 'pending' };
  // A new account isn't made yet: the flow stays until its form is sent (googleRegistration).
  if (f.status === 'done' && f.purpose === 'register') return { status: 'done', purpose: 'register', email: f.email, name: f.who.name, picture: Boolean(f.who.picture) };
  endFlow(f);
  return f.status === 'done' ? { status: 'done', purpose: f.purpose, userId: f.userId, email: f.email, remember: f.remember } : { status: 'error', error: f.error };
}

/** The verified Google identity waiting to become the first account, or null. */
export function googleRegistration(key) {
  const f = flowOf(key);
  return f?.status === 'done' && f.purpose === 'register' ? f.who : null;
}

/** Ends every sign-in and linking in progress: one started under the old settings can't finish after they change. */
export const endGoogleFlows = () => {
  for (const f of [...flows.values()]) endFlow(f);
};

export function cancelGoogleFlow(key) {
  const f = flowOf(key);
  if (f) endFlow(f);
}

// ── The profile picture ──────────────────────────────────────────────────────────────────────────────────────────
const PICTURE_MAX = 512 * 1024;
/** Only a picture on Google's own picture server counts. */
function pictureUrl(v) {
  const url = typeof v === 'string' && v.length < 1000 ? URL.parse(v) : null;
  return url?.protocol === 'https:' && !url.port && !url.username && /^lh\d\.googleusercontent\.com$/.test(url.hostname) ? url.href : null;
}
/** What a picture's first bytes say it is. The type it claims to be isn't trusted. */
function pictureType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
/** Downloads your Google picture once, to keep here. Returns { type, data } (base64). */
export async function fetchGooglePicture(address) {
  const url = pictureUrl(address);
  if (!url) throw new HttpError(400, 'Google didn’t give a picture for your account.');
  let bytes;
  try {
    const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('refused');
    bytes = await readLimitedBytes(res, PICTURE_MAX);
  } catch {
    throw new HttpError(502, 'Your Google picture couldn’t be downloaded. Try again later.');
  }
  const type = pictureType(bytes);
  if (!type) throw new HttpError(502, 'Google’s picture isn’t in a format RunFex keeps.');
  return { type, data: bytes.toString('base64') };
}

/** The page the browser shows when Google sends it back. No scripts, nothing to keep. */
export function callbackPage({ ok, message }) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${ok ? 'Signed in' : 'Sign-in didn’t finish'} · RunFex</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f5f8;color:#14161f;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;margin:24px;padding:32px;border:1px solid #dcdfe8;border-radius:12px;background:#fff;box-shadow:0 8px 30px rgba(20,22,31,.08)}
h1{font-size:19px;margin:0 0 8px}p{margin:0;color:#4a5068}.mark{width:36px;height:36px;border-radius:9px;display:grid;place-items:center;margin-bottom:16px;color:#fff;font-weight:700;background:${ok ? '#1f7a4d' : '#b3261e'}}
@media (prefers-color-scheme:dark){body{background:#0e1015;color:#eceef4}main{background:#161922;border-color:#2a2e3a}p{color:#a7adbf}}</style></head>
<body><main><div class="mark">${ok ? '✓' : '!'}</div><h1>${ok ? 'Done' : 'Sign-in didn’t finish'}</h1><p>${esc(message)}</p></main></body></html>`;
}
