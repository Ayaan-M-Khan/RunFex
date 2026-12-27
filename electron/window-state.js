/**
 * The window's size and place, kept between starts in window.json in the profile folder. What's saved is only a wish:
 * the monitor it was on may be gone, smaller or scaled differently now, so it's always fitted to the screens there are.
 * Pure functions and one file; electron/main.js does the rest.
 */
import fs from 'node:fs';

export const DEFAULT_SIZE = { width: 1320, height: 860 };
export const MIN_SIZE = { width: 380, height: 560 };
const GRIP = 80; // this much of the top bar has to be on a screen, or the window couldn't be moved back
const MAX = 20_000;

const whole = (v) => Number.isFinite(v) && Math.abs(v) <= MAX;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** What a saved file may say: { x, y, width, height, maximized }, or null when it isn't usable. */
export function cleanState(s) {
  if (!s || typeof s !== 'object' || ![s.x, s.y, s.width, s.height].every(whole) || s.width <= 0 || s.height <= 0) return null;
  const [x, y, width, height] = [s.x, s.y, s.width, s.height].map(Math.round);
  return { x, y, width, height, maximized: s.maximized === true };
}

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Whether the top bar of a window at `b` can be reached on one of these work areas. */
export function reachable(b, areas) {
  return areas.some((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= GRIP && b.y >= a.y - 8 && b.y <= a.y + a.height - 40);
}

/**
 * Where to put the window: { x, y, width, height, maximized }. `areas` are the screens' work areas, the main one first.
 * A place that can still be reached is kept. Otherwise the window goes to the middle of the screen it's mostly on, or
 * the main one. Without a saved place, x and y are left out and the system chooses.
 */
export function placeWindow(saved, areas) {
  const s = cleanState(saved);
  const main = areas[0];
  const fit = (size, a) => (a ? { width: Math.round(clamp(size.width, MIN_SIZE.width, a.width)), height: Math.round(clamp(size.height, MIN_SIZE.height, a.height)) } : size);
  if (!s || !main) return { ...fit(s ?? DEFAULT_SIZE, main), maximized: s?.maximized ?? false };
  const area = areas.reduce((best, a) => (overlap(s, a) > overlap(s, best) ? a : best), main);
  const size = fit(s, area);
  const at = { x: s.x, y: s.y, ...size };
  if (!reachable(at, areas)) Object.assign(at, { x: Math.round(area.x + (area.width - size.width) / 2), y: Math.round(area.y + Math.max(0, area.height - size.height) / 2) });
  return { ...at, maximized: s.maximized };
}

export function readState(file) {
  try {
    return cleanState(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null; // never saved, or cut off: the window opens as it does the first time
  }
}

/** Never throws: a place that can't be saved is only a place forgotten. */
export function saveState(file, state) {
  const s = cleanState(state);
  if (!s) return false;
  const tmp = `${file}.new`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(s));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* nothing more to do */
    }
    return false;
  }
}
