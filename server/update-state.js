/**
 * The one update that can be under way, and how far it is. Nothing new starts while it is: the app is about to close.
 * phase: 'downloading' (it can be stopped), then 'checking' the download, then 'handing-over' to the installer.
 */
import { HttpError } from './util.js';

let current = null; // { version, phase, received, total, ctrl }
export const isUpdateInstalling = () => Boolean(current);
/** For the page: { version, phase, received, total, can_stop }, or null. `received` is null when it isn't known. */
export const updateProgress = () => current && {
  version: current.version, phase: current.phase, received: current.received, total: current.total, can_stop: current.phase === 'downloading' && !current.ctrl.signal.aborted,
};
export function assertTaskStartAllowed() {
  if (current) throw new HttpError(409, 'RunFex is installing an update. Try again after it restarts, or after the update fails.');
}
/** Starts one, or throws when there's one already. Returns the signal that stops its download. */
export function beginUpdate({ version = null, total = null } = {}) {
  if (current) throw new HttpError(409, current.phase === 'downloading' ? 'The update is already downloading.' : 'The update is already being installed.');
  current = { version, phase: 'downloading', received: null, total, ctrl: new AbortController() };
  return current.ctrl.signal;
}
export function setUpdateProgress(patch) {
  if (current) Object.assign(current, patch);
}
/** Stops the download. Once it's complete, the installer may be starting, so it's too late. */
export function stopUpdate() {
  if (!current) throw new HttpError(409, 'No update is downloading.');
  if (current.phase !== 'downloading') throw new HttpError(409, 'The download is complete and the update is being installed, so it can’t be stopped now.');
  current.ctrl.abort();
}
export function releaseUpdate() { current = null; }
