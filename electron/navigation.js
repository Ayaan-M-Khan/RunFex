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
