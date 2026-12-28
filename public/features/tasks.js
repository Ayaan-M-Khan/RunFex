/**
 * Tasks: how each one's state reads, and what you can do when it didn't finish.
 * The server keeps "failed" as the status of work that didn't finish, and `outcome` says when that wasn't the AI's
 * doing: you cancelled it, or RunFex closed while it ran (server/outcome.js).
 */
const STATUS = {
  running: { label: 'Running', icon: 'play', pill: 's-running' },
  stopping: { label: 'Stopping', icon: 'clock', pill: 's-warn' },
  queued: { label: 'Queued', icon: 'clock', pill: 's-queued' },
  scheduled: { label: 'Scheduled', icon: 'clock', pill: 's-scheduled' },
  completed: { label: 'Completed', icon: 'check', pill: 's-completed' },
  failed: { label: 'Failed', icon: 'x', pill: 's-failed' },
  cancelled: { label: 'Cancelled', icon: 'x', pill: 's-queued' },
  interrupted: { label: 'Interrupted', icon: 'warn', pill: 's-warn' },
};
const SESSION = { running: { label: 'Active', icon: 'terminal', pill: 's-running' }, completed: { label: 'Idle', icon: 'terminal', pill: 's-queued' } };

/** A task's state as it's shown: { label, icon, pill }. A session is only ever Active or Idle. */
export function taskStatus(t) {
  if (t.kind === 'session') return SESSION[t.status] ?? SESSION.completed;
  return STATUS[t.stopping ? 'stopping' : t.outcome ?? t.status] ?? { label: String(t.status), icon: 'clock', pill: 's-queued' };
}

/** Failed, and by the AI: not something you cancelled or RunFex closed on. */
export const reallyFailed = (t) => t.status === 'failed' && !t.outcome;

/** In a task's panel: what happened to work that didn't finish, and what that means for its files. */
export function endNote(t, { esc, copy = () => '' }) {
  if (t.stopping) return `<div class="callout info">Asked to stop. It says Cancelled once ${esc(t.team ? 'the AI at work' : t.runner_label ?? 'the AI')} has actually stopped.</div>`;
  if (!t.error) return '';
  const folder = t.folder && t.access !== 'read' && !t.isolation; // apart from your folder, nothing there can have changed
  if (t.outcome === 'cancelled') {
    // Turning on local-only mode also stops work (server/sending.js): then the error says so, and what it had done.
    const why = /^Cancelled from /.test(t.error) ? 'You cancelled this task.' : esc(t.error);
    return `<div class="callout info">${why}${!t.started_at ? ' It hadn’t started.' : t.changes?.files ? ' What it had already changed is listed below.' : ''}</div>`;
  }
  if (t.outcome === 'interrupted') {
    const files = !t.started_at || !folder ? '' : t.access === 'git'
      ? ' It may already have committed or pushed something: check the repository before running it again.'
      : t.changes ? '' : ' It may already have changed files in its folder, and RunFex couldn’t list them. Check the folder before running it again.';
    return `<div class="callout warn">${esc(t.error)}${files} RunFex never runs interrupted work again by itself.</div>`;
  }
  return `<div class="callout err">${esc(t.error)}${copy(t.error, 'Copy error')}</div>`;
}

/**
 * Whether an attempt that didn't finish may have left changes in its folder that nobody put back: 'files' it's known to
 * have changed, 'git' (it may have committed or pushed), 'unknown' when there's no list, or null.
 */
export function leftChanges(t, { resume = false } = {}) {
  if (t.status !== 'failed' || !t.started_at || !t.folder || t.access === 'read') return null;
  if (t.team) {
    // Only the builder changes files. Picking up keeps the builds that finished, so only one cut short matters.
    const ran = (s) => s.role === 'builder' && ['running', 'failed', ...(resume ? [] : ['done'])].includes(s.status);
    if (!t.team.stages.some(ran)) return null;
  }
  if (t.access === 'git') return 'git';
  if (!t.changes) return 'unknown';
  return t.changes.files > t.changes.put_back ? 'files' : null;
}

/** The steps of an AI team, or answers in Ask all, that finished before the rest didn't. */
export const doneSteps = (t) => (t.status === 'failed' ? (t.team?.stages ?? []).filter((s) => s.status === 'done') : []);

/**
 * What you can do about work that didn't finish, under what happened to it. `again` is the panel's own Run again
 * controls; `asking` is set while it asks whether to run on top of what the last attempt may have changed.
 */
export function recovery(t, { esc, ICON, plural, again, asking }) {
  if (t.status !== 'failed' || !t.runner) return '';
  const id = `data-id="${t.id}"`;
  const review = t.changes?.files ? `<button type="button" class="btn" data-action="task-review-files" ${id}>${ICON.file}Review changed files <span class="faint num">${t.changes.files}</span></button>` : '';
  if (asking) {
    const left = leftChanges(t, asking);
    const why = left === 'git' ? 'This attempt may already have committed or pushed something. Running it again could do that twice, so check the repository first.'
      : left === 'files' ? `This attempt already changed ${plural(t.changes.files - t.changes.put_back, 'file')} in its folder. A new one starts from the files as they are now. To start clean, put them back first.`
        : 'This attempt may already have changed files in its folder, and RunFex has no list of them. A new one starts from the files as they are now, so look in the folder first.';
    return `<div class="callout warn recover-ask" role="group" aria-label="Before it runs again"><p>${why}</p><div class="form-actions">
      <button type="button" class="btn primary" data-action="${asking.resume ? 'task-resume' : 'task-retry'}" data-sure="1" ${id}>${asking.resume ? 'Pick up anyway' : 'Run again anyway'}</button>${review}<button type="button" class="btn ghost" data-action="task-retry-cancel" ${id}>Not now</button></div></div>`;
  }
  const steps = doneSteps(t);
  const partial = !t.has_result && !steps.length ? ''
    : `<button type="button" class="btn" data-action="task-partial" ${id}>${ICON.note}${t.has_result ? 'View partial result' : t.team.mode === 'compare' ? `View ${plural(steps.length, 'finished answer')}` : `View ${plural(steps.length, 'finished step')}`}</button>`;
  const copy = t.description ? `<button type="button" class="btn ghost" data-action="task-copy-prompt" ${id}>${ICON.copy}Copy the prompt</button>` : '';
  return `<div class="recover form-actions" role="group" aria-label="What you can do">${again}${partial}${review}${copy}</div>`;
}

/** `text` with every place a search's words appear marked, safe to put in the page. */
export function markTerms(text, terms, esc) {
  const s = String(text ?? '');
  const list = (terms ?? []).filter(Boolean).sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!list.length) return esc(s);
  return s.split(new RegExp(`(${list.join('|')})`, 'gi')).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}

const SORTS = { updated: 'Latest activity', newest: 'Newest first', oldest: 'Oldest first', duration: 'Longest first', tokens: 'Most tokens first (sessions)' };
const STATUSES = { '': 'Any status', running: 'Running', queued: 'Queued', scheduled: 'Scheduled', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
const WHEN = { '': 'Any time', today: 'Today', 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', dates: 'Between dates…' };
/** What the search boxes understand (server/query.js), as HTML. */
export const SEARCH_HELP = 'several words, <code>"an exact phrase"</code>, <code>-without</code>, <code>status:cancelled</code>, <code>ai:codex</code>, <code>tag:client</code>, <code>folder:site</code>, <code>file:app.js</code>, <code>is:pinned</code>, <code>after:2026-11-01</code>, <code>before:2026-12-01</code>';
const RATED = { '': 'Any rating', good: 'Rated Good', poor: 'Rated Not good', none: 'Not rated' };

/**
 * The Tasks page's list, read from the server a page at a time (server/history.js), so it goes back to your first task.
 * The dashboard's state (S.data.tasks) has only recent and live work. `redraw` draws the list again with what's here.
 */
export function createTasks({ S, api, esc, ICON, plural, redraw }) {
  const older = new Map(); // every task a page or a panel has loaded, by id
  const matches = new Map(); // where each one matched the search shown
  let list = { key: null, ids: [], rows: 0, next: null, total: null, terms: [], error: null };
  let about = null; // { counts, choices }
  let seq = 0;
  let busy = false;
  let more = false;
  let from = null; // the state the list was read after: a newer one means reading it again
  const filters = () => (S.taskMore ??= {});

  /** A task by its id: whichever is newer of the state's and one loaded here. Null when neither has it. */
  function known(id) {
    const a = S.data?.tasks?.find((t) => t.id === Number(id)) ?? null;
    const b = S.data?.demo ? null : older.get(Number(id)) ?? null;
    return b && (!a || b.updated_at > a.updated_at) ? b : a;
  }
  /** A task by its id as it is now: the state's, or for one it doesn't have, read from the server. Throws when it's gone. */
  async function find(id) {
    if (S.data?.demo || S.data?.tasks?.some((t) => t.id === Number(id))) return known(id);
    const r = await api(`/api/tasks/${Number(id)}`);
    if (r.task) older.set(r.task.id, r.task);
    return r.task ?? null;
  }

  const midnight = (back = 0) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - back);
    return d;
  };
  const dayAt = (v, plus = 0) => {
    const d = new Date(`${v}T00:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + plus);
    return d;
  };
  function query() {
    const f = filters();
    const q = new URLSearchParams();
    const put = (k, v) => v && q.set(k, v);
    put('group', S.taskFilter !== 'all' && S.taskFilter);
    put('q', (S.taskQuery ?? '').trim());
    put('tag', S.taskTag);
    put('remind', S.taskRemind && '1');
    for (const k of ['status', 'ai', 'folder', 'rated', 'automation', 'changed', 'sort']) put(k, f[k]);
    if (f.when === 'dates') {
      put('from', f.from && dayAt(f.from)?.toISOString());
      put('to', f.to && dayAt(f.to, 1)?.toISOString());
    } else if (f.when) put('from', midnight(f.when === 'today' ? 0 : Number(f.when) - 1).toISOString());
    return q;
  }

  /** What you rate in To rate stays where it was until you leave the filter, though the server no longer lists it. */
  function keepRated(ids) {
    if (S.taskFilter !== 'torate' || !S.rateKept) return ids;
    const out = [...ids];
    list.ids.forEach((id, i) => { if (S.rateKept.has(String(id)) && !out.includes(id)) out.splice(Math.min(i, out.length), 0, id); });
    return out;
  }

  async function read(key, { asked = 0 } = {}) {
    const mine = ++seq;
    const data = S.data;
    busy = true;
    try {
      const params = new URLSearchParams(key);
      // The same list again keeps as many as you had loaded.
      let left = Math.max(50, asked);
      const got = { key, ids: [], rows: 0, next: null, total: null, terms: [], error: null };
      const found = [];
      do {
        params.set('limit', String(Math.min(200, left)));
        if (got.next) params.set('cursor', got.next);
        else params.set('about', '1');
        const r = await api(`/api/tasks?${params}`);
        if (mine !== seq) return; // you've typed on or chosen another filter since
        params.delete('about');
        if (r.counts) about = { counts: r.counts, choices: r.choices };
        if (!got.next) Object.assign(got, { total: r.total, terms: r.terms });
        found.push(...r.pinned, ...r.tasks);
        got.next = r.next;
        got.rows += r.tasks.length; // pinned ones come besides
        left -= r.tasks.length;
      } while (got.next && left > 0);
      if (key !== list.key) matches.clear();
      for (const t of found) take(t);
      const same = key === list.key;
      got.ids = [...new Set(found.map((t) => t.id))];
      if (same) got.ids = keepRated(got.ids);
      list = got;
      from = data;
    } catch (err) {
      if (mine !== seq) return;
      list = key === list.key ? { ...list, error: err.message } : { key, ids: [], rows: 0, next: null, total: null, terms: [], error: err.message };
      from = data;
    }
    busy = false;
    redraw();
  }
  function take({ match, ...t }) {
    older.set(t.id, t);
    if (match) matches.set(t.id, match);
  }

  let wanted = null;
  /** Reads the list again if the filters, the search or the state have moved on since. Safe to call on every redraw. */
  function sync() {
    if (!S.data || S.data.demo) return;
    const key = query().toString();
    if (busy ? key === wanted : key === list.key && from === S.data) return;
    wanted = key;
    read(key, { asked: key === list.key ? list.rows : 0 });
  }

  async function showMore() {
    if (more || !list.next) return;
    more = true;
    redraw();
    const { key, next } = list;
    try {
      const params = new URLSearchParams(key);
      params.set('cursor', next);
      const r = await api(`/api/tasks?${params}`);
      if (list.key !== key || list.next !== next) return; // the list was read again meanwhile
      for (const t of r.tasks) take(t);
      list = { ...list, ids: [...new Set([...list.ids, ...r.tasks.map((t) => t.id)])], rows: list.rows + r.tasks.length, next: r.next, error: null };
    } catch (err) {
      if (list.key === key) list = { ...list, error: err.message };
    } finally {
      more = false;
      redraw();
    }
  }

  const options = (all, now) => Object.entries(all).map(([v, l]) => `<option value="${esc(v)}" ${String(now ?? '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const ACTIVE = ['status', 'ai', 'folder', 'when', 'rated', 'automation', 'changed', 'sort'];
  /** How many of the filters under the Filters button are set. */
  const active = () => ACTIVE.filter((k) => filters()[k]).length;
  const narrowed = () => ACTIVE.some((k) => k !== 'sort' && filters()[k]);

  return {
    known,
    find,
    sync,
    showMore,
    stale: () => { from = null; },
    /** It was deleted. */
    forget(id) {
      older.delete(Number(id));
      list = { ...list, ids: list.ids.filter((x) => x !== Number(id)) };
      from = null;
    },
    /** Everything was replaced (a restore): ids now mean other tasks. */
    reset() {
      seq++;
      busy = false;
      older.clear();
      matches.clear();
      about = null;
      from = null;
      list = { key: null, ids: [], rows: 0, next: null, total: null, terms: [], error: null };
    },
    tasks: () => list.ids.map(known).filter(Boolean),
    counts: () => about?.counts ?? null,
    choices: () => about?.choices ?? null,
    /** Whether the list and its filters are for the state as it is, so a tag that's not among them is gone. */
    settled: () => !busy && from === S.data && list.key === query().toString() && !list.error,
    /** { ready, waiting, error, more, loadingMore, total, terms } of the list as it stands. */
    state: () => ({ ready: list.key !== null, waiting: list.key !== query().toString(), error: list.error, more: Boolean(list.next), loadingMore: more, total: list.total, terms: list.terms }),
    matchOf: (id) => matches.get(id) ?? null,
    /** Whether anything narrows the group you're in; `besides` leaves out the search. */
    filtered: (besides = false) => Boolean(narrowed() || S.taskTag || S.taskRemind || (!besides && (S.taskQuery ?? '').trim())),
    setFilter(k, v) {
      filters()[k] = v || null;
      if (k === 'when' && v !== 'dates') Object.assign(filters(), { from: null, to: null });
      if (k === 'sort' && v === 'updated') filters().sort = null;
    },
    clearFilters() { S.taskMore = {}; },
    button() {
      const n = active();
      return `<button class="btn ghost" data-action="task-filters" aria-expanded="${Boolean(S.taskFiltersOpen)}" aria-controls="task-more">${ICON.sliders}Filters${n ? ` <span class="n num">${n}</span>` : ''}</button>`;
    },
    /** The row under the page's tools: which AI, project, dates, rating, automation, files changed, and the order. */
    bar() {
      if (!S.taskFiltersOpen) return '';
      const f = filters();
      const c = about?.choices ?? { ais: [], folders: [], automations: [] };
      const base = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
      const names = c.folders.map((x) => base(x.folder));
      const folders = Object.fromEntries(c.folders.map((x, i) => [x.folder, names.filter((n) => n === names[i]).length > 1 ? x.folder : names[i]]));
      // One you've chosen stays in its menu, even when nothing there has it any more.
      if (f.folder) folders[f.folder] ??= base(f.folder);
      const pick = (k, label, all) => `<label class="tf"><span>${label}</span><select class="input" id="tf-${k}" data-task-more="${k}">${options(all, f[k])}</select></label>`;
      const map = (list, k, l) => list.map((x) => [`${x[k]}`, x[l]]);
      return `<div class="task-more-row" role="group" aria-label="More filters">
        ${pick('status', 'Status', STATUSES)}
        ${pick('ai', 'AI', { '': 'Any AI', ...Object.fromEntries(map(c.ais, 'id', 'label')) })}
        ${pick('folder', 'Project', { '': 'Any project', ...folders })}
        ${pick('when', 'When', WHEN)}
        ${f.when === 'dates' ? `<label class="tf"><span>From</span><input class="input" type="date" id="tf-from" data-task-more="from" value="${esc(f.from ?? '')}"></label><label class="tf"><span>To</span><input class="input" type="date" id="tf-to" data-task-more="to" value="${esc(f.to ?? '')}"></label>` : ''}
        ${pick('rated', 'Rating', RATED)}
        ${c.automations.length || f.automation ? pick('automation', 'Automation', { '': 'Any or none', ...Object.fromEntries(map(c.automations, 'id', 'name')) }) : ''}
        ${pick('changed', 'Files', { '': 'Any', 1: 'Changed files' })}
        ${pick('sort', 'Order', SORTS)}
        ${active() ? '<button class="btn small ghost" data-action="task-filters-clear">Clear filters</button>' : ''}
      </div>
      <p class="fine task-more-help">In the search box: ${SEARCH_HELP}. Ctrl+P takes the same.</p>`;
    },
    /** Under the list: more of it, or why it couldn't be read. */
    foot() {
      const err = list.error ? `<div class="callout err inline task-foot"><span class="grow">${esc(list.error)}</span><button class="btn small" data-action="tasks-retry">Try again</button></div>` : '';
      if (!list.next || !list.ids.length) return err;
      const n = list.total == null ? null : list.total - list.ids.length;
      return `${err}<div class="task-foot"><button class="btn small ghost" data-action="tasks-more" ${more ? 'disabled' : ''}>${more ? 'Loading…' : 'Show more'}</button>${n > 0 ? `<span class="faint small">${plural(n, 'more task')}</span>` : ''}</div>`;
    },
  };
}
