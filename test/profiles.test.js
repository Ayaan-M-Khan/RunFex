// A project's own settings (server/profiles.js): what a request gets when it doesn't say otherwise, who wins, the
// editor, what change tracking leaves out, and backups. Real database, a fake Claude Code, no network.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-profiles-')));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
process.env.FAKE_CLAUDE_LOG = path.join(tmp, 'calls.log');
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

const { db, getRaw, getSettings, setRaw } = await import('../server/db.js');
await (await import('./fixtures/sign-ins.mjs')).anySignIn(); // the sign-in rules have their own tests
const { LOCAL_ADAPTERS, claudeCode } = await import('../server/adapters/local.js');
const { startServer } = await import('../server/app.js');
const { profileFor, profileView, saveProfile, skippedIn, usualWay } = await import('../server/profiles.js');
const { saveProjectEngines } = await import('../server/disclosure.js');
const { chooseEngine } = await import('../server/engine-list.js');
const { previewRoute } = await import('../server/route-preview.js');
const { startClaudeTask, retryClaudeTask } = await import('../server/runner.js');
const { teamLineup, setTeamTestHooks, startTeamTask, answerCheck } = await import('../server/team.js');
const { createAutomation } = await import('../server/automations.js');
const { previewAutomation } = await import('../server/automation-preview.js');
const { changedSoFar, recordChanges, taskChanges, trackChanges } = await import('../server/changes.js');
const { makeBackup, previewBackup, restoreBackup } = await import('../server/backup.js');
const { listProjects } = await import('../server/projects.js');
const { EDITORS, openInEditor, setEditorFinderForTests } = await import('../server/editors.js');
const { forgetReliability } = await import('../server/router.js');

for (const a of LOCAL_ADAPTERS) a.resolve = () => null;
claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};
const now = new Date().toISOString();
for (const [a, n] of [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['gemini-cli', 'Gemini CLI'], ['cursor-cli', 'Cursor']]) {
  db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)").run(a, n, now);
}
const site = path.join(tmp, 'work', 'site');
const api = path.join(site, 'packages', 'api');
const other = path.join(tmp, 'work', 'other');
for (const d of [api, other]) fs.mkdirSync(d, { recursive: true });
const waitFor = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};
const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const done = (id) => waitFor(() => (['completed', 'failed'].includes(row(id).status) ? row(id) : null));
const detail = (id) => JSON.parse(row(id).detail);
beforeEach(() => {
  setRaw('project_profiles', undefined);
  setRaw('disclosure', { seen_at: now });
  setRaw('settings', {});
  setRaw('checks', undefined);
  setTeamTestHooks(null);
  forgetReliability();
});
const CODE = { text: 'Build a small function', needsTools: true, needsFiles: true };

test('setup: only when signed in', async () => {
  assert.equal((await call('PUT', '/api/projects/profile', { folder: site, profile: { way: 'review' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('saving: checked, kept across a restart, found from folders inside, and removable once the folder is gone', async () => {
  const bad = async (body, re) => {
    const r = await call('PUT', '/api/projects/profile', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.json.error, re);
  };
  await bad({ folder: site }, /Nothing to save/);
  await bad({ folder: '', profile: {} }, /folder/);
  await bad({ folder: path.join(tmp, 'nope'), profile: { way: 'read' } }, /doesn’t exist/);
  await bad({ folder: os.homedir(), profile: { way: 'read' } }, /home folder/);
  for (const [p, re] of [[{ engine: 'claude-api' }, /AI apps/], [{ engine: 'bash' }, /AI apps/], [{ model: 'x' }, /Choose the AI/], [{ engine: 'codex', model: '--danger' }, /model name/],
    [{ way: 'yolo' }, /how it may change/], [{ way: 'branch' }, /Git repository/], [{ roles: { boss: 'codex' } }, /each role/], [{ roles: { builder: 'claude-api' } }, /each role/],
    [{ editor: '/bin/sh' }, /listed editors/], [{ editor: 'constructor' }, /listed editors/], [{ skip: ['../x'] }, /inside this project/], [{ skip: '/etc' }, /inside this project/], [{ skip: 'C:\\x' }, /inside this project/],
    [{ skip: '.' }, /inside this project/], [{ skip: Array.from({ length: 21 }, (_, i) => `d${i}`) }, /Up to 20/], ['text', /Nothing/]]) await bad({ folder: site, profile: p }, re);
  await bad({ folder: site, profile: {}, check: 'npm test && rm x' }, /one program/i);
  assert.equal(getRaw('project_profiles'), undefined, 'nothing was saved by a refused request');

  const r = await call('PUT', '/api/projects/profile', { folder: site, check: ' npm test ', profile: { engine: 'codex', model: 'gpt-5', way: 'review', roles: { builder: 'codex', planner: '' }, skip: 'data\\cache\n\n./data/cache/\nlogs', editor: 'vscode' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { check: 'npm test', profile: { folder: site, engine: 'codex', model: 'gpt-5', way: 'review', roles: { builder: 'codex' }, skip: ['data/cache', 'logs'], editor: 'vscode', own: true } });
  assert.deepEqual(profileView(api).profile.own, false);
  assert.equal(profileFor(other), null);
  const again = execFileSync(process.execPath, ['--input-type=module', '-e', `const { profileFor } = await import(${JSON.stringify(new URL('../server/profiles.js', import.meta.url).href)}); console.log(JSON.stringify(profileFor(${JSON.stringify(api)})))`], { encoding: 'utf8' });
  assert.equal(JSON.parse(again).engine, 'codex', 'a new start of the app reads it');
  // The nearest folder's own settings count, whole.
  saveProfile({ folder: api, profile: { way: 'read' } });
  assert.deepEqual(profileFor(path.join(api, 'src')), { folder: api, way: 'read' });
  // A project with settings is listed even before any work is done there.
  const card = listProjects().projects.find((p) => p.folder === site);
  assert.deepEqual([card.profile.engine, card.check, card.sessions, card.last_at], ['codex', 'npm test', 0, null]);

  fs.rmSync(path.join(site, 'packages'), { recursive: true });
  assert.equal((await call('GET', `/api/projects/profile?folder=${encodeURIComponent(api)}`)).json.profile.way, 'read');
  assert.equal((await call('PUT', '/api/projects/profile', { folder: api, profile: null })).status, 200);
  assert.equal(profileFor(api).folder, site);
  fs.mkdirSync(api, { recursive: true });
  // An empty one is the same as none, and the check stays unless it's given.
  assert.deepEqual(saveProfile({ folder: site, profile: {} }), { profile: null, check: 'npm test' });
  // A damaged value counts for nothing.
  setRaw('project_profiles', [{ folder: site, engine: 'gone-ai' }, 5, null, { folder: other, way: 'read' }]);
  assert.equal(profileFor(site), null);
  assert.equal(profileFor(other).way, 'read');
});

test('the preferred AI: before the general choice, after one picked for the request, and never past the allowed list', () => {
  saveProfile({ folder: site, profile: { engine: 'gemini-cli', model: 'gemini-3-pro' } });
  const at = (id, extra = {}) => chooseEngine(id, { ...CODE, folder: site, ...extra });
  assert.equal(at(undefined).id, 'gemini-cli');
  assert.match(at(undefined).route.why, /Gemini CLI, this project’s choice/);
  assert.equal(chooseEngine(undefined, { ...CODE, folder: other }).id, 'claude-code', 'only in that project');
  assert.equal(at('codex').id, 'codex');
  assert.equal(at('auto').id, 'claude-code', 'Automatic picked for the request');
  setRaw('settings', { assistant_engine: 'codex' });
  assert.equal(at(undefined).id, 'gemini-cli', 'it comes before the general choice');
  let p = previewRoute(CODE.text, { folder: site });
  assert.deepEqual([p.engine.id, p.mode, p.project.engine, p.project.model, p.project.passed], ['gemini-cli', 'project', true, 'gemini-3-pro', null]);
  assert.equal(p.recommended.id, 'claude-code');

  saveProjectEngines(site, ['claude-code', 'codex']);
  assert.equal(at(undefined).id, 'codex', 'not allowed here: your general choice takes it');
  p = previewRoute(CODE.text, { folder: site });
  assert.deepEqual([p.engine.id, p.mode, p.project.engine], ['codex', 'settings', false]);
  assert.match(p.project.passed.reason, /doesn’t allow Gemini CLI/);
  setRaw('settings', {});
  assert.match(previewRoute(CODE.text, { folder: site }).why, /This project’s choice, Gemini CLI, was skipped/);
  // Git work needs an AI that can be kept to git.
  saveProjectEngines(site, null);
  const git = previewRoute('commit and push my changes', { folder: site });
  assert.equal(git.engine.id, 'claude-code');
  assert.match(git.project.passed.reason, /git commands/);
  // Nor one that can't be kept to a separate copy.
  saveProfile({ folder: site, profile: { engine: 'cursor-cli', way: 'review' } });
  assert.notEqual(chooseEngine(undefined, { ...CODE, folder: site, isolation: 'review' }).id, 'cursor-cli');
});

test('the usual way of changing files: tasks, teams, automations and previews, unless the request says', async () => {
  saveProfile({ folder: site, profile: { way: 'read', engine: 'claude-code', model: 'sonnet' } });
  assert.deepEqual([usualWay(site), usualWay(site, { team: true }), usualWay(other)], ['read', 'review', null]);
  const start = (over = {}) => startClaudeTask({ name: 'Look', instructions: 'Describe this', folder: site, ...over });
  const t = start();
  assert.deepEqual([detail(t.id).access, detail(t.id).isolation], ['read', 'read']);
  assert.equal((await done(t.id)).status, 'completed');
  const args = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_LOG, 'utf8').trim().split('\n').at(-2)).args;
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet', 'the project’s model');
  const direct = start({ isolation: null });
  assert.equal(detail(direct.id).access, 'edit');
  await done(direct.id);
  // Run again keeps the way it ran, not the project's.
  const again = retryClaudeTask(direct.id);
  assert.equal(detail(again.task_id).access, 'edit');
  await done(again.task_id);
  assert.deepEqual([previewRoute('Describe this', { folder: site }).access, previewRoute('Describe this', { folder: site, isolation: null }).access], ['read', 'edit']);
  assert.equal(previewRoute('Describe this', { folder: site }).project.way, true);

  const auto = { name: 'A', prompt: 'Tidy', folder: site, schedule: { every: 'manual' } };
  assert.equal(createAutomation({ ...auto, mode: 'task' }).isolation, 'read');
  assert.equal(createAutomation({ ...auto, mode: 'team' }).isolation, 'review');
  assert.equal(createAutomation({ ...auto, mode: 'task', isolation: null }).isolation, null);
  assert.equal(previewAutomation({ ...auto, mode: 'team' }).isolation, 'review');
  const o = (await call('POST', '/api/workspaces/options', { folder: site, team: true })).json;
  assert.equal(o.usual, 'review');
  assert.equal((await call('POST', '/api/claude-tasks', { name: 'x', instructions: 'Describe', folder: site, isolation: 'direct' })).status, 201);
  // Work that can't wait for a review is refused, not done directly.
  saveProfile({ folder: site, profile: { way: 'review' } });
  assert.throws(() => start({ instructions: 'commit and push my changes' }), /This project is set to “Review before applying”/);
});

test('team roles: the project’s, then the general ones; Automatic here sets the general one aside', () => {
  setRaw('settings', { team_roles: { ...getSettings().team_roles, reviewer: 'gemini-cli', planner: 'gemini-cli' } });
  saveProfile({ folder: site, profile: { roles: { builder: 'codex', planner: 'auto', debugger: 'copilot-cli' } } });
  const l = teamLineup({ folder: true, dir: site, text: CODE.text });
  assert.deepEqual([l.builder.id, l.builder.by, l.reviewer.id, l.reviewer.by, l.planner.chosen], ['codex', 'project', 'gemini-cli', 'settings', false]);
  assert.equal(l.debugger.chosen, false, 'one that isn’t connected is passed over');
  assert.equal(teamLineup({ folder: true, dir: other, text: CODE.text }).builder.id, 'claude-code');
  saveProjectEngines(site, ['claude-code']);
  assert.equal(teamLineup({ folder: true, dir: site, text: CODE.text }).builder.id, 'claude-code', 'the allowed list wins');
});

test('folders left out of change tracking: not listed, said so, and the check asks first', async () => {
  fs.mkdirSync(path.join(site, 'data', 'cache'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'cache', 'a.txt'), 'one');
  fs.writeFileSync(path.join(site, 'data', 'keep.txt'), 'one');
  saveProfile({ folder: site, profile: { skip: ['data/cache'] } });
  assert.deepEqual([skippedIn(site), skippedIn(path.join(site, 'data')), skippedIn(path.join(site, 'data', 'cache')), skippedIn(other)], [['data/cache'], ['cache'], [], []]);
  const id = Number(db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, created_at, updated_at) VALUES(1, 'x', 'x', 'completed', ?, ?)").run(now, now).lastInsertRowid);
  await trackChanges(id, site);
  fs.writeFileSync(path.join(site, 'data', 'cache', 'a.txt'), 'two');
  fs.writeFileSync(path.join(site, 'data', 'keep.txt'), 'two');
  setRaw('project_profiles', undefined); // changed while it ran: both readings still leave out the same
  const seen = await changedSoFar(id);
  assert.deepEqual([seen.paths, seen.partial, seen.left_out], [['data/keep.txt'], true, ['data/cache']]);
  await recordChanges(id);
  const c = taskChanges(id);
  assert.deepEqual([c.list.map((f) => f.path), c.left_out, c.partial], [['data/keep.txt'], ['data/cache'], false]);

  saveProfile({ folder: site, check: 'node -v', profile: { skip: ['data/cache'] } });
  setTeamTestHooks({ runStage: async () => 'VERDICT: APPROVE' });
  const t = startTeamTask({ goal: 'Tidy', folder: site });
  await waitFor(() => detail(t.id).stages.find((s) => s.key === 'test').status === 'waiting');
  assert.match(detail(t.id).stages.find((s) => s.key === 'test').note, /leaves data\/cache out of change tracking/);
  answerCheck(t.id, false);
  assert.equal((await done(t.id)).status, 'completed');
});

test('the editor: only a known one that’s installed, only with the folder, and never one named by the request', async () => {
  const ran = path.join(tmp, 'opened.txt');
  const program = path.join(tmp, 'editor.sh');
  fs.writeFileSync(program, `#!/bin/sh\nprintf '%s|%s' "$#" "$1" > '${ran}'\n`, { mode: 0o755 });
  setEditorFinderForTests((id) => (id === 'vscode' ? program : null));
  after(() => setEditorFinderForTests(null));
  const list = (await call('GET', '/api/editors')).json;
  assert.deepEqual(list.map((e) => e.id), Object.keys(EDITORS));
  assert.deepEqual(list.filter((e) => e.installed).map((e) => e.id), ['vscode']);
  const open = (folder, more) => call('POST', '/api/projects/open-editor', { folder, ...more });
  assert.match((await open(site, { editor: 'vscode' })).json.error, /Choose an editor/);
  saveProfile({ folder: site, profile: { editor: 'zed' } });
  assert.match((await open(site)).json.error, /Zed isn’t installed/);
  assert.equal((await open(path.join(tmp, 'nope'))).status, 400);
  if (process.platform !== 'win32') {
    saveProfile({ folder: site, profile: { editor: 'vscode' } });
    assert.deepEqual((await open(site)).json, { ok: true, editor: 'Visual Studio Code' });
    assert.equal(await waitFor(() => fs.existsSync(ran) && fs.readFileSync(ran, 'utf8')), `1|${site}`);
  }
  assert.throws(() => openInEditor('__proto__', site), /Choose an editor/);
});

test('backups: profiles come back checked, and can’t loosen how files are changed here', () => {
  saveProfile({ folder: site, profile: { engine: 'codex', model: 'gpt-5', way: 'review', roles: { builder: 'codex' }, skip: ['logs'], editor: 'zed' } });
  const b = JSON.parse(JSON.stringify(makeBackup()));
  const kept = profileFor(site);
  setRaw('project_profiles', undefined);
  assert.match(previewBackup(b).notes.join(' '), /project settings/);
  restoreBackup(b);
  assert.deepEqual(profileFor(site), kept);

  saveProfile({ folder: site, profile: { way: 'read' } });
  saveProfile({ folder: other, profile: { way: 'review', engine: 'codex' } });
  restoreBackup({ ...b, project_profiles: [{ folder: site, way: 'direct', engine: 'codex' }, { folder: '\\\\evil\\share', way: 'read' }, { folder: path.join(tmp, 'gone'), way: 'read' }, { folder: api, engine: 'x; rm' }, { folder: os.homedir(), way: 'read' }, 7] });
  assert.deepEqual(getRaw('project_profiles'), [{ folder: site, engine: 'codex', way: 'read' }, { folder: other, way: 'review' }]);
  // From before profiles existed: yours stay.
  const { project_profiles: _, ...old } = b;
  restoreBackup(old);
  assert.equal(profileFor(site).way, 'read');
  restoreBackup({ ...b, project_profiles: 'nope' });
  assert.equal(profileFor(site).way, 'read');
});

test('a branch as the usual way needs a repository, which is checked when you save it', () => {
  const repo = path.join(tmp, 'work', 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  assert.equal(saveProfile({ folder: repo, profile: { way: 'branch' } }).profile.way, 'branch');
});
