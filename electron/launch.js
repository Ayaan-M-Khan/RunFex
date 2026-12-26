/**
 * Wait briefly after spawning Setup so an immediate abort is reported while RunFex is still open.
 * The Windows updater's NSIS template gives the running app time to exit before it tries to stop it.
 */

export const UPDATE_ARGS = Object.freeze(['/S', '--updated', '--force-run']);
const SETUP_SETTLE_MS = 500;

/** A missing or blocked installed executable emits error asynchronously, rather than throwing from spawn. */
export function startInstalledCopy(file, args, { spawnImpl, env } = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawnImpl(file, args, { detached: true, stdio: 'ignore', env });
      child.once('error', () => resolve(false));
      child.once('spawn', () => { child.unref(); resolve(true); });
    } catch { resolve(false); }
  });
}

/** Resolve with Setup's process ID after it starts and remains running through the handoff window. */
export function startInstaller(file, { spawnImpl, args = UPDATE_ARGS, timeoutMs = 15_000, settleMs = SETUP_SETTLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    let child;
    try {
      child = spawnImpl(file, [...args], { detached: true, stdio: 'ignore', windowsHide: true });
    } catch (err) {
      done(reject, new Error(`The installer could not start (${err.code ?? err.message}). Try again.`));
      return;
    }
    timer = setTimeout(() => done(reject, new Error('The installer did not start in time. Try again.')), timeoutMs);
    child.once('error', (err) => done(reject, new Error(`The installer could not start (${err.code ?? err.message}). Try again.`)));
    child.once('exit', (code, signal) => {
      const reason = code == null ? (signal ?? 'unknown reason') : `exit code ${code}`;
      done(reject, new Error(`The installer closed before it could take over (${reason}). Try again.`));
    });
    child.once('spawn', () => {
      if (settled) return;
      if (!child.pid) {
        done(reject, new Error('The installer could not start. Try again.'));
        return;
      }
      clearTimeout(timer);
      // Keep this window short enough for RunFex to quit before NSIS tries to close it.
      timer = setTimeout(() => {
        child.unref?.();
        done(resolve, child.pid);
      }, settleMs);
    });
  });
}

/**
 * Starts the server on its usual port, or on any free one when that's taken by another program or held back by Windows
 * (which reserves blocks of ports for its own use, and then says "access denied").
 */
export async function startOnPort(startServer, port) {
  try {
    return await startServer({ host: '127.0.0.1', port });
  } catch (err) {
    if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    return startServer({ host: '127.0.0.1', port: 0 });
  }
}

/** What quitting would stop, for its question: { message, many }, or null when nothing is running. */
export function stillRunning({ tasks = 0, replies = 0 }) {
  if (!tasks && !replies) return null;
  const text = [tasks && `${tasks} task${tasks === 1 ? '' : 's'}`, replies && (replies === 1 ? '1 reply in the chat' : `${replies} replies in the chat`)].filter(Boolean).join(' and ');
  const many = tasks + replies > 1;
  return { message: `${text} ${many ? 'are' : 'is'} still running`, many };
}
