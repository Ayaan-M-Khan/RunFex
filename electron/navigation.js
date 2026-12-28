import path from 'node:path';

/**
 * Browser permissions (camera, location, notifications, reading the clipboard and so on) are all refused, except the
 * one the app uses: its own page writing to the clipboard when you press Copy.
 */
export function guardPermissions(session, origin) {
  const allowed = (permission, from) => {
    try { return permission === 'clipboard-sanitized-write' && new URL(from).origin === new URL(origin).origin; } catch { return false; }
  };
  session.setPermissionRequestHandler((_contents, permission, done, details) => done(allowed(permission, details?.requestingUrl)));
  session.setPermissionCheckHandler((_contents, permission, from) => allowed(permission, from));
}

/** Keep the app's main frame on its local server, including server redirects. */
export function guardNavigation(contents, origin, openExternal) {
  const sameOrigin = (url) => {
    try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
  };
  const openLink = (url) => {
    try {
      const parsed = new URL(url);
      if (['http:', 'https:'].includes(parsed.protocol)) {
        Promise.resolve(openExternal(parsed.href)).catch(() => {});
      }
    } catch { /* malformed links or unavailable system browser */ }
  };
  contents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (sameOrigin(url)) return;
    event.preventDefault();
    openLink(url);
  });
  // will-navigate does not fire for HTTP redirects. Do not open a browser for an automatic redirect.
  contents.on('will-redirect', (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
}

/** Opens Google's sign-in page in the default browser, and nothing else. Rejects when no browser could be started. */
export async function openSignIn(url, openExternal) {
  const u = new URL(url);
  if (u.origin !== 'https://accounts.google.com' || u.username || u.password) throw new Error('That isn’t Google’s sign-in page.');
  await openExternal(u.href);
}

/**
 * Opens a folder in the system's file manager. Only ever a folder: a file would be opened or run instead, and so would
 * a macOS app, which is a folder too. `deps`: { stat, openPath }.
 */
export async function openFolder(dir, { stat, openPath }) {
  const p = path.resolve(String(dir ?? ''));
  let isDir = false;
  try {
    isDir = typeof dir === 'string' && path.isAbsolute(dir) && !dir.includes('\0') && stat(p).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new Error('That folder no longer exists.');
  if (process.platform === 'darwin' && /\.(app|bundle|pkg|prefPane|workflow|action)$/i.test(p)) throw new Error('That’s a program rather than a plain folder, so RunFex doesn’t open it.');
  const err = await openPath(p);
  if (err) throw new Error(err);
}
