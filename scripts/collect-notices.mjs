// Keep the original notices readable outside app.asar, including on offline installs.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const read = (dir, name) => readFileSync(join(dir, name), 'utf8');

export function collectNotices(root) {
  const { packages } = JSON.parse(read(root, 'package-lock.json'));
  const notices = ['RunFex third-party notices', 'Runtime npm packages and Electron. See also the Chromium notices supplied with Electron.'];
  for (const key of Object.keys(packages).sort()) {
    const entry = packages[key];
    if (!key || entry.extraneous || entry.link || (entry.dev && key !== 'node_modules/electron')) continue;
    const dir = join(root, key);
    const { name, version } = JSON.parse(read(dir, 'package.json'));
    if (version !== entry.version || !entry.license) throw new Error('Check lockfile and license for ' + key);
    const files = readdirSync(dir, { withFileTypes: true })
      .filter(f => f.isFile() && /^(licen[cs]e|copying|notice|copyright|ofl)(?:$|[._-])/i.test(f.name))
      .map(f => f.name).sort();
    const heading = name + '@' + version + ' (' + entry.license + ')';
    notices.push(heading);
    let hasLicense = false;
    for (const file of files) {
      const body = read(dir, file);
      if (!body.trim()) continue;
      notices.push(file + '\n' + body);
      if (/^(licen[cs]e|copying|ofl)/i.test(file)) hasLicense = true;
    }
    // The 1.3.0 npm tarball omits the upstream shared libraries/LICENSE.
    if (!hasLicense && name === 'standardwebhooks' && version === '1.3.0' && entry.license === 'MIT') {
      const original = read(root, 'vendor/notices/standardwebhooks-1.3.0-LICENSE');
      if (original.trim()) {
        notices.push('libraries/LICENSE\n' + original);
        hasLicense = true;
      }
    }
    if (!hasLicense) throw new Error('Missing license text for ' + heading + '. Review the upstream distribution before packaging.');
  }
  return notices.join('\n\n') + '\n';
}

export default function beforePack() {
  const body = collectNotices(project);
  mkdirSync(join(project, 'tmp-dev'), { recursive: true });
  writeFileSync(join(project, 'tmp-dev', 'THIRD-PARTY-NOTICES.txt'), body);
}
