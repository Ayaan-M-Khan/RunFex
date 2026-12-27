/**
 * RunFex's own legal documents, read from the files beside package.json so they can be read in the app without a
 * connection, also before signing in: nothing in them is private. Only the names below exist, so a request never
 * chooses a path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO } from './updates.js';
import { HttpError } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const LEGAL_DOCS = new Map([
  ['privacy', { title: 'Privacy policy', file: 'PRIVACY.md', format: 'markdown' }],
  ['terms', { title: 'Terms of use', file: 'TERMS.md', format: 'markdown' }],
  ['license', { title: 'RunFex license', file: 'LICENSE', format: 'text' }],
  ['notices', { title: 'Third-party notices', file: 'THIRD_PARTY_NOTICES.md', format: 'markdown' }],
]);

/** GET /api/legal/:doc. `root` is only for tests. */
export function legalRoutes(app, { root = ROOT } = {}) {
  app.get('/api/legal/:doc', async (req, res) => {
    const doc = LEGAL_DOCS.get(req.params.doc);
    if (!doc) throw new HttpError(404, 'Not found.');
    let text;
    try {
      text = await fs.promises.readFile(path.join(root, doc.file), 'utf8');
    } catch {
      throw new HttpError(404, `This copy of RunFex came without this document (${doc.file}). Look for it at https://github.com/${REPO}.`);
    }
    res.json({ title: doc.title, format: doc.format, text });
  });
}
