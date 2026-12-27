/**
 * One press, one run. The same person sending the same request to start work again, while the first is being answered
 * or just after (a double click, or Enter held down), gets the first one's answer instead of a second task. A request
 * that was refused isn't remembered, so correcting something and pressing again works at once.
 */
const AGAIN_MS = 1500;
const recent = new Map(); // what was asked -> { answer: Promise<{ status, body } | null> }

export function once(req, res, next) {
  const key = `${req.user?.id}|${req.method}|${req.originalUrl}|${JSON.stringify(req.body ?? null)}`;
  const first = recent.get(key);
  if (first) {
    first.then((a) => (a ? res.status(a.status).json(a.body) : next()), next);
    return;
  }
  let settle;
  recent.set(key, new Promise((resolve) => (settle = resolve)));
  const json = res.json.bind(res);
  res.json = (body) => {
    const ok = res.statusCode < 400;
    settle(ok ? { status: res.statusCode, body } : null);
    if (ok) setTimeout(() => recent.delete(key), AGAIN_MS).unref();
    else recent.delete(key);
    return json(body);
  };
  res.on('close', () => { // answered some other way, or the connection dropped
    settle(null);
    if (!res.writableEnded) recent.delete(key);
  });
  next();
}
