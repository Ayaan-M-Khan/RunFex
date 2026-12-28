/**
 * Builds the public website into dist-site/: the home page, and pages made from the same PRIVACY.md, TERMS.md and
 * LICENSE the app ships, so they can't drift apart. Nothing is published: .github/workflows/website.yml does that, only
 * when someone runs it.
 *   node scripts/build-site.mjs
 * SITE_DOMAIN (such as runfex.example.com) adds the CNAME file GitHub Pages wants for a domain of your own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'https://github.com/Ayaan-M-Khan/RunFex';
const PAGES = { 'PRIVACY.md': 'privacy.html', 'TERMS.md': 'terms.html', LICENSE: 'license.html', DELETE: 'delete-account.html' };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replaceAll('\r\n', '\n');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');

/** Where a link in one of the repository's documents goes on the website. */
export function siteLink(href) {
  if (/^(https:\/\/|#)/.test(href)) return href;
  if (!/^[\w./#-]+$/.test(href) || href.includes('..')) throw new Error(`The website can’t link to ${href}`);
  const [file, hash] = href.split('#');
  return PAGES[file] ? `${PAGES[file]}${hash ? `#${hash}` : ''}` : `${REPO}/blob/main/${href}`;
}

const inline = (s) => esc(s).split(/(`[^`]+`)/).map((part) => (part.startsWith('`') && part.length > 1 ? `<code>${part.slice(1, -1)}</code>`
  : part.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => `<a href="${siteLink(href)}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>'))).join('');

/** The Markdown RunFex's own documents use: headings, paragraphs, lists, tables and quotes. HTML in them is shown as text. */
export function toHtml(md) {
  const out = [];
  for (const block of md.replaceAll('\r\n', '\n').trim().split(/\n{2,}(?! )/)) {
    const lines = block.split('\n');
    const item = /^(?:[-*]|\d+\.) /;
    const heading = /^(#{1,3}) (.+)$/.exec(lines[0]);
    if (heading) {
      out.push(`<h${heading[1].length} id="${slug(heading[2])}">${inline(heading[2])}</h${heading[1].length}>`);
      if (lines.length > 1) out.push(toHtml(lines.slice(1).join('\n')));
    } else if (lines[0].startsWith('|')) {
      const row = (l, cell) => `<tr>${l.replace(/^\||\|$/g, '').split('|').map((c) => `<${cell}>${inline(c.trim())}</${cell}>`).join('')}</tr>`;
      out.push(`<div class="scroll" tabindex="0" role="region" aria-label="Table"><table><thead>${row(lines[0], 'th scope="col"').replaceAll('</th scope="col">', '</th>')}</thead><tbody>${lines.slice(2).map((l) => row(l, 'td')).join('')}</tbody></table></div>`);
    } else if (lines[0].startsWith('>')) {
      out.push(`<blockquote>${toHtml(lines.map((l) => l.replace(/^> ?/, '')).join('\n'))}</blockquote>`);
    } else if (item.test(lines[0])) {
      const tag = /^\d/.test(lines[0]) ? 'ol' : 'ul';
      const items = [];
      for (const l of lines) item.test(l) ? items.push(l.replace(item, '')) : (items[items.length - 1] += ` ${l.trim()}`);
      out.push(`<${tag}>${items.map((i) => `<li>${inline(i)}</li>`).join('')}</${tag}>`);
    } else {
      const at = lines.findIndex((l) => item.test(l)); // a list right under its introduction
      out.push(`<p>${inline((at > 0 ? lines.slice(0, at) : lines).join(' '))}</p>`);
      if (at > 0) out.push(toHtml(lines.slice(at).join('\n')));
    }
  }
  return out.join('\n');
}

const MARK = '<svg viewBox="0 0 512 512" aria-hidden="true"><rect x="16" y="16" width="480" height="480" rx="112"/><path d="M96 136h184v80h136v80H280v80H96v-67h112V203H96z"/></svg>';
const link = (href, label, here) => `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${label}</a>`;
const page = (file, title, description, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="images/favicon.png">
<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="top"><div class="wrap"><a class="brand" href="./">${MARK}RunFex</a><nav aria-label="Main">${link('./#features', 'Features')}${link('./#screenshots', 'Screenshots')}${link('support.html', 'Support', file)}${link(REPO, 'GitHub')}</nav></div></header>
<main id="main">${body}</main>
<footer><div class="wrap"><nav aria-label="More">${[['privacy.html', 'Privacy policy'], ['terms.html', 'Terms'], ['delete-account.html', 'Delete your account'], ['support.html', 'Support'], ['license.html', 'MIT License'], [`${REPO}/blob/main/THIRD_PARTY_NOTICES.md`, 'Third-party notices']].map(([h, l]) => link(h, l, file)).join('')}</nav>
<p>RunFex is an independent project. It isn’t made, endorsed or sponsored by Anthropic, OpenAI, Google, GitHub, Microsoft or Anysphere. Their product names belong to them and are used to say what RunFex works with.</p></div></footer>
</body>
</html>
`;

export function buildSite(out = path.join(root, 'dist-site'), domain = process.env.SITE_DOMAIN ?? '') {
  if (domain && !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw new Error('SITE_DOMAIN should look like runfex.example.com.');
  fs.rmSync(out, { recursive: true, force: true });
  for (const d of ['images', 'fonts']) fs.mkdirSync(path.join(out, d), { recursive: true });
  const write = (f, text) => fs.writeFileSync(path.join(out, f), text);
  const copy = (from, to) => fs.copyFileSync(path.join(root, from), path.join(out, to));
  const doc = (file, title, description, html) => write(file, page(file, `${title} · RunFex`, description, `<article class="doc">${html}</article>`));

  write('index.html', page('index.html', 'RunFex: run the right AI and see what it changed', 'A free, open-source Windows app that runs your AI tools from one place and shows what they changed.', read('site/index.html')));
  doc('privacy.html', 'Privacy policy', 'What RunFex keeps, what leaves your computer, and how it uses Google sign-in.', toHtml(read('PRIVACY.md')));
  doc('terms.html', 'Terms', 'Notes about using RunFex safely, and its license.', toHtml(read('TERMS.md')));
  doc('support.html', 'Support', 'How to get help with RunFex.', toHtml(read('site/support.md')));
  doc('delete-account.html', 'Deleting your account', 'How to delete your RunFex account and data.', toHtml(read('site/delete-account.md')));
  doc('license.html', 'License', 'RunFex is open source under the MIT License.', `<h1>License</h1><p>RunFex is open source under the MIT License. Parts made by others have <a href="${REPO}/blob/main/THIRD_PARTY_NOTICES.md">their own licenses</a>. This page’s fonts, Inter and Newsreader, are under the SIL Open Font License (<a href="fonts/inter-license.txt">Inter</a>, <a href="fonts/newsreader-license.txt">Newsreader</a>).</p><pre>${esc(read('LICENSE'))}</pre>`);
  copy('site/style.css', 'style.css');
  copy('public/favicon.png', 'images/favicon.png');
  for (const s of ['dashboard', 'review', 'tasks', 'tools', 'stats']) copy(`docs/screenshots/${s}.png`, `images/${s}.png`);
  copy('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'fonts/inter.woff2');
  copy('node_modules/@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2', 'fonts/newsreader.woff2');
  copy('public/licenses/texts/fontsource-variable-inter--ofl.txt', 'fonts/inter-license.txt');
  copy('public/licenses/texts/fontsource-variable-newsreader--license.txt', 'fonts/newsreader-license.txt');
  if (domain) write('CNAME', `${domain}\n`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) console.log(`Website built in ${path.relative(process.cwd(), buildSite())}`);
