// The licence files that ship with RunFex are generated. These checks keep them current, complete and true, and make sure
// the policy and the check of a built app really do stop what they are meant to stop.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPolicy, build, compare, copyrights, lf, lockHash, readInputs, sha256 } from '../scripts/licenses/lib.mjs';
import { classify, detect } from '../scripts/licenses/spdx.mjs';
import { verifyPackage } from '../scripts/licenses/verify-package.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const inputs = readInputs(root);
const built = build(inputs);
const index = JSON.parse(read('public/licenses/index.json'));
const inventory = JSON.parse(read('licenses/inventory.json'));
const byId = new Map(index.components.map((c) => [c.id, c]));
const textOf = (c) => c.texts.map((t) => read(`public/licenses/texts/${t.file}`)).join('\n');

test('generated licence files are current and break no rule', () => {
  assert.deepEqual(compare(root, built.files), [], 'Run npm run licenses:generate');
  assert.deepEqual(built.report.violations, []);
});

test('a new RunFex version does not make the licence files stale, but a new package does', () => {
  const lock = structuredClone(inputs.lock);
  lock.version = '99.0.0';
  lock.packages[''].version = '99.0.0';
  assert.equal(lockHash(lock), index.lock_sha256);
  assert.deepEqual(build({ ...inputs, lock }).files, built.files);
  lock.packages['node_modules/left-pad'] = { version: '1.3.0', license: 'WTFPL' };
  assert.notEqual(lockHash(lock), index.lock_sha256);
  assert.ok(build({ ...inputs, lock }).report.violations.some((v) => v.rule === 'not-installed'));
});

test('optional build packages are described the same whatever the operating system installed', () => {
  const lock = structuredClone(inputs.lock);
  const optional = inventory.components.filter((c) => c.read_from);
  assert.ok(optional.some((c) => c.id.includes('win32-x64')) && optional.some((c) => c.id.includes('linux-x64')));
  for (const c of optional) {
    assert.equal(c.distributed, false);
    assert.equal(c.license, lock.packages[c.path].license);
    assert.deepEqual(c.license_files, []);
  }
});

test('every production package is covered at its exact version with a real text', () => {
  let n = 0;
  for (const [where, item] of Object.entries(inputs.lock.packages)) {
    if (!where || item.dev || item.link || item.extraneous) continue;
    n += 1;
    const c = byId.get(`npm:${where.slice(where.lastIndexOf('node_modules/') + 13)}@${item.version}`);
    assert.ok(c, `${where} ${item.version} is not listed`);
    assert.ok(c.texts.length, `${c.id} has no text`);
    for (const t of c.texts) assert.ok(read(`public/licenses/texts/${t.file}`).trim().length > 100, `${c.id}: ${t.file} is empty`);
  }
  assert.ok(n > 50);
  for (const id of ['runtime:electron', 'runtime:chromium', 'runtime:node', 'runtime:ffmpeg', 'installer:nsis', 'installer:stdutils', 'installer:elevate']) assert.ok(index.components.some((c) => c.id.startsWith(`${id}@`)), `${id} is not listed`);
  for (const c of index.components) {
    assert.ok(['npm', 'runtime', 'font', 'installer'].includes(c.kind));
    assert.ok(c.license && typeof c.note === 'string' && Array.isArray(c.copyright));
    assert.ok(c.repository === null || c.repository.startsWith('https://'), `${c.id}: ${c.repository}`);
  }
  assert.equal(index.app.license, 'MIT');
  assert.equal(lf(read(`public/licenses/texts/${index.app.text}`)), lf(read('LICENSE')));
});

test('the Anthropic SDK is Apache-2.0 and names the code copied into it', () => {
  const sdk = index.components.find((c) => c.name === '@anthropic-ai/sdk');
  assert.equal(sdk.license, 'Apache-2.0');
  assert.match(textOf(sdk), /Apache License\s+Version 2\.0/);
  assert.ok(sdk.texts.some((t) => t.label === 'LICENSE-MIT'));
  assert.ok(sdk.copyright.some((c) => c.includes('Nathan LaFreniere')));
  assert.ok(sdk.copyright.some((c) => c.includes('indgov')));
});

test('standardwebhooks has the text its package leaves out', () => {
  assert.match(textOf(index.components.find((c) => c.name === 'standardwebhooks')), /Copyright \(c\) 2023 Svix[\s\S]*Permission is hereby granted/);
});

test('both fonts carry the Open Font License and their own authors', () => {
  const fonts = index.components.filter((c) => c.kind === 'font');
  assert.deepEqual(fonts.map((c) => c.name).sort(), ['Inter', 'Newsreader']);
  for (const f of fonts) {
    assert.equal(f.license, 'OFL-1.1');
    assert.match(textOf(f), /SIL OPEN FONT LICENSE Version 1\.1/);
    assert.match(f.copyright.join(), new RegExp(`The ${f.name} Project Authors`));
    assert.doesNotMatch(`${f.copyright.join()} ${textOf(f)}`, /Google Inc/);
  }
});

test('the bill of materials is CycloneDX with nothing that changes between runs', () => {
  const bom = JSON.parse(read('licenses/sbom.cdx.json'));
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.equal(bom.serialNumber, undefined);
  assert.equal(bom.metadata.timestamp, undefined);
  assert.equal(bom.metadata.component.version, undefined);
  const refs = new Set(bom.components.map((c) => c['bom-ref']));
  assert.equal(refs.size, bom.components.length);
  for (const d of bom.dependencies) for (const r of d.dependsOn || []) assert.ok(refs.has(r), r);
  assert.equal(bom.components.length, inventory.components.length);
});

test('policy lets permissive licences through and stops everything else', () => {
  for (const ok of ['MIT', 'ISC', 'Apache-2.0', '(MIT OR GPL-3.0-only)', 'WTFPL OR ISC', 'MIT AND BSD-3-Clause']) assert.equal(classify(ok), 'permissive', ok);
  for (const copyleft of ['GPL-3.0-only', 'AGPL-3.0', 'LGPL-2.1-or-later', 'MPL-2.0', 'MIT AND GPL-2.0-only']) assert.equal(classify(copyleft), 'copyleft', copyleft);
  for (const none of [null, '', 'UNLICENSED', 'SEE LICENSE IN LICENSE.txt']) assert.equal(classify(none), 'missing');
  for (const odd of ['Custom-1.0', 'MIT OR', '(MIT', 'BUSL-1.1', 'WTFPL']) assert.equal(classify(odd), 'unknown', odd);

  const mit = read('LICENSE');
  const entry = (license, extra = {}) => ({ id: 'npm:x@1.0.0', license, metadata_license: license, distributed: true, texts: [{ label: 'README', text: mit }], ...extra });
  const rules = (e, o) => applyPolicy(e, o).map((i) => `${i.kind}:${i.rule}`);
  assert.deepEqual(rules(entry('MIT')), []);
  assert.deepEqual(rules(entry('GPL-3.0-only')), ['violation:license-copyleft']);
  assert.deepEqual(rules(entry('Custom-1.0')), ['violation:license-unknown']);
  assert.deepEqual(rules(entry(null)), ['violation:license-missing']);
  assert.deepEqual(rules(entry('GPL-3.0-only', { distributed: false })), ['warning:license-copyleft']);
  assert.deepEqual(rules(entry('MIT', { texts: [] })), ['violation:no-text']);
  assert.deepEqual(rules(entry('MIT', { texts: [{ label: 'LICENSE', text: read('public/licenses/texts/ffmpeg--lgpl-2.1.txt'), own: true }] })), ['violation:text-differs']);
  // MIT beside a second text the metadata doesn't mention, also deeper in the package, or beside one nobody can place.
  const gpl = 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n';
  const own = (...texts) => ({ texts: [{ label: 'LICENSE', text: mit, own: true }, ...texts.map(([label, text]) => ({ label, text, own: true }))] });
  assert.deepEqual(rules(entry('MIT', own(['COPYING', gpl]))), ['violation:text-differs']);
  assert.deepEqual(rules(entry('MIT', own(['lib/COPYING', gpl]))), ['violation:text-differs']);
  assert.deepEqual(rules(entry('(MIT OR GPL-3.0-only)', own(['COPYING', gpl]))), []);
  assert.deepEqual(rules(entry('MIT', { texts: [{ label: 'LICENSE', text: 'Not for production use.', own: true }] })), ['violation:text-unknown']);
  assert.deepEqual(rules(entry('MIT', own(['NOTICE', 'Thanks']))), []);
  // An exception needs a reason, a source and the same licence as the one reviewed.
  const review = { license: 'MPL-2.0', source: 'https://example.com', review: { decision: 'accepted', reason: 'unchanged' } };
  assert.deepEqual(rules(entry('MPL-2.0'), review), ['judgement:reviewed-exception']);
  assert.deepEqual(rules(entry('MPL-2.0'), { ...review, source: '' }), ['violation:license-copyleft']);
  assert.deepEqual(rules(entry('MPL-2.0'), { ...review, review: { decision: 'accepted' } }), ['violation:license-copyleft']);
  assert.deepEqual(rules(entry('GPL-2.0-only'), review), ['violation:license-copyleft']);
});

test('an upgrade has to be reviewed again where a fact was checked by hand', () => {
  const overrides = structuredClone(inputs.overrides);
  overrides.toolchain.electron = '1.0.0';
  overrides.packages['standardwebhooks@0.0.1'] = overrides.packages['standardwebhooks@1.3.0'];
  delete overrides.packages['standardwebhooks@1.3.0'];
  const rules = build({ ...inputs, overrides }).report.violations.map((v) => `${v.rule} ${v.component}`);
  assert.deepEqual(rules.sort(), ['no-text npm:standardwebhooks@1.3.0', 'stale-override standardwebhooks@0.0.1', 'toolchain runtime:electron']);
});

test('copyright lines are read without the wording of the licence itself', () => {
  assert.deepEqual(copyrights('Copyright (c) 2020 A\n * Copyright (C) 2021 B <b@c>\n   (c) You must retain, in\ncopyright notice, this list\nCopyright [yyyy] [name]\nCopyright <year> <holder>\n(c) 2019 C'), ['Copyright (c) 2020 A', 'Copyright (C) 2021 B <b@c>', '(c) 2019 C']);
  assert.deepEqual(detect(read('LICENSE')), ['MIT']);
});

test('documents make none of the licence claims known to be wrong', () => {
  const docs = ['README.md', 'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md', ...['docs', 'docs/guide'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.md')).map((f) => `${d}/${f}`))];
  for (const f of docs) {
    for (const line of read(f).split('\n')) {
      if (/anthropic(-ai\/sdk| sdk| typescript sdk)/i.test(line) && /\bMIT\b/.test(line)) assert.match(line, /Apache/, `${f} calls the Anthropic SDK MIT: ${line}`);
      if (/\b(Inter|Newsreader)\b/.test(line) && /\b(MIT|Apache)[- ]?(licensed|licen[cs]e)/i.test(line)) assert.match(line, /Open Font|OFL/, `${f}: ${line}`);
      if (/StdUtils|nsis7z|FFmpeg/i.test(line)) assert.doesNotMatch(line, /\bis (under )?MIT\b/, `${f}: ${line}`);
      assert.doesNotMatch(line, /all (of )?(its |the )?(packages|dependencies) (are|is) MIT\b/i, `${f}: ${line}`);
    }
  }
});

// A small app folder that passes, for each test to break in one way. asar: true packs it the way Electron does.
function fixture(change = () => {}, { asar = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-lic-'));
  const mit = 'Copyright (c) 2020 A\nPermission is hereby granted, free of charge\n';
  const ofl = 'Copyright 2020 The F Project Authors\nSIL OPEN FONT LICENSE Version 1.1\n';
  const component = (name, kind, text) => ({ id: `npm:${name}@1.0.0`, name, version: '1.0.0', kind, texts: [{ label: 'LICENSE', file: text }] });
  const app = {
    LICENSE: mit, 'THIRD_PARTY_NOTICES.md': '# Notices\n', 'server/index.js': '1\n',
    'public/licenses/index.json': JSON.stringify({ app: { text: 'runfex.txt' }, components: [component('a', 'npm', 'a.txt'), component('f', 'font', 'f.txt')] }),
    'public/licenses/texts/runfex.txt': mit, 'public/licenses/texts/a.txt': mit, 'public/licenses/texts/f.txt': ofl,
    'node_modules/a/package.json': '{"name":"a","version":"1.0.0"}', 'node_modules/a/LICENSE': mit, 'node_modules/a/NOTICE': 'Notice\n',
    'node_modules/f/package.json': '{"name":"f","version":"1.0.0"}', 'node_modules/f/LICENSE': ofl,
  };
  const beside = { 'LICENSE.electron.txt': mit, 'LICENSES.chromium.html': '<p>x</p>' };
  const known = { components: [
    { id: 'npm:a@1.0.0', kind: 'npm', path: 'node_modules/a', version: '1.0.0', distributed: true, license_files: [{ file: 'LICENSE', sha256: sha256(mit) }, { file: 'NOTICE', sha256: sha256('Notice\n') }] },
    { id: 'npm:f@1.0.0', kind: 'font', path: 'node_modules/f', version: '1.0.0', distributed: true, license_files: [{ file: 'LICENSE', sha256: sha256(ofl) }] },
  ] };
  change(app, beside, known);
  const put = (base, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(base, f)), { recursive: true }); fs.writeFileSync(path.join(base, f), text); } };
  put(dir, beside);
  if (asar) { fs.mkdirSync(path.join(dir, 'resources')); fs.writeFileSync(path.join(dir, 'resources/app.asar'), pack(app)); } else put(path.join(dir, 'resources/app'), app);
  try { return verifyPackage(dir, { inventory: known }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function pack(files) {
  const tree = { files: {} }, bodies = [];
  let offset = 0;
  for (const [f, text] of Object.entries(files)) {
    const body = Buffer.from(text), parts = f.split('/'), name = parts.pop();
    let at = tree;
    for (const p of parts) at = at.files[p] ||= { files: {} };
    at.files[name] = { size: body.length, offset: String(offset) };
    offset += body.length;
    bodies.push(body);
  }
  const header = Buffer.from(JSON.stringify(tree)), padded = Math.ceil(header.length / 4) * 4;
  const head = Buffer.alloc(16 + padded);
  [4, padded + 8, padded + 4, header.length].forEach((n, i) => head.writeUInt32LE(n, i * 4));
  header.copy(head, 16);
  return Buffer.concat([head, ...bodies]);
}

test('a complete app passes, packed or not', () => {
  for (const asar of [false, true]) {
    const r = fixture(undefined, { asar });
    assert.deepEqual(r.failures, []);
    assert.equal(r.packages, 2);
  }
});

test('the check of a built app catches each way it can go wrong', () => {
  const cases = {
    'app-license': [(a) => delete a.LICENSE, (a) => delete a['THIRD_PARTY_NOTICES.md']],
    'license-index': [(a) => delete a['public/licenses/index.json'], (a) => { a['public/licenses/index.json'] = '{'; }],
    'license-text': [(a) => delete a['public/licenses/texts/a.txt'], (a) => { a['public/licenses/texts/a.txt'] = ' \n'; }, (a) => delete a['public/licenses/texts/runfex.txt']],
    'runtime-license': [(a, b) => delete b['LICENSE.electron.txt'], (a, b) => delete b['LICENSES.chromium.html']],
    'dropped-license': [(a) => delete a['node_modules/a/LICENSE'], (a) => delete a['node_modules/a/NOTICE']],
    'changed-license': [(a) => { a['node_modules/a/LICENSE'] = 'Something else\n'; }],
    'not-covered': [(a) => { a['node_modules/a/package.json'] = '{"name":"a","version":"1.0.1"}'; }, (a) => { a['node_modules/a/node_modules/b/package.json'] = '{"name":"b","version":"1.0.0"}'; }],
    'package-license': [(a, b, known) => { known.components[0].license_files = []; delete a['public/licenses/index.json']; }],
    'font-license': [(a) => { a['node_modules/f/LICENSE'] = 'x\n'; a['public/licenses/texts/f.txt'] = 'x\n'; }, (a) => { delete a['node_modules/f/package.json']; }],
    'not-packaged': [(a) => { delete a['node_modules/a/package.json']; }],
    database: [(a) => { a['server/acc.db'] = 'x'; }, (a) => { a['server/acc.db-wal'] = 'x'; }, (a, b) => { b['acc.sqlite'] = 'x'; }],
    secret: [(a) => { a['.env'] = 'x'; }, (a) => { a['server/.env.local'] = 'x'; }, (a) => { a['server/tls.key'] = 'x'; }, (a) => { a['server/x.txt'] = `-----BEGIN PRIVATE ${'KEY'}-----\n${'A'.repeat(64)}\n`; }],
    'test-file': [(a) => { a['test/a.js'] = 'x'; }, (a) => { a['server/a.test.js'] = 'x'; }],
    'user-data': [(a) => { a['data/x.json'] = '{}'; }, (a) => { a['server/run.log'] = 'x'; }],
  };
  for (const [rule, changes] of Object.entries(cases)) changes.forEach((change, i) => {
    const { failures } = fixture(change, { asar: i % 2 === 0 });
    assert.ok(failures.some((f) => f.rule === rule), `${rule} #${i}: ${JSON.stringify(failures)}`);
  });
  assert.equal(verifyPackage(path.join(os.tmpdir(), 'runfex-not-there'), { inventory }).failures[0].rule, 'no-app');
});

test('RunFex ships its own licence and the notices, and CI runs the checks', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'public/**']) assert.ok(pkg.build.files.includes(f), f);
  const flow = read('.github/workflows/compliance.yml');
  assert.match(flow, /permissions:\r?\n {2}contents: read/);
  assert.match(flow, /licenses:check -- --report/);
  assert.match(flow, /licenses:verify-package/);
});

test('the source record for the installer names the same files as the licence inventory, and leaves open what is open', () => {
  const at = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  const { releases, components } = at('licenses/release-sources.json');
  const checked = at('scripts/licenses/overrides.json').components;
  for (const [file, id] of [['StdUtils.dll', 'installer:stdutils'], ['nsis7z.dll', 'installer:nsis7z']]) {
    assert.equal(components[file].sha256, checked.find((c) => c.id === id).sha256, file);
    assert.equal(components[file].license, checked.find((c) => c.id === id).license, file);
  }
  assert.equal(at('licenses/release-sources.json').earlier_releases.installers.length, 61);
  assert.ok(releases.length >= 3);
  const electron = at('package-lock.json').packages['node_modules/electron'].version;
  assert.ok(Object.values(components).some((c) => c.file === 'ffmpeg.dll' && c.electron === electron && !c.not_after), 'the source of this Electron’s FFmpeg is recorded');
  assert.equal(at('package.json').build.downloadAlternateFFmpeg, true, 'the app is packed with Electron’s FFmpeg without H.264 and AAC');
  assert.ok(!checked.some((c) => /winshell/i.test(c.id)), 'published installers hold WinShell, new ones don’t');
  for (const r of releases) {
    assert.match(r.sha256, /^[0-9a-f]{64}$/);
    for (const c of r.components) assert.ok(components[c], `${r.version}: ${c}`);
    assert.ok(components[`ffmpeg.dll@${r.electron}`].source.patches.length, 'Electron’s changes to FFmpeg are part of its source');
  }
  for (const c of Object.values(components)) if (c.source.status === 'identified') assert.equal(c.source.sha256, null, `${c.file}: no hash for a source that isn’t one file`);
});

test('the installer check stops an unknown, changed or withdrawn file, and an Electron whose FFmpeg source nobody recorded', async () => {
  const { checkFiles } = await import('../scripts/licenses/verify-installer.mjs');
  const record = JSON.parse(fs.readFileSync(new URL('../licenses/release-sources.json', import.meta.url), 'utf8'));
  const { components: c, other_files: o } = record;
  const file = (where, name, hash) => ({ where, file: name, sha256: hash });
  const good = [
    file('installer', '$PLUGINSDIR/StdUtils.dll', c['StdUtils.dll'].sha256), file('installer', '$PLUGINSDIR/nsis7z.dll', c['nsis7z.dll'].sha256),
    file('installer', '$PLUGINSDIR/System.dll', o['System.dll'].sha256), file('installer', '$R0/Uninstall Meridian.exe', 'x'),
    file('uninstaller', '$PLUGINSDIR/UAC.dll', o['UAC.dll'].sha256),
    file('app', 'Meridian.exe', 'x'), file('app', 'ffmpeg.dll', c['ffmpeg.dll@45.8.2+no-h264-aac'].sha256), file('app', 'resources/elevate.exe', o['elevate.exe'].sha256),
  ];
  const failed = (files, electron = '45.8.2') => checkFiles(files, record, electron).join('\n');
  assert.equal(failed(good), '');
  assert.match(failed([...good, file('uninstaller', '$PLUGINSDIR/WinShell.dll', c['WinShell.dll'].sha256)]), /uninstaller holds .*WinShell\.dll \(.*\), which may not be/);
  assert.match(failed(good.map((f) => (f.file === 'ffmpeg.dll' ? { ...f, sha256: c['ffmpeg.dll@45.8.2'].sha256 } : f))), /ffmpeg\.dll .*may not be in versions after 1\.35\.0/);
  assert.match(failed([...good, file('installer', '$PLUGINSDIR/New.dll', 'x')]), /nobody has recorded its licence/);
  assert.match(failed(good.map((f) => (f.file.endsWith('StdUtils.dll') ? { ...f, sha256: 'x' } : f))), /not the file that was reviewed/);
  assert.match(failed(good, '46.0.0'), /source of ffmpeg\.dll for Electron 46\.0\.0/);
  assert.match(failed([]), /was not read properly/);
});
