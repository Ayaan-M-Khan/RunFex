// Goes through every page in a real browser and reports controls without a name, text with too little contrast, things
// that don't fit, focus you can't see and dialogs that let focus out.
//   node scripts/check-accessibility.mjs            (needs Playwright with Chromium, which isn't a dependency of RunFex)
//   node scripts/check-accessibility.mjs --real     (the empty app with a stand-in AI, instead of the demo data)
//   ... --page tasks,settings --theme dark --size 900x600     (only those; sizes are 1280x800, 900x600 and 640x400)
// It runs its own server on made-up data in a temporary folder. Exit code 1 when it finds something.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('This check needs Playwright: npm install --no-save playwright, then npx playwright install chromium.');
  process.exit(2);
}
const real = process.argv.includes('--real');
const only = (name, all) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return all;
  const picked = String(process.argv[at + 1] ?? '').split(',').filter((x) => all.includes(x));
  if (picked.length) return picked;
  console.error(`--${name} takes ${all.join(', ')}, with commas between.`);
  process.exit(2);
};
const PAGES = only('page', ['dashboard', 'map', 'assistant', 'tasks', 'projects', 'automations', 'usage', 'stats', 'notifications', 'tools', 'tool', 'security', 'privacy', 'settings', 'diagnostics']);
const THEMES = only('theme', ['dark', 'light']);
// 640x400 is what a 1280x800 window has room for at 200% zoom.
const SIZES = only('size', ['1280x800', '900x600', '640x400']);
const port = Number(process.env.PORT) || 4399;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-a11y-'));
const root = path.resolve(import.meta.dirname, '..');
const server = spawn(process.execPath, ['--no-warnings', 'scripts/dev-fake-claude.js'], { cwd: root, env: { ...process.env, ACC_DATA_DIR: path.join(dir, 'data'), PORT: String(port), ACC_GOOGLE_CLIENT_ID: 'made-up-for-this-check.apps.googleusercontent.com' } });
const code = await new Promise((resolve, reject) => {
  let out = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (b) => {
    out += b;
    const m = out.match(/\?setup=(\S+)/);
    if (m) resolve(m[1]);
  });
  server.on('exit', () => reject(new Error(out)));
});
const base = `http://127.0.0.1:${port}`;
const found = new Map();
const report = (where, what) => found.set(what, [...(found.get(what) ?? []), where]);

/** Runs in the page: everything that can be told from how it's drawn. */
function inspect() {
  const out = [];
  const label = (el) => `${el.localName}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
  const shown = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const root = document.querySelector('dialog[open]') ?? document.querySelector('#modal-root .panel') ?? document.querySelector('.pal') ?? document.body;
  const textOf = (n) => (n.nodeType === 3 ? n.nodeValue : n.nodeType !== 1 || n.getAttribute('aria-hidden') === 'true' || n.hidden ? '' : n.getAttribute('aria-label') ?? [...n.childNodes].map(textOf).join(' '));
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' ');
    const labels = [...(el.labels ?? [])].map(textOf).join(' ');
    return (by || el.getAttribute('aria-label') || labels || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? '' : textOf(el)) || el.title || '').trim();
  };
  for (const el of root.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex="0"], [role="button"], [role="tab"]')) {
    if (shown(el) && !nameOf(el)) out.push(`no name: ${label(el)} in ${label(el.parentElement)}${el.dataset.actionChange || el.dataset.action ? ` (${el.dataset.actionChange ?? el.dataset.action})` : ''}`);
    if (shown(el) && el.closest('[aria-hidden="true"]') && el.tabIndex >= 0) out.push(`hidden from screen readers but focusable: ${label(el)}`);
  }
  for (const el of root.querySelectorAll('[role="dialog"], nav, aside, [role="tablist"], [role="group"], [role="img"]')) if (shown(el) && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) out.push(`no name: ${label(el)}`);
  const ids = new Map();
  for (const el of document.querySelectorAll('[id]')) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) out.push(`the same id twice: ${id}`);
  for (const a of ['aria-controls', 'aria-labelledby', 'aria-describedby']) for (const el of root.querySelectorAll(`[${a}]`)) for (const id of el.getAttribute(a).split(/\s+/)) if (id && !document.getElementById(id) && el.getAttribute('aria-expanded') !== 'false') out.push(`${a} points nowhere: ${label(el)} ${id}`);

  // Contrast, over the colors behind the text.
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const rgba = (c) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = c;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none' && /url|gradient/.test(s.backgroundImage)) return null;
      const c = rgba(s.backgroundColor);
      if (c[3]) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1]);
  };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.nodeValue.trim() || !el || !shown(el) || el.closest('[aria-hidden="true"], :disabled, .disabled, [aria-disabled="true"], svg, option, .logo')) continue;
    const s = getComputedStyle(el);
    const bg = behind(el);
    if (!bg) continue;
    let alpha = 1;
    for (let e = el; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
    const c = rgba(s.color);
    const fg = over([c[0], c[1], c[2], c[3] * alpha], bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need - 0.005) out.push(`contrast ${ratio.toFixed(2)}, needs ${need}: ${label(el)}`);
  }

  // What doesn't fit.
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`the window scrolls sideways (${document.documentElement.scrollWidth} in ${innerWidth})`);
  for (const box of document.querySelectorAll('#content, #modal-root .panel, #modal-root .panel-body, dialog[open], .pal, .wb-side, .dock-body')) if (shown(box) && box.scrollWidth > box.clientWidth + 1) {
    const edge = box.getBoundingClientRect().left + box.clientWidth;
    const wide = [...box.querySelectorAll('*')].filter((e) => shown(e) && e.getBoundingClientRect().right > edge + 1).at(-1);
    out.push(`${label(box)} scrolls sideways (${box.scrollWidth} in ${box.clientWidth})${wide ? `, from ${label(wide)}` : ''}`);
  }
  for (const el of root.querySelectorAll('button, .btn, input, select')) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    let clip = el.parentElement;
    for (; clip; clip = clip.parentElement) if (/auto|scroll/.test(getComputedStyle(clip).overflowX) || /hidden|clip/.test(getComputedStyle(clip).overflowX) || /hidden|clip/.test(getComputedStyle(clip).overflowY)) break;
    if (!clip || /auto|scroll/.test(getComputedStyle(clip).overflowX) || clip === document.body || clip === document.documentElement || el.closest('.sr-only, .wb-tabs')) continue;
    const c = clip.getBoundingClientRect();
    if (r.left > c.right - 2 || r.right > c.right + 2 || r.left < c.left - 2) out.push(`cut off at the side: ${label(el)} in ${label(clip)}`);
  }
  return out;
}

/** Runs in the page: whether the control with focus looks any different from one without. */
function focusShows() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const look = (e) => {
    const s = getComputedStyle(e);
    return `${s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? '' : s.outline} ${e.closest('svg') ? s.opacity : ''} ${s.boxShadow} ${s.borderColor} ${s.backgroundColor}`;
  };
  const chain = [el, ...[...el.children].slice(0, 6), el.parentElement, el.parentElement?.parentElement, el.closest('label, form, .command')].filter(Boolean);
  const on = chain.map(look);
  el.blur();
  const off = chain.map(look);
  el.focus({ focusVisible: true });
  const r = el.getBoundingClientRect();
  return { name: `${el.localName}${el.id ? `#${el.id}` : ''}.${String(el.className?.baseVal ?? el.className).trim().replace(/\s+/g, '.')}`, shows: on.some((x, i) => x !== off[i]), seen: r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth };
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => report(page.url(), `error in the page: ${e.message}`));
  // The first run: the welcome screen, a local account, and waiting for Google. Google's page itself isn't opened.
  await page.addInitScript(() => { window.open = () => null; });
  for (const theme of THEMES) for (const size of SIZES) {
    const [width, height] = size.split('x').map(Number);
    await page.setViewportSize({ width, height });
    await page.goto(`${base}/?setup=${code}`);
    await page.evaluate((t) => localStorage.setItem('acc-theme', t), theme);
    await page.goto(`${base}/?setup=${code}`);
    for (const [name, opener, shown] of [['welcome', null, '[data-action="google-signin"]'], ['creating an account', '[data-action="auth-local"]', '#f-user'], ['welcome again', '[data-action="auth-back"]', '[data-action="google-signin"]'], ['waiting for Google', '[data-action="google-signin"]', '[data-action="google-reopen"]']]) {
      const where = `${name}, ${theme}, ${size}`;
      if (opener) {
        await page.locator(opener).focus();
        await page.keyboard.press('Enter');
      }
      await page.waitForSelector(shown);
      await page.waitForTimeout(300);
      for (const s of await page.evaluate(inspect)) report(where, s);
      const f = await page.evaluate(focusShows);
      if (!f) report(where, 'nothing has focus');
      else if (!f.shows) report(where, `focus doesn’t show: ${f.name}`);
    }
    await page.locator('[data-action="google-cancel"]').first().click();
  }
  const made = await context.request.post(`${base}/api/auth/setup`, { headers: { 'x-acc-request': '1' }, data: { username: 'sample', password: 'correct horse 42 battery', setupCode: code } });
  if (!made.ok()) throw new Error(await made.text());
  if (real) {
    // A stand-in key, so the chat and the task forms can be opened, and a project to set up.
    const project = path.join(dir, 'sample-project');
    fs.mkdirSync(project);
    const put = async (url, data) => {
      const r = await context.request.fetch(`${base}${url}`, { method: 'PUT', headers: { 'x-acc-request': '1' }, data });
      if (!r.ok()) throw new Error(`${url}: ${await r.text()}`);
    };
    await put('/api/settings', { summary_key: 'sk-ant-sample-not-a-real-key-0000' });
    await put('/api/projects/profile', { folder: project, profile: { way: 'review' } });
  }
  for (const theme of THEMES) {
    await page.evaluate(([t, demo]) => {
      localStorage.setItem('acc-theme', t);
      localStorage.setItem('acc-demo', demo ? '1' : '0');
    }, [theme, !real]);
    for (const size of SIZES) {
      const [width, height] = size.split('x').map(Number);
      const began = Date.now();
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/#dashboard`);
      await page.reload();
      await page.waitForSelector('#content .page');
      await page.waitForTimeout(300);
      // Two tools' pages: one that works, and one with a problem to show.
      const tools = await page.evaluate(() => ['a.nav-tool', 'a.nav-tool:has(.d-err)'].map((x) => document.querySelector(x)?.getAttribute('href').slice(1)).filter(Boolean));
      for (const [name, hash] of PAGES.flatMap((p) => (p === 'tool' ? tools.map((t) => ['tool', t]) : [[p, p]]))) {
        await page.evaluate((h) => { location.hash = h; }, hash);
        await page.waitForTimeout(450);
        const where = `${name}, ${theme}, ${size}`;
        for (const s of await page.evaluate(inspect)) report(where, s);
        if (size !== SIZES[0] || theme !== THEMES[0]) continue;
        // Every control by Tab alone, until it comes round.
        await page.evaluate(() => { document.activeElement?.blur?.(); document.querySelector('#content').focus(); });
        const seen = new Set();
        for (let i = 0; i < 120; i++) {
          await page.keyboard.press('Tab');
          const f = await page.evaluate(focusShows);
          if (!f) break;
          if (seen.has(f.name)) continue;
          seen.add(f.name);
          if (!f.shows) report(where, `focus doesn’t show: ${f.name}`);
          if (!f.seen) report(where, `focus goes out of sight: ${f.name}`);
        }
      }
      // Dialogs: focus goes in, stays in, Escape closes them, and it goes back.
      const dialogs = real
        ? [['tools', '#content [data-action="add-tool"]'], ['tasks', '[data-action="new-claude-task"]'], ['tasks', '[data-action="new-team-task"]'], ['automations', '[data-action="new-automation"]'],
          ['tasks', '[data-action="new-claude-task"] and send'], ['projects', '[data-action="project-settings"]'], ['projects', '[data-action="standing-edit"]'], ['projects', '[data-action="project-ais"]'], ['settings', '[data-action="limit-new"]'],
          ['privacy', '[data-action="about-providers"]'], ['privacy', '[data-action="about-licenses"]'], ['privacy', '[data-action="about-doc"]'], ['settings', '[data-action="backup-download"]']]
        : [['tasks', '#task-list [data-action="open-task"]'], ['tasks', '.task-row:has(.err-text)']];
      for (const [hash, opener] of [...dialogs, ['dashboard', '[data-action="open-palette"]'], ['dashboard', '?']]) {
        await page.evaluate((h) => { location.hash = h; }, hash);
        await page.waitForTimeout(350);
        const where = `${opener} on ${hash}, ${theme}, ${size}`;
        if (opener === '?') {
          await page.locator('#content a[href], #content button').first().focus();
          await page.keyboard.press('?');
        } else {
          const el = page.locator(opener.replace(' and send', '')).locator('visible=true').first();
          if (!(await el.count())) { report(where, 'no button for this dialog'); continue; }
          await el.focus();
          await page.keyboard.press('Enter');
        }
        await page.waitForTimeout(400);
        // The question asked before anything is sent, on top of a form.
        if (opener.endsWith(' and send')) {
          await page.fill('.panel input[name="name"]', 'Sample');
          await page.fill('.panel textarea', 'Sample');
          await page.locator('.panel button[type="submit"]').first().click();
          await page.waitForTimeout(400);
        }
        const box = opener.endsWith(' and send') ? 'dialog[open]' : '#modal-root .panel, .pal, dialog[open]';
        if (!(await page.locator(box).count())) { report(where, 'nothing opened'); continue; }
        const inside = () => page.evaluate((b) => Boolean(document.activeElement?.closest(b)), box);
        if (!(await inside())) report(where, 'focus doesn’t go into the dialog');
        for (const s of await page.evaluate(inspect)) report(where, s);
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press(i % 9 === 8 ? 'Shift+Tab' : 'Tab');
          if (!(await inside())) { report(where, 'focus leaves the dialog'); break; }
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
        if (await page.locator(box).count()) report(where, 'Escape doesn’t close it');
        else if (opener.endsWith(' and send')) {
          if (await page.locator('.panel textarea').inputValue().catch(() => '') !== 'Sample') report(where, 'Escape also closes the form underneath');
        }
        else if (await page.evaluate(() => document.activeElement === document.body)) report(where, 'focus isn’t given back');
      }
      console.error(`${theme}, ${size}: checked in ${Math.round((Date.now() - began) / 1000)} s`);
    }
  }
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => server.once('exit', r));
  fs.rmSync(dir, { recursive: true, force: true });
}
for (const [what, where] of found) console.log(`${what}\n    ${where.length > 3 ? `${where.slice(0, 3).join('; ')} and ${where.length - 3} more` : where.join('; ')}`);
console.log(found.size ? `\n${found.size} to look at.` : 'Nothing found.');
process.exitCode = found.size ? 1 : 0;
