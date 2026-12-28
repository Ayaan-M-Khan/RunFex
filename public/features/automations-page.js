/**
 * The Automations page: each automation, its form and running it now. Its schedule fields, blanks and history are in
 * features/automations.js.
 */
import { $, toast } from '../core/dom.js';
import { dur, esc, localDay, plural, rel, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import {
  automationHistory, blanksNote, comingUpCard, daysField, monthField, mountPreview, previewBlock, readBlanks, readSchedule,
  runBlanksForm, WEEKDAYS,
} from './automations.js';
import { askedOf } from './new-task.js';
import { rateRow, runRatingsText } from './ratings.js';
import { taskStatus } from './tasks.js';

const MODE_LABEL = { task: 'Assistant task', team: 'AI team', compare: 'Ask all' };
const scheduleText = (s) => (s.every === 'manual' ? 'When you run it' : s.every === 'once' ? `Once, ${s.date} at ${s.at}` : s.every === 'hour' ? `Every hour at :${s.at.slice(3)}` : s.every === 'day' ? `Every day at ${s.at}` : s.every === 'weekday' ? `Every weekday at ${s.at}` : `Every ${WEEKDAYS[s.day]} at ${s.at}`);
const AUTO_TEMPLATES = [
  { name: 'Look into a topic', mode: 'task', schedule: { every: 'manual' },
    prompt: 'Give me a short briefing on {{topic}} for {{audience}}: what it is, why it matters, the main options and their trade-offs, and what to read next.' },
  { name: 'Explain a project', mode: 'task', schedule: { every: 'manual' },
    prompt: 'Read the project in this folder and write a short guide to it: what it does, how it’s organized, how to run it, and anything that looks unfinished or risky.' },
  { name: 'Weekly usage report', mode: 'task', schedule: { every: 'week', at: '09:00', day: 1 },
    prompt: 'Summarize last week’s AI usage by tool: tokens, cost where reported, and plan limits. Flag anything close to a budget or limit, and suggest where to cut back.' },
  { name: 'Morning briefing', mode: 'task', schedule: { every: 'weekday', at: '08:30' },
    prompt: 'Give me a short briefing: what ran since yesterday, anything that failed and why, and what is scheduled next. Five bullets at most.' },
  { name: 'Second opinions', mode: 'compare', schedule: { every: 'week', at: '16:00', day: 5 },
    prompt: 'What are three practical ways I could get more out of the AI tools I use for coding? Be concrete and skip the obvious.' },
  { name: 'Project check-up', mode: 'team', schedule: { every: 'week', at: '17:00', day: 5 },
    prompt: 'Review this project for out-of-date docs, obvious bugs and leftover TODOs. Fix the small, safe things and list the rest.' },
];

export function createAutomationsPage({
  S, api, load, renderPage, openPanel, closeModal, openTask, recentChips, reviews, sending, taskOf,
}) {
  function autoCard(a) {
    const d = S.data;
    const dis = d.demo ? 'disabled' : '';
    const last = a.last_task;
    const lastStatus = last ? taskStatus(last) : null;
    const confirm = S.confirmAuto === a.id;
    // A saved prompt runs only when you start it, and a one-time automation that ran is done: neither has an on/off switch.
    const state = a.manual ? '<span class="tag">Saved prompt</span>' : a.done ? '<span class="tag">Ran once</span>'
      : `<label class="switch mini" title="${a.enabled ? 'On' : 'Paused'}"><input type="checkbox" data-auto-toggle="${a.id}" ${a.enabled ? 'checked' : ''} ${dis} aria-label="${esc(a.name)} is ${a.enabled ? 'on' : 'paused'}"></label>`;
    const next = a.manual ? '<span class="faint">When you choose Run now</span>'
      : a.done ? '<span class="faint">None: it ran once. Edit it to give it a new time.</span>'
        : !a.enabled || !a.next_run_at ? '<span class="faint">Paused</span>'
          : d.automations_paused ? `<span class="faint" title="${esc(when(a.next_run_at))}">Paused with all automations</span>`
            : `<span title="${esc(when(a.next_run_at))}">${esc(when(a.next_run_at))}</span>${a.skipped ? ' <span class="tag">One run skipped</span>' : ''}`;
    // A repeating automation that's on can skip its next run (and take that back).
    const canSkip = !d.demo && !a.manual && !a.done && a.enabled && a.next_run_at && !d.automations_paused && a.schedule?.every !== 'once';
    const skip = !canSkip ? '' : a.skipped
      ? `<button class="btn small ghost" data-action="skip-run" data-id="${a.id}" data-undo="1" title="Run at its usual next time again">Don’t skip</button>`
      : `<button class="btn small ghost" data-action="skip-run" data-id="${a.id}" title="Leave out its next run; it runs the time after">${ICON.chevron}Skip next run</button>`;
    return `<div class="auto ${a.enabled && !a.done && !(d.automations_paused && !a.manual) ? '' : 'off'}">
      <div class="auto-head">
        <span class="auto-ico">${ICON[a.mode === 'team' ? 'team' : a.mode === 'compare' ? 'chat' : 'repeat']}</span>
        <div class="min0"><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.schedule_text)} · ${esc(a.mode_label)}</div></div>
        ${state}
      </div>
      <div class="auto-main">
      <p class="auto-prompt">${esc(a.prompt)}</p>
      ${a.folder ? `<div class="faint small auto-folder">${ICON.folder}<code>${esc(a.folder)}</code>${a.isolation_label ? ` · ${esc(a.isolation_label)}` : ''}</div>` : ''}
      ${last?.rate && !d.demo ? `<div class="auto-rate">${rateRow(last.id, last.rate.part, last.rate.engine, last.rate.engine_label, last.rate.current)}</div>` : ''}
      ${a.last_error ? `<div class="callout warn small">${esc(a.last_error)}</div>` : ''}
      <div class="auto-actions">
        ${confirm
          ? `<span class="small err-text">Delete this automation? Tasks it already ran stay.</span><button class="btn small danger" data-action="confirm-delete-automation" data-id="${a.id}">Delete</button><button class="btn small ghost" data-action="cancel-delete-automation">Keep</button>`
          : `<button class="btn small" data-action="run-automation" data-id="${a.id}" ${dis || (d.engine ? '' : 'disabled')}>${ICON.play}Run now${a.blanks?.length ? '…' : ''}</button>
             ${skip}
             ${a.run_ids?.length || a.last_run_at || a.last_error ? `<button class="btn small ghost" data-action="automation-history" data-id="${a.id}">${ICON.clock}History${a.run_ids?.length ? ` <span class="num faint">${a.run_ids.length}</span>` : ''}</button>` : ''}
             <button class="btn small ghost" data-action="edit-automation" data-id="${a.id}" ${dis}>${ICON.pencil}Edit</button>
             <span class="auto-icons"><button class="btn small ghost icon-btn" data-action="duplicate-automation" data-id="${a.id}" aria-label="Duplicate ${esc(a.name)}" title="Duplicate: a copy to change" ${dis}>${ICON.copy}</button>
             <button class="btn small ghost icon-btn" data-action="delete-automation" data-id="${a.id}" aria-label="Delete ${esc(a.name)}" title="Delete" ${dis}>${ICON.trash}</button></span>`}
      </div>
      </div>
      <dl class="auto-meta">
        <div><dt>Next run</dt><dd>${next}</dd></div>
        <div><dt>Last run</dt><dd>${last ? `<button class="link" data-action="open-task" data-id="${last.id}">${esc(lastStatus?.label ?? last.status)} · ${esc(rel(a.last_run_at))}</button>` : a.last_run_at ? esc(rel(a.last_run_at)) : '<span class="faint">Not yet</span>'}</dd></div>
        ${a.run_record ? `<div class="wide"><dt>${a.run_record.of > 1 ? `Last ${a.run_record.of} runs` : 'Its run'}</dt><dd><span class="${a.run_record.completed < a.run_record.of ? 'warn-text' : ''}">${a.run_record.completed} of ${a.run_record.of} completed</span>${a.run_record.typical_ms != null ? ` · usually ${esc(dur(a.run_record.typical_ms))}` : ''}</dd></div>` : ''}
        ${a.then ? `<div class="wide" title="When a run completes, it starts this one"><dt>Then runs</dt><dd>${esc(a.then.name)}</dd></div>` : ''}
        ${runRatingsText(a.run_ratings) ? `<div class="wide"><dt>Your ratings</dt><dd id="auto-rr-${a.id}">${esc(runRatingsText(a.run_ratings))}</dd></div>` : ''}
      </dl>
    </div>`;
  }

  /** An automation's History: its runs and the times it didn't run, from the server (features/automations.js). */
  function openAutomationHistory(id) {
    const a = S.data.automations?.find((x) => String(x.id) === String(id));
    if (!a) return;
    openPanel(`${a.name}: history`, '<div id="au-history"></div>', { wide: true });
    automationHistory($('#au-history'), a, { api, demoTasks: S.data.demo ? S.data.tasks : null, ratings: runRatingsText(a.run_ratings), taskStatus, esc, ICON, when, dur, plural });
  }

  function openAutomation(a = {}) {
    const s = a.schedule ?? { every: 'day', at: '09:00', day: 1 };
    const mode = a.mode ?? 'task';
    const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
    openPanel(a.id ? 'Edit automation' : 'New automation', `
      <form class="form" data-form="automation" ${a.id ? `data-id="${a.id}"` : ''}>
        <div class="field"><label for="au-name">Name</label><input class="input" id="au-name" name="name" maxlength="80" required value="${esc(a.name ?? '')}" placeholder="Weekly usage report"></div>
        <div class="field"><label for="au-prompt">What should it do each time?</label><textarea class="input" id="au-prompt" name="prompt" rows="5" maxlength="4000" required placeholder="Summarize last week’s AI usage and flag anything close to a limit.">${esc(a.prompt ?? '')}</textarea>
          <span class="help">Write it as you would for a one-off task. The AI starts fresh each run.</span>
          <span class="help" id="au-sends" aria-live="polite">${esc(sending.automationNote(mode))}</span>
          <span class="help">On a schedule it runs without you there, so RunFex uses only AIs whose sign-in covers that: an API key, a cloud provider, or a plan whose provider describes it.</span>
          <span class="help">For a part that changes, write a blank like {{topic}}: you’re asked for it each time you run it. {{date}} and {{weekday}} fill themselves in.</span>
          <span class="help au-found" id="au-found" aria-live="polite">${blanksNote(a.prompt ?? '', s.every, { esc })}</span></div>
        <div class="field"><label>How it runs</label>
          <div class="choice-row" role="radiogroup">${Object.entries(MODE_LABEL).map(([k, v]) => `<label class="choice"><input type="radio" name="mode" value="${k}" ${mode === k ? 'checked' : ''} data-auto-mode><span><b>${v}</b><span class="faint small block">${k === 'task' ? 'The best AI for it works alone' : k === 'team' ? 'Plan, build, review, fix' : 'Every AI answers, then a merge'}</span></span></label>`).join('')}</div></div>
        <div class="field" id="au-folder-field" ${mode === 'compare' ? 'hidden' : ''}><label for="au-folder">Folder to work in (optional)</label>
          <div class="folder-row"><input class="input" id="au-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result" value="${esc(a.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder" data-target="au-folder">${ICON.folder}Choose…</button></div>
          ${recentChips('au-folder')}
          <span class="help">With a folder, the AI can change files in it on every run; for git work (commit, push, pull), it runs git there instead, through GitHub Copilot or Claude Code. Use a folder you have a copy of, such as a git project.</span></div>
        ${reviews.modeField('au-way', 'au-folder', a.id ? a.isolation ?? null : a.isolation)}
        <label class="switch"><span><span class="switch-label">May use AIs billed per use</span><span class="faint small">When it runs by itself. Each run then costs money in your own account with that provider. Off: it waits rather than use one.</span></span><input type="checkbox" id="au-bill" name="may_bill" ${a.may_bill ? 'checked' : ''}></label>
        <div class="form-row">
          <div class="field"><label for="au-every">When it runs</label><select class="input" id="au-every" name="every" data-auto-every>
            ${opt('manual', 'Only when I run it', s.every)}${opt('once', 'Once, on a date', s.every)}${opt('hour', 'Every hour', s.every)}${opt('day', 'Every day', s.every)}${opt('weekday', 'Every weekday (Mon–Fri)', s.every)}${opt('week', 'Once a week', s.every)}${opt('days', 'On chosen days', s.every)}${opt('month', 'Once a month', s.every)}</select></div>
          ${monthField(s)}
          <div class="field" id="au-day-field" ${s.every === 'week' ? '' : 'hidden'}><label for="au-day">On</label><select class="input" id="au-day" name="day">${WEEKDAYS.map((w, i) => opt(i, w, s.day ?? 1)).join('')}</select></div>
          <div class="field" id="au-date-field" ${s.every === 'once' ? '' : 'hidden'}><label for="au-date">On</label><input class="input" id="au-date" name="date" type="date" min="${localDay()}" value="${esc(s.every === 'once' ? s.date : localDay())}"></div>
          <div class="field" id="au-at-field" ${s.every === 'manual' ? 'hidden' : ''}><label for="au-at" id="au-at-label">${s.every === 'hour' ? 'Minutes past the hour' : 'At'}</label><input class="input" id="au-at" name="at" type="time" value="${esc(s.at ?? '09:00')}"></div>
          ${daysField(s)}
        </div>
        ${(() => {
          // Then run: another automation starts when a run of this one completes (not when it fails).
          const others = (S.data.automations ?? []).filter((x) => x.id !== a.id);
          if (!others.length) return '';
          return `<div class="field"><label for="au-then">When a run completes, then run</label><select class="input" id="au-then" name="then_id">
            <option value="">Nothing</option>${others.map((x) => `<option value="${x.id}" ${a.then?.id === x.id ? 'selected' : ''} ${x.blanks?.length ? 'disabled' : ''}>${esc(x.name)}${x.blanks?.length ? ' (has blanks to fill in)' : ''}</option>`).join('')}</select>
            <span class="help">Only after a run that completes, and only while automations aren’t paused. Up to 5 in a row; a chain can’t come back round to itself.</span></div>`;
        })()}
        ${previewBlock({ ICON })}
        <div class="form-actions"><button class="btn primary" type="submit">${a.id ? 'Save changes' : `${ICON.repeat}Save automation`}</button>${a.id ? '' : '<span class="faint small">It starts at the next scheduled time. Use Run now to try it first.</span>'}</div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    const form = $('[data-form="automation"]');
    reviews.mountMode();
    mountPreview(form, { body: () => automationBody(form), api, esc, ICON, when });
    $('#au-name')?.focus();
  }

  /** What the automation form sends: to save it, and for its preview. */
  function automationBody(form) {
    const fd = Object.fromEntries(new FormData(form));
    // An assistant task or an AI team can work in a folder; Ask all gives a text result.
    const body = { name: fd.name, prompt: fd.prompt, mode: fd.mode, folder: fd.mode !== 'compare' ? fd.folder?.trim() || null : null, schedule: readSchedule(form) };
    body.isolation = body.folder ? reviews.modeOf('au-way').isolation : null; // undefined: the project's usual way
    body.may_bill = fd.may_bill === 'on';
    if ('then_id' in fd) body.then_id = fd.then_id ? Number(fd.then_id) : null;
    return body;
  }

  /** Starts an automation now, with its blanks filled in when it has any, and opens the task it started. */
  async function runAutomationNow(id, values = null) {
    const r = await api(`/api/automations/${id}/run`, { method: 'POST', ...(values ? { body: { values } } : {}) });
    if (values) closeModal();
    toast(r.status === 'queued' ? 'Queued. It starts when a running task finishes.' : 'Started. Follow it in Tasks.');
    await load({ force: true });
    if (r.task_id) openTask(r.task_id);
  }

  /** An automation’s own switch. */
  async function toggleAutomation(el) {
    try {
      const a = await api(`/api/automations/${el.dataset.autoToggle}`, { method: 'PATCH', body: { enabled: el.checked } });
      toast(a.enabled ? `On. Next run ${when(a.next_run_at)}` : 'Paused');
      await load({ force: true });
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
  }

  const views = {
    automations() {
      const d = S.data;
      const list = d.automations ?? [];
      const canEdit = !d.demo;
      const timed = list.filter((a) => !a.manual);
      const on = timed.filter((a) => a.enabled).length;
      const saved = list.length - timed.length;
      const paused = Boolean(d.automations_paused);
      const firstNext = timed.filter((a) => a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0]?.next_run_at;
      const ideas = AUTO_TEMPLATES.map((t, i) => ({ t, i })).filter(({ t }) => !list.some((a) => a.name === t.name));
      return `<div class="page-head"><div><h2>Automations</h2><p>Prompts that run on a schedule, once, or when you start them. Runs show in Tasks and alert you when done.</p></div>
        <div class="form-actions">${canEdit && timed.length ? `<button class="btn" data-action="pause-automations" aria-pressed="${paused}">${paused ? `${ICON.play}Resume all` : `${ICON.pause}Pause all`}</button>` : ''}
        ${canEdit ? `<button class="btn primary" data-action="new-automation">${ICON.plus}New automation</button>` : ''}</div></div>
        ${!d.demo && !d.engine ? sending.blocked(d) || '<div class="callout warn">Connect an AI app or add a Claude API key first. Automations need one to run.</div>' : ''}
        ${!d.demo && d.engine && on && !d.engines.some((e) => e.ready && !e.not_for?.scheduled) ? '<div class="callout warn">None of your AIs is signed in with something its provider clearly allows for work that runs by itself, so scheduled automations wait. Run now still works. <a href="#settings">See why in Settings</a>.</div>' : ''}
        ${paused ? `<div class="callout warn auto-paused">${ICON.pause}<span class="grow"><b>Automations are paused.</b> Nothing runs on a schedule until you resume them; runs that come due meanwhile are skipped. Saved prompts and Run now still work.</span>${canEdit ? '<button class="btn small" data-action="pause-automations">Resume all</button>' : ''}</div>` : ''}
        ${list.length ? `<p class="auto-summary">${[timed.length ? `${plural(timed.length, 'scheduled automation')} · ${paused ? 'all paused' : `${on} on`}${on && !paused ? ` · next run ${esc(rel(firstNext) ?? 'not scheduled')}` : ''}` : '', saved ? plural(saved, 'saved prompt') : ''].filter(Boolean).join(' · ')}</p>
          ${comingUpCard(d.coming_up, { esc, plural })}
          <section class="card autos">${list.map(autoCard).join('')}</section>` : ''}
        ${ideas.length ? `<section class="card">
          <div class="card-head"><h3>${list.length ? 'More ideas' : 'Start from an idea'}</h3><span class="aside">Edit any of them before saving</span></div>
          <div class="auto-ideas">${ideas.map(({ t, i }) => `<button class="auto-idea" data-action="new-automation" data-template="${i}" ${canEdit ? '' : 'disabled'}>
            <span class="auto-ico sm">${ICON[t.mode === 'team' ? 'team' : t.mode === 'compare' ? 'chat' : 'repeat']}</span>
            <span class="min0"><b>${esc(t.name)}</b><span class="faint small block">${esc(scheduleText(t.schedule))} · ${esc(MODE_LABEL[t.mode])}</span></span></button>`).join('')}</div>
        </section>` : ''}
        <p class="fine">Each run goes to the AI best suited to it. Times are this computer’s local time. Automations run while RunFex is open or in the tray. A run that was due while the app was closed is skipped rather than run late.</p>`;
    },
  };

  const forms = {
    async automation(fd, form) {
      const body = automationBody(form);
      const id = form.dataset.id;
      const a = await api(id ? `/api/automations/${id}` : '/api/automations', { method: id ? 'PATCH' : 'POST', body });
      closeModal();
      toast(a.manual ? 'Saved. Run it from here or with Ctrl+P whenever you need it.' : a.enabled && a.next_run_at ? `Saved. ${S.data.automations_paused ? 'Automations are paused; once resumed, it' : 'It'} runs ${when(a.next_run_at)}` : 'Saved');
      if (S.page !== 'automations') location.hash = '#automations';
      await load({ force: true });
    },
    async 'run-blanks'(fd, form) {
      await runAutomationNow(form.dataset.id, readBlanks(form));
    },
  };

  const actions = {
    'duplicate-automation'(el) {
      const a = S.data.automations?.find((x) => x.id === Number(el.dataset.id));
      if (!a) return;
      const { id, ...rest } = a;
      openAutomation({ ...rest, name: `${a.name} (copy)`.slice(0, 80), schedule: { ...a.schedule } });
    },

    async 'skip-run'(el) {
      el.disabled = true;
      const undo = el.dataset.undo === '1';
      const a = await api(`/api/automations/${el.dataset.id}/skip`, { method: 'POST', body: { undo } });
      toast(undo ? `It runs at its usual time again: ${when(a.next_run_at)}` : `Skipped. It next runs ${when(a.next_run_at)}`);
      await load({ force: true });
      $(`[data-action="skip-run"][data-id="${a.id}"]`)?.focus();
    },
    'task-to-automation'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      openAutomation({ name: t.name.slice(0, 80), prompt: askedOf(t), mode: t.team ? (t.team.mode === 'compare' ? 'compare' : 'team') : 'task', folder: t.folder ?? null, isolation: t.isolation, schedule: { every: 'manual' } });
    },

    'new-automation'(el) {
      const t = AUTO_TEMPLATES[Number(el.dataset.template)];
      openAutomation(t ? { ...t, schedule: { ...t.schedule } } : {});
    },
    'automation-history'(el) {
      openAutomationHistory(el.dataset.id);
    },
    'edit-automation'(el) {
      const a = S.data.automations?.find((x) => x.id === Number(el.dataset.id));
      if (a) openAutomation(a);
    },
    async 'run-automation'(el) {
      // A prompt with blanks asks for them first.
      const a = S.data.automations?.find((x) => x.id === Number(el.dataset.id));
      if (a?.blanks?.length) return openPanel(`Run ${a.name}`, runBlanksForm(a, { esc, ICON }), { center: true });
      el.disabled = true;
      await runAutomationNow(el.dataset.id);
    },
    'delete-automation'(el) {
      S.confirmAuto = Number(el.dataset.id);
      renderPage();
    },
    'cancel-delete-automation'() {
      S.confirmAuto = null;
      renderPage();
    },
    async 'confirm-delete-automation'(el) {
      await api(`/api/automations/${el.dataset.id}`, { method: 'DELETE' });
      S.confirmAuto = null;
      toast('Automation deleted');
      await load({ force: true });
    },

    async 'pause-automations'(el) {
      const pause = !S.data.automations_paused;
      el.disabled = true;
      await api('/api/settings', { method: 'PUT', body: { automations_paused: pause } });
      toast(pause ? 'Automations paused. Nothing runs on a schedule until you resume them.' : 'Automations resumed. Each runs at its next time from now.');
      await load({ force: true });
    },
  };

  return { openAutomation, openAutomationHistory, toggleAutomation, views, forms, actions };
}
