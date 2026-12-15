import { HttpError } from './util.js';

let installing = false;
export const isUpdateInstalling = () => installing;
export function assertTaskStartAllowed() {
  if (installing) throw new HttpError(409, 'RunFex is installing an update. Try again after it restarts, or after the update fails.');
}
export function beginUpdate() {
  if (installing) throw new HttpError(409, 'The update is already downloading.');
  installing = true;
}
export function releaseUpdate() { installing = false; }
