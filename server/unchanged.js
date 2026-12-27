import { createHash } from 'node:crypto';

/**
 * Sends a payload with an ETag over everything but its own time, or 304 with no body when the page already has the same
 * one. The time still goes with a 304, so the page can say when it last looked.
 */
export function sendUnlessSame(req, res, payload) {
  const { generated_at, ...rest } = payload;
  const etag = `"${createHash('sha256').update(JSON.stringify(rest)).digest('base64url').slice(0, 27)}"`;
  res.setHeader('ETag', etag);
  if (generated_at) res.setHeader('X-Acc-Generated-At', generated_at);
  if (req.get('if-none-match') === etag) return res.status(304).end();
  return res.json(payload);
}
