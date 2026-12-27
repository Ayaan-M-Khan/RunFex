import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pageSource } from './fixtures/page-source.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const css = read('public/design/foundation.css');
const app = pageSource();

/** The colors a block of foundation.css sets, by name. */
function colors(block) {
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}|rgba\([^)]+\))/gi)].map(([, k, v]) => [k, v]));
}
const themes = {
  dark: colors(css.slice(0, css.indexOf('@media (prefers-color-scheme: light)'))),
  light: colors(css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf('/* ── Fonts'))),
  'light from the system': colors(css.slice(css.indexOf('@media (prefers-color-scheme: light)'), css.indexOf(':root[data-theme="light"]'))),
};
const rgba = (c) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1) : c.match(/[\d.]+/g).map(Number));
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
function ratio(fg, bg) {
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

for (const [name, t] of Object.entries(themes)) {
  test(`text meets 4.5:1 on every surface it’s written on (${name})`, () => {
    for (const bg of ['bg', 'canvas', 'surface', 'surface-2']) for (const fg of ['text', 'text-2', 'text-3', 'accent-ink', 'ok', 'warn', 'err', 'info']) {
      const r = ratio(rgba(t[fg]), rgba(t[bg]));
      assert.ok(r >= 4.5, `--${fg} on --${bg} is ${r.toFixed(2)}:1`);
    }
    for (const fg of ['ok', 'warn', 'err', 'info']) {
      const r = ratio(rgba(t[fg]), over(rgba(t[`${fg}-dim`]), rgba(t.surface)));
      assert.ok(r >= 4.5, `--${fg} on its own tint is ${r.toFixed(2)}:1`);
    }
    const primary = ratio(rgba(t['primary-fg']), rgba(t['primary-bg']));
    assert.ok(primary >= 4.5, `a primary button is ${primary.toFixed(2)}:1`);
    for (const bg of ['bg', 'canvas', 'surface']) assert.ok(ratio(rgba(t.accent), rgba(t[bg])) >= 3, `the focus ring on --${bg}`);
  });
}

test('a status dot differs in shape, not only in color', () => {
  for (const s of ['warn', 'err', 'idle']) assert.match(css, new RegExp(`\\.nav-dot\\.d-${s} \\{[^}]*border-radius`));
  assert.match(app, /class="nav-dot d-\$\{st\.dot\}[^>]*role="img" aria-label=/);
});

test('scrolling respects reduced motion everywhere', () => {
  assert.doesNotMatch(app, /behavior: 'smooth'/);
  assert.match(app, /const glide = \(\) => \(matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
});

test('a switch whose text has a button in it is still the switch’s label', () => {
  for (const [, attrs, body] of app.matchAll(/<label class="switch([^>]*)>(.*?)<\/label>/g)) if (body.includes('<button')) assert.match(attrs, / for="/, body.slice(0, 80));
});

test('choosing a backup file works from the keyboard', () => {
  const box = app.match(/<input type="file"[^>]*backup-file[^>]*>/)[0];
  assert.doesNotMatch(box, / hidden/);
});

test('a question on top of a form has the keyboard to itself, so Escape keeps what you typed under it', () => {
  const keys = app.slice(app.indexOf("document.addEventListener('keydown', (e) => {\n      // A question"));
  assert.ok(keys.length > 1 && keys.indexOf("$('dialog[open]')") < keys.indexOf('closeModal()'));
  assert.match(read('public/features/disclosure.js'), /if \(e\.key === 'Tab'\) keepTabIn\(box, e\)/);
});

test('a list keeps its arrow while it’s pointed at or has focus', () => {
  // "background" in a rule that outranks select.input takes away the arrow drawn as its background.
  for (const [, rule] of css.matchAll(/^\s*\.input:(?:hover|focus) \{([^}]*)\}/gm)) assert.doesNotMatch(rule, /background:/);
  assert.doesNotMatch(read('public/styles.css'), /\.input:(?:hover|focus) \{[^}]*background:/);
});
