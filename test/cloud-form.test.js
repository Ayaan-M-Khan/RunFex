// The Cloud sync card on Settings (public/features/cloud-sync.js), drawn without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync } from '../public/features/cloud-sync.js';

const card = (S, c) => {
  Object.assign(S, { cloudSync: { connection: { name: 'Runner' }, enabled: false, min_passphrase: 12, device: 'My <PC>', ...c } });
  return createCloudSync({ S }).cloudSyncCard({ demo: false });
};

test('Set up cloud sync opens a form that asks for the passphrase and your password', () => {
  const html = card({ cloudSetupOpen: true }, {});
  assert.match(html, /<form class="cloud-form" data-form="cloud-on">/);
  for (const name of ['passphrase', 'confirm', 'device', 'password']) assert.match(html, new RegExp(`name="${name}"`), name);
  assert.match(html, /id="cs-account"[^>]*type="password"[^>]*autocomplete="current-password"/);
  assert.match(html, /data-target="cs-account"[^>]*aria-label="Show password"/);
  assert.match(html, /value="My &lt;PC&gt;"/);
});

test('with a copy from another computer there, the form says whose passphrase it is', () => {
  assert.match(card({ cloudSetupOpen: true, cloudBackups: [{ id: 'a', device: 'Laptop', created_at: '2026-12-01T00:00:00Z', size: 10 }] }, {}), /passphrase you chose on <b>Laptop<\/b>/);
});
