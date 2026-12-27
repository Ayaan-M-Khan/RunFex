/**
 * About RunFex (at the end of Privacy & data): its license, the policies, the AI providers it works with, and the
 * open-source licenses of everything it ships with. Everything is read from this app's own server, so it works
 * offline. The documents come from /api/legal (server/legal.js), also before signing in. The components come from
 * /licenses/index.json, written by scripts/licenses/generate.mjs; there is no second list here.
 */
export const REPOSITORY = 'https://github.com/Ayaan-M-Khan/RunFex';
export const COPYRIGHT = 'Copyright (c) 2026 Ayaan-M-Khan';
const KINDS = { npm: 'Package', runtime: 'Runtime', font: 'Font', installer: 'Installer' };

/** Where each provider's own rules are. Checked 2026-12-26. */
const PROVIDERS = [
  { name: 'Anthropic', uses: 'Claude Code, with the sign-in you set up in it. The Claude API and usage reports, with a key you add.',
    links: [['Consumer terms', 'https://www.anthropic.com/legal/consumer-terms'], ['Commercial terms', 'https://www.anthropic.com/legal/commercial-terms'], ['Privacy', 'https://www.anthropic.com/legal/privacy']] },
  { name: 'OpenAI', uses: 'Codex, with the sign-in you set up in it. Usage reports, with a key you add.',
    links: [['Terms and policies', 'https://openai.com/policies/']] },
  { name: 'Google', uses: 'Gemini CLI and Antigravity, with the sign-in you set up in them. Sign in with Google and your Cloud Runner, if you set them up.',
    links: [['Terms', 'https://policies.google.com/terms'], ['Privacy', 'https://policies.google.com/privacy'], ['Antigravity terms', 'https://antigravity.google/terms/']] },
  { name: 'GitHub, a Microsoft company', uses: 'GitHub Copilot CLI, signed in with your GitHub account. GitHub also hosts RunFex’s code and updates.',
    links: [['Terms', 'https://docs.github.com/en/site-policy/github-terms/github-terms-of-service'], ['Additional product terms', 'https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features'], ['Privacy', 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement']] },
  { name: 'Anysphere', uses: 'The Cursor CLI, signed in with your Cursor account. Cursor was renamed Grok Build in November 2026; its new owner, SpaceXSI, has terms of its own.',
    links: [['Terms', 'https://cursor.com/terms-of-service'], ['Privacy', 'https://cursor.com/privacy']] },
  { name: 'Perplexity', uses: 'Only listed for figures you enter yourself. RunFex doesn’t connect to it.', links: [] },
];

/**
 * Makes a repository document fit the app's small Markdown renderer: wrapped lines become one paragraph, a table row
 * becomes a list item, and links that only work in the repository become plain text.
 */
export function simplifyMarkdown(src) {
  const out = [];
  let open = false; // the last line can be continued by the next
  let code = false;
  let head = null; // the column names of the table being read
  for (const raw of String(src ?? '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    if (/^```/.test(raw)) {
      code = !code;
      open = false;
      out.push(raw);
      continue;
    }
    if (code) {
      out.push(raw);
      continue;
    }
    const line = raw.trim().replace(/^>\s?/, '')
      .replace(/<(https?:\/\/[^>\s]+)>/g, '[$1]($1)')
      .replace(/\[([^\]]+)\]\((?!https?:\/\/)[^)]*\)/g, '$1');
    if (/^\|.*\|$/.test(line)) {
      const cells = line.slice(1, -1).split('|').map((c) => c.trim());
      open = false;
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (!head) head = cells;
      else out.push(`- ${cells.map((c, i) => (i === 0 ? `**${c.replace(/\*\*/g, '')}**` : `${head[i] ? `${head[i]}: ` : ''}${c}`)).filter(Boolean).join('. ')}`);
      continue;
    }
    head = null;
    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      out.push('');
      open = false;
    } else if (/^#{1,6}\s/.test(line)) {
      out.push(line.replace(/^#{5,}/, '####'));
      open = false;
    } else if (/^([-*•]|\d+[.)])\s/.test(line) || !open) {
      out.push(line);
      open = true;
    } else out[out.length - 1] += ` ${line}`;
  }
  return out.join('\n');
}

/** Whether a component matches what's typed (every word, anywhere in what its row and details say) and the filters. */
export function licenseMatches(c, { q = '', kind = '', license = '' } = {}) {
  if ((kind && c.kind !== kind) || (license && c.license !== license)) return false;
  const text = [c.name, c.version, c.license, KINDS[c.kind] ?? c.kind, c.note, ...(c.copyright ?? [])].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}

/** The address of a license text, or null for a name that isn't a plain file name. */
export const textUrl = (file) => (typeof file === 'string' && /^[^/\\]+$/.test(file) && !/^\.+$/.test(file) ? `/licenses/texts/${encodeURIComponent(file)}` : null);

export function createAbout(h) {
  const { S, esc, ICON, md } = h;
  let index = null; // public/licenses/index.json, once read
  const texts = new Map(); // file name -> promise of its text
  const link = (url, label) => (/^https?:\/\//i.test(url ?? '') ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : '');
  const linkButton = (url, label) => (/^https?:\/\//i.test(url ?? '') ? `<a class="btn small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ICON.external}${esc(label)}</a>` : '');
  const docButton = (doc, label) => `<button type="button" class="btn small" data-action="about-doc" data-doc="${doc}">${label}</button>`;

  function section(d) {
    return `<section class="card about" id="about" tabindex="-1"><div class="card-head">${ICON.info}<h3>About RunFex</h3><span class="aside">Version ${esc(d.update?.current ?? 'unknown')}</span></div>
      <p>RunFex is open source under the MIT License. ${esc(COPYRIGHT)}.</p>
      <div class="about-links">
        ${docButton('license', 'MIT License')}
        <button type="button" class="btn small" data-action="about-licenses">Open-source licenses</button>
        ${docButton('privacy', 'Privacy policy')}
        ${docButton('terms', 'Terms of use')}
        <button type="button" class="btn small" data-action="about-providers">AI providers</button>
        ${linkButton(REPOSITORY, 'Source code')}
        ${linkButton(`${REPOSITORY}/issues`, 'Report an issue')}
      </div>
      <p class="fine">Issues on GitHub are public, so leave out keys, passwords and private work.</p>
      <p><b>AI-generated content.</b> Chat replies, task results, AI team work, merged answers and the daily summary (unless it’s set to fixed rules) are written by AI models from other companies, and each is labelled with the AI that wrote it. They can be wrong or out of date, so check anything important before relying on it.</p>
      <p><b>Your accounts.</b> Work you run here counts toward your plans and follows each provider’s terms and privacy policy. Some plans limit use through other apps or on a schedule. If yours does, use an API key for automations. Only connect accounts you’re allowed to use, and only give an AI team folders you’re allowed to change.</p>
      <p><b>Not affiliated.</b> RunFex is an independent application. Third-party product names and trademarks belong to their respective owners and are used to identify compatible services. RunFex is not affiliated with, endorsed by, or sponsored by those providers. They include Anthropic, OpenAI, Google, GitHub, Microsoft, Anysphere, SpaceXSI and Perplexity. The coloured initials aren’t their logos.</p>
    </section>`;
  }

  // ── The documents ──
  async function openDoc(doc) {
    const title = { privacy: 'Privacy policy', terms: 'Terms of use', license: 'RunFex license', notices: 'Third-party notices' }[doc];
    if (!title) return;
    h.openPanel(title, '<div class="about-doc" id="about-doc" tabindex="0" role="status">Loading…</div>', { wide: true, center: true });
    const box = document.getElementById('about-doc');
    box.focus();
    let html;
    try {
      const r = await h.api(`/api/legal/${doc}`);
      // The panel's title stands in for the document's own, and the headings under it start one level below.
      html = r.format === 'markdown'
        ? md(simplifyMarkdown(r.text).replace(/^\s*#\s.*\n/, '').replace(/^##/gm, '#')).replace(/<(\/?)h([4-6])>/g, (_, end, n) => `<${end}h${n - 1}>`)
        : `<pre class="about-text">${esc(r.text)}</pre>`;
    } catch (err) {
      html = `<div class="callout warn">${esc(err.message)}</div>`;
    }
    if (!box.isConnected) return;
    box.removeAttribute('role');
    box.innerHTML = html;
  }

  function openProviders() {
    h.openPanel('AI providers', `
      <p class="muted small">RunFex runs these with your own accounts and keys. What you send is covered by your agreement with that provider: whether it’s used for training, how long it’s kept and who can see it depend on your plan and your settings there. These companies haven’t reviewed or approved RunFex. Several of them haven’t said whether a plan’s sign-in may be used through an app like this one, above all for scheduled runs and AI teams. ${link(`${REPOSITORY}/blob/main/docs/provider-compliance.md`, 'What each one’s terms say')}</p>
      <ul class="about-providers">${PROVIDERS.map((p) => `<li><h3>${esc(p.name)}</h3><p>${esc(p.uses)}</p>${p.links.length ? `<p class="about-inline">${p.links.map(([label, url]) => link(url, label).replace('<a ', `<a aria-label="${esc(`${p.name}: ${label}`)}" `)).join('')}</p>` : ''}</li>`).join('')}</ul>
      <p class="fine">These links open in your browser. What RunFex sends and when is under “Where data goes” in Privacy &amp; data.</p>`, { wide: true, center: true });
  }

  // ── Open-source licenses ──
  async function readIndex() {
    if (index) return index;
    const res = await fetch('/licenses/index.json');
    const json = res.ok ? await res.json().catch(() => null) : null;
    if (!Array.isArray(json?.components) || !json.components.length) return null;
    index = { ...json, components: [...json.components].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' })) };
    return index;
  }

  function readText(file) {
    if (!texts.has(file)) {
      const url = textUrl(file);
      const p = (url ? fetch(url) : Promise.reject(new Error('no file'))).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      });
      p.catch(() => texts.delete(file)); // so opening it again tries again
      texts.set(file, p);
    }
    return texts.get(file);
  }

  const options = (values, label) => values.map((v) => `<option value="${esc(v)}">${esc(label(v))}</option>`).join('');
  const kindLabel = (k) => KINDS[k] ?? k;

  function listHtml({ components }) {
    const count = (key) => components.reduce((m, c) => m.set(c[key], (m.get(c[key]) ?? 0) + 1), new Map());
    const kinds = count('kind');
    const licenses = count('license');
    return `<div class="lic-tools">
        <input class="input lic-search" id="lic-q" type="search" placeholder="Search components" aria-label="Search components" autocomplete="off" spellcheck="false">
        <select class="input" id="lic-kind" aria-label="Kind"><option value="">All kinds</option>${options([...kinds.keys()].sort(), (k) => `${kindLabel(k)} (${kinds.get(k)})`)}</select>
        <select class="input" id="lic-license" aria-label="License"><option value="">All licenses</option>${options([...licenses.keys()].sort((a, b) => licenses.get(b) - licenses.get(a) || String(a).localeCompare(String(b))), (l) => `${l} (${licenses.get(l)})`)}</select>
        <p class="lic-count" id="lic-count" role="status"></p>
      </div>
      <ul class="lic-list" id="lic-list">${components.map((c, i) => `<li data-i="${i}"><h3><button type="button" class="lic-row" data-action="lic-toggle" data-i="${i}" aria-expanded="false" aria-controls="lic-${i}">
        <span class="lic-chev">${ICON.chevron}</span><span class="lic-name">${esc(c.name)} <span class="lic-version">${esc(c.version ?? '')}</span></span>
        <span class="lic-meta">${c.kind === 'npm' ? '' : `${esc(kindLabel(c.kind))} · `}${esc(c.license)}</span></button></h3>
        <div class="lic-body" id="lic-${i}" hidden></div></li>`).join('')}</ul>
      <div class="empty" id="lic-none" hidden><strong>Nothing matches</strong><div class="empty-action"><button type="button" class="btn small" data-action="lic-clear">Clear search and filters</button></div></div>`;
  }

  function filter() {
    const list = document.getElementById('lic-list');
    if (!list || !index) return;
    const f = { q: document.getElementById('lic-q').value.trim(), kind: document.getElementById('lic-kind').value, license: document.getElementById('lic-license').value };
    let n = 0;
    for (const li of list.children) {
      li.hidden = !licenseMatches(index.components[Number(li.dataset.i)], f);
      if (!li.hidden) n++;
    }
    const all = index.components.length;
    document.getElementById('lic-count').textContent = n === all ? `${all} components` : `${n} of ${all} components`;
    document.getElementById('lic-none').hidden = n > 0;
  }
  const isFilter = (e) => ['lic-q', 'lic-kind', 'lic-license'].includes(e.target.id);
  document.addEventListener('input', (e) => isFilter(e) && filter());

  async function openLicenses() {
    h.openPanel('Open-source licenses', '<div class="lic" id="lic"><p class="muted small" role="status">Loading…</p></div>', { wide: true });
    const box = document.getElementById('lic');
    let data = null;
    try {
      data = await readIndex();
    } catch {
      data = null;
    }
    if (!box.isConnected) return;
    if (!data) {
      box.innerHTML = `<div class="callout warn">The list of open-source licenses is missing from this copy of RunFex, so it can’t be shown here. The components still have their own licenses. Please ${link(`${REPOSITORY}/issues`, 'report it')}, and see the ${link(REPOSITORY, 'source code')} for what RunFex is built with.</div>`;
      return;
    }
    box.innerHTML = `<p class="muted small">RunFex includes these components from other projects. Open one to read its license.</p>${listHtml(data)}`;
    filter();
    document.getElementById('lic-q').focus();
  }

  function bodyHtml(c, i) {
    const copyright = (c.copyright ?? []).filter(Boolean);
    const files = c.texts ?? [];
    const chromium = c.external !== 'chromium' ? ''
      : S.data?.desktop_app
        ? `<p>Chromium’s notices are one large page that comes with the app. It opens in your browser, from this computer.</p><button type="button" class="btn small" data-action="lic-chromium">${ICON.external}Open Chromium’s notices</button>`
        : '<p>You’re using RunFex in a browser, which doesn’t include Chromium. The desktop app does, and has its notices in LICENSES.chromium.html, in the folder it’s installed in.</p>';
    return `${c.note ? `<p>${esc(c.note)}</p>` : ''}
      ${copyright.length ? `<div class="lic-copyright">${copyright.map((x) => `<div>${esc(x)}</div>`).join('')}</div>` : files.length ? '<p class="faint">No separate copyright line was found. The license text may name the holders.</p>' : ''}
      ${chromium}
      <div class="about-links">${linkButton(c.repository, 'Project repository')}<button type="button" class="btn small" data-action="lic-copy" data-i="${i}">${ICON.copy}Copy license information</button></div>
      ${files.map((t, n) => `<div class="lic-file"><h4>${esc(t.label || 'License')}</h4><pre class="about-text" tabindex="0" role="region" aria-label="${esc(`${c.name}: ${t.label || 'License'}`)}" data-text="${n}">Loading…</pre></div>`).join('')}
      ${!files.length && !chromium ? '<p>No license text was found for this component. Its project repository may have it.</p>' : ''}`;
  }

  async function toggle(el) {
    const i = Number(el.dataset.i);
    const c = index?.components[i];
    const body = document.getElementById(`lic-${i}`);
    if (!c || !body) return;
    const open = body.hidden;
    body.hidden = !open;
    el.setAttribute('aria-expanded', String(open));
    if (!open) return;
    body.innerHTML = bodyHtml(c, i);
    await Promise.all((c.texts ?? []).map(async (t, n) => {
      const pre = body.querySelector(`[data-text="${n}"]`);
      try {
        pre.textContent = await readText(t.file);
      } catch {
        pre.textContent = 'This license text is missing from this copy of RunFex.';
      }
    }));
  }

  async function copyInfo(el) {
    const c = index?.components[Number(el.dataset.i)];
    if (!c) return;
    let missing = false;
    const parts = await Promise.all((c.texts ?? []).map(async (t) => {
      try {
        return `--- ${t.label || 'License'} ---\n${await readText(t.file)}`;
      } catch {
        missing = true;
        return `--- ${t.label || 'License'} ---\n(The text is missing from this copy of RunFex.)`;
      }
    }));
    const text = [[c.name, c.version].filter(Boolean).join(' '), `License: ${c.license}`, ...(c.copyright ?? []), c.repository, c.note,
      c.external === 'chromium' ? 'Full notices: LICENSES.chromium.html, with the RunFex desktop app.' : null, ...parts.map((p) => `\n${p}`)].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return h.toast('Couldn’t copy. Select the license text and press Ctrl+C.', true);
    }
    h.toast(missing ? 'Copied, but a license text is missing from this copy of RunFex' : `Copied the license information for ${c.name}`, missing);
  }

  return {
    section,
    /** Under the sign-in form: both documents are readable before there's an account. */
    signInLinks: () => `<div class="si-legal"><button type="button" class="si-link" data-action="about-doc" data-doc="privacy">Privacy policy</button><button type="button" class="si-link" data-action="about-doc" data-doc="terms">Terms of use</button><button type="button" class="si-link" data-action="about-doc" data-doc="license">Open-source license</button></div>`,
    /** For the command palette. */
    commands(cmd) {
      cmd('Open-source licenses', openLicenses, { icon: ICON.info, hint: 'About' });
      cmd('Privacy policy', () => openDoc('privacy'), { icon: ICON.info, hint: 'About' });
      cmd('Terms of use', () => openDoc('terms'), { icon: ICON.info, hint: 'About' });
    },
    actions: {
      'about-doc': (el) => openDoc(el.dataset.doc),
      'about-providers': openProviders,
      'about-licenses': openLicenses,
      'lic-toggle': toggle,
      'lic-copy': copyInfo,
      'lic-clear'() {
        for (const id of ['lic-q', 'lic-kind', 'lic-license']) document.getElementById(id).value = '';
        filter();
        document.getElementById('lic-q').focus();
      },
      'lic-chromium': () => h.api('/api/desktop/chromium-licenses', { method: 'POST' }),
    },
  };
}
