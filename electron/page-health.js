/**
 * Keeps the window from staying on a blank, crashed or loading page. A page that fails to load, whose scripts don't
 * start, or whose process ends is loaded again by itself a few times. If that doesn't help, you're asked, because
 * loading it for ever would look like nothing is happening. The work itself runs in the app's main process, so it goes
 * on whatever happens to the page.
 */
export const STUCK = "Boolean(document.querySelector('#root > .boot'))"; // still "Loading RunFex…"
const ABORTED = -3; // another load took this one's place

export const PAGE_PROBLEMS = {
  load: { message: 'RunFex’s window couldn’t load', detail: 'RunFex itself is running, but its page didn’t open.' },
  stuck: { message: 'RunFex is taking too long to open', detail: 'RunFex itself is running, but its page didn’t start.' },
  crash: { message: 'RunFex’s window stopped working', detail: 'RunFex itself is still running, but its page closed unexpectedly more than once.' },
};
const NEXT = 'Your data is safe, and tasks that are running go on. Try again, or quit and open RunFex again. If it keeps happening, restart the computer, and check that security software isn’t blocking RunFex.';
export const problemText = (kind) => ({ message: PAGE_PROBLEMS[kind].message, detail: `${PAGE_PROBLEMS[kind].detail} ${NEXT}` });

/**
 * Watches one window's page. `ask(kind)` resolves true to try again, or false when you chose something else.
 * Returns { check } to look now, after the computer wakes for example.
 */
export function watchPage(contents, { ask, tries = 3, stuckMs = 8000, retryMs = 1000, calmMs = 5 * 60_000, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let failures = [];
  let asking = false;
  let timer = null;
  const later = (fn, ms) => {
    clearTimer(timer);
    timer = setTimer(fn, ms);
  };
  const gone = () => contents.isDestroyed();
  const reload = () => {
    if (!gone()) contents.reload();
  };

  async function failed(kind) {
    if (asking || gone()) return;
    failures = [...failures.filter((t) => now() - t < calmMs), now()];
    if (failures.length <= tries) return later(reload, kind === 'stuck' ? 0 : retryMs * failures.length);
    asking = true;
    clearTimer(timer);
    try {
      if (!(await ask(kind))) return;
      failures = [];
      reload();
    } finally {
      asking = false;
    }
  }

  async function check() {
    if (asking || gone()) return;
    // A page that can't even answer is caught by render-process-gone and unresponsive.
    const stuck = await contents.executeJavaScript(STUCK).catch(() => false);
    if (stuck) await failed('stuck');
  }

  contents.on('did-fail-load', (_event, code, _text, _url, mainFrame) => {
    if (mainFrame !== false && code !== ABORTED) failed('load');
  });
  contents.on('did-finish-load', () => {
    if (!asking) later(check, stuckMs);
  });
  contents.on('render-process-gone', (_event, details) => {
    if (details?.reason !== 'clean-exit') failed('crash');
  });
  contents.on('destroyed', () => clearTimer(timer));
  return { check };
}
