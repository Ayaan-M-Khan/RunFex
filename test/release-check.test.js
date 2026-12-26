// The workflow's check of the published update: it asks like the app, without a sign-in, and gets past GitHub's
// limit on shared addresses without the token ever going anywhere but the release lookup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { patiently, releaseFetch } from '../scripts/release-api.mjs';

const root = path.resolve(import.meta.dirname, '..');
const LOOKUP = 'https://api.github.com/repos/Ayaan-M-Khan/RunFex/releases/latest';
const server = (statuses) => {
  const seen = [];
  return { seen, fetchImpl: async (url, o = {}) => (seen.push({ url, auth: o.headers?.authorization ?? null, redirect: o.redirect }), new Response('{}', { status: statuses.shift() ?? 200 })) };
};

test('the token is only used for the release lookup, and only once GitHub says it’s limiting', async () => {
  const ok = server([200]);
  await releaseFetch({ token: 'T', fetchImpl: ok.fetchImpl })(LOOKUP, { headers: { accept: 'x' }, redirect: 'error' });
  assert.deepEqual(ok.seen.map((s) => s.auth), [null]);
  for (const status of [403, 429]) {
    const s = server([status, 200]);
    const res = await releaseFetch({ token: 'T', fetchImpl: s.fetchImpl })(LOOKUP, { redirect: 'error' });
    assert.equal(res.status, 200);
    assert.deepEqual(s.seen, [{ url: LOOKUP, auth: null, redirect: 'error' }, { url: LOOKUP, auth: 'Bearer T', redirect: 'error' }]);
  }
  for (const url of ['https://github.com/Ayaan-M-Khan/RunFex/releases/download/v1/x.exe', 'https://release-assets.githubusercontent.com/x', `${LOOKUP}?x=1`, 'https://api.github.com.example.com/repos/a/b/releases/latest', 'http://api.github.com/repos/a/b/releases/latest', 'https://api.github.com/user']) {
    const s = server([403]);
    assert.equal((await releaseFetch({ token: 'T', fetchImpl: s.fetchImpl })(url)).status, 403);
    assert.deepEqual(s.seen.map((x) => x.auth), [null], url);
  }
  const hidden = server([404]);
  assert.equal((await releaseFetch({ token: 'T', fetchImpl: hidden.fetchImpl })(LOOKUP)).status, 404, 'a release only an account can see still fails');
  const none = server([403]);
  assert.equal((await releaseFetch({ fetchImpl: none.fetchImpl })(LOOKUP)).status, 403);
  assert.equal(none.seen.length, 1);
});

test('a check that fails is tried again, a few times at most', async () => {
  const slept = [];
  const run = (answers) => patiently(async () => ({ error: answers.shift() }), { waits: [1, 2], sleep: async (s) => slept.push(s), log() {} });
  assert.equal((await run([null])).error, null);
  assert.deepEqual(slept, []);
  assert.equal((await run(['busy', null])).error, null);
  assert.deepEqual(slept.splice(0), [1]);
  assert.equal((await run(['a', 'b', 'c', null])).error, 'c');
  assert.deepEqual(slept, [1, 2]);
});

test('the app never sends a token, and every scenario the workflow runs is one the script knows', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'server/updates.js'), 'utf8'), /authorization|GITHUB_TOKEN|RELEASE_API_TOKEN/i);
  const script = fs.readFileSync(path.join(root, 'scripts/verify-windows-install.ps1'), 'utf8');
  const known = /ValidateSet\(([^)]+)\)/.exec(script)[1].replace(/'/g, '').split(',');
  const flow = fs.readFileSync(path.join(root, '.github/workflows/windows.yml'), 'utf8');
  const used = [.../scenario: \[([^\]]+)\]/.exec(flow)[1].split(', '), ...[...flow.matchAll(/-Scenario ([a-z][a-z-]+)/g)].map((m) => m[1])];
  assert.deepEqual([...used].sort(), [...known].sort());
  for (const s of known) assert.ok(script.includes(`$Scenario -eq '${s}'`) || ['upgrade'].includes(s), s);
});
