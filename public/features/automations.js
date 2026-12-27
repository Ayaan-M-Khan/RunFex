/**
 * Automations: fill-in blanks, the schedules on chosen days and monthly, and "Coming up". app.js passes its helpers in
 * (esc, ICON, plural) and keeps the page, the form around these fields and the requests.
 */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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

// ── Preview, in the automation form ──
export const previewBlock = ({ ICON }) => `<section class="au-preview" aria-labelledby="au-pv-title">
    <div class="au-pv-head"><h3 id="au-pv-title">Preview</h3><button class="btn small" type="button" data-au-check>${ICON.check}Check without running</button></div>
    <div data-au-preview><p class="faint small">Working it out…</p></div>
    <div data-au-problems aria-live="polite"></div>
  </section>`;

const PART = { planner: 'plans', builder: 'builds', tester: 'writes tests', writer: 'writes documentation', reviewer: 'reviews', debugger: 'debugs' };
const ACCESS = { none: 'Nothing. It gives you a text result.', edit: 'Files in this folder: it can add, change and delete them.', git: 'Git in this folder: it can commit, push and pull, but not edit files itself.', read: 'Nothing. It can read this folder and gives you a text result.' };
const APART = 'Nothing by itself: it works in a separate copy, and you decide what goes into this folder.';

function previewHtml(p, { esc, when }) {
  const line = (dt, dd) => (dd ? `<div><dt>${dt}</dt><dd>${dd}</dd></div>` : '');
  const rules = [p.instructions.general ? 'the ones for everything' : '', p.instructions.project ? 'this project’s' : ''].filter(Boolean).join(' and ');
  return `<dl class="au-pv">
    ${line('Next runs', p.manual ? 'Only when you run it' : p.runs.length ? `<ul class="au-pv-runs">${p.runs.map((r) => `<li class="num">${esc(new Date(r).toLocaleString([], { weekday: 'short' }))} ${esc(when(r))}</li>`).join('')}</ul>${p.zone ? `<span class="faint small">Your local time, ${esc(p.zone.replace(/_/g, ' '))}</span>` : ''}` : '')}
    ${line('Goes to', p.engines.length ? `<span${p.why ? ` title="${esc(p.why)}"` : ''}>${p.engines.map((e) => `${esc(e.label)}${e.part ? ` <span class="faint">${PART[e.part]}</span>` : ''}`).join(', ')}</span><span class="faint small block">As things are now. It’s decided again when each run starts.</span>` : '')}
    ${line('Can change', p.access === 'edit' && p.isolation ? APART : p.access ? ACCESS[p.access] : '')}
    ${line('Follows', rules ? `Your standing instructions: ${rules}` : '')}
    ${line('Then runs', p.chain.map(esc).join(', then '))}
    ${line('Spending', p.ceiling ? `Monthly ceiling of $${esc(p.ceiling.usd)}. ${p.ceiling.pauses ? 'Scheduled runs pause when reported spending passes it.' : 'You’re told when reported spending passes it; runs carry on.'}` : '')}
  </dl>${p.warnings.map((w) => `<p class="warn-text small">${esc(w)}</p>`).join('')}`;
}

/**
 * Keeps the form's preview current while you type, and lists everything in the way when you press Check. The server
 * works both out with the checks saving uses; nothing is saved and no AI is asked.
 */
export function mountPreview(form, { body, api, esc, ICON, when }) {
  const at = (name) => form.querySelector(`[data-au-${name}]`);
  let latest = 0;
  let timer = null;
  const refresh = async (full = false) => {
    clearTimeout(timer);
    const turn = ++latest;
    let p;
    try {
      p = await api('/api/automations/preview', { method: 'POST', body: { ...body(), id: Number(form.dataset.id) || undefined } });
    } catch (err) {
      if (turn === latest && form.isConnected) at('preview').innerHTML = `<p class="err-text small">${esc(err.message)}</p>`;
      return;
    }
    // An answer to what the form said a moment ago doesn't replace the one for what it says now.
    if (turn !== latest || !form.isConnected) return;
    at('preview').innerHTML = previewHtml(p, { esc, when });
    // Fields you haven't got to yet aren't complained about until you ask.
    const shown = full ? p.problems : p.problems.filter((x) => !['name', 'prompt'].includes(x.field) || (x.field === 'prompt' && form.elements.prompt.value.trim()));
    at('problems').innerHTML = shown.length ? `<ul class="au-pv-problems err-text small">${shown.map((x) => `<li>${esc(x.message)}</li>`).join('')}</ul>`
      : full ? `<p class="au-pv-ok small">${ICON.check}Ready to ${p.manual ? 'save and run' : 'save'}. Nothing was run or sent to an AI.</p>` : '';
  };
  const soon = () => {
    at('problems').innerHTML = '';
    clearTimeout(timer);
    timer = setTimeout(refresh, 350);
  };
  form.addEventListener('input', soon);
  form.addEventListener('change', soon);
  at('check').addEventListener('click', () => refresh(true));
  refresh();
}

// ── History ──
const STARTED = { schedule: 'on schedule', chain: 'after another automation', you: 'by you' };
const MISS = { missed: 'Missed', skipped: 'Skipped', paused: 'Missed while paused', chain: 'Didn’t follow on', failed: 'Couldn’t start' };
const ATTENTION = { answer: 'Waiting for your answer', failed: 'Look at what went wrong', rate: 'Not rated yet', review: 'Changes to review' };

function historyRow(x, { taskStatus, esc, ICON, when, dur, plural }) {
  if (x.kind !== 'run') {
    return `<li class="ah-row"><span class="status-ico ${x.kind === 'failed' ? 's-failed' : 's-queued'}">${x.kind === 'failed' ? ICON.x : ICON.clock}</span>
      <div class="ah-main"><b>${MISS[x.kind] ?? 'Didn’t run'}</b><span class="ah-why">${esc(x.reason)}</span>
        <span class="ah-facts">${x.due_at ? `${Date.parse(x.due_at) > Date.now() ? 'Due' : 'Was due'} ${esc(when(x.due_at))}` : esc(when(x.at))}</span></div></li>`;
  }
  const s = taskStatus(x);
  const f = x.files;
  const facts = [
    x.due_at ? `Due ${when(x.due_at)}` : '',
    x.started_at ? `Started ${when(x.started_at)}${STARTED[x.started_by] ? ` ${STARTED[x.started_by]}` : ''}` : '',
    x.finished_at ? `Ended ${when(x.finished_at)}` : '',
    x.ran_by.join(', '),
    f ? `${f.files ? `${plural(f.files, 'file')} changed` : 'No file changes'}${f.partial ? ' in what could be read' : ''}` : '',
    x.rating ? `You rated it ${x.rating > 0 ? 'Good' : 'Not good'}` : '',
  ].filter(Boolean);
  return `<li><button class="ah-row" type="button" data-action="open-task" data-id="${x.task_id}"><span class="status-ico ${s.pill}">${ICON[s.icon]}</span>
    <span class="ah-main"><b>${esc(s.label)}${x.duration_ms != null ? ` <span class="ah-took">in ${esc(dur(x.duration_ms))}</span>` : ''}</b>
      ${x.error ? `<span class="ah-why">${esc(x.error)}</span>` : ''}
      <span class="ah-facts">${facts.map(esc).join(' · ')}</span></span>
    ${x.attention ? `<span class="ah-note ${x.attention === 'rate' ? 'faint' : 'warn-text'}">${ATTENTION[x.attention]}</span>` : ''}<span class="ah-go">${ICON.chevron}</span></button></li>`;
}

/** Fills an automation's History: its runs and the times it didn't run, newest first, with older ones on request. */
export async function automationHistory(el, a, tools) {
  const { api, demoTasks, ratings, dur, ICON, plural, esc } = tools;
  const r = a.run_record;
  const summary = [r ? `${r.completed} of ${r.of === 1 ? '1 finished run' : `the last ${r.of} finished runs`} completed` : '', r?.typical_ms != null ? `usually takes ${dur(r.typical_ms)}` : '', ratings].filter(Boolean).join(' · ');
  el.innerHTML = '<p class="faint small">Loading…</p>';
  // The sample data has no server behind it: its runs are its sample tasks.
  const page = async (before) => (demoTasks
    ? { more: null, entries: (a.run_ids ?? []).map((id) => demoTasks.find((t) => t.id === id)).filter(Boolean).map((t) => ({ kind: 'run', task_id: t.id, status: t.status, started_at: t.started_at, finished_at: t.finished_at, duration_ms: null, ran_by: [], files: null })) }
    : api(`/api/automations/${a.id}/timeline${before ? `?before=${encodeURIComponent(before)}` : ''}`));
  let entries = [];
  const show = async (before = null) => {
    const p = await page(before);
    if (!el.isConnected) return;
    const from = entries.length;
    entries = [...entries, ...p.entries];
    el.innerHTML = entries.length
      ? `${summary ? `<p class="muted small">${esc(summary)}</p>` : ''}<ul class="ah-list">${entries.map((x) => historyRow(x, tools)).join('')}</ul>
        ${p.more ? '<button class="btn small" type="button" data-older>Show older</button>' : ''}
        <p class="faint small">AI apps report tokens and cost per day, not per run. See Usage &amp; Costs for those.</p>`
      : `<div class="empty"><h3>Nothing yet</h3><p>Runs appear here, along with any that were missed or skipped and why.</p></div>`;
    el.querySelector('[data-older]')?.addEventListener('click', (e) => {
      e.target.disabled = true;
      show(p.more).catch((err) => { e.target.disabled = false; e.target.insertAdjacentHTML('afterend', `<p class="err-text small">${esc(err.message)}</p>`); });
    });
    if (from) el.querySelectorAll('.ah-list > li')[from]?.querySelector('button')?.focus();
  };
  try {
    await show();
  } catch (err) {
    el.innerHTML = `<p class="err-text small">${esc(err.message)}</p>`;
  }
}
