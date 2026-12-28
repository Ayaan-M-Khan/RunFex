/**
 * Reading the state the page shows, in order. The rules:
 * - an answer never replaces a newer one, or one for another data set (demo on or off);
 * - an answer that was on its way while you changed something may not have the change in it, so it's read again;
 * - asking twice at once is one request, unless you changed something in between;
 * - when nothing changed, the server says so (304) and nothing is parsed.
 *
 * `fetchState(path, etag)` answers { same: true, at } or { data, etag }. `writes()` counts the changes sent and answered
 * so far. `current()` is the path to read now.
 */
export function createRefresh({ fetchState, writes, current, tries = 3 }) {
  let seq = 0;
  let applied = 0;
  let last = null; // { path, etag, data } of what's on screen
  let flight = null; // { path, writes, promise }

  async function read(path) {
    const mine = ++seq;
    for (let i = 1; ; i++) {
      const before = writes();
      let r;
      try {
        r = await fetchState(path, last?.path === path ? last.etag : null);
      } catch (err) {
        if (path !== current() || mine < applied) return { late: true }; // the newer answer stands
        throw err;
      }
      if (path !== current() || mine < applied) return { late: true };
      if (writes() !== before && i < tries) continue; // you changed something meanwhile
      applied = mine;
      if (r.same && last?.path === path) {
        if (r.at) last.data.generated_at = r.at;
        return { data: last.data, changed: false };
      }
      last = { path, etag: r.etag, data: r.data };
      return { data: r.data, changed: true };
    }
  }

  return {
    /** The state now: { data, changed } or { late: true } when something newer is on screen already. */
    read() {
      const path = current();
      if (flight && flight.path === path && flight.writes === writes()) return flight.promise;
      const f = { path, writes: writes() };
      f.promise = read(path).finally(() => {
        if (flight === f) flight = null;
      });
      flight = f;
      return f.promise;
    },
    /** Forgets what was read, such as when someone else signs in. */
    forget() {
      last = null;
      flight = null;
      applied = ++seq;
    },
  };
}

/** Wraps a read so that only the last one asked for counts: undefined comes back for the ones before it. */
export function latest(read) {
  let turn = 0;
  return async (...args) => {
    const mine = ++turn;
    try {
      const value = await read(...args);
      return mine === turn ? { value } : undefined;
    } catch (err) {
      if (mine !== turn) return undefined;
      throw err;
    }
  };
}
