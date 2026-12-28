// The page's own code as text (public/app.js, then core/ and features/), for tests that check what's written in it.
import fs from 'node:fs';

const root = new URL('../../public/', import.meta.url);

export function pageSource() {
  const files = ['app.js', ...['core', 'features'].flatMap((d) => fs.readdirSync(new URL(d, root)).filter((f) => f.endsWith('.js')).sort().map((f) => `${d}/${f}`))];
  return files.map((f) => fs.readFileSync(new URL(f, root), 'utf8')).join('\n').replaceAll('\r\n', '\n'); // Windows checkouts
}
