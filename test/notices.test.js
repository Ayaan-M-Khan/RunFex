import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectNotices } from '../scripts/collect-notices.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));

test('the installed dependencies supply license text for every runtime package and Electron', () => {
  const { dependencies } = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
  const notices = collectNotices(project);
  for (const name of [...Object.keys(dependencies), 'electron']) {
    assert.ok(notices.includes('\n' + name + '@'), name);
  }
  assert.match(notices, /@anthropic-ai\/sdk@.*\(Apache-2\.0\)/);
  if (notices.includes('standardwebhooks@1.3.0 (MIT)')) assert.ok(notices.includes('Copyright (c) 2023 Svix'));
  assert.match(notices, /Apache License/i);
  assert.match(notices, /SIL OPEN FONT LICENSE/i);
});

test('preserves separate notices and nested licenses, skips dev tools and rejects incomplete installs', t => {
  const root = mkdtempSync(join(tmpdir(), 'runfex-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const key = 'node_modules/a/node_modules/b';
  const dir = join(root, key);
  mkdirSync(dir, { recursive: true });
  const packages = { '': {}, 'node_modules/build-tool': { dev: true }, [key]: { version: '2.0.0', license: 'MIT' } };
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'b', version: '2.0.0' }));
  writeFileSync(join(dir, 'NOTICE.txt'), 'Separate notice');
  assert.throws(() => collectNotices(root), /Missing license text for b@2.0.0/);
  writeFileSync(join(dir, 'licence.md'), 'Example license');
  const notices = collectNotices(root);
  assert.ok(notices.includes('Separate notice'));
  assert.ok(notices.includes('Example license'));
  assert.ok(!notices.includes('build-tool'));
});
