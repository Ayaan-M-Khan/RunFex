/** A task’s panel: how it’s going, what came of it, and what you can do with it. */
import { $, glide, toast } from '../core/dom.js';
import { dur, esc, plural, rel, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById } from '../core/logos.js';
import { md } from '../core/markdown.js';
import { askedOf } from './new-task.js';
import { bar, ETA_BASIS, etaInfo, pill } from './parts.js';
import { rateRow } from './ratings.js';
import { reviewSig, wayText } from './review.js';
import { doneSteps, endNote, leftChanges, recovery, taskStatus } from './tasks.js';

function taskPrompt(t) {
  const what = t.kind === 'session' ? 'what it was about and how much it used'
    : t.outcome ? 'how far it got and whether to run it again'
    : t.status === 'failed' ? 'why it failed and what I can do about it'
      : t.status === 'running' ? 'how it is going and when it should finish'
        : t.status === 'completed' ? 'what it did and anything I should follow up on'
          : 'when it will run and whether anything is blocking it';
  return `Look at task #${t.id} (“${t.name}” on ${t.tool_name}) and tell me ${what}.`;
}

/** The longest note on a task (server/util.js NOTE_MAX). */
const NOTE_MAX = 4000;

/** A reminder choice as a time:in an hour or three, or 9 am tomorrow or next Monday (this computer's time). */
function remindTime(choice, now = new Date()) {
  const d = new Date(now);
  if (choice === '1h' || choice === '3h') return new Date(d.getTime() + (choice === '1h' ? 1 : 3) * 3600_000);
  d.setHours(9, 0, 0, 0);
  if (choice === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (choice === 'monday') d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  else return null;
  return d;
}

const STAGE_STATE = {
  waiting: { icon: 'warn', text: 'Waiting for you' },
  pending: { icon: 'clock', text: 'Waiting' },
  running: { icon: null, text: 'Working…' },
  done: { icon: 'check', text: 'Done' },
  failed: { icon: 'x', text: 'Failed' },
  skipped: { icon: 'chevron', text: 'Skipped' },
};

/** Brings a part of the open task's panel into view, with focus there. */
function showInPanel(el) {
  if (!el) return;
  el.scrollIntoView({ behavior: glide(), block: 'start' });
  if (!el.matches('summary, button, a, input')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

export function createTaskPanel({
  S, api, load, openPanel, closeModal, ACTIONS, alertsPage, askAssistant, changes, nextToRateBtn, reviews, setTaskFilter,
  shell, standing, taskOf, TASKS, teams, toggleSelected, updateRecent,
}) {
  /** Keeps an open task panel current while the task changes, such as an AI team moving to its next stage. */
  async function refreshOpenTask() {
    const o = S.openTask;
    if (!o || !$('#modal-root .panel') || !S.data) return;
    const was = taskOf(o.id);
    // One that isn't in the state is old: only work still going changes by itself.
    const inState = S.data.tasks.some((x) => x.id === o.id);
    const t = inState || !was || !['running', 'queued', 'scheduled'].includes(was.status) ? was : await TASKS.find(o.id).catch(() => null);
    if (!t || S.openTask !== o) return;
    const sig = `${t.status}|${t.updated_at}|${t.progress}|${t.changes?.files ?? ''}|${reviewSig(t)}`;
    if (sig !== o.sig) openTask(t.id, { refresh: true });
  }

  let openTurn = 0;
  async function openTask(id, { refresh = false } = {}) {
    const turn = ++openTurn;
    let t;
    try {
      t = await TASKS.find(id);
    } catch (err) {
      if (err.status === 404) shell.recent.forget('task', Number(id));
      updateRecent();
      if (!refresh) toast(err.message, true);
      return;
    }
    // You've opened something else meanwhile, or closed the panel this would have redrawn.
    if (!t || turn !== openTurn || (refresh && S.openTask?.id !== t.id)) return;
    if (!refresh && !S.data.demo) {
      shell.recent.seen({ kind: 'task', id: t.id, name: t.name });
      updateRecent();
    }
    if (!refresh) alertsPage.taskOpened(t.id).catch(() => {}); // only whether alerts are read: the panel opens either way
    const scroll = refresh ? $('#modal-root .panel-body')?.scrollTop ?? 0 : 0;
    const open = [...document.querySelectorAll('#modal-root .tl-out details[open]')].map((el) => el.closest('.tl-out').id);
    const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
    const at = (iso) => iso && `${esc(when(iso))} <span class="faint">(${esc(rel(iso))})</span>`;
    const e = etaInfo(t);
    const session = t.kind === 'session';
    const mine = Boolean(t.runner);
    const canAsk = !S.data.demo && S.data.engine;
    const st = taskStatus(t);
    // Run again: an assistant task can go to an AI you pick this time, to compare; an AI team or Ask all runs the same way.
    // An AI team that stopped partway picks up where it stopped, keeping the steps it finished; or starts over.
    const pick = t.resume_from && !S.data.demo
      ? `<button class="btn primary" data-action="task-resume" data-id="${t.id}" title="${esc(`Keeps ${t.resume_from.kept.join(' and ')} from this attempt`)}">${ICON.play}Pick up from ${esc(t.resume_from.from)}</button>` : '';
    const again = !t.controls.includes('retry') ? ''
      : t.team ? `${pick}<button class="btn" data-action="task-retry" data-id="${t.id}">${pick ? 'Start over' : 'Run again'}</button>`
        : `<span class="retry-with"><button class="btn" data-action="task-retry" data-id="${t.id}">Run again</button>
            <select class="input" id="retry-engine" aria-label="Which AI runs it again"><option value="">${esc(S.data.engine_choice === 'auto' ? 'Automatic picks the AI' : 'With the same AI')}</option>
            ${S.data.engines.filter((x) => x.ready && (!t.folder || x.kind === 'cli')).map((x) => `<option value="${x.id}">With ${esc(x.label)}${x.id === t.runner ? ' (this time too)' : ''}</option>`).join('')}</select></span>`;
    // Work that didn't finish has these right under what happened, with what's left of it.
    const recover = S.data.demo ? '' : recovery(t, { esc, ICON, plural, again, asking: S.confirmRetry?.id === t.id ? S.confirmRetry : null });
    // Reuse what you asked: change it before running it again, or keep it as a saved prompt (an automation you run).
    const reuse = !t.controls.includes('retry') || !t.description ? ''
      : `${t.team?.mode === 'compare' ? '' : `<button class="btn ghost" data-action="task-edit-again" data-id="${t.id}">${ICON.pencil}Edit and run again</button>`}
        <button class="btn ghost" data-action="task-to-automation" data-id="${t.id}">${ICON.repeat}Save as automation</button>`;
    const removing = S.confirmTaskDelete === t.id;
    const gone =['this task', t.has_result && 'its result', t.changes && 'its list of changed files'].filter(Boolean);
    const del = !t.controls.includes('delete') || S.data.demo ? ''
      : removing ? `<div class="callout err inline del-confirm"><span class="grow">Delete ${gone.length > 1 ? `${gone.slice(0, -1).join(', ')} and ${gone.at(-1)}` : gone[0]}? It can’t be undone.${t.folder ? ' The files in its folder stay as they are.' : ''}</span>
          <button class="btn small danger" data-action="confirm-task-delete" data-id="${t.id}">Delete</button><button class="btn small ghost" data-action="cancel-task-delete">Keep</button></div>`
        : `<button class="btn ghost" data-action="task-delete" data-id="${t.id}">${ICON.trash}Delete task</button>`;
    const controls = session
      ? t.resume && !S.data.demo
        ? `<p class="muted small">This is a ${esc(t.tool_name)} session on this computer, read from its logs. Resume opens it again in a new window, in its folder, continuing the conversation.</p>
          <div class="form-actions"><button class="btn" data-action="resume-session" data-id="${t.id}">${ICON.play}Resume in ${esc(t.tool_name)}</button><code class="resume-cmd">${esc(t.resume.command)}</code></div>`
        : `<p class="muted small">This is a ${esc(t.tool_name)} session on this computer, read from its logs. ${t.resume_why ? `${esc(t.resume_why)} ` : ''}Open ${esc(t.tool_name)} to continue it.</p>`
      : mine && !S.data.demo
        ? `<div class="form-actions">${t.controls.includes('cancel') ? `<button class="btn danger" data-action="task-cancel" data-id="${t.id}">Cancel task</button>` : t.stopping ? '<button class="btn" disabled>Stopping…</button>' : ''}
          ${recover ? '' : again}${reuse}${removing ? '' : del}</div>${removing ? del : ''}`
        : `<p class="faint small">${esc(t.tool_name)} doesn’t offer task controls through this app. Stop or restart the task where it runs.</p>
          ${removing ? del : `<div class="form-actions">${del}</div>`}`;
    openPanel(t.name, `
      <div class="pill-row">${pill(st.pill, st.label)}${session ? '<span class="tag">Session</span>' : ''}${mine ? `<span class="tag accent">Run by ${esc(t.runner_label)}</span>` : ''}
        ${S.data.demo ? '' : `<button type="button" class="btn small ghost pin-btn" data-action="task-pin" data-id="${t.id}" aria-pressed="${Boolean(t.pinned)}" title="${t.pinned ? 'Pinned: listed first on Tasks and kept by the clean-up in Privacy & data' : 'Pin: list it first on Tasks and keep it'}">${ICON.pin}${t.pinned ? 'Pinned' : 'Pin'}</button><button type="button" class="btn small ghost" data-action="task-report" data-id="${t.id}" title="Save everything about this task as a Markdown file">${ICON.download}Save report</button>`}
        ${t.follows ? `<span class="faint small">Follows up on ${S.data.demo && !taskOf(t.follows.id) ? `“${esc(t.follows.name)}”` : `<button class="link" data-action="open-task" data-id="${t.follows.id}">${esc(t.follows.name)}</button>`}</span>` : ''}</div>
      ${endNote(t, { esc, copy: shell.copyButton })}${recover}
      ${t.step && t.status === 'running' ? `<p class="now-step"><span class="faint">Now:</span> ${esc(t.step)}</p>` : ''}
      ${t.step && t.status === 'queued' ? `<p class="now-step faint">${esc(t.step)}</p>` : ''}
      ${t.progress != null && t.status !== 'completed' ? `<div class="meter flat"><div class="meter-top"><span class="muted">Progress</span><b>${Math.round(t.progress)}%</b></div>${bar(t.progress, t.stalled ? 'err' : 'info')}</div>` : ''}
      ${e ? `<div class="callout ${e.cls === 'err' ? 'err' : e.cls === 'warn' ? 'warn' : 'info'}"><b>${esc(e.text)}</b>${e.basis ? `, ${esc(e.basis)}` : ''}.</div>` : ''}
      <dl class="detail-grid">
        ${row('Tool', esc(t.tool_name))}
        ${row('Folder', t.folder && `<code>${esc(t.folder)}</code>${S.data.desktop_app && !S.data.demo ? ` <button class="link" data-action="open-task-folder" data-id="${t.id}">${ICON.folder}Open</button>` : ''}${session ? '' : `<div class="faint small">${t.isolation ? esc(wayText(t.isolation, Boolean(t.team))) : t.team ? t.team.stages.some((s) => ['tester', 'writer'].includes(s.role)) ? 'The builder and the extra roles may change files; the others only read them' : 'The builder may change files; the others only read them' : t.access === 'git' ? 'May read files and run git commands only' : 'May read and change files, no commands'}</div>`}`)}
        ${row('Why this AI', t.route_why && esc(t.route_why))}
        ${row('Handed over', t.handoff && esc(t.handoff))}
        ${row('Started', at(t.started_at))}
        ${row('Expected finish', t.status === 'running' && t.eta_at && `${at(t.eta_at)}<div class="faint small">${esc(ETA_BASIS[t.eta_source] ?? '')}</div>`)}
        ${row('Usually takes', t.typical_ms && esc(dur(t.typical_ms)))}
        ${row('Scheduled for', t.scheduled_for && esc(when(t.scheduled_for)))}
        ${row(session ? 'Last active' : 'Finished', (session ? t.updated_at : t.finished_at) && esc(when(session ? t.updated_at : t.finished_at)))}
        ${row(session ? 'Length' : 'Took', (session ? t.started_at : t.finished_at && t.started_at) && esc(dur(Date.parse(session ? t.updated_at : t.finished_at) - Date.parse(t.started_at))))}
        ${session || (t.finished_at && when(t.finished_at) === when(t.updated_at)) ? '' : row('Last update', esc(when(t.updated_at)))}
      </dl>
      ${reviews.section(t)}
      ${noteSection(t)}
      ${tagSection(t)}
      ${t.team ? `<div id="team-sum">${S.data.demo ? teams.section(t.demo_summary) : ''}</div>${teamTimeline(t)}` : ''}
      <div class="section" id="task-detail">${t.description ? `<h4>${t.team ? 'Goal' : mine ? 'Instructions' : session ? 'Details' : 'Description'}</h4><p class="pre">${esc(t.description)}</p>` : ''}</div>
      ${canAsk ? `<div class="form-actions"><button class="btn" data-action="ask-task" data-id="${t.id}">${ICON.chat}Ask the assistant about this</button></div>` : ''}
      ${mine && !S.data.demo && t.controls.includes('follow_up') ? followUpForm(t) : ''}
      <div class="section"><h4>Controls</h4>${controls}</div>`, { focus: !refresh });
    const shown = { id: t.id, sig: `${t.status}|${t.updated_at}|${t.progress}|${t.changes?.files ?? ''}|${reviewSig(t)}` };
    S.openTask = shown;
    const restore = () => {
      for (const id of open) document.querySelector(`#${id} details`)?.setAttribute('open', '');
      const body = $('#modal-root .panel-body');
      if (body && refresh) body.scrollTop = scroll;
    };
    // The demo can't read a folder, so its sample task brings its changes with it.
    if (S.data.demo && t.demo_changes) $('#task-detail')?.insertAdjacentHTML('beforebegin', changes.section(t.demo_changes, t));
    if (S.data.demo && t.demo_standing) $('#task-detail')?.insertAdjacentHTML('afterend', standing.taskSection(t.standing, t.demo_standing));
    if (S.data.demo || (!t.has_result && !t.team && !t.changes && !t.standing && !(mine && t.folder))) return restore();
    try {
      const detail = await api(`/api/tasks/${t.id}`);
      if (S.openTask !== shown) return; // closed, or drawn again meanwhile: that one fills itself in
      // Each AI's part can be rated on its own: each answer in Ask all, and in an AI team each AI's plan, work, review
      // and diagnosis, at the first step where it did that part (a builder's fixes are part of its work).
      const sum = $('#team-sum');
      if (sum) sum.innerHTML = teams.section(detail.team_summary);
      const rateable = detail.rateable ?? [];
      const offered = new Set();
      for (const s of detail.detail?.stages ?? []) {
        const box = document.getElementById(`tl-out-${s.key}`);
        const part = t.team?.mode === 'compare' ? (String(s.key).startsWith('answer-') ? 'answer' : null) : s.role;
        const key = `${part}:${s.engine}`;
        const can = part && s.status === 'done' && !s.kept && !offered.has(key) && rateable.some((x) => x.part === part && x.engine === s.engine);
        if (can) offered.add(key);
        const rateHere = can ? rateRow(t.id, part, s.engine, s.engine_label, detail.ratings?.[key]) : '';
        // A check step's output is what the command printed, shown as it is; an AI's is Markdown.
        if (box && s.output) {
          box.innerHTML = s.role === 'check'
            ? `<details><summary>What the check printed</summary><pre class="code check-out">${esc(s.output)}</pre>${shell.copyButton(s.output)}</details>`
            : `<details><summary>What ${esc(s.engine_label)} wrote</summary><div class="md tl-md">${md(s.output)}</div>${shell.copyButton(s.output)}</details>${rateHere}`;
        } else if (box && rateHere) box.innerHTML = rateHere;
      }
      const box = $('#task-detail');
      if (box && detail.result) {
        box.insertAdjacentHTML('beforebegin', `<div class="section"><h4>Result${t.runner ? ` <span class="tag ai-tag" title="Written by an AI model. Check anything important before relying on it.">AI-generated · ${esc(t.runner_label)}</span>` : ''}</h4>
          <div class="result md" id="task-result">${md(detail.result)}</div>
          <pre id="task-result-raw" hidden>${esc(detail.result)}</pre>
          <div class="form-actions"><button class="btn small" data-action="copy" data-target="task-result-raw">Copy result</button>
            <button class="btn small" data-action="save-result" data-name="${esc(t.name)}">${ICON.download}Save as file</button></div>
          ${(() => {
            // Rate the AI that did an assistant task, or that combined Ask all's answers; an AI team's parts are rated above.
            const part = !t.team ? 'result' : t.team.mode === 'compare' ? 'combined' : null;
            const who = part ? rateable.find((x) => x.part === part)?.engine : null;
            return who ? rateRow(t.id, part, who, S.data.engines.find((e) => e.id === who)?.label ?? t.runner_label ?? who, detail.ratings?.[`${part}:${who}`]) : '';
          })()}${nextToRateBtn(t.id)}</div>`);
      }
      if (box && detail.changes) box.insertAdjacentHTML('beforebegin', changes.section(detail.changes, t));
      else if (box && mine && t.folder && !t.isolation && t.started_at && (t.status === 'failed' || t.status === 'completed')) box.insertAdjacentHTML('beforebegin', changes.missing());
      if (box) box.insertAdjacentHTML('afterend', standing.taskSection(t.standing, detail.standing));
      restore();
    } catch (err) {
      if (!refresh) toast(err.message, true);
    }
  }

  /** Continue a finished task: the new one runs the same way and sees this one's request and result. */
  function followUpForm(t) {
    const how = t.team?.mode === 'compare' ? 'an Ask all task' : t.team ? `an AI team task${t.team.folder ? ' in the same folder' : ''}` : 'a task';
    const hint = t.status === 'failed'
      ? 'Say what to change, for example a simpler approach or more detail on the goal.'
      : t.team?.folder ? 'For example: “Now add tests for the new code.”' : 'For example: “Make it shorter” or “Turn this into a checklist.”';
    // After Ask all you can go on with one of the AIs that answered, building on its own answer.
    const answered = t.team?.mode === 'compare' ? t.team.stages.filter((s) => s.key.startsWith('answer-') && s.status === 'done' && S.data.engines.some((e) => e.id === s.engine && e.ready)) : [];
    const withWho = answered.length ? `<label class="follow-with"><span class="faint small">Go on with</span>
        <select class="input" name="engine" id="fu-engine" aria-label="Who goes on with it"><option value="">All of them again (Ask all)</option>
        ${answered.map((s) => `<option value="${esc(s.engine)}">${esc(s.engine_label)}, from its own answer</option>`).join('')}</select></label>` : '';
    return `<form class="section follow-form" data-form="follow-up" data-id="${t.id}">
      <h4>${t.status === 'failed' ? 'Try again differently' : 'Continue from here'}</h4>
      ${withWho}
      <div class="follow-row"><textarea class="input" id="fu-text" name="text" rows="2" maxlength="2000" required placeholder="${esc(hint)}" aria-label="What should happen next"></textarea>
        <button class="btn primary" type="submit">${ICON.send}<span>Continue</span></button></div>
      <span class="help">Starts ${answered.length ? 'an Ask all task, or a task with the AI you pick,' : how} that builds on this ${t.status === 'failed' ? 'attempt' : 'result'}.${t.review?.id && t.review.state === 'open' ? ' It goes on in the same separate copy. What you rejected stays out and can’t be brought back after that.' : ''}</span>
      <div class="error-text" data-error></div>
    </form>`;
  }

  /**
   * Your own note on a task, in its panel. What you're typing survives the panel redrawing (a running task's panel
   * refreshes as it reports progress) until you save it or open another task.
   */
  function noteSection(t) {
    if (S.data.demo) return t.note ? `<div class="section task-note"><h4>Your note</h4><p class="pre">${esc(t.note)}</p></div>` : '';
    const draft = S.noteDraft?.id === t.id ? S.noteDraft.text : null;
    const text = draft ?? t.note ?? '';
    return `<div class="section task-note"><h4><label for="task-note">Your note</label></h4>
      <textarea class="input" id="task-note" data-id="${t.id}" rows="${Math.min(8, Math.max(2, text.split('\n').length))}" maxlength="${NOTE_MAX}" placeholder="Anything to remember about this. Only you see it, and it’s never sent to an AI." aria-describedby="note-state">${esc(text)}</textarea>
      <div class="form-actions"><button type="button" class="btn small" data-action="save-note" data-id="${t.id}">Save note</button><span class="faint small" id="note-state" aria-live="polite">${draft != null && draft !== (t.note ?? '') ? 'Not saved yet' : 'Ctrl+Enter saves'}</span></div></div>`;
  }

  /**
   * Your tags and a reminder, in a task's panel. Tags (up to 5) group tasks on Tasks; a reminder is an alert at the time
   * you pick. Both stay on this computer and are never sent to an AI.
   */
  function tagSection(t) {
    const tags = t.tags ?? [];
    const chips = tags.map((g) => `<span class="tag-chip">${ICON.tag}${esc(g)}${S.data.demo ? '' : `<button type="button" class="tag-x" data-action="tag-remove" data-id="${t.id}" data-tag="${esc(g)}" aria-label="Remove the tag ${esc(g)}">×</button>`}</span>`).join('');
    if (S.data.demo) return tags.length ? `<div class="section"><h4>Tags</h4><div class="tag-list">${chips}</div></div>` : '';
    const known = [...new Set([...(TASKS.choices()?.tags ?? []).map((g) => g.tag), ...S.data.tasks.flatMap((x) => x.tags ?? [])])].filter((g) => !tags.includes(g)).slice(0, 30);
    const add = tags.length >= 5 ? '<span class="faint small">Up to 5 tags.</span>'
      : `<form class="tag-add" data-form="task-tag" data-id="${t.id}"><input class="input" name="tag" maxlength="24" placeholder="Add a tag" aria-label="Add a tag" list="tag-known" autocomplete="off" required><datalist id="tag-known">${known.map((g) => `<option value="${esc(g)}">`).join('')}</datalist><button class="btn small" type="submit">Add</button></form>`;
    const remind = t.remind_at
      ? `<span class="small">${ICON.bell}Reminder ${esc(when(t.remind_at))}</span><button type="button" class="btn small ghost" data-action="task-remind" data-id="${t.id}" data-when="none">Remove</button>`
      : `<label class="faint small" for="remind-pick">${ICON.bell}Remind me</label><select class="input remind-pick" id="remind-pick" data-remind="${t.id}">
          <option value="">Choose a time…</option><option value="1h">In an hour</option><option value="3h">In 3 hours</option><option value="tomorrow">Tomorrow at 9 am</option><option value="monday">Next Monday at 9 am</option></select>`;
    return `<div class="section task-tags"><h4>Tags and reminder</h4><div class="tag-list">${chips}${add}</div><div class="remind-row">${remind}</div></div>`;
  }

  /** The stages of an AI team task: who did each one, and how it went. */
  function teamTimeline(t) {
    // A check that waits for your OK, because the AI changed what its command runs.
    const waiting = !S.data.demo && t.team.stages.find((s) => s.status === 'waiting');
    const ask = waiting ? `<div class="callout warn check-ask"><span class="grow"><b>The check is waiting for you.</b> ${esc(waiting.note ?? '')}</span>
        <button class="btn small primary" data-action="check-answer" data-id="${t.id}" data-run="1">${ICON.play}Run the check</button>
        <button class="btn small ghost" data-action="check-answer" data-id="${t.id}" data-run="0">Skip it</button></div>` : '';
    // Steps skipped one after another for the same reason share a row, so the reason is said once.
    const stages = [];
    for (const s of t.team.stages) {
      const last = stages.at(-1);
      if (s.status === 'skipped' && !s.error && last?.skips && last.note === s.note) last.skips.push(s);
      else stages.push(s.status === 'skipped' && !s.error ? { note: s.note, skips: [s] } : s);
    }
    const skipRow = ({ note, skips }) => `<li class="tl skipped">
          <span class="tl-dot">${ICON.chevron}</span>
          <div class="min0">
            <div class="tl-head"><span class="tl-skips">${skips.map((s) => `<span><b>${esc(s.label)}</b> ${esc(s.role === 'check' ? 'RunFex runs your command' : s.engine_label)}</span>`).join('')}</span><span class="tl-meta">Skipped</span></div>
            ${note ? `<div class="faint small">${esc(note)}</div>` : ''}
            ${skips.map((s) => `<div class="tl-out" id="tl-out-${esc(s.key)}"></div>`).join('')}
          </div></li>`;
    return `<div class="section"><h4>${ICON.team} ${t.team.mode === 'compare' ? 'Every AI’s answer' : 'The team'}${t.team.check ? ` <span class="faint small">· check <code>${esc(t.team.check)}</code></span>` : ''}</h4>
      ${ask}
      <ol class="timeline">${stages.map((s) => {
        if (s.skips) return skipRow(s);
        const st = STAGE_STATE[s.status] ?? STAGE_STATE.pending;
        const took = s.started_at && s.finished_at ? ` · ${dur(Date.parse(s.finished_at) - Date.parse(s.started_at))}` : '';
        const verdict = s.status === 'done' && s.verdict
          ? (s.verdict === 'approve' ? 'Approved' : s.verdict === 'pass' ? 'Passed' : s.verdict === 'fail' ? 'Failed' : 'Asked for changes') : st.text;
        // A step that's working shows how long it has been at it, kept up to date while the panel is open.
        const since = s.status === 'running' && s.started_at ? ` · <span data-since="${esc(s.started_at)}">${esc(dur(Date.now() - Date.parse(s.started_at)))}</span>` : '';
        return `<li class="tl ${esc(s.status)}">
          <span class="tl-dot">${st.icon ? ICON[st.icon] : '<span class="spin"></span>'}</span>
          <div class="min0">
            <div class="tl-head">${s.role === 'check' ? `<span class="logo xs hue-brand">${ICON.check}</span>` : engineById(s.engine, s.engine_label)}<b>${esc(s.label)}</b><span class="faint">${esc(s.role === 'check' ? 'RunFex runs your command' : s.engine_label)}</span><span class="tl-meta ${s.verdict === 'changes' || s.verdict === 'fail' || s.status === 'waiting' ? 'warn-text' : ''}">${esc(verdict)}${esc(took)}${since}</span></div>
            ${s.note ? `<div class="faint small">${esc(s.note)}</div>` : ''}${s.given ? `<div class="faint small">${esc(s.given)}</div>` : ''}${s.error ? `<div class="err-text small">${esc(s.error)}${shell.copyButton(s.error, 'Copy error')}</div>` : ''}
            <div class="tl-out" id="tl-out-${esc(s.key)}"></div>
          </div></li>`;
      }).join('')}</ol></div>`;
  }

  /** Runs a task that failed again, from an alert. One that may have left changes behind asks first. True once it started. */
  async function retryTask(id) {
    const t = await TASKS.find(id);
    if (!t || t.status !== 'failed') {
      toast('That task isn’t waiting to run again any more.', true);
      await load({ force: true });
      return false;
    }
    if (leftChanges(t)) {
      S.confirmRetry = { id: t.id };
      await openTask(t.id);
      $('.recover-ask .btn')?.focus();
      return false;
    }
    await ACTIONS['task-retry']({ dataset: { id: t.id } });
    return true;
  }

  /** Before running again on top of what an attempt may have changed: the panel asks (features/tasks.js recovery). */
  async function askRetry(t, how) {
    S.confirmRetry = { id: t.id, ...how };
    await openTask(t.id, { refresh: true });
    $('.recover-ask .btn')?.focus();
  }

  /** A task's panel at one of the files it changed, open. */
  async function openTaskFile(id, file) {
    await openTask(id);
    const box = changes.reveal(id, file);
    if (box) showInPanel(box.querySelector('summary'));
  }

  const forms = {
    async 'follow-up'(fd, form) {
      // After Ask all, "Go on with" picks one of the AIs that answered; empty asks them all again.
      const r = await api(`/api/tasks/${form.dataset.id}/follow-up`, { method: 'POST', body: { text: fd.text, ...(fd.engine ? { engine: fd.engine } : {}) } });
      const who = r.runner && S.data.engines.find((x) => x.id === r.runner)?.label;
      toast(r.status === 'queued' ? 'Follow-up queued. It starts when it’s next in line.' : `Follow-up started${who ? ` with ${who}` : ''}`);
      setTaskFilter('all');
      await load({ force: true });
      openTask(r.task_id);
    },

    async 'task-tag'(fd, form) {
      const t = taskOf(form.dataset.id);
      if (!t) return;
      const r = await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: [...(t.tags ?? []), fd.tag] } });
      t.tags = r.tags;
      S.tasksStale = true;
      await openTask(t.id, { refresh: true });
      $('#modal-root .tag-add input')?.focus();
    },
  };

  const actions = {
    'open-task': (el) => {
      // In Select mode a row on Tasks selects rather than opens.
      if (S.selecting && S.page === 'tasks' && el.closest('#task-list')) return toggleSelected(Number(el.dataset.id));
      openTask(el.dataset.id);
    },

    'ask-task'(el) {
      const t = taskOf(el.dataset.id);
      closeModal();
      if (t) askAssistant(taskPrompt(t));
    },

    /** Cloud sync's nudge: keep RunFex in the tray (and start it at sign-in) so backups keep going. */
    async 'keep-running'(el) {
      el.disabled = true;
      const login = el.dataset.login === '1';
      await api('/api/settings', { method: 'PUT', body: { desktop: { keep_running: true, ...(login ? { open_at_login: true } : {}) } } });
      toast(login ? 'RunFex keeps running in the tray and starts when you sign in' : 'RunFex keeps running in the tray when you close its window');
      await load({ force: true });
    },

    async 'task-cancel'(el) {
      el.disabled = true;
      await api(`/api/tasks/${el.dataset.id}/cancel`, { method: 'POST' });
      toast('Asked it to stop');
      await load({ force: true }); // the panel stays open and says when it has stopped
      openTask(el.dataset.id, { refresh: true });
    },
    async 'task-retry'(el) {
      const t = taskOf(el.dataset.id);
      const engine = (el.dataset.sure ? S.confirmRetry?.engine : $('#retry-engine')?.value) || null;
      if (!el.dataset.sure && t && leftChanges(t)) return askRetry(t, { engine });
      el.disabled = true;
      const r = await api(`/api/tasks/${el.dataset.id}/retry`, { method: 'POST', body: engine ? { engine } : {} });
      const who = r.runner && S.data.engines.find((x) => x.id === r.runner)?.label;
      toast(r.status === 'queued' ? 'Queued to run again. It starts when a running task finishes.' : `Started again${who ? ` with ${who}` : ''}`);
      closeModal();
      await load({ force: true });
      if (r.task_id) openTask(r.task_id);
    },
    /** Your answer when a team's check waits for your OK: run it, or skip it. */
    async 'check-answer'(el) {
      el.disabled = true;
      try {
        await api(`/api/tasks/${el.dataset.id}/check`, { method: 'POST', body: { run: el.dataset.run === '1' } });
        toast(el.dataset.run === '1' ? 'Running the check' : 'Check skipped; the team carries on without it');
      } finally {
        // Redrawn either way: if the question was already answered or timed out, the panel shows what happened.
        await load({ force: true });
        openTask(el.dataset.id, { refresh: true });
      }
    },

    /** Task panel: pins or unpins the task. */
    async 'tag-remove'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      const r = await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: (t.tags ?? []).filter((g) => g !== el.dataset.tag) } });
      t.tags = r.tags;
      S.tasksStale = true;
      await openTask(t.id, { refresh: true });
      ($('#modal-root .tag-x') ?? $('#modal-root .tag-add input'))?.focus();
    },
    async 'task-remind'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      const at = el.dataset.when === 'none' ? null : remindTime(el.dataset.when);
      const r = await api(`/api/tasks/${t.id}/remind`, { method: 'PUT', body: { at: at ? at.toISOString() : null } });
      t.remind_at = r.remind_at;
      S.tasksStale = true;
      await openTask(t.id, { refresh: true });
      toast(r.remind_at ? `Reminder set for ${when(r.remind_at)}. It comes as an alert${S.data.desktop_app ? ' and a Windows notification' : ''}.` : 'Reminder removed');
      $('#modal-root #remind-pick, #modal-root [data-action="task-remind"]')?.focus();
    },
    async 'task-pin'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      el.disabled = true;
      try {
        const r = await api(`/api/tasks/${t.id}/pin`, { method: 'PUT', body: { pinned: !t.pinned } });
        t.pinned = r.pinned;
        S.tasksStale = true;
        await openTask(t.id, { refresh: true });
        $('#modal-root [data-action="task-pin"]')?.focus();
        toast(r.pinned ? 'Pinned. It’s listed first on Tasks and kept by the clean-up.' : 'Unpinned');
      } catch (err) {
        el.disabled = false;
        toast(err.message, true);
      }
    },
    /** Task panel: saves your note (empty removes it). */
    async 'save-note'(el) {
      const box = $('#task-note');
      const t = taskOf(el.dataset.id);
      if (!box || !t) return;
      el.disabled = true;
      try {
        const r = await api(`/api/tasks/${t.id}/note`, { method: 'PUT', body: { note: box.value } });
        t.note = r.note;
        S.noteDraft = null;
        S.tasksStale = true;
        const state = $('#note-state');
        if (state) state.textContent = r.note ? 'Saved' : 'Note removed';
      } catch (err) {
        toast(err.message, true);
      } finally {
        el.disabled = false;
      }
    },
    /** An AI team that stopped partway: a new attempt that keeps the steps it finished and starts where it stopped. */
    async 'task-resume'(el) {
      const t = taskOf(el.dataset.id);
      if (!el.dataset.sure && t && leftChanges(t, { resume: true })) return askRetry(t, { resume: true });
      el.disabled = true;
      const r = await api(`/api/tasks/${el.dataset.id}/retry`, { method: 'POST', body: { resume: true } });
      toast(r.kept?.length ? `Picking up where it stopped, keeping ${r.kept.join(' and ')}` : 'Started again from the beginning');
      closeModal();
      await load({ force: true });
      if (r.task_id) openTask(r.task_id);
    },
    async 'task-retry-cancel'(el) {
      S.confirmRetry = null;
      await openTask(el.dataset.id, { refresh: true });
      $('.recover .btn')?.focus();
    },
    /** What an attempt that didn't finish left behind: its result, or the last step or answer that finished. */
    'task-partial'(el) {
      const t = taskOf(el.dataset.id);
      const last = doneSteps(t ?? {}).at(-1);
      const at = $('#task-result') ?? (last && document.getElementById(`tl-out-${last.key}`));
      if (!at) return;
      const box = at.querySelector('details');
      if (box) box.open = true;
      showInPanel(box?.querySelector('summary') ?? at);
    },
    'task-review-files': () => showInPanel($('#modal-root .section.changes')),
    async 'task-copy-prompt'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      try {
        await navigator.clipboard.writeText(askedOf(t));
        toast('Copied what you asked');
      } catch {
        toast('Couldn’t copy. Select the text below and press Ctrl+C.', true);
      }
    },
    async 'task-delete'(el) {
      S.confirmTaskDelete = Number(el.dataset.id);
      await openTask(el.dataset.id, { refresh: true });
      $('#modal-root .del-confirm .btn.danger')?.focus();
    },
    'cancel-task-delete'() {
      const id = S.confirmTaskDelete;
      S.confirmTaskDelete = null;
      if (id) openTask(id, { refresh: true });
    },
    async 'confirm-task-delete'(el) {
      el.disabled = true;
      await api(`/api/tasks/${el.dataset.id}`, { method: 'DELETE' });
      S.confirmTaskDelete = null;
      TASKS.forget(el.dataset.id);
      shell.recent.forget('task', Number(el.dataset.id));
      closeModal();
      toast('Task deleted');
      await load({ force: true });
    },
    async 'open-task-folder'(el) {
      await api(`/api/tasks/${el.dataset.id}/open-folder`, { method: 'POST' });
    },
  };

  return { openTask, openTaskFile, refreshOpenTask, retryTask, forms, actions };
}
