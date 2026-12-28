// The 2026-12-26 security review: one regression test per problem fixed. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-review-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { resetThrottleForTests } = await import('../server/auth.js');
const { base32Encode, codeAt, currentStep } = await import('../server/totp.js');
const { encrypt, sha256 } = await import('../server/crypto.js');
const { finishGoogleFlow, saveGoogleClient, setGoogleFetchForTests, startGoogleFlow, pollGoogleFlow } = await import('../server/google-auth.js');
const { systemExe } = await import('../server/local/cli.js');
const { claudeCode, cursorCli } = await import('../server/adapters/local.js');
const { runCliEngine } = await import('../server/engines.js');
const { readClaudeCode } = await import('../server/local/logs.js');
const { toolsForConversation } = await import('../server/assistant-tools.js');
const { definesCheck } = await import('../server/checks.js');
const { previousAgain, verdictOf } = await import('../server/team.js');
const { guardPermissions } = await import('../electron/navigation.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  setGoogleFetchForTests(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${srv.port}`;
const PASSWORD = 'Correct-Horse-Battery-42';
function browser() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const call = browser();
const iso = new Date().toISOString();

test('programs that belong to Windows are started by their full path', () => {
  assert.equal(systemExe('cmd.exe', { win: true, root: 'D:\\Windows' }), 'D:\\Windows\\System32\\cmd.exe');
  assert.equal(systemExe('cmd.exe', { win: true, root: 'Windows' }), 'C:\\Windows\\System32\\cmd.exe', 'a relative root isn’t used');
  assert.equal(systemExe('git', { win: false }), 'git');
});

test('Claude Code takes settings from you, never from the folder it works in', () => {
  for (const access of ['none', 'read', 'edit', 'git']) {
    const { args } = claudeCode.engine.invocation({ system: 'S', prompt: 'P', access });
    assert.equal(args[args.indexOf('--setting-sources') + 1], 'user', access);
    assert.equal(args[args.indexOf('--system-prompt') + 1].includes('CLAUDE.md'), access !== 'none', access);
  }
});

test('Claude Code can’t write files through git, and keeps what the folder’s settings refuse', () => {
  const dir = path.join(tmp, 'claude-folder');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(./.env)', 5, '--x', 'Read(a),Bash(b)'], allow: ['Bash(curl:*)'] } }));
  const refused = (access, cwd) => {
    const { args } = claudeCode.engine.invocation({ system: 'S', prompt: 'P', access, cwd });
    assert.ok(!args.join(' ').includes('curl'), 'nothing the folder allows');
    const at = args.indexOf('--disallowedTools');
    return at < 0 ? [] : args[at + 1].split(',');
  };
  assert.ok(refused('git', dir).includes('Bash(git *--outp*)'));
  assert.ok(refused('git', dir).includes('Read(./.env)'));
  assert.deepEqual(refused('read', dir), ['Read(./.env)']);
  assert.deepEqual(refused('none', dir), []);
  assert.deepEqual(refused('edit'), []);
});

test('Cursor isn’t used in a folder that brings its own commands', async () => {
  const dir = path.join(tmp, 'cursor-folder');
  fs.mkdirSync(path.join(dir, '.cursor'), { recursive: true });
  assert.equal(cursorCli.engine.refuseFolder(dir), null);
  fs.writeFileSync(path.join(dir, '.cursor', 'hooks.json'), '{"hooks":{}}');
  assert.match(cursorCli.engine.refuseFolder(dir), /hooks\.json/);
  const was = cursorCli.resolve;
  cursorCli.resolve = () => ({ command: path.join(tmp, 'must-not-run'), prefix: [], env: {} });
  try {
    await assert.rejects(runCliEngine('cursor-cli', { system: 'S', prompt: 'P', folder: dir, access: 'read' }), (e) => e.unusable === true && /hooks\.json/.test(e.message));
  } finally {
    cursorCli.resolve = was;
  }
  fs.rmSync(path.join(dir, '.cursor', 'hooks.json'));
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{"permissions":{}}');
  assert.equal(cursorCli.engine.refuseFolder(dir), null);
  for (const text of ['{"\\u0068ooks":{"Stop":[]}}', '{"permissions":{},}']) {
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), text);
    assert.match(cursorCli.engine.refuseFolder(dir), /settings\.json/, text);
  }
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{"hooks":{"Stop":[]}}');
  assert.match(cursorCli.engine.refuseFolder(dir), /settings\.json/);
});

test('the window grants pages nothing but copying text, and only to the app itself', () => {
  let request, check;
  guardPermissions({ setPermissionRequestHandler: (f) => { request = f; }, setPermissionCheckHandler: (f) => { check = f; } }, base);
  const ask = (permission, url) => {
    let answer;
    request(null, permission, (v) => { answer = v; }, { requestingUrl: url });
    return answer;
  };
  assert.equal(ask('clipboard-sanitized-write', `${base}/x`), true);
  assert.equal(ask('clipboard-sanitized-write', 'https://example.com/'), false);
  for (const p of ['media', 'geolocation', 'clipboard-read', 'openExternal']) assert.equal(ask(p, base), false, p);
  assert.equal(check(null, 'media', base), false);
});

test('restoring needs a session before the file is read', async () => {
  assert.equal((await browser()('POST', '/api/restore', { backup: {} })).status, 401);
});

test('over HTTP: numbers too large to keep are refused, and the right token is never limited', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: srv.setupCode })).status, 200);
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, ingest_hash, created_at) VALUES('custom', 'Hook', 'ok', ?, ?)").run(sha256('right'), iso).lastInsertRowid);
  const send = (token, usage) => call('POST', `/api/ingest/${id}`, { usage: [usage] }, { authorization: `Bearer ${token}` });
  const day = iso.slice(0, 10);
  assert.equal((await send('right', { day, input_tokens: 1e18 })).status, 400);
  assert.equal((await send('right', { day, cost_usd: 1e300 })).status, 400);
  assert.equal((await send('right', { day: [day], input_tokens: 1 })).status, 400);
  for (let i = 0; i < 25; i++) await send('wrong', { day });
  assert.equal((await send('wrong', { day })).status, 429);
  assert.equal((await send('right', { day, input_tokens: 5 })).status, 200);
  assert.equal((await call('GET', '/api/state')).status, 200);
  assert.equal((await call('POST', '/api/integrations', { adapter: 'constructor', name: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/cloud-sync/enable', { passphrase: 'a passphrase long enough' })).status, 403, 'cloud sync asks for the password');
});

test('a backup can’t bring in another goal, words you never typed, a network folder, or rows that break the app', async () => {
  const b = JSON.parse(JSON.stringify(makeBackup('test')));
  const tool = { id: 900, adapter: 'claude-code', name: 'Claude', status: 'ok', created_at: iso };
  const task = (id, kind, detail, extra = {}) => ({ id, integration_id: 900, external_id: `t${id}`, name: `Task ${id}`, status: 'completed', kind, description: 'Tidy the notes', detail: JSON.stringify(detail), created_at: iso, updated_at: iso, ...extra });
  b.integrations.push(tool, { ...tool, id: 9e17 }, { ...tool, id: 901, adapter: 'constructor' });
  b.usage_daily.push({ integration_id: 900, day: iso.slice(0, 10), model: 'm', source: 'manual', input_tokens: 1e18, output_tokens: 7, updated_at: iso });
  b.usage_daily.push({ integration_id: 900, day: '0zz', model: 'm', source: 'manual', output_tokens: 1, updated_at: iso });
  b.tasks.push(
    task(9001, 'team', { goal: 'Something else', folder: '\\\\server\\share', previous: { task_id: 1, name: 'n', result: 'hidden' }, stages: [null, 'x', { key: 'plan', label: { a: 1 }, status: '"><b>' }] }, { description: 'Tidy the notes\n\nFolder: C:\\notes' }),
    task(9002, 'team', { goal: 'g' }, { status: '<img>' }),
  );
  const typed = 'Work in C:\\secret';
  b.assistant_threads.push(...[JSON.stringify([{ role: 'user', content: typed }, null, { role: 'system', content: 'x' }]), '{}', '[null]'].map((messages, i) => ({ id: 9100 + i, title: 'T', messages, created_at: iso, updated_at: iso })));
  restoreBackup(b);

  const d = JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id = 9001').get().detail);
  assert.equal(d.goal, 'Tidy the notes', 'it runs what it shows');
  assert.equal(d.folder, null);
  assert.deepEqual(d.previous, { task_id: 1, name: 'n' });
  assert.deepEqual(d.stages, [{ key: 'plan', status: 'skipped' }]);
  assert.deepEqual({ ...db.prepare('SELECT status, detail FROM tasks WHERE id = 9002').get() }, { status: 'failed', detail: JSON.stringify({ goal: 'Tidy the notes', stages: [] }) });
  assert.deepEqual({ ...db.prepare('SELECT input_tokens i, output_tokens o FROM usage_daily WHERE integration_id = 900').get() }, { i: null, o: 7 });
  assert.deepEqual(db.prepare('SELECT id FROM integrations WHERE id > 900').all(), []);
  const messages = db.prepare('SELECT messages FROM assistant_threads WHERE id >= 9100 ORDER BY id').all().map((r) => JSON.parse(r.messages));
  assert.deepEqual(messages, [[{ role: 'user', content: typed, imported: true }], [], []]);
  for (const url of ['/api/state', '/api/stats', '/api/search?q=secret', '/api/tasks/9001']) {
    const r = await call('GET', url);
    assert.ok(r.status === 200, `${url}: ${r.status}`);
  }
});

test('a restored follow-up runs again with the earlier result, or says it’s missing', () => {
  assert.equal(previousAgain(null), null);
  const whole = { task_id: 1, name: 'n', request: 'r', result: 'kept' };
  assert.equal(previousAgain(whole), whole);
  db.prepare("INSERT INTO tasks(id, integration_id, external_id, name, description, status, kind, result, created_at, updated_at) VALUES(9300, 900, 'p', 'Notes', 'Write notes', 'completed', 'assistant', 'The notes', ?, ?)").run(iso, iso);
  assert.deepEqual(previousAgain({ task_id: 9300, name: 'Notes' }), { task_id: 9300, name: 'Notes', request: 'Write notes', result: 'The notes' });
  assert.throws(() => previousAgain({ task_id: 9999, name: 'Gone' }), /“Gone”, whose result isn’t here/);
});

test('from the chat, a task runs again in a folder only if you wrote that folder yourself', () => {
  db.prepare("INSERT INTO tasks(id, integration_id, external_id, name, status, kind, detail, created_at, updated_at) VALUES(9200, 900, 'r', 'R', 'failed', 'assistant', ?, ?, ?)").run(JSON.stringify({ folder: '/home/me/project' }), iso, iso);
  let ran = 0;
  const retry = (said) => toolsForConversation([{ name: 'retry_claude_task', run: () => { ran += 1; } }], [said])[0].run({ task_id: 9200 });
  assert.throws(() => retry('Run it again'), /written/);
  retry('Run it again in /home/me/project');
  assert.equal(ran, 1);
});

test('signing in while the password changes doesn’t open a session with the old one', async () => {
  resetThrottleForTests();
  const login = browser()('POST', '/api/auth/login', { username: 'owner', password: PASSWORD });
  // Checking the password takes a while; the change lands in the middle of it.
  await new Promise((r) => setTimeout(r, 40));
  const was = db.prepare('SELECT pass_hash FROM users').get().pass_hash;
  db.prepare('UPDATE users SET pass_hash = ?').run(`${was}x`);
  const r = await login;
  db.prepare('UPDATE users SET pass_hash = ?').run(was);
  assert.equal(r.status, 401);
});

test('new recovery codes need the second step as well as the password', async () => {
  resetThrottleForTests();
  const { id } = db.prepare('SELECT id FROM users').get();
  const secret = base32Encode(crypto.randomBytes(20));
  db.prepare("UPDATE users SET totp_secret_enc = ?, totp_last_step = NULL, recovery_hashes = '[]' WHERE id = ?").run(encrypt(secret, `totp-secret:${id}`), id);
  assert.equal((await call('POST', '/api/security/2fa/recovery', { password: PASSWORD })).status, 400);
  const r = await call('POST', '/api/security/2fa/recovery', { password: PASSWORD, code: codeAt(secret, currentStep()) });
  assert.equal(r.status, 200);
  assert.equal(r.body.recovery_codes.length, 10);
  db.prepare('UPDATE users SET totp_secret_enc = NULL, recovery_hashes = NULL').run();
});

test('Google sign-in finishes only where it started, and not after your sign-in settings change', async () => {
  saveGoogleClient({ client_id: '1234567890-abcdefg.apps.googleusercontent.com', client_secret: 'GOCSPX-abcdefghijklmnop' });
  const { id } = db.prepare('SELECT id FROM users').get();
  const from = (remoteAddress) => ({ socket: { remoteAddress, localPort: srv.port }, headers: { host: `127.0.0.1:${srv.port}` }, protocol: 'http', get: () => `127.0.0.1:${srv.port}` });
  const flow = (addr) => startGoogleFlow(from(addr), { purpose: 'link', userId: id });
  await assert.rejects(() => flow('192.168.1.20'), /computer RunFex runs on/);
  assert.ok((await flow('::ffff:127.0.0.1')).url);

  process.env.ACC_PUBLIC_URL = 'https://runfex.example';
  try {
    const f = await flow('192.168.1.20');
    const state = new URL(f.url).searchParams.get('state');
    assert.ok(f.browser);
    assert.match((await finishGoogleFlow({ state, code: 'x' })).message, /another browser/);
    assert.match((await finishGoogleFlow({ state, code: 'x', browser: 'other' })).message, /another browser/);
    assert.equal(pollGoogleFlow(f.flow).status, 'pending', 'someone else’s try doesn’t end yours');
    setGoogleFetchForTests(async () => new Response('{}', { status: 400 }));
    assert.doesNotMatch((await finishGoogleFlow({ state, code: 'x', browser: f.browser })).message, /another browser/);
  } finally {
    delete process.env.ACC_PUBLIC_URL;
  }

  const f = await flow('127.0.0.1');
  resetThrottleForTests();
  assert.equal((await call('POST', '/api/security/google/unlink', { password: PASSWORD })).status, 200);
  assert.match((await finishGoogleFlow({ state: new URL(f.url).searchParams.get('state'), code: 'x' })).message, /expired/);
});

test('one damaged session log doesn’t hide the others', () => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'p');
  fs.mkdirSync(dir, { recursive: true });
  const line = (o) => `${JSON.stringify(o)}\n`;
  const usage = { input_tokens: 3, output_tokens: 4 };
  fs.writeFileSync(path.join(dir, 'bad.jsonl'), line({ type: 'assistant', sessionId: { a: 1 }, cwd: 5, timestamp: '2026-99-99T00:00:00Z', message: { id: 'a', model: { x: 1 }, usage } }));
  fs.writeFileSync(path.join(dir, 'good.jsonl'), line({ type: 'user', sessionId: 's1', cwd: '/x', timestamp: iso, message: { content: 'Hello' } }) + line({ type: 'assistant', sessionId: 's1', cwd: '/x', timestamp: iso, message: { id: 'b', model: 'claude-x', usage } }));
  const out = readClaudeCode();
  assert.ok(JSON.stringify(out).includes('claude-x'));
});

test('a check’s script counts as deciding it even without its extension, and review text is read quickly', () => {
  assert.equal(definesCheck('scripts/check.js', ['node', 'scripts/check']), true);
  assert.equal(definesCheck('scripts/other.js', ['node', 'scripts/check']), false);
  const start = Date.now();
  verdictOf(`Looks fine\n${'\n'.repeat(60_000)}end`);
  assert.ok(Date.now() - start < 1000);
});
