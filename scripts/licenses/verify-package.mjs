// Looks inside a built app and fails when a licence is missing or something private got in.
//   node scripts/licenses/verify-package.mjs [dist/win-unpacked] [--report file.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAsar, openFolder } from './asar.mjs';
import { lf, sha256 } from './lib.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATABASE = /\.(db|db3|sqlite|sqlite3)(-(wal|shm|journal))?$|\.(mdb|ldb)$/i;
const SECRET = /(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?)$|\.(pem|key|pfx|p12|jks|keystore|ppk)$/i;
const TEST = /(^|\/)(tests?|__tests__|fixtures|coverage)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const USER_DATA = /^(data|dist|tmp-dev|runs|backups?|logs?|\.claude|\.git)\/|\.(log|bak)$|(^|\/)(Local State|Cookies)$/i;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]{40}/;

// inventory is licenses/inventory.json: it says which licence files each package came with.
export function verifyPackage(appDir, { inventory }) {
  const failures = [], warnings = [];
  const fail = (rule, message) => failures.push({ rule, message });
  const beside = path.join(appDir, 'resources');
  const packed = path.join(beside, 'app.asar'), loose = path.join(beside, 'app');
  if (!fs.existsSync(packed) && !fs.existsSync(loose)) { fail('no-app', `No resources/app.asar or resources/app in ${appDir}.`); return { failures, warnings, packages: 0 }; }

  for (const f of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    const at = path.join(appDir, f);
    if (!fs.existsSync(at) || !fs.statSync(at).size) fail('runtime-license', `${f} is missing beside the program.`);
  }

  const app = fs.existsSync(packed) ? openAsar(packed) : openFolder(loose);
  try {
    const files = new Set(app.list());
    const text = (f) => (files.has(f) ? lf(app.read(f).toString('utf8')) : '');
    for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) if (!text(f).trim()) fail('app-license', `RunFex's ${f} is missing from the app.`);

    let index = null;
    try { index = JSON.parse(text('public/licenses/index.json')); } catch { /* reported below */ }
    if (!Array.isArray(index?.components)) { fail('license-index', 'public/licenses/index.json is missing from the app or cannot be read.'); index = null; }
    const listed = new Map((index?.components || []).map((c) => [c.id, c]));
    const hasText = (c) => c.texts?.length > 0 && c.texts.every((t) => text(`public/licenses/texts/${t.file}`).trim());
    for (const c of index?.components || []) if (!hasText(c)) fail('license-text', `${c.id} is listed, but its licence text is missing from the app.`);
    if (index && !text(`public/licenses/texts/${index.app?.text}`).trim()) fail('license-text', "RunFex's own licence text is missing from public/licenses/texts.");

    const known = new Map(inventory.components.filter((c) => c.distributed && c.path).map((c) => [`${c.path}@${c.version}`, c]));
    const byId = new Map(inventory.components.map((c) => [c.id, c]));
    const seen = new Set();
    for (const f of files) {
      const where = /^((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\/package\.json$/.exec(f)?.[1];
      if (!where) continue;
      let meta;
      try { meta = JSON.parse(text(f)); } catch { fail('package-json', `${f} cannot be read.`); continue; }
      const id = `npm:${meta.name}@${meta.version}`;
      seen.add(id);
      if (index && !listed.has(id)) fail('not-covered', `${id} is in the app, but not in public/licenses/index.json.`);
      const record = known.get(`${where}@${meta.version}`) || byId.get(id);
      if (!record) { fail('not-in-inventory', `${id} is in the app, but not in licenses/inventory.json. Run npm run licenses:generate.`); continue; }
      for (const l of record.license_files) {
        if (!files.has(`${where}/${l.file}`)) fail('dropped-license', `${id} came with ${l.file}, but the app does not have it.`);
        else if (sha256(text(`${where}/${l.file}`)) !== l.sha256) fail('changed-license', `${where}/${l.file} differs from the file ${id} came with.`);
      }
      // Without its own file, the copy in public/licenses is the only one there is.
      if (!record.license_files.length && !(listed.has(id) && hasText(listed.get(id)))) fail('package-license', `${id} has no licence file of its own and no text in public/licenses.`);
      if (record.kind === 'font') {
        const all = [...record.license_files.map((l) => text(`${where}/${l.file}`)), ...(listed.get(id)?.texts || []).map((t) => text(`public/licenses/texts/${t.file}`))];
        if (!all.some((t) => /SIL OPEN FONT LICENSE/i.test(t))) fail('font-license', `The Open Font License text for ${id} is missing.`);
      }
    }
    for (const c of inventory.components) {
      if (!c.distributed || !c.path || seen.has(c.id)) continue;
      if (c.kind === 'font') fail('font-license', `${c.id} is not in the app, so its licence is not either.`);
      else fail('not-packaged', `${c.id} is listed, but is not in the app. The app was packed without it, or it no longer needs listing.`);
    }

    for (const f of files) {
      const dependency = f.includes('node_modules/');
      if (DATABASE.test(f)) fail('database', `The app holds a database: ${f}`);
      else if (SECRET.test(f)) fail('secret', `The app holds a file that may be secret: ${f}`);
      else if (!dependency && TEST.test(f)) fail('test-file', `The app holds a test file: ${f}`);
      else if (!dependency && USER_DATA.test(f)) fail('user-data', `The app holds a file that looks like someone's data: ${f}`);
      else if (dependency && TEST.test(f)) warnings.push({ rule: 'dependency-test', message: `A package brings its own test file: ${f}` });
      if (app.size(f) < 1_000_000 && PRIVATE_KEY.test(app.read(f).toString('latin1'))) fail('secret', `The app holds a private key: ${f}`);
    }
    // Files that sit beside the archive.
    const outer = openFolder(appDir).list().filter((f) => !f.startsWith('resources/app/') && !f.startsWith('resources/app.asar'));
    for (const f of outer) if (DATABASE.test(f)) fail('database', `The app folder holds a database: ${f}`); else if (SECRET.test(f)) fail('secret', `The app folder holds a file that may be secret: ${f}`);
    return { failures, warnings, packages: seen.size };
  } finally { app.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--report');
  const reportFile = at < 0 ? null : args.splice(at, 2)[1];
  const dir = path.resolve(args[0] || path.join(repo, 'dist/win-unpacked'));
  const result = verifyPackage(dir, { inventory: JSON.parse(fs.readFileSync(path.join(repo, 'licenses/inventory.json'), 'utf8')) });
  if (reportFile) fs.writeFileSync(reportFile, `${JSON.stringify({ passed: !result.failures.length, ...result }, null, 2)}\n`);
  for (const w of result.warnings) console.log(`Note: ${w.message}`);
  for (const f of result.failures) console.error(`Failed: ${f.message}`);
  console.log(`${result.packages} packages looked at. ${result.failures.length} failed, ${result.warnings.length} notes.`);
  process.exitCode = result.failures.length ? 1 : 0;
}
