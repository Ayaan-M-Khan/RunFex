/**
 * Automations: fill-in blanks, the schedules on chosen days and monthly, and "Coming up". app.js passes its helpers in
 * (esc, ICON, plural) and keeps the page, the form around these fields and the requests.
 */
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
const MAX_BLANKS = 8;
const VALUE_MAX = 500;
const RUNS_PER_DAY = 6; // lines a day shows under Coming up before "and 3 more"

/** The blanks in a prompt, found the way server/blanks.js does: the ones you're asked for, and the ones that fill themselves in. */
export function findBlanks(prompt) {
  const asked = new Map();
  const auto = new Set();
  for (const [, raw] of String(prompt).matchAll(/\{\{([\p{L}\p{M}\p{N} _-]+)\}\}/gu)) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (!name || [...name].length > 40 || !/[\p{L}\p{N}]/u.test(name)) continue;
    if (key === 'date' || key === 'weekday') auto.add(key);
    else if (!asked.has(key)) asked.set(key, name);
  }
  return { asked: [...asked.values()], auto: [...auto] };
}

/** Under the prompt box: which blanks it has, and what's in the way of saving it, kept current while you type. */
export function blanksNote(prompt, every, { esc }) {
  const { asked, auto } = findBlanks(prompt);
  const list = (names) => names.map((n) => `<code>{{${esc(n)}}}</code>`).join(' ');
  const parts = [];
  if (asked.length) parts.push(`Asks you for ${list(asked)}.`);
  if (auto.length) parts.push(`Fills in ${list(auto)} by itself.`);
  if (asked.length > MAX_BLANKS) parts.push(`<span class="warn-text">That’s ${asked.length} blanks; a prompt can have up to ${MAX_BLANKS}.</span>`);
  else if (asked.length && every !== 'manual') parts.push('<span class="warn-text">A scheduled run can’t ask you, so choose “Only when I run it”.</span>');
  return parts.join(' ');
}

/** The form's fields for "On chosen days" and "Every month", shown or hidden with the others by syncScheduleFields. */
export function monthField(s) {
  const cur = s.every === 'month' ? s.date : 1;
  const opts = [...Array.from({ length: 31 }, (_, i) => [i + 1, String(i + 1)]), ['last', 'The last day']];
  return `<div class="field" id="au-month-field" ${s.every === 'month' ? '' : 'hidden'}><label for="au-month">Day of the month</label>
    <select class="input" id="au-month" name="month_day">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="help">A shorter month uses its last day.</span></div>`;
}
export function daysField(s) {
  const on = s.every === 'days' ? s.days : [1, 3, 5];
  return `<fieldset class="field au-days" id="au-days-field" ${s.every === 'days' ? '' : 'hidden'}><legend class="field-label">On these days</legend>
    <div class="chips">${MONDAY_FIRST.map((d) => `<label class="au-wd"><input type="checkbox" name="days" value="${d}" ${on.includes(d) ? 'checked' : ''} aria-label="${WEEKDAYS[d]}"><span>${WEEKDAYS[d].slice(0, 3)}</span></label>`).join('')}</div></fieldset>`;
}
export function syncScheduleFields(form) {
  const every = form.elements.every.value;
  const show = (id, yes) => { form.querySelector(`#${id}`).hidden = !yes; };
  show('au-day-field', every === 'week');
  show('au-days-field', every === 'days');
  show('au-month-field', every === 'month');
  show('au-date-field', every === 'once');
  show('au-at-field', every !== 'manual');
  form.querySelector('#au-at-label').textContent = every === 'hour' ? 'Minutes past the hour' : 'At';
}
export function readSchedule(form) {
  const fd = new FormData(form);
  const every = fd.get('every');
  const at = fd.get('at');
  if (every === 'manual') return { every };
  if (every === 'once') return { every, at, date: fd.get('date') };
  if (every === 'days') return { every, at, days: fd.getAll('days').map(Number) };
  if (every === 'month') return { every, at, date: fd.get('month_day') === 'last' ? 'last' : Number(fd.get('month_day')) };
  return { every, at, day: Number(fd.get('day')) };
}

/** The dialog Run now opens for a prompt with blanks, with what you filled in last time already there to keep or change. */
export function runBlanksForm(a, { esc, ICON }) {
  const again = a.blanks.some((b) => b.last);
  return `<form class="form" data-form="run-blanks" data-id="${a.id}">
    <p class="muted small au-ask">${a.blanks.length > 1 ? 'Fill in the blanks' : 'Fill in the blank'} for this run.${again ? ' What you used last time is filled in for you.' : ''}</p>
    ${a.blanks.map((b, i) => `<div class="field"><label for="rb-${i}">${esc(b.name)}</label><input class="input" id="rb-${i}" data-blank="${esc(b.name)}" maxlength="${VALUE_MAX}" required autocomplete="off" value="${esc(b.last ?? '')}"></div>`).join('')}
    <div class="form-actions"><button class="btn primary" type="submit">${ICON.play}Run</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
    <div class="error-text" data-error></div>
  </form>`;
}
export const readBlanks = (form) => Object.fromEntries([...form.querySelectorAll('[data-blank]')].map((el) => [el.dataset.blank, el.value]));

/** Coming up: the scheduled runs of the next 7 days, a row a day. Empty when nothing is scheduled. */
export function comingUpCard(days, { esc, plural }) {
  if (!days?.length) return '';
  const run = (r) => `<li><span class="num">${r.hourly ? `Hourly at :${esc(r.time.slice(3))}` : esc(r.time)}</span> <span class="cu-name" title="${esc(r.name)}">${esc(r.name)}</span></li>`;
  return `<section class="card coming-up" aria-labelledby="cu-title">
    <div class="card-head"><h3 id="cu-title">Coming up</h3><span class="aside">Next 7 days</span></div>
    <dl class="cu-days">${days.map((d) => {
      const shown = d.runs.length > RUNS_PER_DAY ? d.runs.slice(0, RUNS_PER_DAY - 1) : d.runs;
      const rest = d.runs.slice(shown.length);
      return `<div><dt>${esc(d.label)}</dt><dd><ul>${shown.map(run).join('')}${rest.length ? `<li class="faint" title="${esc(rest.map((r) => `${r.time} ${r.name}`).join('\n'))}">and ${plural(rest.length, 'more run')}</li>` : ''}</ul></dd></div>`;
    }).join('')}</dl>
  </section>`;
}
