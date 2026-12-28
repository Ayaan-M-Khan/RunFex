/**
 * The Tasks page: each task’s row, the filters, tags, and doing something with several tasks at once. Which tasks there
 * are, a page at a time, is in features/tasks.js.
 */
import { $, focusSpot, toast } from '../core/dom.js';
import { esc, plural } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { writeStore } from '../core/store.js';
import { bar, emptyBlock, etaLine, pill, statusIcon, taskWhen } from './parts.js';
import { RATE_REASONS, ratedMark, rateRow } from './ratings.js';
import { reviewNote } from './review.js';
import { markTerms, reallyFailed, taskStatus } from './tasks.js';

/** Task filters you can land on (TASK_LABELS). */
export const TASK_FILTERS = ['all', 'pinned', 'running', 'upcoming', 'completed', 'failed', 'stopped', 'team', 'sessions', 'torate', 'notgood'];

const TASK_LABELS = { all: 'All', pinned: 'Pinned', running: 'Running', upcoming: 'Upcoming', completed: 'Completed', failed: 'Failed', stopped: 'Stopped', team: 'AI team', sessions: 'Sessions', torate: 'To rate', notgood: 'Rated Not good' };

/**
 * Above the Failed list: which AI or tool most of the failures came from and the errors that keep coming back, from
 * the failed tasks listed. Errors are matched on their first line with numbers left out, and shown as written.
 */
function failureInsights(list) {
  const failed = list.filter(reallyFailed);
  if (failed.length < 2) return '';
  const top = (key) => {
    const m = new Map();
    for (const t of failed) {
      const k = key(t);
      if (!k) continue;
      const cur = m.get(k.id) ?? { n: 0, label: k.label };
      cur.n++;
      m.set(k.id, cur);
    }
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 3);
  };
  const who = top((t) => ({ id: t.runner_label ?? t.tool_name, label: t.runner_label ?? t.tool_name }));
  const why = top((t) => {
    const line = String(t.error ?? '').split('\n')[0].trim();
    return line ? { id: line.toLowerCase().replace(/\d+/g, '#').slice(0, 120), label: line.length > 140 ? `${line.slice(0, 139)}…` : line } : null;
  }).filter((x) => x.n > 1);
  const li = (x) => `<li><span class="num">${x.n}×</span><span class="min0">${esc(x.label)}</span></li>`;
  return `<div class="fail-insights"><div><h4>Where they failed</h4><ul>${who.map(li).join('')}</ul></div>
    <div><h4>Errors that came back</h4>${why.length ? `<ul>${why.map(li).join('')}</ul>` : '<p class="faint small">Each failure had a different error.</p>'}</div>
    <p class="fine">From the ${plural(failed.length, 'failed task')} listed.</p></div>`;
}

/** Whether a task has a tag, case aside. */
const hasTag = (t, tag) => (t.tags ?? []).some((g) => g.toLowerCase() === tag.toLowerCase());

export function createTaskList({ S, api, load, renderPage, openCompare, reviews, shell, taskOf, TASKS }) {
  /** Sets the task filter; one you chose is remembered for next time. */
  function setTaskFilter(f) {
    S.taskFilter = TASK_FILTERS.includes(f) ? f : 'all';
    if (S.taskFilter !== 'torate') S.rateKept = null;
    S.tasksAt = 0;
    writeStore('acc-task-filter', S.taskFilter === 'all' ? null : S.taskFilter);
  }

  function taskRow(t, { compact = false, terms = [], match = null } = {}) {
    const session = t.kind === 'session';
    const prog = t.status === 'running' && t.progress != null;
    const st = taskStatus(t);
    // One status signal per row, at its end: what kind of work it is, its tags and your rating sit in the meta line.
    const kind = session ? 'Session' : t.runner_label ? `${esc(t.runner_label)}${t.follows ? ' · Follow-up' : ''}` : '';
    const tags = compact || !t.tags?.length ? '' : ` · <span class="row-tags">${ICON.tag}${t.tags.map((g) => `<span class="tag-chip sm">${esc(g)}</span>`).join('')}</span>`;
    return `<button class="row task-row${compact ? ' compact' : ''}" data-action="open-task" data-id="${t.id}">
      ${statusIcon(t)}
      <div class="row-main">
        <div class="row-title">${t.pinned ? `<span class="row-pin" role="img" aria-label="Pinned" title="Pinned">${ICON.pin}</span>` : ''}${markTerms(t.name, terms, esc)}</div>
        <div class="row-sub">${esc(t.tool_name)}${kind ? ` · ${kind}` : ''} · ${esc(taskWhen(t))}${t.step && (t.status === 'running' || t.status === 'queued') ? ` · ${esc(t.step)}` : ''}${t.changes?.files ? ` · ${plural(t.changes.files, 'file')} changed${t.changes.put_back ? (t.changes.put_back >= t.changes.files ? ', all put back' : `, ${t.changes.put_back} put back`) : ''}` : ''}${reviewNote(t, { plural })}${tags}${ratedMark(t.rated)}</div>
        ${prog ? `<div class="row-progress"><div>${bar(t.progress, t.stalled ? 'err' : 'info', true)}</div><span class="num">${Math.round(t.progress)}%</span>${compact ? '' : etaLine(t)}</div>` : ''}
        ${compact ? (session ? '' : etaLine(t)) : prog ? '' : etaLine(t)}
        ${match?.snippet ? `<div class="row-sub row-match"><span class="faint">${esc(match.where)}</span> ${markTerms(match.snippet, terms, esc)}</div>` : ''}
        ${t.note && !compact && match?.where !== 'Your note' ? `<div class="row-sub row-note">${ICON.note}<span class="ellipsis">${esc(t.note.split('\n')[0])}</span></div>` : ''}
        ${t.status === 'failed' && t.outcome !== 'cancelled' && t.error && !compact && match?.where !== 'Error' ? `<div class="row-sub${t.outcome ? '' : ' err-text'}">${esc(t.error)}</div>` : ''}
        ${!compact && S.page === 'tasks' && S.taskFilter === 'notgood' && t.rated?.down ? `<div class="row-sub row-why">${ICON.thumb}${t.rated.why?.length ? esc(t.rated.why.map((x) => RATE_REASONS[x] ?? x).join(' · ')) : 'No reason given'}</div>` : ''}
      </div>
      ${compact ? '' : pill(st.pill, st.label)}
    </button>`;
  }

  /** Tasks on one of its filters, with focus on that filter's chip. */
  function openTaskFilter(f) {
    setTaskFilter(f);
    const focusFilter = () => $(`[data-action="task-filter"][data-filter="${S.taskFilter}"]`)?.focus();
    if (location.hash === '#tasks') {
      renderPage();
      focusFilter();
    } else {
      // After the page's own hashchange handler has drawn Tasks.
      window.addEventListener('hashchange', focusFilter, { once: true });
      location.hash = '#tasks';
    }
  }

  /** The sample tasks in one of the filters. Your own come from the server (features/tasks.js). */
  function demoGroup(k) {
    const has = {
      all: () => true, pinned: (t) => t.pinned, running: (t) => t.status === 'running', upcoming: (t) => t.status === 'queued' || t.status === 'scheduled',
      completed: (t) => t.status === 'completed' && t.kind !== 'session', failed: reallyFailed, stopped: (t) => t.outcome, team: (t) => t.kind === 'team',
      sessions: (t) => t.kind === 'session', torate: (t) => t.to_rate, notgood: (t) => t.rated?.down > 0,
    };
    return S.data.tasks.filter(has[k] ?? has.all);
  }

  /** Tasks' filters, each with how many it has across everything RunFex keeps. */
  function taskChips() {
    const counts = S.data.demo ? Object.fromEntries(Object.keys(TASK_LABELS).map((k) => [k, demoGroup(k).length])) : TASKS.counts();
    return Object.entries(TASK_LABELS)
      // Shown only when there's something in it, except the one you're looking at.
      .filter(([k]) => S.taskFilter === k || !['pinned', 'stopped', 'team', 'sessions', 'torate', 'notgood'].includes(k) || counts?.[k])
      .map(([k, label]) => `<button class="chip" data-action="task-filter" data-filter="${k}" aria-pressed="${S.taskFilter === k}">${label}${counts?.[k] ? ` <span class="n num">${counts[k].toLocaleString()}</span>` : ''}</button>`).join('');
  }

  /** Your tags and reminders, to list only what has one. */
  function taskTagsHtml() {
    const d = S.data;
    // One chip per tag whatever its case on each task ("alpha" and "Alpha" are the same tag).
    const seen = new Map();
    if (d.demo) for (const g of d.tasks.flatMap((t) => t.tags ?? [])) seen.set(g.toLowerCase(), { tag: seen.get(g.toLowerCase())?.tag ?? g, n: (seen.get(g.toLowerCase())?.n ?? 0) + 1 });
    else for (const g of TASKS.choices()?.tags ?? []) seen.set(g.tag.toLowerCase(), g);
    const reminders = d.demo ? d.tasks.filter((t) => t.remind_at).length : TASKS.counts()?.reminders ?? 0;
    if (d.demo || TASKS.settled()) {
      if (S.taskTag) S.taskTag = seen.get(S.taskTag.toLowerCase())?.tag ?? null;
      if (!reminders) S.taskRemind = false;
    }
    const tags = [...seen.values()].map((x) => x.tag).sort((a, b) => a.localeCompare(b));
    if (!tags.length && !reminders) return '';
    const n = S.taskTag ? seen.get(S.taskTag.toLowerCase())?.n ?? 0 : 0;
    // With a tag picked: rename it, or take it off every task that has it.
    const manage = !S.taskTag || d.demo ? ''
      : S.tagEdit === 'rename' ? `<form class="tag-manage" data-form="tag-rename" data-tag="${esc(S.taskTag)}"><input class="input" name="to" value="${esc(S.taskTag)}" maxlength="24" required aria-label="New name for the tag ${esc(S.taskTag)}"><button class="btn small primary" type="submit">Rename</button><button class="btn small ghost" type="button" data-action="tag-manage" data-do="">Cancel</button><span class="err-text small" data-error></span></form>`
      : S.tagEdit === 'remove' ? `<span class="tag-manage" role="group"><span class="small">Take “${esc(S.taskTag)}” off ${plural(n, 'task')}?</span><button class="btn small danger" data-action="tag-remove-all">Remove</button><button class="btn small ghost" data-action="tag-manage" data-do="">Keep</button></span>`
      : `<span class="tag-manage"><button class="btn small ghost" data-action="tag-manage" data-do="rename">${ICON.pencil}Rename</button><button class="btn small ghost" data-action="tag-manage" data-do="remove">${ICON.trash}Remove from all</button></span>`;
    return `<div class="tag-filter" role="group" aria-label="Show tasks with a tag or a reminder">${tags.length ? `<span class="faint small">${ICON.tag}Tags</span>${tags.map((g) => `<button class="chip small" data-action="task-tag-filter" data-tag="${esc(g)}" aria-pressed="${S.taskTag === g}">${esc(g)}</button>`).join('')}` : ''}${reminders ? `<button class="chip small remind-chip" data-action="task-remind-filter" aria-pressed="${Boolean(S.taskRemind)}">${ICON.bell}Reminders <span class="n num">${reminders}</span></button>` : ''}${manage}</div>`;
  }

  /** The task list for the current filter and search, so typing in the search box only redraws the list. */
  function taskListHtml() {
    const d = S.data;
    const q = (S.taskQuery ?? '').trim();
    let list;
    let state = null;
    if (d.demo) {
      // The sample tasks are searched here, plainly.
      const low = q.toLowerCase();
      const all = demoGroup(S.taskFilter).filter((t) => (!S.taskTag || hasTag(t, S.taskTag)) && (!S.taskRemind || t.remind_at)
        && (!q || [t.name, t.tool_name, t.description, t.step, t.error, t.runner_label, t.note, ...(t.tags ?? [])].some((v) => v && String(v).toLowerCase().includes(low))));
      list = [...all.filter((t) => t.pinned), ...all.filter((t) => !t.pinned)];
    } else {
      state = TASKS.state();
      list = TASKS.tasks();
      if (!state.ready && !state.error) return '<div class="empty">Loading…</div>';
    }
    const terms = q ? state?.terms ?? [q] : [];
    // To rate: Good and Not good right in the list, so you can go down it without opening each task.
    const rateHere = S.taskFilter === 'torate' && !d.demo && !S.selecting;
    const sel = S.selecting && !d.demo;
    const row = (t) => {
      const html = taskRow(t, { terms, match: q && !d.demo ? TASKS.matchOf(t.id) : null });
      if (sel) return `<div class="sel-line ${S.selected?.has(t.id) ? 'on' : ''}"><label class="sel-box"><input type="checkbox" data-select-task="${t.id}" ${S.selected?.has(t.id) ? 'checked' : ''} aria-label="Select ${esc(t.name)}"></label>${html}</div>`;
      const r = rateHere ? t.rate ?? S.rateKept?.get(String(t.id)) : null;
      return r ? `<div class="notif-rated">${html}<div class="notif-rate">${rateRow(t.id, r.part, r.engine, r.engine_label, r.current)}</div></div>` : html;
    };
    const foot = d.demo ? '' : TASKS.foot();
    if (list.length) {
      const filtered = !d.demo && TASKS.filtered();
      const n = state?.total != null ? plural(state.total, 'task') : state?.more ? `The first ${list.length} matches` : plural(list.length, 'match').replace(/matchs$/, 'matches');
      const count = q || filtered ? `<p class="faint small search-count" role="status">${n}</p>` : '';
      const top = `${sel ? selectBar(list) : ''}${S.taskFilter === 'failed' && !q ? failureInsights(list) : ''}`;
      return `${top}${count}<div class="rows">${list.map(row).join('')}</div>${foot}`;
    }
    if (state?.error) return foot;
    const label = TASK_LABELS[S.taskFilter].toLowerCase();
    const clear = !d.demo && TASKS.filtered() ? '<button class="btn small" data-action="task-clear-all">Clear search and filters</button>' : '';
    if (q || clear) return emptyBlock('No matching tasks', `Nothing${S.taskFilter === 'all' ? '' : ` in ${label}`} matches ${q ? `“${q}”${clear && TASKS.filtered(true) ? ' with these filters' : ''}` : 'these filters'}.`, clear);
    return d.tasks.length
      ? S.taskFilter === 'torate' ? emptyBlock('Nothing waiting for your rating', 'Every finished task here has your Good or Not good.')
        : S.taskFilter === 'notgood' ? emptyBlock('Nothing rated Not good', 'Tasks you rate Not good, in any part, are listed here with what was wrong.') : emptyBlock(`No ${label} tasks`, 'Try another filter.')
      : emptyBlock('No tasks yet', 'Connect Claude Code, Codex, Gemini or GitHub Copilot to see their sessions, have your scripts report tasks, or start an assistant or AI team task.');
  }

  /** Selects or unselects one task in Select mode, keeping focus where it was. */
  function toggleSelected(id) {
    const onBox = document.activeElement?.dataset?.selectTask != null;
    S.selected.has(id) ? S.selected.delete(id) : S.selected.add(id);
    S.selDelete = false;
    refreshTaskList();
    $(onBox ? `[data-select-task="${id}"]` : `#task-list [data-action="open-task"][data-id="${id}"]`)?.focus();
  }

  /** Redraws the task list in place (search, selecting), keeping the rest of the page. */
  function refreshTaskList() {
    const box = $('#task-list');
    if (box && S.data) box.innerHTML = taskListHtml();
  }

  /**
   * Redraws what the server's answer changes on Tasks, where it stands: the page keeps its place, the search box and
   * whatever you're typing in are left alone, and keyboard focus stays on its control. `bar` also redraws More filters
   * while focus is in it, after you changed one.
   */
  function redrawTasks({ bar = false } = {}) {
    if (S.page !== 'tasks' || !S.data || $('#content')?.dataset.page !== 'tasks') return;
    const put = (sel, html, force = false) => {
      const el = $(sel);
      if (!el) return;
      const a = document.activeElement;
      const inside = el.contains(a) && a !== el;
      if (inside && !force && a.matches('input:not([type="checkbox"]), select')) return;
      const spot = inside ? focusSpot(el) : null;
      el.innerHTML = html;
      if (spot) (el.querySelectorAll(spot.sel)[spot.i] ?? el.querySelector(spot.sel))?.focus({ preventScroll: true });
    };
    const chips = $('#task-chips')?.scrollLeft ?? 0;
    put('#task-tags', taskTagsHtml()); // first: a tag that's gone stops filtering
    put('#task-chips', taskChips());
    if ($('#task-chips')) $('#task-chips').scrollLeft = chips;
    if (!S.data.demo) {
      put('#task-filters', TASKS.button());
      put('#task-more', TASKS.bar(), bar);
    }
    put('#task-list', taskListHtml());
    const waiting = !S.data.demo && TASKS.state().waiting;
    $('#task-list')?.setAttribute('aria-busy', String(waiting));
  }

  /**
   * Select mode on Tasks: what's selected and what you can do with it. Delete asks first and leaves out sessions and
   * work that's still going, which can't be deleted here.
   */
  function selectBar(list) {
    for (const id of S.selected) if (!taskOf(id)) S.selected.delete(id);
    const picked = pickedTasks();
    const n = picked.length;
    const deletable = picked.filter((t) => t.controls.includes('delete')).length;
    const allShown = list.length && list.every((t) => S.selected.has(t.id));
    if (S.selDelete && deletable) {
      return `<div class="sel-bar callout err inline" role="group" aria-label="Delete selected tasks"><span class="grow">Delete ${plural(deletable, 'task')} with ${deletable === 1 ? 'its' : 'their'} results? It can’t be undone.${deletable < n ? ` ${n - deletable} of those selected can’t be deleted (sessions and work still going) and stay.` : ''}</span>
        <button class="btn small danger" data-action="sel-delete">Delete</button><button class="btn small ghost" data-action="sel-delete-cancel">Keep</button></div>`;
    }
    return `<div class="sel-bar" role="group" aria-label="Selected tasks"><span class="grow small"><b class="num">${n}</b> selected</span>
      <button class="btn small ghost" data-action="sel-all">${allShown ? 'Select none' : `Select all ${list.length} shown`}</button>
      <button class="btn small" data-action="sel-pin" data-pin="1" ${n ? '' : 'disabled'}>${ICON.pin}Pin</button>
      <button class="btn small" data-action="sel-pin" data-pin="0" ${n ? '' : 'disabled'}>Unpin</button>
      <button class="btn small" data-action="sel-compare" ${n === 2 ? '' : 'disabled'} title="${n === 2 ? 'Their results side by side' : 'Select two tasks to compare'}">${ICON.columns}Compare</button>
      <form class="sel-tag" data-form="sel-tag"><input class="input" name="tag" maxlength="24" placeholder="Tag" aria-label="Tag for the selected tasks" required ${n ? '' : 'disabled'}><button class="btn small" type="submit" ${n ? '' : 'disabled'}>${ICON.tag}Add tag</button></form>
      <button class="btn small danger-ghost" data-action="sel-delete-ask" ${deletable ? '' : 'disabled'} title="${deletable ? '' : 'Sessions and work still going can’t be deleted'}">${ICON.trash}Delete</button></div>`;
  }

  const pickedTasks = () => [...S.selected].map(taskOf).filter(Boolean);

  /** Tasks showing everything that has these filters, such as one project's or one AI's work. */
  function showTasksWith(filters) {
    setTaskFilter('all');
    Object.assign(S, { taskQuery: '', taskTag: null, taskRemind: false, taskMore: filters, taskFiltersOpen: true });
    if (location.hash === '#tasks') renderPage();
    else location.hash = '#tasks';
  }

  const views = {
    tasks() {
      const d = S.data;
      const canRun = !d.demo && d.engine;
      return `<div class="page-head"><div><h2>Tasks</h2><p>Everything your AIs did, live sessions, and work you start here, back to your first task.</p></div>
        <div class="form-actions"><a class="btn${canRun ? ' ghost' : ''}" href="#automations">${ICON.repeat}Automations</a>${canRun ? `<button class="btn" data-action="new-claude-task">${ICON.spark}New assistant task</button><button class="btn primary" data-action="new-team-task">${ICON.team}New AI team task</button>` : ''}</div></div>
        <div class="task-tools">
          <div class="chips" id="task-chips" role="group" aria-label="Filter tasks">${taskChips()}</div>
          <input class="input task-search" id="task-search" type="search" maxlength="200" placeholder="Search tasks" value="${esc(S.taskQuery ?? '')}" aria-label="Search tasks" autocomplete="off">
          ${d.demo || !d.tasks.length ? '' : `<span id="task-filters">${TASKS.button()}</span><button class="btn ghost" data-action="task-select" aria-pressed="${Boolean(S.selecting)}">${ICON.check}${S.selecting ? 'Done selecting' : 'Select'}</button>`}
        </div>
        <div class="task-more" id="task-more">${d.demo ? '' : TASKS.bar()}</div>
        <div id="task-tags">${taskTagsHtml()}</div>
        ${reviews.waitingCard()}
        <section class="card" id="task-list">${taskListHtml()}</section>`;
    },
  };

  const after = {
    tasks({ soft = false } = {}) {
      TASKS.sync();
      if (soft) return;
      // The filters scroll sideways when they don't fit: keep the chosen one in view.
      const on = $('.task-tools .chip[aria-pressed="true"]');
      const box = on?.parentElement;
      if (box && box.scrollWidth > box.clientWidth) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
    },
  };

  const forms = {
    async 'tag-rename'(fd, form) {
      const r = await api('/api/tags/rename', { method: 'POST', body: { from: form.dataset.tag, to: fd.to } });
      S.taskTag = r.tag;
      S.tagEdit = null;
      toast(`Renamed on ${plural(r.changed, 'task')}.`);
      await load({ force: true });
      $(`[data-action="task-tag-filter"][aria-pressed="true"]`)?.focus();
    },
    async 'sel-tag'(fd) {
      // Adds a tag to every selected task (one that already has 5 keeps its tags and is counted).
      const picked = pickedTasks();
      let done = 0;
      let full = 0;
      for (const t of picked) {
        if ((t.tags ?? []).some((g) => g.toLowerCase() === fd.tag.trim().toLowerCase())) { done++; continue; }
        try {
          await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: [...(t.tags ?? []), fd.tag] } });
          done++;
        } catch (err) {
          if (!/Up to 5/.test(err.message)) throw err; // a tag the server won't take: say why, once
          full++;
        }
      }
      toast(`Tagged ${plural(done, 'task')}${full ? `; ${full} couldn’t take another tag (up to 5)` : ''}`);
      await load({ force: true });
    },
  };

  const actions = {
    'home-waiting': () => openTaskFilter('upcoming'),

    'task-filter': (el) => {
      setTaskFilter(el.dataset.filter);
      renderPage();
    },

    'task-remind-filter'() {
      S.taskRemind = !S.taskRemind;
      renderPage();
      $('[data-action="task-remind-filter"]')?.focus();
    },
    'tag-manage'(el) {
      S.tagEdit = el.dataset.do || null;
      renderPage();
      (S.tagEdit === 'rename' ? $('[data-form="tag-rename"] input') : S.tagEdit === 'remove' ? $('[data-action="tag-remove-all"]') : $(`[data-action="task-tag-filter"][aria-pressed="true"]`))?.focus();
    },
    async 'tag-remove-all'(el) {
      const tag = S.taskTag;
      el.disabled = true;
      try {
        const r = await api('/api/tags/rename', { method: 'POST', body: { from: tag, to: null } });
        S.taskTag = null;
        S.tagEdit = null;
        toast(`Took “${tag}” off ${plural(r.changed, 'task')}.`);
        await load({ force: true });
      } catch (err) {
        el.disabled = false;
        toast(err.message, true);
      }
    },
    'task-tag-filter'(el) {
      S.taskTag = S.taskTag === el.dataset.tag ? null : el.dataset.tag;
      S.tagEdit = null;
      renderPage();
      $(`[data-action="task-tag-filter"][data-tag="${CSS.escape(el.dataset.tag)}"]`)?.focus();
    },

    async 'sel-compare'() {
      const [a, b] = pickedTasks();
      if (a && b) await openCompare(a, b);
    },

    'tag-go'(el) {
      const tag = el.dataset.tag;
      S.tagEdit = null;
      showTasksWith(null);
      S.taskTag = tag;
    },

    'task-select'() {
      S.selecting = !S.selecting;
      S.selected = new Set();
      S.selDelete = false;
      renderPage();
      $('[data-action="task-select"]')?.focus();
    },
    'sel-all'() {
      // Only what's shown: the rows loaded so far, for this search and these filters.
      const shown = [...document.querySelectorAll('#task-list [data-select-task]')].map((x) => Number(x.dataset.selectTask));
      const all = shown.length && shown.every((id) => S.selected.has(id));
      for (const id of shown) all ? S.selected.delete(id) : S.selected.add(id);
      refreshTaskList();
      $('[data-action="sel-all"]')?.focus();
    },
    async 'sel-pin'(el) {
      const pinned = el.dataset.pin === '1';
      const ids = [...S.selected];
      el.disabled = true;
      let failed = 0;
      for (const id of ids) await api(`/api/tasks/${id}/pin`, { method: 'PUT', body: { pinned } }).catch(() => failed++);
      toast(`${pinned ? 'Pinned' : 'Unpinned'} ${plural(ids.length - failed, 'task')}${failed ? `; ${failed} couldn’t be changed` : ''}`);
      await load({ force: true });
    },
    'sel-delete-ask'() {
      S.selDelete = true;
      refreshTaskList();
      $('[data-action="sel-delete-cancel"]')?.focus();
    },
    'sel-delete-cancel'() {
      S.selDelete = false;
      refreshTaskList();
      $('[data-action="sel-delete-ask"]')?.focus();
    },
    async 'sel-delete'(el) {
      const picked = pickedTasks().filter((t) => t.controls.includes('delete'));
      el.disabled = true;
      let done = 0;
      for (const t of picked) {
        try {
          await api(`/api/tasks/${t.id}`, { method: 'DELETE' });
          done++;
          S.selected.delete(t.id);
          TASKS.forget(t.id);
          shell.recent.forget('task', t.id);
        } catch { /* counted below */ }
      }
      S.selDelete = false;
      toast(`Deleted ${plural(done, 'task')}${done < picked.length ? `; ${picked.length - done} couldn’t be deleted` : ''}`);
      await load({ force: true });
    },

    'task-filters'() {
      S.taskFiltersOpen = !S.taskFiltersOpen;
      renderPage();
      $('[data-action="task-filters"]')?.focus();
    },
    'task-filters-clear'() {
      TASKS.clearFilters();
      renderPage();
      $('[data-action="task-filters"]')?.focus();
    },
    'task-clear-all'() {
      TASKS.clearFilters();
      Object.assign(S, { taskQuery: '', taskTag: null, taskRemind: false });
      renderPage();
      $('#task-search')?.focus();
    },
    async 'tasks-more'() {
      const seen = document.querySelectorAll('#task-list .task-row').length;
      await TASKS.showMore();
      document.querySelectorAll('#task-list .task-row')[seen]?.focus({ preventScroll: true });
    },
    'tasks-retry'() {
      TASKS.stale();
      TASKS.sync();
    },
  };

  return {
    openTaskFilter, redrawTasks, refreshTaskList, setTaskFilter, showTasksWith, taskRow, toggleSelected, views, after, forms,
    actions,
  };
}
