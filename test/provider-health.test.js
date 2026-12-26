// What RunFex says about each AI app: only what it could check. Nothing here starts a real AI app or uses the network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-health-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { db } = await import('../server/db.js');
const { antigravityCli, claudeCode, codex, cursorCli } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { listEngines } = await import('../server/engine-list.js');
const { forgetReliability, rankEngines, reliabilityByEngine } = await import('../server/router.js');
const { runCliEngine } = await import('../server/engines.js');
const { assistantIntegration } = await import('../server/claude.js');
const { recoverRuns } = await import('../server/runner.js');

const now = () => new Date().toISOString();
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
/** An AI app that answers with what `script` prints (or fails as it does). */
const program = (script) => () => ({ command: process.execPath, prefix: ['-e', script, '--'], env: {}, path: '/opt/ai/cli' });
const add = (adapter, name, status = 'ok', meta = null) => Number(db.prepare('INSERT INTO integrations(adapter, name, status, meta, created_at) VALUES(?, ?, ?, ?, ?)')
  .run(adapter, name, status, meta && JSON.stringify(meta), now()).lastInsertRowid);
const get = (id) => db.prepare('SELECT * FROM integrations WHERE id = ?').get(id);
const remove = (...ids) => ids.forEach((id) => db.prepare('DELETE FROM integrations WHERE id = ?').run(id));

test('a sign-in check that fails is not reported as signed out', async () => {
  const broken = program('console.error("Error: something went wrong"); process.exit(3)');
  for (const a of [claudeCode, codex, antigravityCli, cursorCli]) {
    const real = a.resolve;
    a.resolve = broken;
    a.forgetStatus();
    try {
      const st = await a.status({ fresh: true });
      assert.equal(st.installed, true);
      assert.equal(st.signed_in, null, `${a.name}: unknown, not “no”`);
      assert.ok(st.detail);
    } finally {
      a.resolve = real;
      a.forgetStatus();
    }
  }
});

test('an app that says it is signed out still is', async () => {
  const cases = [
    [claudeCode, 'console.log(JSON.stringify({ loggedIn: false })); process.exit(1)'],
    [codex, 'console.error("Not logged in"); process.exit(1)'],
    [antigravityCli, 'console.log(JSON.stringify({ status: "ERROR", error: "Authentication required" })); process.exit(1)'],
    [cursorCli, 'console.log(JSON.stringify({ isAuthenticated: false }))'],
  ];
  for (const [a, script] of cases) {
    const real = a.resolve;
    a.resolve = program(script);
    a.forgetStatus();
    try {
      assert.equal((await a.status({ fresh: true })).signed_in, false, a.name);
    } finally {
      a.resolve = real;
      a.forgetStatus();
    }
  }
});

test('an app that was ready stays ready when one check fails, and keeps its account', async () => {
  const id = add('claude-code', 'Claude Code', 'ok', { account: { email: 'you@example.com' }, version: '1.2.3', limits: null });
  const real = claudeCode.resolve;
  claudeCode.resolve = program('process.exit(3)');
  claudeCode.forgetStatus();
  try {
    assert.equal((await syncIntegration(id)).ok, false, 'the check itself didn’t work');
    assert.equal(get(id).status, 'ok');
    assert.equal(JSON.parse(get(id).meta).account.email, 'you@example.com');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE message LIKE '%no longer signed in%'").get().n, 0);
    // Never checked successfully: it says the check failed, not that you're signed out.
    db.prepare("UPDATE integrations SET status = 'pending', meta = NULL WHERE id = ?").run(id);
    claudeCode.forgetStatus();
    await syncIntegration(id);
    assert.equal(get(id).status, 'error');
    assert.match(listEngines().find((e) => e.id === 'claude-code').reason, /Couldn’t check/);
  } finally {
    claudeCode.resolve = real;
    claudeCode.forgetStatus();
    remove(id);
  }
});

test('work cut off by closing RunFex does not count against the AI that was doing it', () => {
  const id = add('claude-code', 'Claude Code');
  const integ = assistantIntegration();
  const task = (ext, runner, detail = null) => db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, created_at, updated_at) VALUES(?, ?, 'x', 'running', ?, ?, ?, ?, ?)")
    .run(integ.id, ext, runner, runner === 'team' ? 'team' : null, detail, now(), now());
  task('closed-1', 'claude-code');
  task('closed-2', 'team', JSON.stringify({ stages: [{ key: 'build', role: 'builder', engine: 'claude-code', status: 'running' }] }));
  recoverRuns();
  forgetReliability();
  try {
    assert.equal(reliabilityByEngine().get('claude-code'), undefined);
    assert.equal(rankEngines('Write a letter').ranking[0].blocked, false);
  } finally {
    db.prepare('DELETE FROM tasks').run();
    remove(id);
    forgetReliability();
  }
});

test('plan limits count until they reset, however old the report', () => {
  const id = add('codex', 'Codex');
  const notes = (limits) => {
    db.prepare('UPDATE integrations SET meta = ? WHERE id = ?').run(JSON.stringify({ limits }), id);
    return rankEngines('Plan my week').ranking[0];
  };
  try {
    // The weekly limit was used up yesterday and resets in three days: it's still used up.
    assert.equal(notes({ observed_at: inHours(-24), primary: { used_percent: 10, resets_at: inHours(-20) }, secondary: { used_percent: 100, resets_at: inHours(72) } }).blocked, true);
    // The 5-hour limit was used up two hours ago and has reset since: it no longer counts.
    assert.equal(notes({ observed_at: inHours(-2), primary: { used_percent: 100, resets_at: inHours(-1) }, secondary: { used_percent: 20, resets_at: inHours(72) } }).blocked, false);
  } finally {
    remove(id);
  }
});

test('only a sign-in problem is called one', () => {
  const finish = (a, line) => {
    const p = a.engine.parser(() => {});
    p.onLine(JSON.stringify(line));
    return p.finish({ stdout: '', stderr: '', code: 1 }).error;
  };
  assert.equal(finish(codex, { type: 'turn.failed', error: { message: 'The file has no author.' } }), 'The file has no author.');
  assert.equal(finish(claudeCode, { type: 'result', is_error: true, result: 'Overloaded while redesigning the page' }), 'Overloaded while redesigning the page');
  assert.match(finish(codex, { type: 'turn.failed', error: { message: '401 Unauthorized' } }), /isn’t signed in/);
  assert.match(finish(claudeCode, { type: 'result', is_error: true, result: 'Invalid API key · Please run /login' }), /isn’t signed in/);
  assert.match(finish(claudeCode, { type: 'result', is_error: true, result: 'OAuth token has expired' }), /isn’t signed in/);
});

test('an app that couldn’t be started counts as not having run, so another may take the work', async () => {
  const real = codex.resolve;
  codex.resolve = () => ({ command: path.join(tmp, 'gone'), prefix: [], env: {}, path: path.join(tmp, 'gone') });
  try {
    await assert.rejects(runCliEngine('codex', { system: 's', prompt: 'p' }), (e) => /Couldn’t start Codex/.test(e.message) && e.unusable === true);
  } finally {
    codex.resolve = real;
  }
});

test('an AI that takes over a build another one had started is told to carry on from it', async () => {
  const { setTeamTestHooks, startTeamTask } = await import('../server/team.js');
  const ids = [add('claude-code', 'Claude Code'), add('codex', 'Codex')];
  const folder = path.join(tmp, 'project');
  fs.mkdirSync(folder, { recursive: true });
  const builds = [];
  setTeamTestHooks({
    async runStage(engine, { system, prompt }) {
      if (/You are the Builder/.test(system)) {
        builds.push({ engine, prompt });
        if (builds.length === 1) {
          fs.writeFileSync(path.join(folder, 'half.txt'), 'half\n');
          throw new Error('Took longer than 10 minutes and was stopped.');
        }
        return 'Finished it.';
      }
      return /You are the Reviewer/.test(system) ? 'VERDICT: APPROVE' : 'A plan';
    },
  });
  try {
    const t = startTeamTask({ goal: 'Build the page', folder });
    let row;
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
      row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id);
      if (row.status === 'completed' || row.status === 'failed') break;
    }
    assert.equal(row.status, 'completed', row.error ?? '');
    assert.equal(builds.length, 2);
    assert.notEqual(builds[0].engine, builds[1].engine);
    assert.doesNotMatch(builds[0].prompt, /started this step/);
    assert.match(builds[1].prompt, /Another AI started this step[\s\S]*half\.txt[\s\S]*Don’t repeat work/);
    assert.match(JSON.parse(row.detail).stages.find((s) => s.key === 'build').note, /took over\. Files in the folder had already changed, so it carried on from there\./);
  } finally {
    setTeamTestHooks({ runStage: null });
    remove(...ids);
    forgetReliability();
  }
});

// ── Diagnostics ──
test('diagnostics tell found, signed in, signed out and unknown apart, and ask no AI', async () => {
  const { diagnostics, runDiagnostics } = await import('../server/diagnostics.js');
  const log = path.join(tmp, 'calls.log');
  const says = (script) => program(`require("fs").appendFileSync(${JSON.stringify(log)}, process.argv.slice(1).join(" ") + "\\n"); ${script}`);
  const real = { claude: claudeCode.resolve, codex: codex.resolve };
  claudeCode.resolve = says('console.log(process.argv.includes("--version") ? "2.0.1 (Claude Code)" : JSON.stringify({ loggedIn: true, email: "you@example.com" }))');
  codex.resolve = says('console.error("Not logged in"); process.exit(1)');
  const id = add('claude-code', 'My secret client’s Claude', 'pending');
  try {
    assert.equal(diagnostics().providers.find((p) => p.key === 'codex').signed_in, null, 'not looked at yet');
    const c = (await runDiagnostics('claude-code')).provider;
    assert.deepEqual([c.state, c.installed, c.signed_in, c.version], ['available', true, true, '2.0.1']);
    assert.ok(c.last_ok_at);
    const x = (await runDiagnostics('codex')).provider;
    assert.deepEqual([x.state, x.installed, x.signed_in, x.integration_id], ['detected', true, false, null]);
    assert.equal(get(id).status, 'ok');
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /(^| )(-p|exec)( |$)/m, 'no prompt was run');
    // The report names the adapter, not what you called it, and never the account.
    const { report } = diagnostics();
    assert.match(report, /- Claude Code: Available, version 2\.0\.1/);
    assert.doesNotMatch(report, /secret client|you@example/);
    db.prepare('UPDATE integrations SET enabled = 0 WHERE id = ?').run(id);
    assert.equal((await runDiagnostics('claude-code')).provider.state, 'disabled');
  } finally {
    claudeCode.resolve = real.claude;
    codex.resolve = real.codex;
    claudeCode.forgetStatus();
    codex.forgetStatus();
    remove(id);
  }
  await assert.rejects(runDiagnostics('nope'), { status: 404 });
});

test('an API tool’s failure says what kind it was, and a later success clears it', async () => {
  const { healthState } = await import('../server/diagnostics.js');
  const { adapters } = await import('../server/adapters/index.js');
  const { AdapterError } = await import('../server/util.js');
  const { encrypt } = await import('../server/crypto.js');
  const id = add('openai', 'OpenAI API');
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt('sk-admin-test', id), id);
  const real = adapters.openai.sync;
  try {
    for (const [code, state] of [['limit', 'limited'], ['offline', 'offline'], ['server', 'offline'], ['key', 'key'], [null, 'error']]) {
      adapters.openai.sync = async () => { throw new AdapterError('No.', code); };
      await syncIntegration(id);
      assert.equal(healthState(get(id), adapters.openai), state, String(code));
    }
    adapters.openai.sync = async () => ({ rows: [] });
    await syncIntegration(id);
    assert.equal(healthState(get(id), adapters.openai), 'available');
    assert.equal(JSON.parse(get(id).meta).problem, undefined);
  } finally {
    adapters.openai.sync = real;
    remove(id);
  }
});

test('the copied report leaves out folders, addresses, accounts and keys', async () => {
  const { redact, errorKind } = await import('../server/diagnostics.js');
  const win = { home: 'C:\\Users\\Dana Fox', names: ['Dana Fox', 'dana'] };
  const out = redact('Couldn’t open C:\\Users\\Dana Fox\\AppData\\codex\\auth.json or D:\\Clients\\Acme Ltd\\plan.txt for dana@fox.dev', win);
  assert.doesNotMatch(out, /Dana|Fox|Acme|Clients|plan\.txt/i);
  const unix = redact('ENOENT /home/dana/work/acme/x.js; see https://dana-runner.a.run.app/api/feed?k=1 and dana-runner.a.run.app', { home: '/home/dana', names: ['dana'] });
  assert.doesNotMatch(unix, /dana|acme|run\.app/);
  const keys = redact('Bearer abcdef0123456789abcd; sk-ant-api03-abcdefghijk; mcr_abcdefghijklmnopqrstuv; token=supersecretvalue; ghp_0123456789abcdef', { home: '', names: [] });
  assert.doesNotMatch(keys, /abcdef|supersecret|01234/);
  assert.equal(redact('Could not reach api.openai.com. Check the network connection.', win), 'Could not reach api.openai.com. Check the network connection.');
  assert.equal(errorKind('The build of “Acme launch” hit a usage limit'), 'limit');
  assert.equal(errorKind('Something about your private plan'), 'other');
});

test('a Claude API key is checked by listing its models, never by a paid request', async () => {
  const { setClaudeClientForTests } = await import('../server/claude.js');
  const { diagnostics, runDiagnostics } = await import('../server/diagnostics.js');
  await assert.rejects(runDiagnostics('claude-api'), /Add a Claude API key/);
  let paid = 0;
  let list = async () => ({ data: [{ id: 'model-a' }] });
  setClaudeClientForTests({ models: { list: (...a) => list(...a) }, messages: { stream: () => { paid += 1; } } });
  try {
    assert.equal(diagnostics().providers.at(-1).state, 'unknown', 'a saved key isn’t known to work');
    const p = (await runDiagnostics('claude-api')).provider;
    assert.deepEqual([p.state, p.models], ['available', ['model-a']]);
    list = async () => { throw Object.assign(new Error('no'), { status: 401 }); };
    assert.equal((await runDiagnostics('claude-api')).provider.state, 'key');
    assert.equal(paid, 0);
  } finally {
    setClaudeClientForTests(null);
  }
});

// ── Where a request would go ──
test('the routing preview says which AI, why, what the others are missing, and what it may do', async () => {
  const { previewRoute } = await import('../server/route-preview.js');
  const { saveGeneral } = await import('../server/standing.js');
  const { startClaudeTask } = await import('../server/runner.js');
  const { setTeamTestHooks } = await import('../server/team.js');
  setTeamTestHooks({});
  db.prepare('DELETE FROM tasks').run(); // no runs yet to lean on
  const ids = [add('claude-code', 'Claude Code'), add('codex', 'Codex'), add('cursor-cli', 'Cursor', 'signin')];
  const folder = path.join(tmp, 'hooked');
  fs.mkdirSync(path.join(folder, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.cursor', 'hooks.json'), '{}');
  forgetReliability();
  saveGeneral('Be brief.');
  try {
    const chat = previewRoute('Write a python function');
    assert.deepEqual([chat.mode, chat.engine.id, chat.access, chat.paid], ['auto', 'claude-code', 'none', false]);
    assert.match(chat.why, /one of the strongest for building/);
    assert.deepEqual(chat.standing, { general: true, project: null });
    assert.deepEqual(chat.others.find((o) => o.id === 'cursor-cli'), { id: 'cursor-cli', label: 'Cursor', vendor: 'Anysphere', can: false, reason: 'Cursor isn’t signed in.', notes: [] });

    const git = previewRoute('Commit and push my changes', { folder });
    assert.equal(git.access, 'git');
    assert.equal(git.others.find((o) => o.id === 'codex').reason, 'Can’t be limited to git commands.');
    // One you pick that can't take it says so; nothing is quietly used instead.
    const picked = previewRoute('Commit and push my changes', { folder, engine: 'codex' });
    assert.deepEqual([picked.mode, picked.engine.id, picked.problem, picked.recommended.id], ['picked', 'codex', 'Can’t be limited to git commands.', 'claude-code']);
    assert.throws(() => startClaudeTask({ name: 'x', instructions: 'Commit and push my changes', folder, engine: 'codex' }), /can’t be limited to git/);

    db.prepare("UPDATE integrations SET status = 'ok' WHERE adapter = 'cursor-cli'").run();
    const edit = previewRoute('Write a python function', { folder });
    assert.equal(edit.access, 'edit');
    assert.match(edit.others.find((o) => o.id === 'cursor-cli').reason, /hooks\.json/);
    assert.throws(() => previewRoute('Write code', { folder: path.join(tmp, 'nowhere') }), { status: 400 });
  } finally {
    saveGeneral('');
    remove(...ids);
    forgetReliability();
  }
  const none = previewRoute('Write a python function');
  assert.equal(none.engine, null);
  assert.match(none.problem, /No AI is ready/);
});
