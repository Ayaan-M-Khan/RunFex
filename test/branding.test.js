// RunFex is the only name people see. The old names stay only where an existing install still depends on them:
// the executable, app ID, install registry key, %APPDATA%\Meridian profile and shortcut file names (see
// docs/runfex-compatibility.md). These checks keep both halves from drifting.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('inline and map marks use the canonical RunFex geometry', () => {
  const canonical = read('assets/icon.svg').match(/<path\s+d="([^"]+)"/)[1];
  const inline = read('public/core/icons.js').match(/brand: svg\('([^']+)'/)[1];
  assert.ok(inline.includes(`d="${canonical}"`));
  assert.ok(inline.includes('transform="scale(.03125)"'));
  assert.match(read('public/map.js'), /map-hub-icon[^\n]*h\.ICON\.brand/);
  assert.match(read('public/map.js'), /map-card-head[^\n]*h\.ICON\.brand/);
});

test('manifest theme and icon dimensions match the entry page and PNG assets', () => {
  const html = read('public/index.html');
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.theme_color, html.match(/name="theme-color" content="([^"]+)"/)[1]);
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/png');
    const png = fs.readFileSync(path.join(root, 'public', icon.src.replace(/^\//, '')));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});

test('README retains the historical upgrade instructions and gives the profile path, old and new', () => {
  const readme = read('README.md');
  assert.match(readme, /### Upgrading from Meridian/);
  assert.match(readme, /Meridian v1\.33\.0/);
  assert.doesNotMatch(readme, /releases\/(tag|download)\//, 'sends people to the newest release, never to an old one');
  assert.ok(readme.includes('**Do not uninstall first.**'));
  assert.ok(readme.includes('%APPDATA%\\RunFex\\data'));
  assert.ok(readme.includes('%APPDATA%\\Meridian`'), 'says where earlier versions kept it');
});

test('the product, installer, shortcuts, window and web app are named RunFex', () => {
  assert.deepEqual(pkg.build.publish, { provider: 'github', owner: 'Ayaan-M-Khan', repo: 'RunFex' });
  assert.equal(pkg.productName, 'RunFex');
  assert.equal(pkg.build.productName, 'RunFex');
  assert.equal(pkg.build.nsis.shortcutName, 'RunFex');
  assert.match(pkg.build.nsis.artifactName, /^RunFex-Setup-\$\{version\}\.exe$/);
  assert.match(read('public/index.html'), /<title>RunFex<\/title>/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.name, 'RunFex');
  assert.equal(manifest.short_name, 'RunFex');
  assert.match(read('assets/icon.svg'), /<title>RunFex<\/title>/);
  assert.match(read('electron/main.js'), /title: 'RunFex'/);
});

test('the identity existing installs update through stays unchanged', () => {
  assert.equal(pkg.build.appId, 'com.aicommandcenter.desktop', 'app ID: taskbar pins and the install key depend on it');
  assert.equal(pkg.build.win.executableName, 'Meridian', 'Meridian.exe: the updater and old pins open it');
  const main = read('electron/main.js');
  assert.match(main, /142f0647-14b0-5c03-a7de-b9cdb5cd6a52/, 'install and uninstall registry key');
  assert.match(main, /path\.join\(appData, 'Meridian'\)/, 'the %APPDATA%\\Meridian profile is still found, to be moved');
  assert.match(main, /moveProfile\(legacy, current\)/, 'and moved whole to %APPDATA%\\RunFex');
});

/** Strings in shipped code: quoted and template literals, after comments are taken out. */
function literals(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  return [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0]);
}
function shipped(dir) {
  return fs.readdirSync(path.join(root, dir), { recursive: true }).filter((f) => /\.(js|html)$/.test(f)).map((f) => path.join(dir, f));
}

test('no shipped text shows an old name or the wrong casing of RunFex, except known compatibility matches', () => {
  // Each allowed literal matches old data, logs, releases or Windows paths. Anything else is a branding regression.
  const allowed = [
    /^'Meridian'$/, // provider label on records made before the rename (public/app.js)
    /\(\?:Meridian\|RunFex\)/, // matching messages or prompts written by either name
    /^'Ayaan-M-Khan\/(Meridian|ai-command-center)'$/, // release links under the repository's old names
    /^'(Meridian|AI Command Center)(\.lnk)?'$/, // Windows shortcut and profile folder names
    /^'Meridian\.exe'$/,
    /^'meridian-(update|backup)'$/, // temp folder and backup format id read by older copies
  ];
  const bad = [];
  for (const file of [...shipped('public'), ...shipped('server'), ...shipped('electron')]) {
    for (const lit of literals(read(file))) {
      if (!/Meridian|AI Command Center|\bRunfex\b|\bRUNFEX\b|\brunFex\b|\bRun Fex\b/.test(lit)) continue;
      if (!allowed.some((re) => re.test(lit))) bad.push(`${file}: ${lit.slice(0, 120)}`);
    }
  }
  assert.deepEqual(bad, []);
});
