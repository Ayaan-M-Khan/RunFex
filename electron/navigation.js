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
