/**
 * The page, put together: what it knows (S), asking the server, drawing a page and keeping it fresh, and passing what
 * you press, choose and type to the part it's for. Each part is in features/ and gets what it needs when it's made
 * below; what several parts share is in core/ and features/parts.js. docs/architecture.md has the map.
 */
import { $, autosize, focusSpot, saveFile, toast } from './core/dom.js';
import {
  byDay, csvCell, dur, esc, fmtBytes, fmtNum, fmtPct, fmtUsd, localDay, plural, rel, shortDay, when,
} from './core/format.js';
import { ICON } from './core/icons.js';
import { engineById, engineLogo, logo } from './core/logos.js';
import { md } from './core/markdown.js';
import { PAGES } from './core/pages.js';
import { setHtml } from './core/patch.js';
import { createRefresh } from './core/refresh.js';
import { readStore, writeStore } from './core/store.js';
import { createAbout } from './features/about.js';
import { createAlerts } from './features/alerts.js';
import { createAssistant } from './features/assistant.js';
import { createAutomationsPage } from './features/automations-page.js';
import { blanksNote, syncScheduleFields } from './features/automations.js';
import { createBackups } from './features/backups.js';
import { createBilling } from './features/billing.js';
import { createBudgets } from './features/budgets.js';
import { createChanges } from './features/changes.js';
import { createCharts } from './features/charts.js';
import { chatExtras } from './features/chat.js';
import { createCloudSync, dueIn, syncStanding } from './features/cloud-sync.js';
import { createCommandPalette } from './features/command-palette.js';
import { createDiagnostics } from './features/diagnostics.js';
import { createDialogs } from './features/dialogs.js';
import { createDisclosure } from './features/disclosure.js';
import { createFrame, fitTabs } from './features/frame.js';
import { createHome } from './features/home.js';
import { createInstructions } from './features/instructions.js';
import { createMapPage } from './features/map-page.js';
import { createMonths } from './features/months.js';
import { createNewTask } from './features/new-task.js';
import { createOverview } from './features/overview.js';
import { bar, barCls, confirmEnded, emptyBlock, setSignInWith, SEVERITY_ICON, tile } from './features/parts.js';
import { createPrivacyPage } from './features/privacy-page.js';
import { createProjectsPage } from './features/projects-page.js';
import { createProjects } from './features/projects.js';
import { createPrompts } from './features/prompts.js';
import { createRatings, rateRow } from './features/ratings.js';
import { createReview } from './features/review.js';
import { createRoutePreview } from './features/routing-preview.js';
import { createSecurity } from './features/security.js';
import { createSettingsPage } from './features/settings-page.js';
import { createShell, keepTabIn } from './features/shell.js';
import { createSignIn, LAST_USER } from './features/sign-in.js';
import { createStatistics } from './features/statistics.js';
import { createStatsPage } from './features/stats-page.js';
import { createTaskList, TASK_FILTERS } from './features/task-list.js';
import { createTaskPanel } from './features/task-panel.js';
import { createTaskReports } from './features/task-report.js';
import { SEARCH_HELP, createTasks } from './features/tasks.js';
import { createTeam } from './features/team.js';
import { createToolsPage } from './features/tools-page.js';
import { createUpdates } from './features/updates.js';
import { createUsagePage } from './features/usage-page.js';

// ── What the page knows ────────────────────────────────────────────────────
const S = {
  user: null,
  data: null,
  demo: readStore('acc-demo') === '1',
  ...routeFromHash(),
  taskFilter: TASK_FILTERS.includes(readStore('acc-task-filter')) ? readStore('acc-task-filter') : 'all', // the one you last chose
  projectOpen: readProjectOpen(),
  selecting: false, // Select mode on Tasks
  selected: new Set(),
  catalog: null,
  local: null,
  localLoading: null,
  add: null,
  charts: [],
  loadError: null,
  timer: null,
  waiting: {}, // adapter id -> 'signin' | 'install' while the app waits for you to finish
  flashTool: null,
  confirmRemove: null,
  heroMode: ['team', 'compare'].includes(readStore('acc-hero-mode')) ? readStore('acc-hero-mode') : 'ask',
  dock: readStore('acc-dock') === '1',
  chat: { loaded: false, threads: [], thread: null, streaming: false, pending: null, draft: '' },
};

/** The projects you had open on Projects, kept between visits. null until you open or close one. */
function readProjectOpen() {
  try {
    const keys = JSON.parse(readStore('acc-proj-open') ?? 'null');
    return Array.isArray(keys) ? new Set(keys.filter((k) => typeof k === 'string').slice(0, 50)) : null;
  } catch {
    return null;
  }
}

function routeFromHash() {
  const h = location.hash.slice(1);
  const m = h.match(/^tool-(\d+)$/);
  if (m) return { page: 'tool', toolId: Number(m[1]) };
  return { page: Object.hasOwn(PAGES, h) && h !== 'tool' ? h : 'dashboard', toolId: null };
}

// ── Asking the server ──────────────────────────────────────────────────────
/** Changes sent and answered, for telling whether the state on its way can already have them (core/refresh.js). */
const writes = { count: 0, open: 0 };
async function changing(work) {
  writes.count += 1;
  writes.open += 1;
  try {
    return await work();
  } finally {
    writes.count += 1;
    writes.open -= 1;
  }
}

/** `dropped()`: true once nobody waits for the answer, so its "signed out" doesn't change the page. */
async function api(path, { method = 'GET', body, timeout = method === 'GET' ? 30_000 : 0, dropped } = {}) {
  if (method !== 'GET' && method !== 'DELETE') await sending.before(path, body);
  const read = async (b) => (await request(path, { method, body: b, timeout, dropped })).json;
  if (method === 'GET') return read(body);
  try {
    return await changing(() => read(body));
  } catch (err) {
    // A run that would pass a limit you set: you're asked, and a yes sends it once more (features/budgets.js).
    // An AI billed per use is asked about the same way (features/billing.js), so one request can take both questions.
    for (let failed = err, sent = body; ;) {
      const [asked, yes] = failed.overBudget && !sent?.over_budget ? [() => budgets.confirm(failed.overBudget), { over_budget: true }]
        : failed.billing && !sent?.billing_ok ? [() => billed.confirm(failed.billing), { billing_ok: true }] : [];
      if (!asked) throw failed;
      if (!(await asked())) throw new Error('It wasn’t started.');
      sent = { ...sent, ...yes };
      try {
        return await changing(() => read(sent));
      } catch (again) {
        failed = again;
      }
    }
  }
}

async function request(path, { method = 'GET', body, timeout = 30_000, etag = null, dropped } = {}) {
  const headers = { 'x-acc-request': '1', ...(etag ? { 'if-none-match': etag } : {}) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    // Reads give up after 30 s so a stuck request never freezes a page; changes wait for their answer.
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}) });
  } catch (err) {
    throw new Error(err?.name === 'TimeoutError' ? 'RunFex’s server took too long to answer. It tries again shortly.'
      : 'Can’t reach RunFex’s server. If the app is restarting, it reconnects by itself in a few seconds.');
  }
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  if (res.status === 401 && !path.startsWith('/api/auth') && !dropped?.()) {
    S.user = null;
    await showAuth();
    throw new Error(json.error || 'Sign in to continue.');
  }
  if (!res.ok && !(etag && res.status === 304)) {
    if (json.confirm_google) confirmEnded();
    throw Object.assign(new Error(json.error || `Request failed (${res.status}).`), { status: res.status, needPassword: Boolean(json.need_password), overBudget: res.status === 409 ? json.over_budget : undefined, billing: res.status === 409 ? json.billing : undefined });
  }
  return { res, json };
}

/** The state the page shows, read in order (core/refresh.js). */
const refresh = createRefresh({
  current: () => (S.demo ? '/api/demo' : '/api/state'),
  writes: () => writes.count,
  async fetchState(path, etag) {
    const { res, json } = await request(path, { etag });
    return res.status === 304 ? { same: true, at: res.headers.get('x-acc-generated-at') } : { data: json, etag: res.headers.get('etag') };
  },
});

// ── Reading the state and drawing the page ─────────────────────────────────
/**
 * Reads the state and shows it. `force`: you changed something, so the page is drawn again. Without it, a refresh only
 * touches what differs (core/patch.js), so nothing you're doing is disturbed.
 */
async function load({ force = false } = {}) {
  try {
    const r = await refresh.read();
    if (r.late && !force) return;
    if (!r.late) {
      S.data = r.data;
      S.loadError = null;
    }
  } catch (err) {
    S.loadError = err.message;
  }
  if (!S.user) return;
  updateChrome();
  // Settings and the chat keep their own state on screen, so background refreshes leave them alone.
  const keep = ['settings', 'assistant', 'privacy', 'map', 'security'].includes(S.page) && $('#content')?.dataset.page === S.page;
  if (keep && S.page === 'map') refreshMap();
  if (keep && S.page === 'settings') loadCloudSync(); // a background upload shows on the card
  if (force) {
    if (!(S.page === 'assistant' && keep && S.chat.streaming)) renderPage();
  } else if (!keep) renderPage({ soft: true });
  refreshOpenTask();
}

/**
 * Refresh every 30 seconds, or every 10 while tasks are running so their ETAs stay current. Not at all while the window
 * is hidden: it catches up when you come back.
 */
function schedulePoll() {
  clearTimeout(S.timer);
  if (document.hidden || !S.user) return;
  // After a failed refresh, try again sooner so the page recovers soon after the server is back.
  const ms = S.loadError ? 5_000 : S.data?.stats?.running ? 10_000 : 30_000;
  S.timer = setTimeout(async () => {
    await load();
    schedulePoll();
  }, ms);
}

/**
 * Draws the page. `soft`: a refresh in the background, which changes only what differs and leaves the rest of the page
 * (focus, typed text, scrolling, charts) alone.
 */
function renderPage({ soft = false } = {}) {
  const el = $('#content');
  const key = S.page === 'tool' ? `tool-${S.toolId}` : S.page;
  const patch = soft && S.data && el?.dataset.page === key && el.firstElementChild;
  if (!patch) {
    S.charts.forEach((c) => c.destroy());
    S.charts = [];
    S.mapInst?.destroy();
    S.mapInst = null;
  }
  if (!el) return;
  if (!S.data) {
    delete el.dataset.page;
    el.innerHTML = S.loadError ? `<div class="page"><div class="callout err">${esc(S.loadError)}</div></div>` : '<div class="empty">Loading…</div>';
    return;
  }
  // A short fade only when you move to another page, not when the same page refreshes.
  const entering = el.dataset.page !== key;
  const html = `${S.loadError ? `<div class="callout err">Couldn’t refresh: ${esc(S.loadError)}</div>` : ''}${VIEWS[S.page]()}`;
  if (patch) {
    if (html !== S.pageHtml) {
      const a = document.activeElement;
      const typing = a?.matches?.('input, select, textarea') && el.contains(a);
      setHtml(el.firstElementChild, html, { skip: typing ? a.closest('form') ?? a : null, busy: writes.open > 0 });
      S.pageHtml = html;
      S.charts = S.charts.filter((c) => c.canvas?.isConnected || c.destroy());
    }
  } else {
    // When the same page redraws (you changed something), keyboard focus stays on the control it was on.
    const spot = entering ? null : focusSpot(el);
    el.dataset.page = key;
    el.innerHTML = `<div class="page page-${S.page}${entering ? ' page-enter' : ''}">${html}</div>`;
    S.pageHtml = html;
    AFTER[S.page]?.();
    if (spot && !el.contains(document.activeElement)) (el.querySelectorAll(spot.sel)[spot.i] ?? el.querySelector(spot.sel))?.focus({ preventScroll: true });
  }
  if (patch) AFTER[S.page]?.({ soft: true });
  const dock = $('#dock');
  if (dock && dock.hidden === dockShown()) renderDock();
}

/** Opens what a line on Overview or an alert is about: { type, id } or, for Tasks, { type, filter }. */
function goTo(link) {
  const page = { reviews: '#tasks', tools: '#tools', automations: '#automations', security: '#security', stats: '#stats', alerts: '#notifications' }[link?.type];
  if (page) {
    location.hash = page;
    return null;
  }
  if (link?.type === 'task') return openTask(link.id);
  if (link?.type === 'tasks') return openTaskFilter(link.filter);
  if (link?.type === 'tool') location.hash = `#tool-${Number(link.id)}`;
  if (link?.type === 'review') return ACTIONS['rv-alone']({ dataset: { id: link.id } });
  if (link?.type === 'setting') return jumpToSetting(link.id);
  if (link?.type === 'update') return jumpToSetting('updates');
  return null;
}

// What each page draws, and what it does once it's drawn. The parts below add theirs.
const VIEWS = {
  diagnostics: () => diagnostics.page(),
  notifications: () => alertsPage.page(),
};
const AFTER = {
  diagnostics: () => void diagnostics.read(),
};

// ── What the desktop app calls ─────────────────────────────────────────────
window.accCsvCell = csvCell; // for the interface checks

/** Brought forward from another program (the shortcut from anywhere, electron/main.js): the chat, ready to type in. */
window.accQuickAsk = () => {
  if (!S.user || !S.data) return;
  if (S.pal) closePalette({ restore: false });
  closeModal();
  if (S.data.demo || !S.data.engine) return openPalette();
  if (S.page === 'assistant') return $('#chat-input')?.focus();
  if (S.dock) {
    S.dockFocusUntil = Date.now() + 4000;
    renderDock();
    return $('#dock #chat-input')?.focus();
  }
  toggleDock(true);
};

/** The computer woke up (electron/main.js): what's on the page may be hours old. */
window.accRefresh = () => {
  if (S.user) load();
};
/** A Windows notification about a task was clicked. */
window.accOpenTask = (id) => {
  if (!S.user || !S.data) return;
  const open = () => !S.data.demo && openTask(Number(id));
  if (S.page === 'tasks') return open();
  window.addEventListener('hashchange', open, { once: true }); // after the page's own handler has drawn Tasks
  location.hash = '#tasks';
};

const taskOf = (id) => TASKS.known(id);

// ── Events ───────────────────────────────────────────────────────────────

// What a form does, and what a button does, by name. The parts below add theirs.
const FORMS = {};

async function onSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  if (['ask', 'team-quick', 'ask-tool'].includes(kind)) rememberPrompt(form.querySelector('.command-input')?.value);
  if (kind === 'team-quick') {
    const goal = String(new FormData(form).get('goal') ?? '').trim();
    if (!goal) return;
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const r = await api('/api/team-tasks', { method: 'POST', body: { goal, mode: form.dataset.mode === 'compare' ? 'compare' : 'team' } });
      form.reset();
      await startedTeam(r);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
    return;
  }
  if (kind === 'ask' || kind === 'chat' || kind === 'ask-tool') {
    const text = String(new FormData(form).get('text') ?? '').trim();
    if (!text) {
      if (kind === 'chat' && S.chat.files?.length) toast('Say what to do with the attached files.');
      return;
    }
    if (kind === 'ask') return askAssistant(text, { engine: routing.takePick() });
    if (kind === 'ask-tool') {
      try {
        await useEngine(form.dataset.engine, { quiet: true });
      } catch (err) {
        return toast(err.message, true);
      }
      return askAssistant(text);
    }
    if (S.chat.streaming) return;
    form.reset();
    autosize($('#chat-input'));
    const files = S.chat.files ?? [];
    S.chat.files = [];
    CHAT.redrawFiles();
    return sendChat(text, { files }).catch((err) => {
      // The conversation couldn't even be started: nothing was sent.
      Object.assign(S.chat, { files, draft: text });
      renderChat();
      toast(err.message, true);
    });
  }
  const btn = form.querySelector('button[type="submit"]');
  const errEl = form.querySelector('[data-error]');
  const label = btn?.innerHTML;
  if (errEl) errEl.textContent = '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = kind === 'add-tool' || kind === 'secret' ? 'Testing connection…' : kind === 'login' ? 'Signing in…' : ['setup', 'google-register'].includes(kind) ? 'Creating account…' : kind === 'verify' ? 'Verifying…'
      : kind === 'cloud-on' ? 'Encrypting and uploading…' : kind === 'cloud-restore' ? 'Restoring…' : kind === 'runner-link' ? 'Opening your browser…' : kind === 'run-blanks' ? 'Starting…' : 'Saving…';
  }
  try {
    await FORMS[kind](Object.fromEntries(new FormData(form)), form);
  } catch (err) {
    if (errEl?.isConnected) errEl.textContent = err.message;
    else toast(err.message, true);
  } finally {
    if (btn?.isConnected) {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }
}

async function toggleDemo() {
  S.demo = !S.demo;
  writeStore('acc-demo', S.demo ? '1' : '0');
  closeModal();
  S.data = null;
  renderPage();
  await load({ force: true });
}

function setTheme(v) {
  if (v === 'system') {
    writeStore('acc-theme', null);
    delete document.documentElement.dataset.theme;
  } else {
    writeStore('acc-theme', v);
    document.documentElement.dataset.theme = v;
  }
  syncTitleBar();
  renderPage();
}

/** In the desktop app, the window's own buttons follow the theme the page shows. */
let titleBarTheme = null;
function syncTitleBar() {
  if (!document.documentElement.classList.contains('wco')) return;
  const set = document.documentElement.dataset.theme;
  const theme = set === 'light' || set === 'dark' ? set : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  if (theme === titleBarTheme) return;
  titleBarTheme = theme;
  fetch('/api/desktop/titlebar', { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ theme }) }).catch(() => {});
}

const ACTIONS = {
  close: closeModal,
  overlay: (el, e) => e.target === el && closeModal(),
  reload: () => load({ force: true }),
  'toggle-demo': toggleDemo,
  'set-theme': (el) => setTheme(el.dataset.theme),
  'alerts-csv'() {
    const all = S.data?.notifications ?? [];
    const list = all.filter((n) => n.kind !== 'security').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const rows = [['When', 'Severity', 'Title', 'Details', 'Read'], ...list.map((n) => [new Date(n.created_at).toLocaleString(), n.severity, n.title, n.body ?? '', n.read ? 'yes' : 'no'])];
    saveFile(`RunFex-alerts-${localDay()}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    const left = all.length - list.length;
    toast(`Saved ${plural(list.length, 'alert')} as a CSV file${left ? `. ${plural(left, 'alert')} about your account ${left === 1 ? 'was' : 'were'} left out` : ''}`);
  },
  async 'wake-alerts'() {
    const r = await api('/api/notifications/wake', { method: 'POST' });
    toast(`Brought back ${plural(r.woken, 'alert')}`);
    await load({ force: true });
  },
  'clear-read-ask'() {
    S.clearAlerts = true;
    renderPage();
    $('[data-action="clear-read-cancel"]')?.focus();
  },
  'clear-read-cancel'() {
    S.clearAlerts = false;
    renderPage();
    $('[data-action="clear-read-ask"]')?.focus();
  },
  async 'clear-read-alerts'(el) {
    el.disabled = true;
    try {
      const r = await api('/api/notifications/read', { method: 'DELETE' });
      S.clearAlerts = false;
      toast(r.removed ? `Cleared ${plural(r.removed, 'read alert')}` : 'Nothing to clear');
      await load({ force: true });
      $('#content')?.focus();
    } catch (err) {
      el.disabled = false;
      toast(err.message, true);
    }
  },
  async 'read-all'() {
    await api('/api/notifications/read-all', { method: 'POST' });
    await load({ force: true });
  },
  async copy(el) {
    const target = document.getElementById(el.dataset.target);
    try {
      await navigator.clipboard.writeText(target.textContent);
      const was = el.textContent;
      el.textContent = 'Copied';
      toast('Copied');
      setTimeout(() => (el.textContent = was), 1500);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      toast('Press Ctrl+C or ⌘C to copy the selected text.');
    }
  },
};

/** After everything was replaced with a backup: nothing read earlier is kept, and the page is drawn again. */
async function afterRestore(r) {
  localBackups.changed();
  TASKS.reset();
  shell.recent.clear(); // ids now mean other tasks
  S.local = null;
  S.chat = { loaded: false, threads: [], thread: null, streaming: false, pending: null, draft: '' };
  toast(`Restored ${plural(r.tools, 'tool')}, ${plural(r.tasks, 'task')} and ${plural(r.conversations, 'conversation')}${r.from ? ` from ${r.from}` : ''}${standing.restoredNote(r)}`);
  await load({ force: true });
  renderPage();
}

async function onClick(e) {
  const pal = e.target.closest('[data-pal]');
  if (pal) {
    if (pal.dataset.pal === 'pick') return runPalette(Number(pal.dataset.i));
    if (pal.dataset.pal === 'overlay' && e.target === pal) return closePalette();
    if (pal.dataset.pal === 'how') {
      closePalette();
      return openPanel('Search tips', `<p>Search finds tasks, what you asked and what came back, notes, tags, errors, conversations, files tasks changed and the lines in them, automations and why they didn’t run, projects, AIs and standing instructions. It takes ${SEARCH_HELP}.</p>
        <p class="muted small">Words can be in any order and in different places of the same thing. Several filters narrow it together. <code>tag:</code>, <code>ai:</code>, <code>status:</code>, <code>folder:</code> and <code>is:</code> find only tasks, <code>file:</code> also the changed files. The search box on Tasks takes the same.</p>`, { center: true });
    }
  }
  if (e.button === 1) return;
  const el = e.target.closest('[data-action]');
  if (!el || !ACTIONS[el.dataset.action]) return;
  // Links that also close a dialog keep their navigation.
  if (el.tagName === 'A' && el.dataset.action !== 'close') e.preventDefault();
  // What the action redraws can take the button with it: focus then goes to the same button as it's drawn now.
  const spot = el.contains(document.activeElement) ? focusSpot(document.body) : null;
  try {
    await ACTIONS[el.dataset.action](el, e);
  } catch (err) {
    toast(err.message, true);
    if (el.isConnected && el.disabled) el.disabled = false;
  }
  if (spot && !el.isConnected && document.activeElement === document.body) (document.querySelectorAll(spot.sel)[spot.i] ?? $(spot.sel))?.focus({ preventScroll: true });
}

async function onChange(e) {
  const el = e.target;
  const act = el.dataset.actionChange;
  if (el.dataset.selectTask != null) return toggleSelected(Number(el.dataset.selectTask));
  if (el.dataset.taskMore) {
    TASKS.setFilter(el.dataset.taskMore, el.value);
    // A date being typed keeps its place in the field; anything else can change which fields there are.
    redrawTasks({ bar: el.type !== 'date' });
    return TASKS.sync();
  }
  if (el.dataset.remind && el.value) return ACTIONS['task-remind']({ dataset: { id: el.dataset.remind, when: el.value } });
  if (act === 'toggle-demo') return toggleDemo();
  if (signIn.change(el) || sending.change(el) || budgets.change(el) || billed.change(el) || teams.change(el) || home.change(el)) return;
  if (act === 'cloud-stats') return changeCloudStats(el);
  if (act === 'ratings-filter-engine' || act === 'ratings-filter-kind') return filterRatings(el, act);
  if (act === 'chat-files') {
    const picked = [...el.files];
    el.value = '';
    return CHAT.add(picked);
  }
  if (act === 'pick-thread') {
    if (el.value) openThread(el.value).catch((err) => toast(err.message, true));
    return;
  }
  if (act === 'pick-engine' || act === 'set-engine') return pickEngine(el);
  if (act === 'backup-file') return chooseRestore(el);
  if (el.dataset.privacy) return changePrivacy(el);
  if (el.dataset.autoToggle) return toggleAutomation(el);
  if ('autoEvery' in el.dataset) {
    syncScheduleFields(el.form);
    $('#au-found').innerHTML = blanksNote($('#au-prompt').value, el.value, { esc });
    return;
  }
  if ('autoMode' in el.dataset) {
    $('#au-folder-field').hidden = el.value === 'compare';
    return;
  }
  return changeSetting(el);
}

// ── The parts of the page ────────────────────────────────────────────────
// The parts below call each other. These stand in for functions of a part that's made after the one it's passed to.
function openTaskFilter(...args) { return taskList.openTaskFilter(...args); }
function taskRow(...args) { return taskList.taskRow(...args); }
function closeModal(...args) { return dialogs.closeModal(...args); }
function openPanel(...args) { return dialogs.openPanel(...args); }
function openNewTask(...args) { return newTask.openNewTask(...args); }
function teamStrip(...args) { return newTask.teamStrip(...args); }
function updateStatus(...args) { return frame.updateStatus(...args); }
function openProject(...args) { return projectsPage.openProject(...args); }
function loadLocal(...args) { return toolsPage.loadLocal(...args); }
function openCompare(...args) { return taskReports.openCompare(...args); }
function openTask(...args) { return taskPanel.openTask(...args); }
function retryTask(...args) { return taskPanel.retryTask(...args); }
function askAssistant(...args) { return assistant.askAssistant(...args); }
function renderMsgs(...args) { return assistant.renderMsgs(...args); }
function useEngine(...args) { return assistant.useEngine(...args); }
function closePalette(...args) { return commandPalette.closePalette(...args); }

// Where a request would go, as you type it (features/routing-preview.js).
const routing = createRoutePreview({ S, $, esc, api, engineById, engineLogo, lineupStrip: teamStrip });
// Attached files and "Ask another AI" (features/chat.js).
const CHAT = chatExtras({ S, $, esc, ICON, toast, engineLogo, engineById, renderMsgs, company: (id) => sending.company(id), onFiles: () => sending.redrawFiles() });
// Usage & Costs, month by month (features/months.js).
const months = createMonths({ S, api, esc, ICON, fmtUsd, fmtNum, fmtPct, shortDay, plural, tile, bar, barCls, logo, emptyBlock, focusSpot, saveFile, toast });
// Statistics over a period you choose (features/statistics.js).
const statistics = createStatistics({ S, api, esc, ICON, fmtUsd, fmtNum, shortDay, plural, dur, rel, emptyBlock, engineById, logo, focusSpot, saveFile, toast });
// Every task, a page at a time, for Tasks; and any one task by its ID (features/tasks.js).
const TASKS = createTasks({ S, api, esc, ICON, plural, redraw: () => redrawTasks() });
// Diagnostics (features/diagnostics.js).
const diagnostics = createDiagnostics({ S, esc, ICON, api, toast, renderPage, rel, when, plural, logo });
// Standing instructions and "New task here" (features/instructions.js).
const standing = createInstructions({ S, esc, ICON, api, toast, load, openPanel, closeModal, openNewTask });
// A project's own settings (features/projects.js).
const projectSettings = createProjects({ S, esc, ICON, api, toast, load, openPanel, closeModal });
// What may leave this computer: allowed AIs, local-only mode and the notices (features/disclosure.js).
const sending = createDisclosure({ S, ICON, esc, api, toast, load, openPanel, closeModal });
// AI teams: rounds, extra roles and a finished team's summary (features/team.js).
const teams = createTeam({ S, ICON, esc, api, toast, load, fmtNum, renderPage: () => renderPage() });
// Limits on what your AIs use (features/budgets.js).
const budgets = createBudgets({ S, ICON, esc, api, toast, load, openPanel, closeModal, ask: sending.ask, bar, barCls });
// The question before an AI billed per use, and its card in Settings (features/billing.js).
const billed = createBilling({ S, ICON, esc, api, toast, ask: sending.ask });
// The window around the pages: Back and Forward, what you viewed last, panel widths, copying (features/shell.js).
const shell = createShell({ S, esc, ICON, toast, readStore, writeStore, openTask, openProject });
// Alerts (features/alerts.js).
const alertsPage = createAlerts({ S, ICON, esc, api, toast, load, renderPage, emptyBlock, plural, rel, when, byDay, rateRow, severityIcon: SEVERITY_ICON, go: goTo, retryTask });
// Overview: arranging it, what needs you, what just finished and the backups (features/home.js).
const home = createHome({ S, ICON, esc, api, toast, load, openPanel, renderPage, emptyBlock, taskRow, plural, rel, syncStanding, go: goTo });
// About RunFex, the policies and the open-source licenses (features/about.js).
const about = createAbout({ S, esc, ICON, md, api, toast, openPanel });
// What a task changed in its folder, and Put back (features/changes.js).
const changes = createChanges({ S, esc, ICON, api, toast, load, plural, fmtNum, rel, when, openTask });
// Working in a separate copy, and the review of what was changed there (features/review.js).
const reviews = createReview({
  S, esc, ICON, api, toast, load, plural, fmtNum, openTask, openPanel, saveFile, diffHtml: changes.diffHtml,
  modeChanged: (id) => (id === 'tt-way' ? refreshLineup() : id === 'ct-way' ? routing.taskChanged() : null),
});
// Updates of RunFex itself (features/updates.js).
const updates = createUpdates({ S, esc, ICON, api, toast, load, md, rel, fmtBytes, openPanel });
// Backups on this computer, and the preview before a restore (features/backups.js).
const localBackups = createBackups({ S, esc, ICON, api, toast, plural, rel, when, fmtBytes, dueIn, restored: afterRestore });
// Good and Not good, on tasks and replies, and what they add up to (features/ratings.js).
const ratings = createRatings({ S, api, renderPage, openTask, openTaskFilter, taskOf, TASKS });
const { allRatings, filterRatings, nextToRateBtn, openToRate, toolRatingsCard } = ratings;
// The Tasks page: its rows, filters, tags and selecting several (features/task-list.js).
const taskList = createTaskList({ S, api, load, renderPage, openCompare, reviews, shell, taskOf, TASKS });
const { redrawTasks, refreshTaskList, setTaskFilter, showTasksWith, toggleSelected } = taskList;
// Charts (features/charts.js).
const charts = createCharts({ S });
const { drawChart, foldSeries, toolColors } = charts;
// Up and Down in the command bar bring back what you asked before (features/prompts.js).
const askedBefore = createPrompts({ S });
const { rememberPrompt, stepPrompt } = askedBefore;
// Dialogs: one at a time, over the page (features/dialogs.js).
const dialogs = createDialogs({ S, renderPage, changes, reviews, TASKS });
// The Map page (features/map-page.js).
const mapPage = createMapPage({ S, api });
const { refreshMap } = mapPage;
// Cloud sync, in Settings (features/cloud-sync.js).
const cloudSync = createCloudSync({ S, api, load, afterRestore, updateStatus });
const { changeCloudStats, cloudSyncCard, loadCloudSync } = cloudSync;
// Starting a task or an AI team (features/new-task.js).
const newTask = createNewTask({
  S, api, load, openPanel, closeModal, openTask, reviews, routing, sending, setTaskFilter, taskOf, teams,
});
const { lineupStrip, openTeamTask, recentChips, refreshLineup, startedTeam } = newTask;
// What stays around the pages: the menu, tabs, explorer and status bar (features/frame.js).
const frame = createFrame({ S, openPanel, loadLocal, sending, shell });
const {
  closeTab, flash, openShortcuts, renderShell, reopenTab, saveTabs, tabKey, updateChrome, updateRecent, updateTabs,
} = frame;
// Projects (features/projects-page.js).
const projectsPage = createProjectsPage({
  S, api, renderPage, closeModal, budgets, projectSettings, sending, shell, standing, updateRecent,
});
const { loadProjects, projectListHtml } = projectsPage;
// Automations (features/automations-page.js).
const automationsPage = createAutomationsPage({
  S, api, load, renderPage, openPanel, closeModal, openTask, recentChips, reviews, sending, taskOf,
});
const { openAutomation, openAutomationHistory, toggleAutomation } = automationsPage;
// Creating the account and signing in (features/sign-in.js).
const signIn = createSignIn({ S, api, closeModal, about, boot, closePalette, refresh });
const { googleFlow, showAuth, stopGoogleFlow, updatePasswordRules } = signIn;
// Sign-in & security (features/security.js).
const security = createSecurity({ S, api, renderPage, ACTIONS, googleFlow, stopGoogleFlow });
// Privacy & data (features/privacy-page.js).
const privacyPage = createPrivacyPage({ S, api, load, renderPage, openPanel, closeModal, about });
const { changePrivacy } = privacyPage;
// Settings (features/settings-page.js).
const settingsPage = createSettingsPage({
  S, api, load, renderPage, openPanel, closeModal, afterRestore, billed, budgets, cloudSyncCard, lineupStrip, loadCloudSync,
  loadLocal, localBackups, sending, standing, teams, updates,
});
const { changeSetting, chooseRestore, jumpToSetting } = settingsPage;
// AI Tools, each tool’s page, and connecting one (features/tools-page.js).
const toolsPage = createToolsPage({
  S, api, load, renderPage, openPanel, closeModal, drawChart, flash, shell, taskRow, toolRatingsCard, useEngine,
});
const { openAddTool } = toolsPage;
// Usage & Costs (features/usage-page.js).
const usagePage = createUsagePage({ S, drawChart, foldSeries, months });
// Statistics and your week (features/stats-page.js).
const statsPage = createStatsPage({ S, api, renderPage, allRatings, drawChart, statistics, toolColors });
// A task as a report, and two side by side (features/task-report.js).
const taskReports = createTaskReports({ S, api, openPanel, shell, standing, taskOf, teams });
// A task’s panel (features/task-panel.js).
const taskPanel = createTaskPanel({
  S, api, load, openPanel, closeModal, ACTIONS, alertsPage, askAssistant, changes, nextToRateBtn, reviews, setTaskFilter,
  shell, standing, taskOf, TASKS, teams, toggleSelected, updateRecent,
});
const { openTaskFile, refreshOpenTask } = taskPanel;
// The assistant’s chat, on its page and in the side panel (features/assistant.js).
const assistant = createAssistant({ S, api, load, renderPage, openPanel, closeModal, CHAT, billed, sending, shell, writes });
const {
  chatOnScreen, dockShown, openConversation, openThread, pickEngine, renderChat, renderDock, sendChat, toggleDock,
} = assistant;
// Overview (features/overview.js).
const overview = createOverview({ S, renderPage, home, lineupStrip, loadLocal, sending, taskRow, teamStrip });
// The command palette: Ctrl+P to search, Ctrl+Shift+P for commands (features/command-palette.js).
const commandPalette = createCommandPalette({
  S, api, load, renderPage, closeModal, about, ACTIONS, chatOnScreen, diagnostics, jumpToSetting, loadProjects, openAddTool,
  openAutomation, openAutomationHistory, openConversation, openNewTask, openProject, openShortcuts, openTask, openTaskFile,
  openTaskFilter, openTeamTask, openToRate, reopenTab, saveTabs, setTheme, shell, showTasksWith, tabKey, toggleDemo,
  toggleDock, updateRecent, updateTabs,
});
const { openPalette, renderPalette, runPalette, searchInside } = commandPalette;
Object.assign(VIEWS,
  taskList.views, mapPage.views, projectsPage.views, automationsPage.views, security.views, privacyPage.views,
  settingsPage.views, toolsPage.views, usagePage.views, statsPage.views, assistant.views, overview.views,
);
Object.assign(AFTER,
  taskList.after, mapPage.after, projectsPage.after, security.after, privacyPage.after, settingsPage.after, toolsPage.after,
  usagePage.after, statsPage.after, assistant.after, overview.after,
);
Object.assign(ACTIONS,
  routing.actions, CHAT.actions, months.actions, statistics.actions, diagnostics.actions, standing.actions,
  projectSettings.actions, sending.actions, budgets.actions, shell.actions, alertsPage.actions, home.actions, about.actions,
  changes.actions, reviews.actions, updates.actions, localBackups.actions, ratings.actions, taskList.actions,
  cloudSync.actions, newTask.actions, frame.actions, projectsPage.actions, automationsPage.actions, signIn.actions,
  security.actions, privacyPage.actions, settingsPage.actions, toolsPage.actions, usagePage.actions, statsPage.actions,
  taskReports.actions, taskPanel.actions, assistant.actions, overview.actions, commandPalette.actions,
);
Object.assign(FORMS,
  standing.forms, projectSettings.forms, sending.forms, budgets.forms, localBackups.forms, taskList.forms, cloudSync.forms,
  newTask.forms, automationsPage.forms, signIn.forms, security.forms, privacyPage.forms, settingsPage.forms, toolsPage.forms,
  taskPanel.forms, assistant.forms,
);

// ── Boot ─────────────────────────────────────────────────────────────────
let wired = false;
let taskTyping = 0; // the wait after a key before Tasks searches
async function boot() {
  syncTitleBar();
  if (!wired) {
    wired = true;
    window.addEventListener('hashchange', () => {
      const left = $('#content')?.scrollTop ?? 0;
      if (S.page === 'tasks') S.tasksAt = left;
      (S.scrolled ??= {})[tabKey()] = left;
      Object.assign(S, routeFromHash());
      S.confirmRemove = null;
      S.confirmAuto = null;
      S.eraseOpen = false;
      S.secForm = null;
      S.secSetup = null;
      S.secCodes = null;
      // A "Clear read alerts?" question doesn't wait on Alerts for your next visit (the palette's one goes straight there).
      if (S.page !== 'notifications') S.clearAlerts = false;
      if (S.pal) closePalette({ restore: false });
      closeModal();
      updateChrome();
      renderPage();
      // The link or button that was pressed may have gone with the page before: the keyboard goes on in the new one.
      if (document.activeElement === document.body) $('#content')?.focus({ preventScroll: true });
      // Tasks, and a page you go back to, open where you left them; every other page at its top.
      $('#content')?.scrollTo(0, S.page === 'tasks' ? S.tasksAt ?? 0 : shell.returned() ? S.scrolled[tabKey()] ?? 0 : 0);
    });
    document.addEventListener('click', onClick);
    window.addEventListener('resize', fitTabs);
    // The tab strip has no scrollbar; the mouse wheel scrolls it sideways, like an editor's tabs.
    document.addEventListener('wheel', (e) => {
      const tabs = e.target.closest?.('.wb-tabs');
      if (!tabs || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      tabs.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    document.addEventListener('auxclick', (e) => {
      const tab = e.button === 1 && e.target.closest('.wb-tab');
      if (!tab) return;
      e.preventDefault();
      closeTab(tab.querySelector('[data-action="close-tab"]').dataset.key);
    });
    document.addEventListener('submit', onSubmit);
    CHAT.listen();
    shell.listen();
    document.addEventListener('change', onChange);
    // An open Snooze menu closes when you click elsewhere or press Escape.
    const closeSnooze = (keep) => document.querySelectorAll('details.snooze[open]').forEach((x) => x !== keep && x.removeAttribute('open'));
    document.addEventListener('click', (e) => closeSnooze(e.target.closest?.('details.snooze')), true);
    document.addEventListener('keydown', (e) => {
      const open = e.key === 'Escape' && document.querySelector('details.snooze[open]');
      if (!open) return;
      e.stopPropagation();
      open.removeAttribute('open');
      open.querySelector('summary')?.focus();
    }, true);
    // How long a working step has been at it, in an open task panel, kept current between refreshes.
    setInterval(() => {
      for (const el of document.querySelectorAll('[data-since]')) {
        const ms = Date.now() - Date.parse(el.dataset.since);
        if (Number.isFinite(ms)) el.textContent = dur(ms);
      }
    }, 5_000);
    document.addEventListener('input', (e) => {
      if (e.target.closest?.('form[data-form="setup"], form[data-form="google-register"], form[data-form="change-password"]') && ['f-pass', 'f-user', 'cp-next'].includes(e.target.id)) updatePasswordRules(e.target.form);
      if (e.target.id === 'pal-q' && S.pal) {
        S.pal.q = e.target.value;
        S.pal.active = 0;
        renderPalette();
        return searchInside();
      }
      if (e.target.id === 'chat-input') autosize(e.target);
      else if (e.target.id === 'au-prompt') $('#au-found').innerHTML = blanksNote(e.target.value, $('#au-every').value, { esc });
      else if (e.target.id === 'tt-folder') refreshLineup();
      else if (e.target.id === 'tt-check') e.target.dataset.typed = '1';
      else if (e.target.dataset?.route) routing.typed(e.target);
      else if (e.target.id === 'task-search') {
        S.taskQuery = e.target.value;
        clearTimeout(taskTyping);
        if (S.data.demo) refreshTaskList();
        else taskTyping = setTimeout(() => TASKS.sync(), 180);
      } else if (e.target.id === 'project-search') {
        S.projectQuery = e.target.value;
        $('#project-list').innerHTML = projectListHtml();
      } else if (e.target.id === 'task-note') {
        // Kept while the panel redraws; "Not saved yet" until you save.
        S.noteDraft = { id: Number(e.target.dataset.id), text: e.target.value };
        const state = $('#note-state');
        if (state) state.textContent = 'Not saved yet';
      }
    });
    document.addEventListener('keyup', (e) => {
      const caps = $('#caps');
      if (caps && e.getModifierState) caps.hidden = !e.getModifierState('CapsLock');
    });
    document.addEventListener('keydown', (e) => {
      // A question asked on top of everything (features/disclosure.js) has the keyboard to itself. Escape closes it, not
      // what's under it.
      const question = $('dialog[open]');
      if (question) {
        if (e.key === 'Tab') keepTabIn(question, e);
        return;
      }
      if (e.key === 'Tab' && !e.ctrlKey && !S.pal && $('#modal-root .panel') && keepTabIn($('#modal-root .panel'), e)) return;
      if (e.target.id === 'chat-input' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        e.target.form.requestSubmit();
        return;
      }
      if (e.target.id === 'task-note' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        $('#modal-root [data-action="save-note"]')?.click();
        return;
      }
      if (e.target.id === 'fu-text' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.target.form.requestSubmit();
        return;
      }
      if (S.pal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          return closePalette();
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const n = S.pal.results?.length ?? 0;
          if (n) S.pal.active = (S.pal.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
          return renderPalette();
        }
        const how = $('.pal-how');
        if (e.key === 'Enter' && document.activeElement !== how) {
          e.preventDefault();
          return runPalette(S.pal.active);
        }
        // Two things take focus here: the search box and Search tips.
        if (e.key === 'Tab') {
          e.preventDefault();
          return (document.activeElement === how ? $('#pal-q') : how).focus();
        }
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (S.user && S.data && mod && !e.altKey && (k === 'p' || k === 'k')) {
        e.preventDefault();
        return S.pal ? closePalette() : openPalette(e.shiftKey && k === 'p' ? '>' : '');
      }
      if (S.user && S.data && mod && !e.altKey && !e.shiftKey && k === 'l') {
        e.preventDefault();
        return toggleDock();
      }
      if (e.key === 'Escape') closeModal();
      // Ctrl+Tab / Ctrl+Shift+Tab: the next or previous open tab, like an editor.
      if (e.key === 'Tab' && e.ctrlKey && !e.altKey && !e.metaKey && S.user && S.tabs.length > 1) {
        e.preventDefault();
        const i = S.tabs.indexOf(tabKey());
        const next = S.tabs[(i + (e.shiftKey ? -1 : 1) + S.tabs.length) % S.tabs.length];
        if (next) {
          closeModal();
          location.hash = `#${next}`;
        }
        return;
      }
      // Up and Down in the command bar: what you asked before.
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod && !e.altKey && !e.shiftKey && e.target.classList?.contains('command-input')) {
        if (stepPrompt(e.target, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
        return;
      }
      // Left and Right move between the buttons of a filter row (Tasks, Alerts, Statistics, Settings links); Enter or
      // Space picks one, as before.
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod && !e.altKey && !e.shiftKey && e.target.dataset?.action
        && e.target.matches?.('.seg-btn, .jump-links .chip, [data-action="task-filter"]')) {
        const row = [...e.target.parentElement.querySelectorAll(`[data-action="${CSS.escape(e.target.dataset.action)}"]`)].filter((b) => !b.disabled);
        const i = row.indexOf(e.target);
        const to = row[i + (e.key === 'ArrowRight' ? 1 : -1)];
        if (to) {
          e.preventDefault();
          to.focus();
        }
        return;
      }
      // Ctrl+W closes this tab (not the last one); Ctrl+Shift+T opens the last closed one again.
      if (S.user && S.data && mod && !e.altKey && k === 'w') {
        e.preventDefault();
        if (!e.shiftKey && S.tabs.length > 1) closeTab(tabKey());
        return;
      }
      if (S.user && S.data && mod && e.shiftKey && !e.altKey && k === 't') {
        e.preventDefault();
        return reopenTab();
      }
      // Alt+Left and Alt+Right: back and forward. In a text box they stay what they are there.
      if (S.user && S.data && e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName ?? '') && !e.target.isContentEditable) {
        e.preventDefault();
        return shell.go(e.key === 'ArrowLeft' ? 'back' : 'forward');
      }
      // Alt+1 to Alt+9: that tab.
      if (S.user && S.data && e.altKey && !mod && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const to = S.tabs[Number(e.key) - 1];
        if (to) {
          e.preventDefault();
          closeModal();
          location.hash = `#${to}`;
        }
        return;
      }
      // / outside a text box jumps to the command bar on the overview.
      const typingNow = /INPUT|SELECT|TEXTAREA/.test(e.target.tagName ?? '') || e.target.isContentEditable;
      // ? outside a text box lists the shortcuts.
      if (e.key === '?' && !typingNow && !mod && !e.altKey && S.user && S.data && !S.pal) {
        e.preventDefault();
        return openShortcuts();
      }
      if (e.key === '/' && !typingNow && !e.ctrlKey && !e.metaKey) {
        if (!S.user || !S.data) return;
        e.preventDefault();
        closeModal();
        // On a page with its own search box (Tasks, Projects), it goes there instead.
        const own = { tasks: '#task-search', projects: '#project-search' }[S.page];
        if (own && $(own)) return $(own).focus();
        const focusBar = () => $('.command-input')?.focus();
        if (S.page === 'dashboard') focusBar();
        else {
          location.hash = '#dashboard';
          setTimeout(focusBar, 60);
        }
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !S.user) return clearTimeout(S.timer);
      load().finally(schedulePoll);
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      syncTitleBar();
      if (S.data) renderPage();
    });
  }
  let st;
  try {
    st = await api('/api/auth/status');
  } catch (err) {
    $('#root').innerHTML = `<div class="auth"><div class="auth-card"><div class="callout err">Can’t reach the server: ${esc(err.message)}</div><div class="form-actions"><button class="btn primary" id="boot-again">Try again</button></div></div></div>`;
    $('#boot-again').addEventListener('click', () => location.reload());
    return;
  }
  if (!st.user) return showAuth();
  S.user = st.user;
  S.desktop = Boolean(st.desktop);
  setSignInWith(st.user);
  writeStore(LAST_USER, st.user.username ?? null); // the next sign-in only asks for the password
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  renderShell();
  updateChrome();
  renderPage();
  await load({ force: true });
  schedulePoll();
  sending.onOpen();
  updates.announce();
}

boot();
