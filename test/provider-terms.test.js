// What the providers' terms ask of RunFex: your own sign-in is never taken away, never sent to the wrong place or to
// another company's AI, and the text about plans and billing is true.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pageSource } from './fixtures/page-source.js';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-terms-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const { childEnv } = await import('../server/local/cli.js');
const { toolBrief } = await import('../server/assistant-tools.js');
const { default: runner } = await import('../server/adapters/cloud-runner.js');
const { default: anthropic } = await import('../server/adapters/anthropic.js');
const { billing, methodName } = await import('../public/features/billing.js');
const { forgetAll, forgetPersonal } = await import('../public/features/stored.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

/** childEnv() with the machine's own Claude and Anthropic variables swapped for these. */
function envWith(vars) {
  const before = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC_)/.test(k)) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return childEnv();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
}

test('your own Claude Code sign-in settings survive a start from a Claude Code session; the session’s own don’t', () => {
  const signIn = {
    CLAUDE_CODE_OAUTH_TOKEN: 'a', CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'b', CLAUDE_CODE_OAUTH_SCOPES: 'c',
    CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_USE_FOUNDRY: '1', CLAUDE_CODE_USE_MANTLE: '1', CLAUDE_CODE_USE_ANTHROPIC_AWS: '1',
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1', CLAUDE_CODE_SKIP_ANTHROPIC_AWS_AUTH: '1', CLAUDE_CODE_CLIENT_CERT: '/c', CLAUDE_CODE_CLIENT_KEY: '/k', CLAUDE_CODE_CLIENT_KEY_PASSPHRASE: 'p',
    CLAUDE_CODE_API_KEY_HELPER_TTL_MS: '1', ANTHROPIC_API_KEY: 'k', CLAUDE_CONFIG_DIR: '/d',
  };
  const session = {
    CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_PID: '1',
    CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', CLAUDE_AGENT_SDK_VERSION: '1',
  };
  const nested = envWith({ ...signIn, ...session });
  for (const [k, v] of Object.entries(signIn)) assert.equal(nested[k], v, `${k} is kept`);
  for (const k of Object.keys(session)) assert.equal(k in nested, false, `${k} is removed`);
  const plain = envWith(signIn);
  for (const [k, v] of Object.entries(signIn)) assert.equal(plain[k], v, `${k} is kept`);
});

test('a gateway’s token never loses the address it belongs to', () => {
  for (const token of [{ ANTHROPIC_AUTH_TOKEN: 't' }, { ANTHROPIC_API_KEY: 't' }, { CLAUDE_CODE_OAUTH_TOKEN: 't' }]) {
    const env = envWith({ CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'https://gateway.example', CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', ...token });
    for (const [k, v] of Object.entries(token)) assert.equal(env[k], v);
    assert.equal(env.ANTHROPIC_BASE_URL, 'https://gateway.example');
    assert.equal(env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST, '1', 'or an address in your settings could take its place');
  }
});

test('an AI is told a tool is signed in and on which plan, never whose account it is', () => {
  const t = { id: 1, name: 'Claude Code', kind: 'local', status: 'ok', account: { email: 'someone@example.com', user: 'someone', org: 'Example Ltd', plan: 'max', method: 'claude.ai' } };
  const brief = toolBrief(t);
  assert.deepEqual(brief.sign_in, { signed_in: true, plan: 'max', method: 'claude.ai' });
  assert.doesNotMatch(JSON.stringify(brief), /someone|Example Ltd/);
  assert.equal(toolBrief({ ...t, status: 'signin' }).sign_in.signed_in, false);
  assert.equal(toolBrief({ ...t, account: null }).sign_in.signed_in, false);
  assert.equal(toolBrief({ id: 2, name: 'Claude API', kind: 'api', status: 'ok' }).sign_in, undefined);
});

test('an app on an API key or cloud account isn’t called included in a plan', () => {
  const app = (method) => ({ kind: 'local', account: { method } });
  for (const m of ['api_key', 'api_key_helper', 'third_party', 'API key', 'Vertex AI', 'gemini-api-key']) assert.equal(billing(app(m)), 'use', m);
  for (const m of ['claude.ai', 'ChatGPT', 'Google account', 'a GitHub token', null]) assert.equal(billing(app(m)), 'plan', String(m));
  assert.equal(billing(app('oauth_token')), null, 'a plan’s token or a gateway’s: not known');
  assert.equal(billing({ kind: 'local', account: null }), null, 'not signed in');
  assert.equal(billing({ kind: 'api' }), null);
  assert.equal(methodName('api_key'), 'an API key');
  assert.equal(methodName('ChatGPT'), 'ChatGPT');
  assert.equal(methodName('constructor'), 'constructor');
  assert.equal(methodName(null), null);
});

/** A stand-in for the browser's localStorage. */
function storage(items) {
  const m = new Map(Object.entries(items));
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => m.delete(k), names: () => [...m.keys()] };
}

test('signing out forgets what you typed and opened; Delete everything forgets all of RunFex’s own', () => {
  const items = { 'acc-prompts': '["hi"]', 'acc-theme': 'dark', 'acc-proj-open': '["C:/work"]', 'acc-recent': '[]', 'acc-side-w': '300', 'acc-last-user': 'alex', 'acc-tabs': '[]', other: 'x' };
  const out = storage(items);
  forgetPersonal(() => out);
  assert.deepEqual(out.names(), ['acc-theme', 'acc-side-w', 'acc-last-user', 'acc-tabs', 'other']);
  const erased = storage(items);
  forgetAll(() => erased);
  assert.deepEqual(erased.names(), ['other'], 'and nothing that isn’t RunFex’s');
  assert.doesNotThrow(() => forgetAll(() => { throw new Error('blocked'); }));

  const app = pageSource();
  // One handler of the page, from its name to its closing brace.
  const handler = (name) => app.match(new RegExp(`^( +)async ${name}\\([^\\n]*\\{\\n[\\s\\S]*?\\n\\1\\}`, 'm'))[0];
  assert.match(handler('erase'), /\/api\/privacy\/erase[\s\S]*forgetAll\(\)/);
  assert.match(handler('logout'), /forgetPersonal\(\)/);
});

test('the Cloud Runner’s notes own up to usage stats and backups', () => {
  const notes = runner.notes.join('\n');
  assert.doesNotMatch(notes, /nothing but/);
  assert.match(notes, /usage stats[\s\S]*encrypted backups/);
});

test('usage requests to Anthropic say they come from RunFex', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(req.headers['user-agent']);
    res.setHeader('content-type', 'application/json');
    res.end('{"data":[],"has_more":false}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const before = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  try {
    await anthropic.test({ secret: 'sk-ant-admin-test' });
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = before;
    srv.close();
  }
  assert.match(seen[0], /^RunFex\/\d+\.\d+\.\d+ \(https:\/\/github\.com\/Ayaan-M-Khan\/RunFex\)$/);
});

test('nothing claims a provider supports or approves RunFex, and Google’s button wording is Google’s', () => {
  const app = pageSource();
  assert.doesNotMatch(app, /is the supported way|No API key is needed/);
  for (const f of ['README.md', 'public/app.js', 'public/features/about.js', 'server/adapters/local.js']) assert.doesNotMatch(read(f), /is the supported way|No API key is needed/, f);
  for (const [, label] of app.matchAll(/\$\{GOOGLE_G\}<span>([^<]*)<\/span>/g)) assert.equal(label, 'Continue with Google');
  assert.ok(app.includes('${GOOGLE_G}<span>Continue with Google</span>'));
  assert.equal(app.split('${GOOGLE_G}').length - 1, app.split('${GOOGLE_G}<span>Continue with Google</span>').length - 1, 'the G is never used alone');
  assert.match(read('public/features/about.js'), /haven’t reviewed or approved RunFex/);
});
