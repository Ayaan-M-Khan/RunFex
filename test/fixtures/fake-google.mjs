/**
 * A stand-in for Google's sign-in, for tests: it signs ID tokens with its own key, swaps one-time codes for them the way
 * Google does (once, and only with the right PKCE verifier and return address), and publishes its key. Nothing here
 * contacts Google, and the accounts are made up.
 */
import crypto from 'node:crypto';

export const TEST_CLIENT = { client_id: '1234567890-runfextest.apps.googleusercontent.com', client_secret: 'GOCSPX-not-a-real-secret' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export function fakeGoogle() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const codes = new Map();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const g = {
    privateKey,
    requests: [], // every request RunFex made: { url, body }
    fail: null, // set to a function (url) => Response, or one that throws, to stand in for an outage
    picture: () => new Response(PNG, { headers: { 'content-type': 'image/png' } }),
    sign(claims, { key = privateKey, header = {} } = {}) {
      const body = `${b64({ alg: 'RS256', kid: 'test-key', typ: 'JWT', ...header })}.${b64(claims)}`;
      return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
    },
    /** RunFex's fetch, for setGoogleFetchForTests. */
    async fetch(url, opts = {}) {
      g.requests.push({ url: String(url), body: opts.body ? String(opts.body) : '' });
      if (g.fail) {
        const r = await g.fail(String(url));
        if (r) return r;
      }
      if (String(url).includes('/oauth2/v3/certs')) return Response.json({ keys: [jwk] });
      if (String(url).includes('googleusercontent.com')) return g.picture();
      const q = new URLSearchParams(opts.body);
      const c = codes.get(q.get('code'));
      codes.delete(q.get('code'));
      const challenge = crypto.createHash('sha256').update(q.get('code_verifier') ?? '').digest('base64url');
      if (!c || c.challenge !== challenge || c.redirect !== q.get('redirect_uri') || c.client !== q.get('client_id')) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json({ access_token: 'ya29.test-access-token', id_token: c.token, expires_in: 3599, scope: 'openid email profile', token_type: 'Bearer' });
    },
    /** You choose an account on Google's page: returns the address Google would send your browser to. */
    choose(authUrl, person, { claims = {}, sign } = {}) {
      const q = new URL(authUrl).searchParams;
      const code = `4/${crypto.randomBytes(12).toString('base64url')}`;
      const now = Math.floor(Date.now() / 1000);
      const all = { iss: 'https://accounts.google.com', azp: q.get('client_id'), aud: q.get('client_id'), iat: now, exp: now + 3600, nonce: q.get('nonce'), email_verified: true, ...person, ...claims };
      codes.set(code, { token: g.sign(all, sign), challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), client: q.get('client_id') });
      return `${q.get('redirect_uri')}${q.get('redirect_uri').endsWith('/callback') ? '' : '/'}?${new URLSearchParams({ state: q.get('state'), iss: 'https://accounts.google.com', code, scope: 'openid email profile' })}`;
    },
  };
  return g;
}

export const ALEX = { sub: '100000000000000000001', email: 'alex.sample@example.com', name: 'Alex Sample', picture: 'https://lh3.googleusercontent.com/a/sample=s96-c' };
export const SAM = { sub: '100000000000000000002', email: 'sam.sample@example.com', name: 'Sam Sample' };
