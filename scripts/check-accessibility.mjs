// Goes through every page in a real browser and reports controls without a name, text with too little contrast, things
// that don't fit, focus you can't see and dialogs that let focus out.
//   node scripts/check-accessibility.mjs            (needs Playwright with Chromium, which isn't a dependency of RunFex)
//   node scripts/check-accessibility.mjs --real     (the empty app with a stand-in AI, instead of the demo data)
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
const port = Number(process.env.PORT) || 4399;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-a11y-'));
const root = path.resolve(import.meta.dirname, '..');
const server = spawn(process.execPath, ['--no-warnings', 'scripts/dev-fake-claude.js'], { cwd: root, env: { ...process.env, ACC_DATA_DIR: dir, PORT: String(port) } });
const code = await new Promise((resolve, reject) => {
  let out = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (b) => {
    out += b;
    const m = out.match(/setup code (\S+)/);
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
    if (shown(el) && !nameOf(el)) out.push(`no name: ${label(el)}`);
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
    if (ratio < need - 0.005) out.push(`contrast ${ratio.toFixed(2)}, needs ${need}: ${label(el)} "${walk.currentNode.nodeValue.trim().slice(0, 30)}"`);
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
    for (; clip; clip = clip.parentElement) if (/hidden|clip/.test(getComputedStyle(clip).overflowX) || /hidden|clip/.test(getComputedStyle(clip).overflowY)) break;
    if (!clip || clip === document.body || clip === document.documentElement || el.closest('.sr-only, .wb-tabs')) continue;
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
    return `${s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? '' : s.outline} ${s.boxShadow} ${s.borderColor} ${s.backgroundColor}`;
  };
  const chain = [el, el.parentElement, el.parentElement?.parentElement, el.closest('label, form, .command')].filter(Boolean);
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
  await page.goto(base);
  await page.waitForSelector('input');
  for (const s of await page.evaluate(inspect)) report('creating an account', s);
  const made = await context.request.post(`${base}/api/auth/setup`, { headers: { 'x-acc-request': '1' }, data: { username: 'sample', password: 'correct horse 42 battery', setupCode: code } });
  if (!made.ok()) throw new Error(await made.text());
  const pages = ['dashboard', 'map', 'assistant', 'tasks', 'projects', 'automations', 'usage', 'stats', 'notifications', 'tools', 'tool', 'security', 'privacy', 'settings', 'diagnostics'];
  const sizes = [['1280x800', 1280, 800], ['900x600', 900, 600], ['200% zoom', 640, 400]];
  for (const theme of ['dark', 'light']) {
    await page.evaluate(([t, demo]) => {
      localStorage.setItem('acc-theme', t);
      localStorage.setItem('acc-demo', demo ? '1' : '0');
    }, [theme, !real]);
    for (const [size, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/#dashboard`);
      await page.reload();
      await page.waitForSelector('#content .page');
      await page.waitForTimeout(300);
      const tool = await page.evaluate(() => document.querySelector('a.nav-tool')?.getAttribute('href')?.slice(1));
      for (const name of pages) {
        const hash = name === 'tool' ? tool : name;
        if (!hash) continue;
        await page.evaluate((h) => { location.hash = h; }, hash);
        await page.waitForTimeout(450);
        const where = `${name}, ${theme}, ${size}`;
        for (const s of await page.evaluate(inspect)) report(where, s);
        if (size !== '1280x800' || theme !== 'dark') continue;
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
        ? [['dashboard', '[data-action="team-folder"], .wb-side [data-action="add-tool"]'], ['tasks', '[data-action="new-task"]'], ['tasks', '[data-action="new-team-task"], [data-action="team-task"]'], ['automations', '[data-action="new-automation"]']]
        : [['tasks', '#task-list [data-action="open-task"]'], ['dashboard', '.wb-side [data-action="add-tool"], .aside-next']];
      for (const [hash, opener] of [...dialogs, ['dashboard', '[data-action="open-palette"]'], ['dashboard', '?']]) {
        await page.evaluate((h) => { location.hash = h; }, hash);
        await page.waitForTimeout(350);
        const where = `${opener} on ${hash}, ${theme}, ${size}`;
        if (opener === '?') {
          await page.locator('#content a[href], #content button').first().focus();
          await page.keyboard.press('?');
        } else {
          const el = page.locator(opener).locator('visible=true').first();
          if (!(await el.count())) continue;
          await el.focus();
          await page.keyboard.press('Enter');
        }
        await page.waitForTimeout(400);
        const box = '#modal-root .panel, .pal, dialog[open]';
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
        else if (await page.evaluate(() => document.activeElement === document.body)) report(where, 'focus isn’t given back');
      }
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
