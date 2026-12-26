// Builds every generated licence file in memory, plus a report of what broke the policy. generate.mjs writes or compares them.
// The result depends only on package-lock.json (without RunFex's own version), the installed packages and overrides.json.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classify, detect, expressionIds, parseExpression } from './spdx.mjs';

const LICENSE_FILE = /^(licen[cs]es?|copying|unlicense|copyright(notice)?|notice|thirdparty\w*|third[-_]party[-_]\w*)([-._].*)?$/i;
const NOTICE_FILE = /^notice([-._].*)?$/i;
const NOT_TEXT = /\.(js|mjs|cjs|ts|json|map|css|html?|png|svg)$/i;
const VENDOR_DIR = /^_?(vendor(ed)?|third[-_]?party)$/i;
// Longer texts are linked from THIRD_PARTY_NOTICES.md instead of being repeated in it.
const INLINE_LIMIT = 40_000;

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const lf = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
// Compares by code unit, so the order never depends on the machine's language.
const by = (key) => (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
const uniq = (list) => [...new Set(list)];

export function readText(file) {
  const bytes = fs.readFileSync(file);
  const utf8 = bytes.toString('utf8');
  return lf(utf8.includes('\uFFFD') ? bytes.toString('latin1') : utf8);
}

// RunFex's own version sits in the lock file twice. Leaving it out keeps a version bump from changing anything here.
export function lockHash(lock) {
  const copy = structuredClone(lock);
  delete copy.version;
  if (copy.packages?.['']) delete copy.packages[''].version;
  return sha256(JSON.stringify(copy));
}

// Copyright lines as written, without the licence's own wording about copyright.
export function copyrights(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[\s*/#>-]+/, '').replace(/\s+/g, ' ').trim();
    if (!/^(portions )?(copyright|\(c\)|©)/i.test(line) || line.length > 300) continue;
    if (/^copyright (notice|owner|holder|license|and|or|law|statement|interest|\[)/i.test(line) || /\[yyyy\]|<year>|\{yyyy\}/i.test(line)) continue;
    if (/Free Software Foundation/.test(line)) continue; // the licence text's own copyright
    if (!/\d{4}/.test(line) && !/^(portions )?copyright.*(\(c\)|©)|^©/i.test(line)) continue; // "(c) You must" is a list item
    out.push(line);
  }
  return uniq(out);
}

const person = (a) => typeof a === 'string' ? a.replace(/\s*[<(].*$/, '').trim() || null : a?.name || null;
const repoUrl = (r) => {
  const url = (typeof r === 'string' ? r : r?.url || '').trim();
  if (!url) return null;
  if (/^(github:)?[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url.replace(/^github:/, '')}`;
  const clean = url.replace(/^git\+/, '').replace(/^(git|ssh|http):\/\/(git@)?/, 'https://').replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git(#.*)?$/, '');
  return /^https:\/\//.test(clean) ? clean : null;
};
const licenseOf = (meta) => {
  if (typeof meta.license === 'string') return meta.license;
  if (meta.license?.type) return meta.license.type;
  if (Array.isArray(meta.licenses)) return meta.licenses.map((l) => l.type || l).join(' OR ');
  return null;
};

// Licence and notice files anywhere in a package, but not in packages nested under it.
function licenseFiles(dir) {
  const files = [], vendored = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort(by((x) => x.name))) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === 'node_modules') continue;
        if (VENDOR_DIR.test(e.name)) vendored.push(at);
        walk(at);
      } else if (e.isFile() && LICENSE_FILE.test(e.name) && !NOT_TEXT.test(e.name)) files.push(at);
    }
  };
  walk('');
  return { files: files.sort(), vendored };
}

const OBLIGATIONS = {
  permissive: 'Keep the copyright notice and licence text with every copy.',
  'Apache-2.0': 'Keep the licence, copyright and any NOTICE text; say so if files are changed.',
  'OFL-1.1': 'Keep the copyright and licence with the fonts; do not sell them by themselves; do not use a reserved font name for a changed version.',
  Unlicense: 'None. The text is kept anyway.', '0BSD': 'None. The text is kept anyway.', 'CC0-1.0': 'None. The text is kept anyway.', WTFPL: 'None. The text is kept anyway.',
  copyleft: 'Keep the notices and licence text, and make the source of the covered files available as the licence says.',
  unknown: 'Not known. Needs a person to decide.',
};
const obligation = (license) => OBLIGATIONS[license] || OBLIGATIONS[{ missing: 'unknown' }[classify(license)] || classify(license)];

// kind: 'violation' stops the check, 'judgement' is for a person to decide, 'warning' concerns build tools only.
export function applyPolicy(entry, override) {
  const issues = [];
  const push = (kind, rule, message) => issues.push({ kind, rule, component: entry.id, message });
  const verdict = classify(entry.license);
  const bad = entry.distributed ? 'violation' : 'warning';
  if (verdict !== 'permissive') {
    const what = { missing: 'has no licence id', copyleft: `is under ${entry.license}, which is copyleft`, unknown: `has the licence "${entry.license}", which is not on the allowed list` }[verdict];
    const review = override?.review;
    if (entry.distributed && review?.decision === 'accepted' && review.reason && override.source && override.license === entry.license) push('judgement', 'reviewed-exception', `${entry.id} ${what}. Accepted because: ${review.reason}`);
    else push(bad, `license-${verdict}`, `${entry.id} ${what}.${entry.distributed ? ' Review it and add an entry with a source and reason to scripts/licenses/overrides.json, or remove the package.' : ' It is a build tool and is not distributed.'}`);
  }
  if (override?.review?.open) push('judgement', 'open-question', `${entry.id}: ${override.review.open}`);
  if (entry.unresolved) push(entry.distributed ? 'judgement' : 'warning', 'unresolved', `${entry.id}: some licence facts could not be established. ${override?.reason || ''}`.trim());
  if (entry.distributed && !entry.texts?.some((t) => t.text.trim())) push('violation', 'no-text', `${entry.id} has no licence text. Fetch it from the source repository at this version and add it to scripts/licenses/overrides.json.`);
  if (entry.metadata_license && entry.metadata_license !== entry.license) push('judgement', 'metadata-differs', `${entry.id}: package metadata says "${entry.metadata_license}" and the reviewed licence is "${entry.license}".`);
  const own = (entry.texts || []).filter((t) => t.own && !t.label.includes('/')).flatMap((t) => detect(t.text));
  const ids = expressionIds(parseExpression(entry.license));
  if (own.length && ids.length && !ids.some((id) => own.some((o) => id === o || id.startsWith(`${o}-`)))) push(bad, 'text-differs', `${entry.id} says ${entry.license}, but its licence file looks like ${uniq(own).join(' and ')}.`);
  // A second file under a licence the metadata leaves out, or a text nobody can place, is for a person to look at first.
  if (entry.distributed && !override) {
    const all = (entry.texts || []).filter((t) => t.own);
    const extra = uniq(all.flatMap((t) => detect(t.text)).filter((o) => /GPL|MPL/.test(o) && !ids.some((id) => id === o || id.startsWith(`${o}-`))));
    if (extra.length && own.some((o) => ids.some((id) => id === o || id.startsWith(`${o}-`)))) push('violation', 'text-differs', `${entry.id} says ${entry.license}, but it also comes with a text under ${extra.join(' and ')}.`);
    const odd = all.filter((t) => !NOTICE_FILE.test(t.label) && !detect(t.text).length);
    if (odd.length) push('violation', 'text-unknown', `${entry.id} says ${entry.license}, but ${odd.map((t) => t.label).join(' and ')} is not a licence text this check knows. Read it and add an entry to scripts/licenses/overrides.json.`);
  }
  return issues;
}

export function readInputs(root) {
  const at = (f) => path.join(root, f);
  return { root, lock: JSON.parse(fs.readFileSync(at('package-lock.json'), 'utf8')), overrides: JSON.parse(fs.readFileSync(at('scripts/licenses/overrides.json'), 'utf8')) };
}

export function build({ root, lock, overrides }) {
  const issues = [];
  const violation = (rule, component, message) => issues.push({ kind: 'violation', rule, component, message });
  const manual = (t) => ({ label: t.label, text: readText(t.installed ? path.join(root, t.installed) : path.join(root, 'scripts/licenses/texts', t.file)), own: false });
  const used = new Set();
  const entries = [];

  for (const [where, item] of Object.entries(lock.packages).sort(by((x) => x[0]))) {
    if (!where || item.link || item.extraneous) continue;
    const name = item.name || (where.startsWith('vendor/') ? path.posix.basename(where) : where.slice(where.lastIndexOf('node_modules/') + 13));
    const id = `${name}@${item.version}`;
    const distributed = !item.dev && !item.devOptional;
    // Optional build packages differ from one operating system to the next, so only the lock file speaks for them.
    const lockOnly = !distributed && !!item.optional;
    const dir = path.join(root, where);
    const override = overrides[distributed ? 'packages' : 'dev_packages'][id];
    if (override) used.add(id);
    let meta = {}, found = { files: [], vendored: [] };
    if (!lockOnly) {
      try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { violation('not-installed', id, `${where} is not installed. Run npm ci first.`); continue; }
      if (meta.version !== item.version) { violation('not-installed', id, `${where} is version ${meta.version}, but package-lock.json says ${item.version}. Run npm ci first.`); continue; }
      found = licenseFiles(dir);
    }
    const metadata = licenseOf(meta) || item.license || null;
    const own = found.files.map((f) => ({ label: f, text: readText(path.join(dir, f)), own: true })).filter((t) => t.text.trim());
    const texts = [...(override?.replace_texts ? [] : own), ...(override?.texts || []).map(manual)];
    const license = override?.license || metadata;
    const entry = {
      id: `npm:${id}`, name: override?.display_name || name, package: name, version: item.version, kind: /^@fontsource/.test(name) ? 'font' : 'npm',
      license, metadata_license: metadata, repository: override?.repository || repoUrl(meta.repository), author: override?.author || person(meta.author) || null,
      copyright: override?.copyright || uniq([...texts.flatMap((t) => copyrights(t.text)), ...(override?.copyright_add || [])]),
      texts, own_files: own.map((t) => ({ file: t.label, sha256: sha256(t.text) })), license_location: own.length ? own.map((t) => t.label) : override?.texts ? [override.source] : [],
      notice_file: found.files.find((f) => NOTICE_FILE.test(path.posix.basename(f))) || null,
      distributed, modified: !!override?.modified, vendored: override?.vendored || [], unresolved: !!override?.unresolved, note: override?.note || '',
      where, resolved: item.resolved || null, integrity: item.integrity || null, override, lock_only: lockOnly,
    };
    entries.push(entry);
    if (distributed) {
      // Code copied into a package under a folder that says so has to be named in overrides.json.
      for (const v of found.vendored) if (!entry.vendored.some((x) => `${v}/`.endsWith(`${x.path.split('/')[0]}/`) || x.path.startsWith(`${v}/`))) violation('vendored-code', entry.id, `${id} has a folder of copied code (${v}) that nobody has reviewed. List it under "vendored" in scripts/licenses/overrides.json.`);
    }
  }

  const versionOf = (name) => entries.find((e) => e.package === name)?.version;
  const tools = overrides.toolchain;
  if (versionOf('electron') !== tools.electron) violation('toolchain', 'runtime:electron', `Electron is ${versionOf('electron')}, but overrides.json was checked for ${tools.electron}. Read chromium_version and node_version in that version's DEPS file, fetch both licences again and update "toolchain".`);
  const windows = path.join(root, 'node_modules/app-builder-lib/out/toolsets/windows.js');
  const builder = fs.existsSync(windows) ? fs.readFileSync(windows, 'utf8') : '';
  for (const f of tools.builder_files) if (!builder.includes(f)) violation('toolchain', 'installer:nsis', `electron-builder no longer downloads ${f}. Check which NSIS files it adds to the installer now and review every installer entry in overrides.json.`);
  for (const c of overrides.components) {
    const version = c.version.startsWith('$') ? tools[c.version.slice(1)] : c.version;
    if (c.version_of && versionOf(c.version_of) !== version) violation('toolchain', c.id, `${c.version_of} is ${versionOf(c.version_of)}, but ${c.name} was reviewed at ${version}.`);
    const texts = c.texts.map(manual);
    entries.push({
      id: `${c.id}@${version}`, name: c.name, version, kind: c.kind, license: c.license, repository: c.repository, author: c.author, external: c.external,
      copyright: c.copyright || uniq(texts.flatMap((t) => copyrights(t.text))), texts, license_location: c.license_location ? [c.license_location] : [], notice_file: null,
      distributed: true, modified: c.modified, vendored: [], unresolved: !!c.unresolved, note: c.note, files: c.files, installed: c.kind === 'runtime' || c.installed, source_disclosure: !!c.source_disclosure, override: c,
    });
  }
  for (const group of ['packages', 'dev_packages']) for (const id of Object.keys(overrides[group])) if (!used.has(id)) violation('stale-override', id, `overrides.json has an entry for ${id} under "${group}", but that exact version is no longer there. Check the new version and update or remove the entry.`);
  for (const [key, o] of [...['packages', 'dev_packages'].flatMap((g) => Object.entries(overrides[g])), ...overrides.components.map((c) => [c.id, c])]) if (!o.source || !o.reason || !o.reviewed) violation('override-incomplete', key, `The overrides.json entry for ${key} needs a source, a reason and a reviewed date.`);

  for (const e of entries) issues.push(...applyPolicy(e, e.override));

  // Two installed copies of the same version count once.
  const shipped = [...new Map(entries.filter((e) => e.distributed).map((e) => [e.id, e])).values()].sort(by((e) => `${{ runtime: 0, font: 1, npm: 2, installer: 3 }[e.kind]} ${e.id}`));
  const files = {}, byContent = new Map();
  const store = (component, label, text) => {
    const key = sha256(text);
    if (!byContent.has(key)) {
      const base = `${slug(component)}--${slug(label.replace(/\.(txt|md)$/i, ''))}`;
      let name = `${base}.txt`;
      for (let n = 2; files[`public/licenses/texts/${name}`]; n += 1) name = `${base}-${n}.txt`;
      files[`public/licenses/texts/${name}`] = text;
      byContent.set(key, name);
    }
    return byContent.get(key);
  };
  const appText = readText(path.join(root, 'LICENSE'));
  files['public/licenses/texts/runfex.txt'] = appText;
  byContent.set(sha256(appText), 'runfex.txt');
  const app = { name: 'RunFex', license: 'MIT', copyright: copyrights(appText)[0], text: 'runfex.txt', repository: 'https://github.com/Ayaan-M-Khan/RunFex' };
  const components = shipped.map((e) => ({
    id: e.id, name: e.name, version: e.version, kind: e.kind, license: e.license, repository: e.repository, copyright: e.copyright,
    texts: e.texts.filter((t) => t.text.trim()).map((t) => ({ label: t.label, file: store(e.package || e.name, t.label, t.text) })),
    ...(e.external ? { external: e.external } : {}), note: e.note,
  }));
  files['public/licenses/index.json'] = json({ generated_by: 'scripts/licenses/generate.mjs', lock_sha256: lockHash(lock), app, components });

  const inventory = entries.map((e) => {
    const verdict = classify(e.license);
    const known = verdict === 'permissive' || verdict === 'copyleft' || e.license === 'WTFPL' || e.license === 'MPL-2.0';
    return {
      id: e.id, name: e.package || e.name, version: e.version, kind: e.kind, path: e.where || null, files: e.files, repository: e.repository, author: e.author, license: e.license,
      license_files: e.own_files, license_location: e.license_location, copyright: e.copyright, attribution: obligation(e.license), notice_file: e.notice_file,
      distributed: e.distributed, stays_installed: e.distributed ? e.installed !== false : false, modified: e.modified, modified_upstream: e.override?.modified_upstream, reserved_font_name: e.override?.reserved_font_name,
      source_disclosure: e.distributed && (e.source_disclosure || verdict === 'copyleft'), redistribution_permitted: known ? true : null, commercial_use_permitted: known ? true : null,
      unresolved: e.unresolved || !known, vendored: e.vendored, checked: e.override ? { source: e.override.source, reason: e.override.reason, date: e.override.reviewed, open_question: e.override.review?.open } : undefined,
      read_from: e.lock_only ? 'package-lock.json only (optional build package)' : undefined,
    };
  }).sort(by((e) => `${e.distributed ? 0 : 1} ${e.id} ${e.path}`));
  const count = (list) => Object.fromEntries(Object.entries(list.reduce((n, e) => ({ ...n, [e.license || 'missing']: (n[e.license || 'missing'] || 0) + 1 }), {})).sort(by((x) => x[0])));
  const counts = { distributed: count(inventory.filter((e) => e.distributed)), build_only: count(inventory.filter((e) => !e.distributed)) };
  files['licenses/inventory.json'] = json({ generated_by: 'scripts/licenses/generate.mjs', lock_sha256: lockHash(lock), counts, components: inventory });
  files['licenses/sbom.cdx.json'] = json(sbom(entries, lock));
  files['THIRD_PARTY_NOTICES.md'] = notices(components, files);

  issues.sort(by((i) => `${i.component} ${i.rule} ${i.message}`));
  const pick = (kind) => issues.filter((i) => i.kind === kind).map(({ kind: _, ...i }) => i);
  return { files, report: { counts, violations: pick('violation'), judgement: pick('judgement'), warnings: pick('warning') } };
}

const PURPOSE = { runtime: 'Desktop runtime', font: 'Fonts', npm: 'Packages', installer: 'Windows installer' };
function notices(components, files) {
  const text = (f) => files[`public/licenses/texts/${f}`];
  const cell = (s) => String(s).replace(/\|/g, '\\|');
  const out = ['# Third-party notices', '',
    'RunFex includes the software and fonts below. RunFex itself is under the MIT License (see [LICENSE](LICENSE)).', '',
    'This file is made by `npm run licenses:generate`. Do not edit it by hand. Each text is also a file in `public/licenses/texts`.', '',
    'Electron and Chromium include many more projects. Their notices are in `LICENSES.chromium.html`, in the folder where RunFex is installed.', ''];
  for (const [kind, title] of Object.entries(PURPOSE)) {
    out.push(`## ${title}`, '', '| Name | Version | Licence | Source |', '| --- | --- | --- | --- |');
    for (const c of components.filter((x) => x.kind === kind)) out.push(`| ${cell(c.name)} | ${cell(c.version)} | ${cell(c.license)} | ${c.repository || ''} |`);
    out.push('');
  }
  out.push('# Notices and licence texts', '');
  const groups = new Map();
  for (const c of components) {
    out.push(`## ${c.name} ${c.version}`, '', `Licence: ${c.license}`, '');
    if (c.copyright.length) out.push(...c.copyright.map((x) => `- ${x.replace(/([<>*_[\]])/g, '\\$1')}`), '');
    if (c.note) out.push(c.note, '');
    for (const t of c.texts) {
      const first = groups.get(t.file);
      if (first) { out.push(`${t.label}: the same text as under ${first}.`, ''); continue; }
      groups.set(t.file, `${c.name} ${c.version}`);
      const body = text(t.file);
      if (body.length > INLINE_LIMIT) { out.push(`${t.label}: see \`public/licenses/texts/${t.file}\`.`, ''); continue; }
      const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) || []).map((m) => m.length + 1)));
      out.push(`${t.label}:`, '', `${fence}text`, body.replace(/\n+$/, ''), fence, '');
    }
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

// CycloneDX 1.6 without a time or serial number, so the same input always gives the same file.
function sbom(entries, lock) {
  const purl = (e) => e.where !== undefined && !e.where.startsWith('vendor/') ? `pkg:npm/${e.package.replace('@', '%40')}@${e.version}` : undefined;
  const licences = (e) => {
    const tree = parseExpression(e.license);
    if (!e.license) return undefined;
    if (!tree) return [{ license: { name: e.license } }];
    if (!tree.id) return [{ expression: e.license }];
    return [{ license: tree.id.startsWith('LicenseRef-') ? { name: tree.id } : { id: tree.id } }];
  };
  const hash = (e) => {
    if (e.override?.sha256) return [{ alg: 'SHA-256', content: e.override.sha256 }];
    const m = /^sha(512|1|256|384)-([A-Za-z0-9+/=]+)/.exec(e.integrity || '');
    return m ? [{ alg: `SHA-${m[1]}`, content: Buffer.from(m[2], 'base64').toString('hex') }] : undefined;
  };
  const ref = (e) => (e.where ? `${purl(e) || `vendor:${e.package}@${e.version}`}#${e.where}` : e.id);
  const sorted = [...entries].sort(by(ref));
  const byPath = new Map(entries.filter((e) => e.where).map((e) => [e.where, e]));
  // Node's own lookup: nearest node_modules first.
  const resolve = (from, name) => {
    for (let at = from && `/${from}`; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
      const key = `${at}/node_modules/${name}`.slice(1);
      const item = lock.packages[key];
      if (item) return byPath.get(item.link ? item.resolved : key);
      if (!at) return undefined;
    }
  };
  const top = lock.packages[''];
  const needs = (from, item) => uniq(Object.keys({ ...item.dependencies, ...item.devDependencies, ...item.optionalDependencies }).map((n) => resolve(from, n)).filter(Boolean).map(ref)).sort();
  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json', bomFormat: 'CycloneDX', specVersion: '1.6', version: 1,
    metadata: { component: { type: 'application', 'bom-ref': 'runfex', name: 'RunFex', licenses: [{ license: { id: 'MIT' } }], externalReferences: [{ type: 'vcs', url: 'https://github.com/Ayaan-M-Khan/RunFex' }] } },
    components: sorted.map((e) => ({
      type: e.kind === 'runtime' ? 'framework' : e.kind === 'installer' ? 'application' : 'library', 'bom-ref': ref(e), name: e.package || e.name, version: e.version,
      scope: e.distributed ? 'required' : 'excluded', hashes: hash(e), licenses: licences(e), copyright: e.copyright.length ? e.copyright.join('\n') : undefined, purl: purl(e),
      externalReferences: e.repository ? [{ type: 'vcs', url: e.repository }] : undefined,
      properties: [{ name: 'runfex:kind', value: e.kind }, { name: 'runfex:distributed', value: String(e.distributed) }],
    })),
    dependencies: [{ ref: 'runfex', dependsOn: uniq([...needs('', top), ...entries.filter((e) => !e.where).map(ref)]).sort() }, ...sorted.map((e) => ({ ref: ref(e), dependsOn: e.where ? needs(e.where, { ...lock.packages[e.where], devDependencies: undefined }) : undefined }))],
  };
}

// What is on disk against what should be there. Line endings don't count: git may change them on Windows.
export function compare(root, files) {
  const stale = [];
  for (const [f, want] of Object.entries(files)) {
    const at = path.join(root, f);
    if (!fs.existsSync(at)) stale.push(`${f} is missing`);
    else if (lf(fs.readFileSync(at, 'utf8')) !== lf(want)) stale.push(`${f} is out of date`);
  }
  const dir = path.join(root, 'public/licenses/texts');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) if (!files[`public/licenses/texts/${f}`]) stale.push(`public/licenses/texts/${f} is no longer used`);
  return stale;
}
