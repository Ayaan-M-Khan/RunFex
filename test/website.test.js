import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSite, siteLink, toHtml } from '../scripts/build-site.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-site-')), 'site');
buildSite(out, 'runfex.example.com');
const page = (f) => fs.readFileSync(path.join(out, f), 'utf8');
const pages = fs.readdirSync(out).filter((f) => f.endsWith('.html'));
test.after(() => fs.rmSync(path.dirname(out), { recursive: true, force: true }));

test('the website has the pages Google asks for, and each links to the privacy policy and terms', () => {
  assert.deepEqual(pages.sort(), ['delete-account.html', 'index.html', 'license.html', 'privacy.html', 'support.html', 'terms.html']);
  for (const f of pages) for (const to of ['privacy.html', 'terms.html', 'delete-account.html']) assert.ok(page(f).includes(`href="${to}"`), `${f} → ${to}`);
  assert.match(page('privacy.html'), /Signing in with Google/);
  assert.equal(page('CNAME'), 'runfex.example.com\n');
});

test('every link on it goes somewhere: a page, a heading, or a file in the repository', () => {
  for (const f of pages) {
    for (const [, href] of page(f).matchAll(/(?:href|src)="([^"]+)"/g)) {
      const repo = /^https:\/\/github\.com\/Ayaan-M-Khan\/RunFex\/blob\/main\/([^#]+)/.exec(href);
      if (repo) assert.ok(fs.existsSync(path.join(root, repo[1])), `${f}: ${href}`);
      if (/^https:/.test(href)) continue;
      const [file, hash] = href.split('#');
      const target = file === './' ? 'index.html' : file || f;
      assert.ok(fs.existsSync(path.join(out, target)), `${f}: ${href}`);
      if (hash) assert.ok(page(target).includes(`id="${hash}"`), `${f}: ${href}`);
    }
  }
});

test('it has no scripts, loads nothing from elsewhere, and says nothing Google hasn’t', () => {
  for (const f of pages) {
    assert.doesNotMatch(page(f), /<script|<iframe|<form|src="https?:/i, f);
    assert.doesNotMatch(page(f), /(?:verified|approved|certified) by Google/i, f);
  }
  assert.doesNotMatch(page('style.css'), /https?:|@import/);
  assert.match(page('license.html'), /Permission is hereby granted, free of charge/);
});

test('the documents’ Markdown becomes safe HTML', () => {
  assert.equal(toHtml('# A & b\n\nOne\ntwo **three**.\n\n- a\n  b\n- `c*d*`'), '<h1 id="a--b">A &amp; b</h1>\n<p>One two <strong>three</strong>.</p>\n<ul><li>a b</li><li><code>c*d*</code></li></ul>');
  assert.equal(toHtml('<script>x</script>'), '<p>&lt;script&gt;x&lt;/script&gt;</p>');
  assert.equal(siteLink('PRIVACY.md'), 'privacy.html');
  for (const bad of ['javascript:alert(1)', 'http://example.com', '../secret']) assert.throws(() => siteLink(bad), /can’t link/);
});

test('publishing it takes a person: the workflow never starts by itself', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/website.yml'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(yml, /\non:\n {2}workflow_dispatch:\npermissions:/);
});
