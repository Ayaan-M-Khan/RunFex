/**
 * What this browser remembers between visits. Reads and writes never fail, even where storage is blocked. Forgetting it
 * is in features/stored.js.
 */

export function readStore(k) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
export function writeStore(k, v) {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}
