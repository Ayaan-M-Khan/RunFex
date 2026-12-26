/**
 * Fill-in blanks in saved prompts: {{topic}} is asked for each time you run one. {{date}} and {{weekday}} fill
 * themselves in with this computer's local day, so they also work in runs that can't ask (scheduled and chained ones).
 * public/features/automations.js finds blanks the same way while you type; the tests hold the two together.
 */
import { HttpError } from './util.js';

export const MAX_BLANKS = 8;
export const NAME_MAX = 40;
export const VALUE_MAX = 500;
export const PROMPT_MAX = 4000;
const BLANK = /\{\{([\p{L}\p{M}\p{N} _-]+)\}\}/gu;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONGEST = { date: '2026-01-01', weekday: 'Wednesday' };

const builtIns = (d) => ({
  date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  weekday: WEEKDAYS[d.getDay()],
});

/** "{{ Topic }}" and "{{topic}}" are the same blank. Null: not a name, so the text stays as you wrote it. */
function keyOf(raw) {
  const name = raw.trim();
  return name && [...name].length <= NAME_MAX && /[\p{L}\p{N}]/u.test(name) ? name.toLowerCase() : null;
}

/** The blanks you're asked for, in the order they appear, spelled as they first are: ["Topic", "audience"]. */
export function findBlanks(prompt) {
  const found = new Map();
  for (const [, raw] of String(prompt).matchAll(BLANK)) {
    const key = keyOf(raw);
    if (key && !Object.hasOwn(LONGEST, key) && !found.has(key)) found.set(key, raw.trim());
  }
  return [...found.values()];
}

// One pass over the prompt you wrote, with a function: a value that itself holds {{x}} or $& is put in as it is.
const replace = (prompt, values) => prompt.replace(BLANK, (whole, raw) => values.get(keyOf(raw)) ?? whole);

/** Checks a prompt you're saving: not too many blanks, and still short enough once the date is in. */
export function checkBlanks(prompt) {
  const blanks = findBlanks(prompt);
  if (blanks.length > MAX_BLANKS) throw new HttpError(400, `A prompt can have up to ${MAX_BLANKS} different blanks. This one has ${blanks.length}.`);
  if (replace(prompt, new Map(Object.entries(LONGEST))).length > PROMPT_MAX) throw new HttpError(400, 'With the date filled in, the prompt is over 4,000 characters. Shorten it a little.');
  return blanks;
}

/** The prompt for a run that can't ask: only {{date}} and {{weekday}} are filled in. */
export function fillBuiltIns(prompt, now = new Date()) {
  const text = replace(prompt, new Map(Object.entries(builtIns(now))));
  if (text.length > PROMPT_MAX) throw new HttpError(400, 'With the date filled in, the prompt is over 4,000 characters. Shorten it a little.');
  return text;
}

/** The prompt with your answers in it, and the answers to offer next time. Refused when one is missing or too long. */
export function fillBlanks(prompt, given, now = new Date()) {
  if (given != null && (typeof given !== 'object' || Array.isArray(given))) throw new HttpError(400, 'Fill in the blanks as a list of names and text.');
  const blanks = checkBlanks(prompt);
  const answers = new Map(Object.entries(given ?? {}).map(([k, v]) => [keyOf(k), v]));
  const used = {};
  const missing = [];
  for (const name of blanks) {
    const v = answers.get(keyOf(name));
    if (v != null && typeof v !== 'string') throw new HttpError(400, `Write text for “${name}”.`);
    const text = (v ?? '').trim();
    if (!text) missing.push(name);
    else if (text.length > VALUE_MAX) throw new HttpError(400, `Keep “${name}” under ${VALUE_MAX} characters.`);
    else used[name] = text;
  }
  if (missing.length) throw new HttpError(400, `Fill in ${missing.map((n) => `“${n}”`).join(', ')} to run this prompt.`);
  const text = replace(prompt, new Map([...Object.entries(used).map(([k, v]) => [keyOf(k), v]), ...Object.entries(builtIns(now))]));
  if (text.length > PROMPT_MAX) throw new HttpError(400, `With the blanks filled in, the prompt is ${text.length.toLocaleString('en-US')} characters. Keep it to 4,000.`);
  return { text, used };
}

/** Last-used answers from the database or a backup: only text of a sensible length, for blanks the prompt has. */
export function savedValues(json, prompt) {
  let v = null;
  try {
    v = typeof json === 'string' ? JSON.parse(json) : null;
  } catch {
    /* unreadable: nothing to offer */
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const byKey = new Map(Object.entries(v).map(([k, x]) => [keyOf(k), x]));
  return Object.fromEntries(findBlanks(prompt).slice(0, MAX_BLANKS).map((name) => [name, byKey.get(keyOf(name))])
    .filter(([, x]) => typeof x === 'string' && x.trim() && x.length <= VALUE_MAX));
}
