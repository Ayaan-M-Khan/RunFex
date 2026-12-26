// About, the policies and the open-source licenses: what's served before signing in, what a request can't reach, and
// that the app's statements match the code.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-about-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { startServer } = await import('../server/app.js');
const { LEGAL_DOCS, legalRoutes } = await import('../server/legal.js');
const { DATA_FLOWS } = await import('../server/privacy.js');
const { createAbout, COPYRIGHT, licenseMatches, simplifyMarkdown, textUrl } = await import('../public/features/about.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;

// The same routes over a folder of its own, so the test doesn't depend on which documents exist yet.
const docs = path.join(tmp, 'docs');
fs.mkdirSync(docs);
fs.writeFileSync(path.join(docs, 'PRIVACY.md'), '# Privacy\n\nWhat RunFex keeps.\n');
fs.writeFileSync(path.join(docs, 'secret.txt'), 'secret');
const small = express();
legalRoutes(small, { root: docs });
small.use((err, req, res, _next) => res.status(err.status ?? 500).json({ error: err.message }));
const smallSrv = await new Promise((r) => { const s = small.listen(0, '127.0.0.1', () => r(s)); });
const smallBase = `http://127.0.0.1:${smallSrv.address().port}`;
after(() => {
  srv.close();
  smallSrv.close();
  delete globalThis.accOpenChromiumLicenses;
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A request whose path is sent exactly as written (fetch would tidy ../ away first). */
const raw = (port, p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    let text = '';
    res.on('data', (d) => (text += d));
    res.on('end', () => resolve({ status: res.statusCode, text }));
  }).on('error', reject);
});

test('the license is readable before signing in, word for word, and nothing else opened up', async () => {
  const res = await fetch(`${base}/api/legal/license`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { title: 'RunFex license', format: 'text', text: read('LICENSE') });
  for (const p of ['/api/privacy', '/api/state', '/api/settings']) assert.equal((await fetch(base + p)).status, 401, p);
});

test('only the listed documents exist, and no request can name a file', async () => {
  assert.deepEqual([...LEGAL_DOCS.keys()], ['privacy', 'terms', 'license', 'notices']);
  for (const id of ['package.json', 'secret.txt', 'PRIVACY.md', 'constructor', '__proto__', '..%2fpackage.json', '..%2F..%2Fetc%2Fpasswd', '..%5cpackage.json', '%2e%2e%2fsecret.txt', 'privacy%00', 'privacy%2f..%2fsecret.txt', '../../package.json', '%']) {
    for (const port of [srv.port, smallSrv.address().port]) {
      const r = await raw(port, `/api/legal/${id}`);
      assert.ok(r.status >= 400 && r.status < 500, `${id}: ${r.status}`);
      assert.doesNotMatch(r.text, /"name": "runfex"|root:|"text"/, id);
    }
  }
});

test('a document that is present is served, and a missing one says so', async () => {
  assert.equal((await (await fetch(`${smallBase}/api/legal/privacy`)).json()).text, '# Privacy\n\nWhat RunFex keeps.\n');
  const res = await fetch(`${smallBase}/api/legal/terms`);
  assert.equal(res.status, 404);
  const { error } = await res.json();
  assert.match(error, /came without this document \(TERMS\.md\)/);
  assert.equal(error.includes(tmp), false, 'no folder of this computer in the message');
});

test('every document the app can show is packaged with it', () => {
  const { files } = JSON.parse(read('package.json')).build;
  for (const { file } of LEGAL_DOCS.values()) assert.ok(files.includes(file), file);
});

test('Chromium’s notices: signed in only, one fixed file, and a plain answer in server mode', async () => {
  const post = (cookie = '', body = {}) => fetch(`${base}/api/desktop/chromium-licenses`, { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  const calls = [];
  globalThis.accOpenChromiumLicenses = async (...args) => { calls.push(args); };
  assert.equal((await post()).status, 401);
  const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'a long test password', setupCode: srv.setupCode }) });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await post(cookie, { path: 'C:\\Windows\\System32\\calc.exe' })).status, 200);
  assert.deepEqual(calls, [[]], 'nothing from the request reaches the desktop app');
  delete globalThis.accOpenChromiumLicenses;
  const none = await post(cookie);
  assert.equal(none.status, 400);
  assert.match((await none.json()).error, /desktop app/);
  assert.match(read('electron/main.js'), /accOpenChromiumLicenses = async \(\) => \{\s*const file = path\.join\(path\.dirname\(process\.execPath\), 'LICENSES\.chromium\.html'\);/);
});

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
globalThis.document ??= { addEventListener() {} }; // about.js listens for its search box; there is no page here
const about = () => createAbout({ S: {}, esc, ICON: {}, md: esc, api() {}, toast() {}, openPanel() {} });

test('About names the version, license, copyright, documents, source, issues and the companies', () => {
  const html = about().section({ update: { current: '9.9.9' } });
  assert.match(html, /Version 9\.9\.9/);
  assert.match(html, /RunFex is open source under the MIT License\./);
  assert.ok(html.includes(COPYRIGHT) && read('LICENSE').includes(COPYRIGHT), 'the same copyright line as LICENSE');
  for (const doc of ['license', 'privacy', 'terms']) assert.ok(html.includes(`data-doc="${doc}"`), doc);
  assert.ok(html.includes('href="https://github.com/Ayaan-M-Khan/RunFex"'));
  assert.ok(html.includes('href="https://github.com/Ayaan-M-Khan/RunFex/issues"'));
  assert.ok(html.includes('RunFex is an independent application. Third-party product names and trademarks belong to their respective owners and are used to identify compatible services. RunFex is not affiliated with, endorsed by, or sponsored by those providers.'));
  for (const name of ['Anthropic', 'OpenAI', 'Google', 'GitHub', 'Microsoft', 'Anysphere', 'Perplexity']) assert.ok(html.includes(name), name);
  assert.match(html, /initials aren’t their logos/);
});

test('no component list is written by hand: the panel reads the generated one', () => {
  for (const f of ['public/app.js', 'public/features/about.js']) assert.doesNotMatch(read(f), /SIL Open Font|Anthropic SDK for TypeScript|\['Express'|pv-licenses/, f);
  assert.match(read('public/features/about.js'), /fetch\('\/licenses\/index\.json'\)/);
});

test('license search and filters, and text names that stay in their folder', () => {
  const c = { name: 'body-parser', version: '2.4.0', kind: 'npm', license: 'MIT', copyright: ['Copyright (c) 2014 Jonathan Ong'], note: '' };
  assert.ok(licenseMatches(c, {}));
  assert.ok(licenseMatches(c, { q: 'jonathan BODY' }), 'every word, in any order');
  assert.ok(licenseMatches(c, { q: '2.4', kind: 'npm', license: 'MIT' }));
  assert.equal(licenseMatches(c, { q: 'express' }), false);
  assert.equal(licenseMatches(c, { kind: 'font' }), false);
  assert.equal(licenseMatches(c, { license: 'ISC' }), false);
  assert.equal(textUrl('a b.txt'), '/licenses/texts/a%20b.txt');
  for (const bad of ['../index.json', 'x/y.txt', 'x\\y.txt', '..', '', null]) assert.equal(textUrl(bad), null, String(bad));
});

test('policies written for GitHub read well in the app’s small Markdown renderer', () => {
  assert.equal(simplifyMarkdown('One line\nand the rest.\n\n- An item\n  that wraps\n- Another'), 'One line and the rest.\n\n- An item that wraps\n- Another');
  assert.equal(simplifyMarkdown('| Who | What |\n|---|:--|\n| Google | A name |'), '- **Google**. What: A name');
  assert.equal(simplifyMarkdown('See [the terms](TERMS.md) and [site](https://example.com).'), 'See the terms and [site](https://example.com).');
  assert.equal(simplifyMarkdown('```\na\nb\n```'), '```\na\nb\n```');
});

test('the app no longer says that nothing leaves the computer', () => {
  const app = read('public/app.js');
  assert.doesNotMatch(app, /nothing leaves this computer|Your data stays on this computer|keeps stay on this computer|There’s no analytics or tracking|Data leaves this computer only/);
  assert.match(app, /RunFex has no analytics, advertising or crash reporting of its own/);
  // What that sentence rests on: nothing in RunFex's own code starts a crash reporter or a beacon.
  for (const dir of ['electron', 'server', 'public']) {
    for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).filter((x) => /\.(js|html)$/.test(x))) {
      assert.doesNotMatch(read(path.join(dir, f)), /crashReporter|sendBeacon|google-analytics|googletagmanager|posthog|mixpanel|sentry\.io/i, `${dir}/${f}`);
    }
  }
});

test('the data-flow list covers what the code sends, including what happens on its own', () => {
  const all = DATA_FLOWS.map((f) => `${f.to} ${f.what} ${f.when} ${f.terms}`).join('\n');
  for (const f of DATA_FLOWS) assert.ok(f.to && f.what && f.when && f.terms, f.to);
  for (const re of [/daily summary/, /On its own, every 6 hours/, /separate programs/, /npm registry/, /Usage APIs/, /Cloud Runner/, /sign in with Google/, /latest release/, /spelling dictionary/, /IP address/, /web search/]) assert.match(all, re);
  // The summary's default is what the list says it is.
  assert.match(read('server/db.js'), /summary_interval_hours: 6,/);
  assert.match(read('server/db.js'), /summary_mode: 'ai'/);
});
