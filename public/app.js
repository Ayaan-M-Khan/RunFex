import { blanksNote, syncScheduleFields } from './features/automations.js';
import { createMonths } from './features/months.js';
import { createStatistics } from './features/statistics.js';
import { createProjects } from './features/projects.js';
import { createAlerts } from './features/alerts.js';
import { createHome } from './features/home.js';
import { createBudgets } from './features/budgets.js';
import { createTeam } from './features/team.js';
import { createInstructions } from './features/instructions.js';
import { SEARCH_HELP, createTasks, markTerms, reallyFailed, taskStatus } from './features/tasks.js';
import { chatExtras } from './features/chat.js';
import { createAbout } from './features/about.js';
import { createDisclosure } from './features/disclosure.js';
import { createChanges } from './features/changes.js';
import { createReview } from './features/review.js';
import { createBackups } from './features/backups.js';
import { createRoutePreview } from './features/routing-preview.js';
import { createDiagnostics } from './features/diagnostics.js';
import { createUpdates } from './features/updates.js';
import { createShell, keepTabIn } from './features/shell.js';
import { createRefresh, latest } from './core/refresh.js';
import { setHtml } from './core/patch.js';
import {
  byDay, csvCell, dur, esc, fmtBytes, fmtNum, fmtPct, fmtUsd, localDay, or, plural, rel, reportingCost, shortDay, when,
} from './core/format.js';
import { $, autosize, focusSpot, giveBackFocus, saveFile, toast } from './core/dom.js';
import { ICON } from './core/icons.js';
import { readStore, writeStore } from './core/store.js';
import { PAGES } from './core/pages.js';
import { md } from './core/markdown.js';
import { engineById, engineLogo, logo } from './core/logos.js';
import {
  accountLine, bar, barCls, dailyTotal, emptyBlock, KIND_LABEL, limitMeters, pill, SEVERITY_ICON, tile, toolStatus,
} from './features/parts.js';
import { createRatings, RATE_REASONS, rateNudge, rateRow, reasonChips } from './features/ratings.js';
import { createTaskList, TASK_FILTERS } from './features/task-list.js';
import { createCharts } from './features/charts.js';
import { createPrompts } from './features/prompts.js';
import { createDialogs } from './features/dialogs.js';
import { createMapPage } from './features/map-page.js';
import { createCloudSync, dueIn, syncStanding } from './features/cloud-sync.js';
import { createNewTask } from './features/new-task.js';
import { createFrame, fitTabs } from './features/frame.js';
import { createProjectsPage } from './features/projects-page.js';
import { createAutomationsPage } from './features/automations-page.js';
import { createSignIn, LAST_USER } from './features/sign-in.js';
import { createSecurity } from './features/security.js';
import { createPrivacyPage } from './features/privacy-page.js';
import { createSettingsPage, SETTINGS_JUMPS } from './features/settings-page.js';
import { createToolsPage } from './features/tools-page.js';
import { createUsagePage } from './features/usage-page.js';
import { createStatsPage } from './features/stats-page.js';
import { createTaskReports } from './features/task-report.js';
import { createTaskPanel } from './features/task-panel.js';

// ── Helpers ──────────────────────────────────────────────────────────────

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
  return { page: PAGES[h] && h !== 'tool' ? h : 'dashboard', toolId: null };
}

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

async function api(path, { method = 'GET', body, timeout = method === 'GET' ? 30_000 : 0 } = {}) {
  if (method !== 'GET' && method !== 'DELETE') await sending.before(path, body);
  const read = async (b) => (await request(path, { method, body: b, timeout })).json;
  if (method === 'GET') return read(body);
  try {
    return await changing(() => read(body));
  } catch (err) {
    // A run that would pass a limit you set: you're asked, and a yes sends it once more (features/budgets.js).
    if (!err.overBudget || body?.over_budget) throw err;
    if (await budgets.confirm(err.overBudget)) return changing(() => read({ ...body, over_budget: true }));
    throw new Error('It wasn’t started.');
  }
}

async function request(path, { method = 'GET', body, timeout = 30_000, etag = null } = {}) {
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
  if (res.status === 401 && !path.startsWith('/api/auth')) {
    S.user = null;
    await showAuth();
    throw new Error(json.error || 'Sign in to continue.');
  }
  if (!res.ok && !(etag && res.status === 304)) {
    throw Object.assign(new Error(json.error || `Request failed (${res.status}).`), { status: res.status, overBudget: res.status === 409 ? json.over_budget : undefined });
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

window.accCsvCell = csvCell; // for the interface checks

// ── Tabs, explorer and status bar ────────────────────────────────────────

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

// ── Assistant: overview command bar and chat ─────────────────────────────
function suggestions(d) {
  const out = ['What needs my attention right now?'];
  if (d.tasks.some((t) => t.status === 'running' && t.kind !== 'session')) out.push('When will my running tasks finish?');
  const failed = d.tasks.find(reallyFailed);
  if (failed) out.push(`Why did “${failed.name}” fail, and what should I do?`);
  if (d.tools.some((t) => t.kind === 'local' && t.tokens_today)) out.push('How much have I used my AI apps today?');
  out.push('How is my spending this month compared to my budgets?');
  out.push('Draft a short report of this month’s AI usage');
  return out.slice(0, 4);
}

function connectPrompt(d) {
  const local = S.local;
  // Connected but not ready yet (not signed in, not installed): point to its page to finish.
  const pending = d.engines.filter((e) => e.kind === 'cli' && e.integration_id && !e.ready);
  const found = (local ?? []).filter((l) => l.installed && !l.connected_id);
  const buttons = [
    ...pending.map((e) => `<a class="btn primary" href="#tool-${e.integration_id}">${engineLogo(e, 'xs')}Finish setting up ${esc(e.label)}</a>`),
    ...found.map((l) => `<button class="btn" data-action="connect-local" data-id="${esc(l.id)}">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'xs')}Connect ${esc(l.name)}</button>`),
  ];
  if (!buttons.length) buttons.push('<button class="btn" data-action="add-tool">Connect an AI app</button>');
  const why = pending.length ? ` ${pending.map((e) => e.reason).join(' ')}` : '';
  return `<div class="hero-connect">
    <p>Connect Claude Code, Codex, Gemini CLI, GitHub Copilot or Cursor, already signed in on this computer, to ask questions and run tasks from here.${esc(why)}</p>
    <div class="form-actions">${buttons.join('')}<a class="btn ghost" href="#settings">Use an API key instead</a></div></div>`;
}

function hero(d) {
  const e = d.engine;
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const ask = d.demo
    ? `<p class="hero-note">The assistant works with your real data. Exit demo to ask it something.</p>${d.team?.lineup ? `<div class="hero-team"><span class="lineup-label">AI team</span>${lineupStrip(d.team.lineup)}</div>` : ''}`
    : !e
      ? sending.blocked(d) || connectPrompt(d)
      : heroCommand(d);
  return `<section class="hero a-hero">
    <div class="hero-top"><div><div class="eyebrow">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</div>
      <h2>${esc(greet)}, ${esc(S.user.username)}</h2></div>${home.arrangeButton()}</div>
    ${ask}
    ${rateNudge(d)}
  </section>`;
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

/** The overview's command bar: ask the assistant, or hand the goal to the AI team. */
function heroCommand(d) {
  const e = d.engine;
  const team = S.heroMode === 'team';
  const all = S.heroMode === 'compare';
  const ready = d.engines.filter((x) => x.ready);
  const smart = d.engine_choice === 'auto' && ready.length > 1;
  const toggle = `<div class="mode-switch" role="group" aria-label="How to run it">
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="ask" aria-pressed="${!team && !all}">${ICON.chat}${smart ? 'Ask' : `Ask ${esc(e.label)}`}</button>
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="team" aria-pressed="${team}">${ICON.team}AI team</button>
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="compare" aria-pressed="${all}">${ICON.grid}Ask all</button></div>`;
  if (all) {
    return `${toggle}<form class="command" data-form="team-quick" data-mode="compare">
        <span class="command-engine team-mark">${ICON.grid}</span>
        <input class="command-input" name="goal" placeholder="Ask every connected AI the same thing…" autocomplete="off" maxlength="4000" aria-label="Question for every AI">
        <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask all</span></button>
      </form>
      <div class="lineup">${ready.map((x) => `<span class="lineup-step">${engineLogo(x, 'xs')}<span>${esc(x.label)}</span></span>`).join('')}<span class="lineup-arrow" aria-hidden="true">→</span><span class="lineup-step">${d.team?.lineup ? engineById(d.team.lineup.builder.id, d.team.lineup.builder.label) : ''}<span><b>Combine</b> ${esc(d.team?.lineup?.builder.label ?? '')}</span></span></div>
      <p class="hero-foot">${ready.length > 1 ? `${esc(sending.askAllNote(ready.slice(0, 6).map((x) => x.id), d.team?.lineup?.builder.id))} You can read each answer on the task.` : 'Connect more AIs to compare their answers. With one, you get its answer.'}</p>`;
  }
  if (!team) {
    return `${toggle}<form class="command" data-form="ask">
        <span class="command-engine" id="route-logo" data-mount title="${esc(smart ? 'Automatic: the best AI for each request' : `${e.label}, ${e.via}`)}">${smart ? `<span class="logo sm hue-brand">${ICON.spark}</span>` : engineLogo(e, 'sm')}</span>
        <input class="command-input" name="text" data-route="ask" placeholder="${smart ? 'Ask anything, or hand it work. The best AI for it answers…' : `Ask ${esc(e.label)} about your tools, or tell it what to do…`}" autocomplete="off" maxlength="8000" aria-label="Ask the assistant">
        <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask</span></button>
      </form>
      <div class="route-hint" id="route-hint" aria-live="polite" data-mount></div>
      <div class="chips">${suggestions(d).map((p) => `<button class="chip" data-action="ask" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <p class="hero-foot">${smart ? `<b>Automatic</b>: each request goes to whichever of your ${ready.length} AIs suits it best, using your plans before any API key` : `Runs through <b>${esc(e.label)}</b> with ${esc(e.via)}`} · <a href="#assistant">Open chat</a> · <a href="#settings">Change</a></p>`;
  }
  return `${toggle}<form class="command" data-form="team-quick">
      <span class="command-engine team-mark">${ICON.team}</span>
      <input class="command-input" name="goal" data-route="team" placeholder="Describe what the team should make…" autocomplete="off" maxlength="4000" aria-label="Goal for the AI team">
      <button class="btn primary" type="submit">${ICON.play}<span class="hide-sm">Start</span></button>
    </form>
    <div id="team-lineup" data-mount>${teamStrip(d.team?.lineup)}</div>
    <div class="route-hint" id="route-hint" aria-live="polite" data-mount></div>
    <p class="hero-foot">Each AI does the part it’s best at, in the background. Follow it on the Tasks page. <button class="link" type="button" data-action="team-folder">${ICON.folder}Work on files in a folder</button> · <a href="#settings">Change who does what</a></p>`;
}

function routeNote(r) {
  return `<div class="route-note" title="${esc(r.why ?? '')}">${engineById(r.engine, r.engine_label)}<span>Automatic: ${esc(r.category_label ?? 'this request')} → <b>${esc(r.engine_label)}</b>${r.from ? ` <span class="faint">(switched from ${esc(r.from)})</span>` : ''}${r.handoff ? ` <span class="faint">· ${esc(r.handoff)}</span>` : ''}${sending.routeCompany(r)}</span></div>`;
}

/**
 * Good / Not good on a chat reply: small thumbs beside Copy, on the last reply to each of your messages. They count
 * for the AI that wrote it and the kind of request it was, so Automatic leans toward the AIs whose replies you like.
 */
function replyRate(turn, r, label) {
  const v = r?.value ?? 0;
  const from = label ? ` from ${label}` : '';
  const why = v === -1 && r?.reason ? `: ${RATE_REASONS[r.reason] ?? r.reason}` : '';
  const btn = (value, name, now) => `<button type="button" class="bubble-rate${value < 0 ? ' down' : ''}" data-action="rate-reply" data-turn="${turn}" data-value="${value}"
    aria-pressed="${v === value}" aria-label="${esc(name)}" title="${esc(v === value ? `${now}. Press again to clear it.` : name)}">${ICON.thumb}</button>`;
  return btn(1, `Good reply${from}`, 'You rated this reply good') + btn(-1, `Not good reply${from}`, `You rated this reply not good${why}`);
}

function chatItem(it, i) {
  if (it.role === 'user' && it.again) return CHAT.againLine(it);
  if (it.role === 'user') return `<div class="msg user"><div class="bubble">${esc(it.text)}${CHAT.sentFiles(it)}</div></div>${it.route ? routeNote(it.route) : ''}`;
  if (it.role === 'assistant') {
    // The AI that wrote this reply: on Automatic, different requests in one conversation can go to different AIs.
    const tid = it.engine ?? S.chat.thread?.route?.engine ?? S.chat.thread?.engine;
    const e = (tid && S.data?.engines.find((x) => x.id === tid)) || S.data?.engine;
    const idle = it.text && !S.chat.streaming;
    const copy = idle ? `<button class="bubble-copy" data-action="copy-reply" data-index="${i}" aria-label="Copy this reply" title="Copy">${ICON.check}<span>Copy</span></button>` : '';
    const rating = it.turn != null ? S.chat.thread?.ratings?.[it.turn] : null;
    const rate = idle && it.turn != null && !S.data?.demo ? replyRate(it.turn, rating, e?.label) : '';
    // After Not good: why, if you want to say (the chips stay until your next message).
    const why = rate && rating?.value === -1 && S.chat.why === it.turn
      ? `<div class="reply-why">${reasonChips(rating.reason, `data-action="reply-reason" data-turn="${it.turn}"`)}</div>` : '';
    const tools = copy || rate ? `<div class="bubble-tools${rating?.value ? ' rated' : ''}">${rate}${copy}</div>` : '';
    return `<div class="msg ai">${e ? engineLogo(e, 'xs') : `<span class="logo xs hue-brand">${ICON.spark}</span>`}<div class="bubble md">${CHAT.byline(S.chat.thread?.items ?? [], i, e?.label)}${it.text ? md(it.text) : '<span class="typing"><i></i><i></i><i></i></span>'}</div>${tools}</div>${why}`;
  }
  if (it.role === 'action') {
    const icon = it.pending ? '<span class="spin"></span>' : it.ok ? ICON.check : ICON.x;
    return `<div class="act ${it.pending ? '' : it.ok ? 'ok' : 'err'}">${icon}<span>${esc(it.label)}${it.error ? ` · ${esc(it.error)}` : ''}</span></div>`;
  }
  return `<div class="chat-note ${it.role === 'error' ? 'err' : ''}">${esc(it.text)}${it.role === 'error' ? shell.copyButton(it.text, 'Copy error') : ''}</div>`;
}

function renderMsgs() {
  const el = $('#msgs');
  if (!el) return;
  const c = S.chat;
  const items = c.thread?.items ?? [];
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  // Conversations from before per-message routing have one route for the whole thread; show it at the top.
  const r = c.thread?.route;
  const top = r && !items.some((it) => it.route) ? routeNote(r) : '';
  const askable = CHAT.askable(items);
  el.innerHTML = items.length
    ? top + items.map((it, i) => chatItem(it, i) + (i === askable ? CHAT.againRow(items) : '')).join('')
    : `<div class="chat-empty"><h3>What can I do for you?</h3>
        <div class="chips">${suggestions(S.data).map((p) => `<button class="chip" data-action="ask-here" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div></div>`;
  if (nearBottom || c.streaming) el.scrollTop = el.scrollHeight;
  const form = $('#chat-form');
  if (form) {
    form.querySelector('[data-role="send"]').hidden = c.streaming;
    form.querySelector('[data-role="stop"]').hidden = !c.streaming;
  }
}

let msgFrame = 0;
const renderMsgsSoon = () => {
  if (!msgFrame) msgFrame = requestAnimationFrame(() => {
    msgFrame = 0;
    renderMsgs();
  });
};

const readThread = latest((id) => api(`/api/assistant/threads/${id}`));
async function loadThreads() {
  S.chat.threads = await api('/api/assistant/threads');
  S.chat.loaded = true;
}

async function openThread(id) {
  const r = await readThread(id);
  if (!r) return; // you opened another one while this loaded
  S.chat.thread = r.value;
  S.chat.why = null;
  S.chat.againOpen = false;
  if (chatOnScreen()) renderChat();
}

/**
 * Sends a message, with any files attached to it, and reads the reply as it streams in. `again` (an AI's id) sends the
 * last message once more, to that AI, instead of new text. `engine`: the AI picked for this message alone.
 */
async function sendChat(text, { files = [], again = null, engine = null } = {}) {
  const c = S.chat;
  text = text.trim();
  if ((!text && !again) || c.streaming) return;
  await sending.before('chat');
  if (!c.thread) {
    c.thread = await api('/api/assistant/threads', { method: 'POST' });
    c.threads.unshift({ id: c.thread.id, title: 'New conversation', updated_at: c.thread.updated_at });
  }
  const thread = c.thread;
  const asked = { role: 'user', text, ...(again ? { again } : {}), ...(files.length ? { files: files.map(({ name, size }) => ({ name, size })) } : {}) };
  thread.items.push(asked);
  // A message that couldn't be sent goes back to the composer whole: its text and its files.
  const giveBack = (unsent, { lost = true } = {}) => {
    if (again || lost) thread.items = thread.items.filter((x) => x !== asked);
    if (again) return;
    c.draft = unsent;
    if (files.length) c.files = [...files, ...(c.files ?? [])].slice(0, 4);
  };
  c.againOpen = false;
  c.streaming = true;
  c.draft = '';
  c.why = null; // a reply's 'Why?' chips close when you send the next message
  let current = null; // the assistant bubble being written
  let turnEngine = again ?? engine; // the AI this request went to, once the server says
  const assistantBubble = () => {
    if (!current) {
      current = { role: 'assistant', text: '', engine: turnEngine };
      thread.items.push(current);
    }
    return current;
  };
  assistantBubble();
  renderMsgs();
  const finishPending = () => thread.items.forEach((it) => {
    if (it.pending) {
      it.pending = false;
      it.ok = true;
    }
  });
  const dropEmpty = () => {
    if (current && !current.text) thread.items.splice(thread.items.indexOf(current), 1);
    current = null;
  };

  writes.count += 1;
  try {
    const res = await fetch(`/api/assistant/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { 'x-acc-request': '1', 'content-type': 'application/json' },
      body: JSON.stringify(again ? { again: true, engine: again } : { text, ...(engine ? { engine } : {}), ...(files.length ? { files: files.map(({ name, text: t }) => ({ name, text: t })) } : {}) }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.error || `Request failed (${res.status}).`), { unsent: text });
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'route') {
          thread.route = ev;
          turnEngine = ev.engine;
          asked.route = ev;
          if (current) current.engine = ev.engine;
        } else if (ev.type === 'text') {
          finishPending();
          assistantBubble().text += ev.delta;
        } else if (ev.type === 'searching') {
          dropEmpty();
          thread.items.push({ role: 'action', label: 'Searching the web', pending: true });
        } else if (ev.type === 'tool') {
          dropEmpty();
          thread.items.push({ role: 'action', label: ev.label, pending: true });
        } else if (ev.type === 'tool_done') {
          const it = [...thread.items].reverse().find((x) => x.role === 'action' && x.pending);
          if (it) Object.assign(it, { pending: false, ok: ev.ok, label: ev.label, error: ev.error });
        } else if (ev.type === 'turn') {
          if (current?.text) current = null;
          assistantBubble();
        } else if (ev.type === 'notice' || ev.type === 'error') {
          dropEmpty();
          thread.items.push({ role: ev.type === 'error' ? 'error' : 'notice', text: ev.type === 'error' ? ev.message : ev.text, handoff: Boolean(ev.handoff) });
          if (ev.unsent) giveBack(ev.unsent);
        } else if (ev.type === 'done') {
          if (S.chat.thread?.id === ev.thread.id) {
            const notes = thread.items.filter((x) => (x.role === 'error' || x.role === 'notice') && !x.handoff);
            S.chat.thread = { ...ev.thread, items: [...ev.thread.items, ...notes] };
          }
          const entry = c.threads.find((x) => x.id === ev.thread.id);
          if (entry) entry.title = ev.thread.title;
        }
        renderMsgsSoon();
      }
    }
  } catch (err) {
    dropEmpty();
    thread.items.push({ role: 'error', text: err.message });
    giveBack(err.unsent ?? text, { lost: Boolean(err.unsent) }); // cut off midway: it may have arrived, so it stays
  } finally {
    writes.count += 1;
    c.streaming = false;
    finishPending();
    if (chatOnScreen()) {
      c.draft ||= $('#chat-input')?.value ?? ''; // what you typed for your next message while this one was answered
      renderChat();
      $('#chat-input')?.focus();
    }
    load({ force: true }); // the assistant may have changed budgets or started tasks
  }
}

/** Opens the chat in a new conversation and sends a prompt, from the overview, a tool page or a task. */
function askAssistant(prompt, { engine = null } = {}) {
  S.chat.thread = null;
  S.chat.pending = prompt;
  S.chat.pendingEngine = engine; // picked for this message alone
  if (S.page === 'assistant') renderPage();
  else if (dockShown()) renderDock();
  else location.hash = '#assistant';
}

async function useEngine(id, { quiet = false } = {}) {
  if (S.data.settings.assistant_engine === id) return;
  await api('/api/settings', { method: 'PUT', body: { assistant_engine: id } });
  await load({ force: true });
  if (!quiet) toast(id === 'auto' ? 'The assistant picks an AI automatically' : `The assistant now uses ${S.data.engines.find((e) => e.id === id)?.label ?? id}`);
}

/** `answering`: on Automatic, the AI answering the open conversation, named beside "Automatic". */
function engineOptions(d, answering = null) {
  return `<option value="auto" ${d.engine_choice === 'auto' ? 'selected' : ''}>Automatic${answering ? ` (${esc(answering.label)})` : ''}</option>
    ${d.engines.map((e) => `<option value="${e.id}" ${d.engine_choice === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)} · ${esc(e.ready ? e.via : e.reason)}</option>`).join('')}`;
}

// ── Views ────────────────────────────────────────────────────────────────
const VIEWS = {
  dashboard() {
    const d = S.data;
    const s = d.stats;
    const tools = d.tools.filter((t) => t.kind !== 'builtin');
    if (!d.demo && !tools.length) return welcome();
    const warnAt = d.settings.usage_warn_pct;
    const ceilPct = s.ceiling_usd && s.cost_mtd != null ? (s.cost_mtd / s.ceiling_usd) * 100 : null;
    const running = d.tasks.filter((t) => t.status === 'running');
    const budgeted = d.tools.filter((t) => t.enabled && t.budget_usd);
    const limited = d.tools.filter((t) => t.enabled && t.limits);
    const limits = (d.budgets ?? []).filter((b) => b.scope !== 'team'); // one for each AI team task has no running total
    const sm = d.summary;
    const smSource = !sm ? '' : sm.source === 'ai' ? `AI-generated by ${sm.by ?? 'the assistant'} from your data` : sm.source === 'demo' ? 'Sample summary' : 'Generated from your data';
    const work = running.filter((t) => t.kind !== 'session');
    const stalled = work.filter((t) => t.stalled).length;
    const nextEta = work.map((t) => t.eta_at && !t.overdue && Date.parse(t.eta_at)).filter(Boolean).sort((a, b) => a - b)[0];
    const runningSub = stalled ? `${stalled} may be stuck` : nextEta ? `Next done ${rel(new Date(nextEta).toISOString())}` : s.sessions_running ? `${s.sessions_running} live · ${s.queued} queued` : `${s.queued} queued · ${s.scheduled} scheduled`;

    return `<div class="dash">
      ${hero(d)}
      ${home.layout({
        numbers: `<div class="tiles a-tiles">
        ${tile('Running now', s.running, runningSub, { cls: stalled ? 'warn' : s.running ? 'info' : '', icon: 'play' })}
        ${tile('Tokens today', fmtNum(s.tokens_today), 'Where reported, UTC day', { icon: 'bolt', trend: dailyTotal(d, 'tokens') })}
        ${tile('Spend this month', fmtUsd(s.cost_mtd), ceilPct != null ? `${Math.round(ceilPct)}% of ${fmtUsd(s.ceiling_usd)}` : reportingCost(s.tools_reporting_cost), { cls: ceilPct == null ? '' : barCls(ceilPct, warnAt), trend: dailyTotal(d, 'cost'), na: 'No cost data' })}
        ${tile('Completed today', s.completed_today, 'By your tools', { icon: 'check' })}
        ${tile('Failed today', s.failed_today, s.failed_today ? 'Details in Tasks' : 'Nothing has failed', { cls: s.failed_today ? 'err' : '', icon: 'x' })}
        ${tile('Tools connected', s.connected, s.needs_attention ? `${s.needs_attention} ${s.needs_attention === 1 ? 'needs' : 'need'} attention` : `${s.active} active now`, { cls: s.needs_attention ? 'warn' : '', icon: 'tools' })}
      </div>`,
        attention: home.attention(),
        running: `<section class="card a-running">
        <div class="card-head"><h3>Running now</h3>${home.waitingNote(s)}</div>
        ${running.length ? `<div class="rows">${running.slice(0, 6).map((t) => taskRow(t, { compact: true })).join('')}</div>` : emptyBlock('Nothing is running', 'Tasks and live sessions show up here as they happen.')}
      </section>`,
        recent: home.recent(),
        tools: `<section class="card a-tools">
        <div class="card-head"><h3>Your AI tools</h3><a class="aside" href="#map">${ICON.map} Map</a><button class="aside link aside-next" data-action="add-tool">${ICON.plus} Connect</button></div>
        <div class="rows">${tools.map((t) => {
          const st = toolStatus(t);
          const sub = t.current_activity ? `Running: ${t.current_activity}` : accountLine(t) ?? KIND_LABEL[t.kind];
          const fig = t.tokens_today != null ? `${fmtNum(t.tokens_today)} today` : t.cost_mtd != null ? `${fmtUsd(t.cost_mtd)} this month` : '';
          return `<a class="row tool-row" href="#tool-${t.id}">${logo(t, 'sm')}<div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(sub)}</div></div>
            <div class="row-end"><span class="num">${esc(fig)}</span>${pill(st.cls, st.label)}</div></a>`;
        }).join('')}</div>
      </section>`,
        summary: `<section class="card summary a-summary">
        <div class="card-head">${ICON.spark}<h3>Daily summary</h3></div>
        <p>${esc(sm?.text ?? 'No summary yet. It is generated after the first sync, or you can generate one now.')}</p>
        <div class="meta">
          ${sm ? `<span>${esc(smSource)} · ${esc(rel(sm.generated_at))}</span>` : ''}
          ${sm?.error ? `<span class="warn-text">${esc(sm.error)}</span>` : ''}
          ${!d.demo ? '<button class="btn small ghost" data-action="refresh-summary">Regenerate</button>' : ''}
        </div>
      </section>`,
        upcoming: `<section class="card a-upcoming">
        <div class="card-head"><h3>Up next</h3><a class="aside" href="#automations">Automations ${ICON.chevron}</a></div>
        ${upNext(d)}
      </section>`,
        backup: home.backup(),
        activity: `<section class="card a-activity">
        <div class="card-head"><h3>Recent activity</h3></div>
        ${d.feed.length ? `<div class="rows">${d.feed.slice(0, 8).map((e) => {
          const sev = e.kind.includes('failed') ? 'err' : e.kind === 'connection' && /fail|no longer|not found/.test(e.message) ? 'err' : e.kind.includes('completed') || /ready|reconnected/.test(e.message) ? 'ok' : 'info';
          return `<div class="row"><div class="status-ico s-${sev}">${ICON[SEVERITY_ICON[sev]]}</div><div class="row-main"><div class="row-sub strong">${esc(e.message)}</div></div><div class="row-time">${esc(rel(e.created_at))}</div></div>`;
        }).join('')}</div>` : emptyBlock('No activity yet', 'Syncs, task updates and connection changes are listed here.')}
      </section>`,
        limits: `<section class="card a-limits">
        <div class="card-head"><h3>Budgets and limits</h3><a class="aside" href="#usage">Usage ${ICON.chevron}</a></div>
        <div class="limits-grid">${s.ceiling_usd || budgeted.length ? `<div class="limit-budgets">${s.ceiling_usd ? `<div class="meter"><div class="meter-top"><span>All tools this month</span><b>${or(fmtUsd(s.cost_mtd), 'No cost data')} / ${esc(fmtUsd(s.ceiling_usd))}</b></div>${bar(ceilPct ?? 0, barCls(ceilPct ?? 0, warnAt))}</div>` : ''}
        ${budgeted.map((t) => `<div class="meter"><div class="meter-top"><span>${esc(t.name)}</span><b>${t.budget_pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtUsd(t.cost_mtd))} / ${esc(fmtUsd(t.budget_usd))}`}</b></div>${bar(t.budget_pct ?? 0, barCls(t.budget_pct ?? 0, warnAt))}</div>`).join('')}</div>` : ''}
        ${limits.length ? `<div class="limit-budgets">${limits.map((b) => `<div class="meter"><div class="meter-top"><span>${esc(b.covers)}, ${esc(b.limit_text)}</span><b>${b.used_text == null ? '<span class="faint">Not available</span>' : `${esc(b.used_text)} so far`}</b></div>${b.pct == null ? '' : bar(b.pct, barCls(b.pct, Math.min(...(d.settings.budget_warn ?? []), 100)))}</div>`).join('')}</div>` : ''}
        ${limited.map((t) => `<div class="limit-group"><div class="limit-name">${logo(t, 'xs')}${esc(t.name)} plan limits</div>${limitMeters(t)}</div>`).join('')}</div>
        ${!budgeted.length && !s.ceiling_usd && !limited.length && !limits.length ? emptyBlock('No budgets set', 'Set a monthly budget on a tool, or a ceiling in Settings, to track limits here.') : ''}
        <p class="fine">Claude.ai and ChatGPT plan limits aren’t available through their APIs. Codex’s limits appear here when Codex reports them in its logs.</p>
      </section>`,
      })}
    </div>`;
  },

  assistant() {
    const d = S.data;
    if (d.demo) return `<div class="assistant-demo">${emptyBlock('The assistant works with your real data', 'Exit demo to chat about your tools and tasks.', '<button class="btn" data-action="toggle-demo">Exit demo</button>')}</div>`;
    if (!d.engine) return sending.blocked(d) || assistantSetup(d);
    return `<div class="chat-page">${chatBody(d)}</div>`;
  },

  diagnostics: () => diagnostics.page(),

  notifications: () => alertsPage.page(),

};

// ── Command palette (Ctrl+P, Ctrl+Shift+P for commands) ──────────────────
function paletteItems() {
  const d = S.data;
  const items = [];
  const cmd = (label, run, { icon = ICON.chevron, hint = 'Command', keys = '' } = {}) => items.push({ kind: 'cmd', label, run, icon, hint, keys });
  for (const [k, pg] of Object.entries(PAGES)) if (k !== 'tool') items.push({ kind: 'page', label: pg.title, hint: 'Page', icon: ICON[pg.icon], run: () => (location.hash = `#${k}`) });
  for (const t of d?.tools ?? []) if (t.kind !== 'builtin') items.push({ kind: 'tool', label: t.name, hint: `${t.vendor} · ${toolStatus(t).label}`, icon: logo(t, 'xs'), run: () => (location.hash = `#tool-${t.id}`) });
  for (const t of (d?.tasks ?? []).filter((x) => x.kind !== 'session').sort((x, y) => Boolean(y.pinned) - Boolean(x.pinned)).slice(0, 40)) items.push({ kind: 'task', label: t.name, hint: `${t.pinned ? 'Pinned · ' : ''}Task · ${taskStatus(t).label}`, icon: ICON.tasks, run: () => openTask(t.id) });
  const real = d && !d.demo;
  const inState = new Set((d?.tasks ?? []).map((t) => t.id));
  for (const x of shell.recentItems()) items.push({ kind: 'recent', again: x.kind === 'project' || inState.has(x.id), label: x.name, hint: x.kind === 'task' ? 'Viewed last · Task' : 'Viewed last · Project', icon: x.kind === 'task' ? ICON.tasks : ICON.folder, run: () => shell.openRecent(x) });
  // Projects: the page's list once it has loaded, else read for the palette.
  if (real && S.projects?.demo === false) {
    for (const p of S.projects.projects.filter((x) => x.folder).slice(0, 60)) items.push({ kind: 'project', label: p.name, hint: `Project · ${p.folder}`, icon: ICON.folder, run: () => openProject(p.key) });
  } else if (real) loadProjects().then(() => {
    if (!S.pal) return;
    S.pal.items = paletteItems();
    renderPalette();
  }).catch(() => {});
  if (real && d.engine) {
    cmd('Open the chat panel', () => toggleDock(true), { icon: ICON.chat, keys: 'Ctrl L' });
    cmd('New chat', async () => {
      if (S.chat.streaming) return toast('A reply is still being written. Stop it first, or wait for it.', true);
      if (!chatOnScreen()) toggleDock(true);
      ACTIONS['new-chat']();
    }, { icon: ICON.plus });
    cmd('New assistant task', () => openNewTask(), { icon: ICON.spark });
    cmd('New AI team task', () => openTeamTask(), { icon: ICON.team });
    if (d.engines.filter((x) => x.ready).length > 1) cmd('Ask all your AIs the same thing', () => {
      S.heroMode = 'compare';
      writeStore('acc-hero-mode', S.heroMode);
      if (S.page === 'dashboard') renderPage();
      else location.hash = '#dashboard';
      setTimeout(() => $('.command-input')?.focus(), 60);
    }, { icon: ICON.team, hint: 'Ask all' });
    // Saved prompts and other automations run from here; conversations open from here.
    for (const a of d.automations ?? []) cmd(`Run: ${a.name}`, () => ACTIONS['run-automation']({ dataset: { id: a.id } }), { icon: ICON.repeat, hint: a.manual ? 'Saved prompt' : 'Automation' });
    // Conversations: the chat's list once it has loaded, else a copy fetched for the palette (the chat loads its own).
    if (!S.chat.loaded && !S.palThreads) {
      S.palThreads = [];
      api('/api/assistant/threads').then((list) => {
        S.palThreads = list;
        if (S.pal) {
          S.pal.items = paletteItems();
          renderPalette();
        }
      }).catch(() => {});
    }
    for (const th of (S.chat.loaded ? S.chat.threads : S.palThreads).slice(0, 30)) items.push({ kind: 'chat', label: th.title, hint: 'Conversation', icon: ICON.chat, run: () => openConversation(th.id) });
  }
  if (real) cmd('New automation', () => openAutomation({}), { icon: ICON.repeat });
  const toRate = real ? d.stats.to_rate : 0;
  if (toRate) {
    cmd(`Rate finished work (${toRate})`, () => {
      openToRate();
    }, { icon: ICON.thumb, hint: 'Tasks you haven’t rated' });
  }
  const notGood = real ? d.stats.not_good : 0;
  if (notGood) cmd(`Show work rated Not good (${notGood})`, () => openTaskFilter('notgood'), { icon: ICON.thumb, hint: 'With what was wrong' });
  if (d.unread) cmd(`Show unread alerts (${d.unread})`, () => {
    S.alertFilter = 'unread';
    if (location.hash === '#notifications') renderPage();
    else location.hash = '#notifications';
  }, { icon: ICON.bell, hint: 'Alerts' });
  if (real && (d.automations ?? []).some((a) => !a.manual)) cmd(d.automations_paused ? 'Resume automations' : 'Pause all automations', () => ACTIONS['pause-automations']({}), { icon: d.automations_paused ? ICON.play : ICON.pause });
  if (real) {
    cmd('Connect a tool', () => openAddTool(), { icon: ICON.plus });
    cmd('Add a limit', () => ACTIONS['limit-new']({ dataset: {} }), { icon: ICON.shield, hint: 'What your AIs may use' });
    cmd('Check every AI connection', async () => {
      location.hash = '#diagnostics';
      await diagnostics.read({ force: true });
      return ACTIONS['diag-all']();
    }, { icon: ICON.pulse, hint: 'Diagnostics' });
    cmd('Copy diagnostics for support', async () => {
      await diagnostics.read({ force: true });
      return ACTIONS['diag-copy']();
    }, { icon: ICON.copy, hint: 'Diagnostics' });
    cmd('Back up now on this computer', () => ACTIONS['lb-create']({ disabled: false, isConnected: false }), { icon: ICON.shield, hint: 'Backup' });
    if (d.desktop_app) cmd('Open the app’s data folder', () => ACTIONS['open-data-folder'](), { icon: ICON.folder });
  }
  cmd('Go back', () => shell.go('back'), { icon: ICON.back, keys: 'Alt ←' });
  cmd('Go forward', () => shell.go('forward'), { icon: ICON.forward, keys: 'Alt →' });
  cmd('Usual width for the explorer and the chat panel', () => shell.resetWidths(), { icon: ICON.grid, hint: 'Window' });
  if (shell.recentItems().length) cmd('Forget what I viewed last', () => {
    shell.recent.clear();
    updateRecent();
    toast('Forgotten');
  }, { icon: ICON.trash, hint: 'Window' });
  cmd('Refresh', () => load({ force: true }), { icon: ICON.refresh });
  cmd('Theme: dark', () => setTheme('dark'), { icon: ICON.sun });
  cmd('Theme: light', () => setTheme('light'), { icon: ICON.sun });
  cmd('Theme: match the system', () => setTheme('system'), { icon: ICON.sun });
  cmd(d?.demo ? 'Exit demo data' : 'Show demo data', () => toggleDemo(), { icon: ICON.grid });
  if (real) cmd('Check for updates', async () => {
    const u = await api('/api/update/check', { method: 'POST' });
    toast(u.error ? `Couldn’t check: ${u.error}` : u.available ? `Version ${u.latest} is available. Open Settings to install it.` : 'You have the newest version', Boolean(u.error));
    load({ force: true });
  }, { icon: ICON.download });
  if (real) cmd('Download a copy of my data', () => ACTIONS['backup-download']({ disabled: false, isConnected: false }), { icon: ICON.download });
  if (real) cmd('Download my ratings (CSV)', () => ACTIONS['ratings-csv']({ dataset: { all: '1' }, disabled: false }), { icon: ICON.download, hint: 'Spreadsheet file' });
  if (d?.usage?.days?.length) cmd('Download AI usage (CSV)', () => ACTIONS['usage-csv'](), { icon: ICON.download, hint: 'Last 30 days, by tool' });
  if (S.tabs.length > 1) cmd('Close other tabs', () => {
    S.tabs = [tabKey()];
    saveTabs();
    updateTabs();
  }, { icon: ICON.close, hint: 'Tabs' });
  if (S.closedTabs?.length) cmd('Open the last closed tab again', () => reopenTab(), { icon: ICON.refresh, hint: 'Tabs', keys: 'Ctrl Shift T' });
  about.commands(cmd);
  cmd('Keyboard shortcuts', () => openShortcuts(), { icon: ICON.grid, keys: '?' });
  // Each Settings section, so "backup" or "budgets" finds it.
  for (const [id, label] of SETTINGS_JUMPS) {
    if (id === 'set-desktop' && !d?.desktop_app) continue;
    items.push({ kind: 'cmd', label: `Settings: ${label}`, hint: 'Settings', icon: ICON.gear, keys: '', run: () => jumpToSetting(id) });
  }
  if (real && d.unread) cmd('Mark all alerts as read', () => ACTIONS['read-all'](), { icon: ICON.bell, hint: 'Alerts' });
  if (real && d.notifications?.some((n) => n.read)) cmd('Clear read alerts…', () => {
    // Asks first, on the Alerts page, the same as its button.
    S.clearAlerts = true;
    if (location.hash === '#notifications') renderPage();
    else location.hash = '#notifications';
    setTimeout(() => $('[data-action="clear-read-cancel"]')?.focus(), 120);
  }, { icon: ICON.trash, hint: 'Alerts' });
  cmd('Sign out', () => ACTIONS.logout(), { icon: ICON.signin });
  return items;
}

/** Ranks how well `q` matches `text`: whole words first, then substrings, then letters in order. 0 means no match. */
function matchScore(text, q) {
  const t = text.toLowerCase();
  if (!q) return 1;
  const i = t.indexOf(q);
  if (i === 0) return 300 - t.length / 100;
  if (i > 0) return (/\W/.test(t[i - 1]) ? 250 : 200) - i;
  let pos = -1;
  let gaps = 0;
  for (const ch of q) {
    const n = t.indexOf(ch, pos + 1);
    if (n < 0) return 0;
    gaps += n - pos - 1;
    pos = n;
  }
  return Math.max(1, 100 - gaps);
}

function openPalette(prefix = '') {
  if (!S.user || !$('#palette-root')) return;
  closeModal();
  S.pal = { q: prefix, active: 0, back: document.activeElement, items: paletteItems() };
  $('#palette-root').innerHTML = `<div class="pal-overlay" data-pal="overlay">
    <div class="pal" role="dialog" aria-modal="true" aria-label="Search and commands">
      <div class="pal-input">${ICON.search}<input id="pal-q" aria-label="Search and commands" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" placeholder="Search tasks, results, conversations and files, or type > for commands" value="${esc(prefix)}"></div>
      <ul class="pal-list" id="pal-list" role="listbox" aria-label="Results"></ul>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span><span><kbd>&gt;</kbd> commands</span><button type="button" class="link pal-how" data-pal="how">Search tips</button></div>
    </div></div>`;
  renderPalette();
  searchInside();
  const input = $('#pal-q');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/** What the palette searches inside (results, AI team outputs, conversations, changed files), for a query of 3+ letters. */
const deepQuery = (raw) => (raw.startsWith('>') ? '' : raw.replace(/\s+/g, ' ').trim());
function paletteResults() {
  const raw = S.pal.q;
  const cmdOnly = raw.startsWith('>');
  const q = (cmdOnly ? raw.slice(1) : raw).trim().toLowerCase();
  let list = S.pal.items.filter((it) => (cmdOnly ? it.kind === 'cmd' : true));
  if (!q && !cmdOnly) list = [...list.filter((it) => it.kind === 'recent').slice(0, 5), ...list.filter((it) => it.kind === 'page'), ...list.filter((it) => it.kind === 'cmd')];
  // Only what matches, best first; on a tie, pages before tools before the rest.
  // With ai: or status: and the like, only what the server finds: names here would match the letters.
  const operators = !cmdOnly && /(?:^|\s)(?:tag|ai|status|folder|file|is|before|after):\S/i.test(raw);
  const named = (operators ? [] : list.filter((it) => !q || it.kind !== 'recent' || !it.again)) // those are listed as themselves too
    .map((it) => ({ it, match: matchScore(it.label, q) }))
    .filter((x) => x.match > 0)
    .map((x) => ({ ...x, score: x.match + (x.it.kind === 'page' ? 2 : x.it.kind === 'tool' ? 1 : 0) }))
    .sort((a, b) => (q ? b.score - a.score : 0))
    .slice(0, 40)
    .map((x) => x.it);
  // Then matches inside things, from the server's search, once it has answered for this query.
  const found = S.pal.found?.q === deepQuery(raw) ? S.pal.found.results : [];
  const seen = new Set(named.map((it) => it.label));
  const inside = found.filter((f) => !(f.where === 'Name' && seen.has(f.title))).map(foundItem);
  return [...named.slice(0, inside.length ? 12 : 40), ...inside];
}

/** One match from inside: what it is, where in it the text was found, and a piece of the text around it. */
function foundItem(f) {
  const icon = { task: ICON.tasks, session: ICON.terminal, conversation: ICON.chat, file: ICON.file, automation: ICON.repeat, 'automation-history': ICON.clock, project: ICON.folder, ai: ICON.team, standing: ICON.note }[f.kind] ?? ICON.search;
  const run = () => {
    if (f.kind === 'conversation') return openConversation(f.id);
    if (f.kind === 'automation' || f.kind === 'automation-history') {
      const a = S.data.automations?.find((x) => x.id === f.id);
      return !a ? toast('That automation no longer exists.', true) : f.kind === 'automation' ? openAutomation(a) : openAutomationHistory(f.id);
    }
    if (f.kind === 'project') return showTasksWith({ folder: f.id });
    if (f.kind === 'ai') return showTasksWith({ ai: f.id });
    if (f.kind === 'standing') return f.id == null ? jumpToSetting('set-standing') : ACTIONS['standing-edit']({ dataset: { folder: f.id } });
    if (f.kind === 'file') return openTaskFile(f.id, f.title);
    return openTask(f.id);
  };
  return { kind: 'found', label: f.title, hint: [f.where, f.sub].filter(Boolean).join(' · '), sub: f.snippet, icon, run };
}

let searchTimer = 0;
/** Asks the server to search inside everything, a moment after you stop typing. */
function searchInside() {
  clearTimeout(searchTimer);
  const q = deepQuery(S.pal?.q ?? '');
  if (!S.pal || S.data?.demo || q.length < 3 || S.pal.found?.q === q) return;
  searchTimer = setTimeout(async () => {
    try {
      const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
      if (!S.pal || deepQuery(S.pal.q) !== q) return; // you've typed on since
      S.pal.found = { q, results: r.results ?? [], terms: r.terms ?? [] };
      renderPalette();
    } catch {
      /* the name matches stay */
    }
  }, 220);
}

function renderPalette() {
  const list = $('#pal-list');
  if (!list) return;
  S.pal.results = paletteResults();
  S.pal.active = Math.min(S.pal.active, Math.max(0, S.pal.results.length - 1));
  const q = deepQuery(S.pal.q);
  const terms = S.pal.found?.terms ?? [];
  const firstFound = S.pal.results.findIndex((it) => it.kind === 'found');
  list.innerHTML = S.pal.results.length
    ? S.pal.results.map((it, i) => `${i === firstFound ? '<li class="pal-group" role="presentation">Found inside</li>' : ''}<li id="pal-${i}" role="option" aria-selected="${i === S.pal.active}" class="pal-item ${i === S.pal.active ? 'on' : ''}${it.kind === 'found' ? ' found' : ''}" data-pal="pick" data-i="${i}">
        <span class="pal-ico">${it.icon}</span>${it.kind === 'found'
          ? `<span class="pal-label min0"><span class="ellipsis block">${markTerms(it.label, terms, esc)}</span>${it.sub ? `<span class="pal-sub">${markTerms(it.sub, terms, esc)}</span>` : ''}</span>`
          : `<span class="pal-label">${esc(it.label)}</span>`}<span class="pal-hint">${esc(it.hint)}</span>${it.keys ? `<kbd>${esc(it.keys)}</kbd>` : ''}</li>`).join('')
    : `<li class="pal-none">${q.length >= 3 && !S.data?.demo && S.pal.found?.q !== q ? 'Searching…' : 'No matches. Type &gt; to see commands.'}</li>`;
  $('#pal-q')?.setAttribute('aria-activedescendant', S.pal.results.length ? `pal-${S.pal.active}` : '');
  $(`#pal-${S.pal.active}`)?.scrollIntoView({ block: 'nearest' });
}

function closePalette({ restore = true } = {}) {
  const back = S.pal?.back;
  S.pal = null;
  clearTimeout(searchTimer);
  S.palThreads = null; // fetched again next time, in case conversations changed
  const root = $('#palette-root');
  if (root) root.innerHTML = '';
  if (restore && root) giveBackFocus(back);
}

function runPalette(i) {
  const it = S.pal?.results?.[i];
  if (!it) return;
  closePalette({ restore: it.kind !== 'page' && it.kind !== 'tool' });
  Promise.resolve(it.run()).catch((err) => toast(err.message, true));
}

// ── Chat, on its page or in the side panel ──────────────────────────────
/** The chat: which AI answers, the conversation picker, the messages and the composer. One copy is on screen at a time. */
function chatBody(d, { docked = false } = {}) {
  const c = S.chat;
  // On Automatic, each message can go to a different AI: name the one answering this conversation now.
  const auto = d.engine_choice === 'auto';
  const answering = auto && c.thread?.engine ? d.engines.find((x) => x.id === c.thread.engine) ?? null : null;
  const e = answering ?? d.engine;
  const option = (t) => `<option value="${t.id}" ${c.thread?.id === t.id ? 'selected' : ''}>${esc(t.title)}</option>`;
  const pins = c.threads.filter((t) => t.pinned);
  const options = pins.length ? `<optgroup label="Pinned">${pins.map(option).join('')}</optgroup>${pins.length < c.threads.length ? `<optgroup label="Recent">${c.threads.filter((t) => !t.pinned).map(option).join('')}</optgroup>` : ''}` : c.threads.map(option).join('');
  return `<div class="chat-bar">
      <label class="engine-pick">${engineLogo(e, 'xs')}<select class="input" id="engine-pick" data-action-change="pick-engine" aria-label="Which AI answers" ${c.streaming ? 'disabled' : ''}>${engineOptions(d, answering)}</select></label>
      <select class="input" id="thread-pick" data-action-change="pick-thread" aria-label="Conversation" ${c.streaming ? 'disabled' : ''}>
        ${c.thread ? '' : '<option value="" selected>New conversation</option>'}${options}</select>
      <button class="btn ${docked ? 'icon-btn' : ''}" data-action="new-chat" title="New chat" aria-label="New chat" ${c.streaming ? 'disabled' : ''}>${ICON.plus}${docked ? '' : '<span class="hide-sm">New chat</span>'}</button>
      ${c.thread ? `<button class="btn icon-btn ghost" data-action="pin-chat" aria-pressed="${Boolean(c.thread.pinned)}" aria-label="Pin this conversation" title="${c.thread.pinned ? 'Unpin' : 'Pin: listed first, and never cleaned up'}" ${c.streaming ? 'disabled' : ''}>${ICON.pin}</button>
        <button class="btn icon-btn ghost" data-action="rename-chat" aria-label="Rename this conversation" title="Rename" ${c.streaming ? 'disabled' : ''}>${ICON.pencil}</button>
        <button class="btn icon-btn ghost" data-action="save-chat" aria-label="Save this conversation as a Markdown file" title="Save as a file" ${c.streaming || !c.thread.items?.length ? 'disabled' : ''}>${ICON.download}</button>
        <button class="btn icon-btn ghost" data-action="delete-chat" aria-label="Delete this conversation" title="Delete this conversation" ${c.streaming ? 'disabled' : ''}>${ICON.trash}</button>` : ''}
    </div>
    <section class="card chat">
      <div class="msgs" id="msgs" aria-live="polite"></div>
      <form class="composer" id="chat-form" data-form="chat">
        ${CHAT.composerFiles()}
        ${CHAT.clipButton()}
        <textarea class="input" id="chat-input" name="text" rows="1" maxlength="8000" placeholder="${auto && !answering ? 'Message the assistant…' : `Message ${esc(e.label)}…`}" aria-label="Message the assistant">${esc(c.draft)}</textarea>
        <button class="btn primary icon-btn" type="submit" data-role="send" aria-label="Send">${ICON.send}</button>
        <button class="btn icon-btn" type="button" data-action="stop-chat" data-role="stop" aria-label="Stop" hidden>${ICON.stop}</button>
      </form>
    </section>
    ${sending.filesNote()}
    <p class="chat-foot">${d.engine_choice === 'auto' && d.engines.filter((x) => x.ready).length > 1 ? 'Automatic: each request goes to the AI best suited to that kind of work, and quick follow-ups stay with the AI answering.' : `Answers come from ${esc(e.label)} with ${esc(e.via)}${e.kind === 'api' ? ', and each message uses tokens' : ''}.`} ${e.tools === false ? 'It reads a snapshot of your dashboard but can’t change anything here.' : `It changes budgets, syncs tools or starts tasks only when you ask${e.kind === 'api' && d.settings.assistant_web_search ? '. Web search is on' : ''}.`} Replies are AI-generated and can be wrong. <a href="#privacy">What’s shared</a></p>`;
}

/** A conversation as a Markdown file: who said what, each reply labelled with the AI that wrote it. */
function chatMarkdown(th) {
  const name = (id) => S.data?.engines.find((e) => e.id === id)?.label ?? 'The assistant';
  const out = [`# ${th.title}`, '', `Saved from RunFex on ${new Date().toLocaleString()}. Replies are AI-generated and can be wrong.`, ''];
  for (const it of th.items ?? []) {
    if (it.role === 'user' && it.again) out.push(`> The same message, asked ${CHAT.engineName(it.again)}`, '');
    else if (it.role === 'user') out.push(`**You:** ${it.text}`, '', ...CHAT.markdownFiles(it));
    else if (it.role === 'assistant') {
      if (it.text) out.push(`**${name(it.engine ?? th.route?.engine ?? th.engine)}:**`, '', it.text, '');
    } else if (it.role === 'action') out.push(`> ${it.ok === false ? 'Didn’t work' : 'Done'}: ${it.label}${it.error ? ` (${it.error})` : ''}`, '');
    else if (it.text) out.push(`> ${it.text}`, '');
  }
  return `${out.join('\n').trim()}\n`;
}

/** Opens a conversation from the palette: on the Assistant page, or in the side panel if it's open. */
async function openConversation(id) {
  if (S.page !== 'assistant' && !dockShown()) location.hash = '#assistant';
  await openThread(id);
}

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

const chatOnScreen = () => S.page === 'assistant' || dockShown();
const dockShown = () => Boolean(S.dock) && S.page !== 'assistant' && Boolean(S.data) && !S.data.demo && Boolean(S.data.engine);

/** Draws the messages, loads conversations the first time, and sends a prompt that's waiting. */
function mountChat() {
  if (!S.data || S.data.demo || !S.data.engine || !$('#msgs')) return;
  renderMsgs();
  autosize($('#chat-input'));
  const ready = S.chat.loaded ? Promise.resolve() : loadThreads();
  if (S.chat.pending) {
    const prompt = S.chat.pending;
    const engine = S.chat.pendingEngine;
    S.chat.pending = null;
    S.chat.pendingEngine = null;
    ready.then(() => sendChat(prompt, { engine })).catch((err) => {
      // Not sent: it waits in the composer.
      S.chat.draft ||= prompt;
      if (chatOnScreen()) renderChat();
      toast(err.message, true);
    });
    return;
  }
  if (!S.chat.loaded) {
    ready
      .then(() => {
        if (!chatOnScreen()) return;
        // The one you used last, not the first in the list: pinned ones are listed first.
        const last = S.chat.threads.reduce((a, t) => (!a || t.updated_at > a.updated_at ? t : a), null);
        if (!S.chat.thread && last && !S.chat.streaming) return openThread(last.id);
        renderChat();
      })
      .catch((err) => toast(err.message, true));
  }
}

/** Redraws whichever chat is showing: the Assistant page, or the side panel. */
function renderChat() {
  if (S.page === 'assistant') renderPage();
  else renderDock();
}

/** The chat side panel (Ctrl+L), next to any page. */
function renderDock() {
  const el = $('#dock');
  if (!el) return;
  const show = dockShown();
  // Keep what you were typing, and where you were typing it, across a redraw and while the panel is closed.
  const ta = $('#dock #chat-input');
  if (ta && (ta.value || !show)) S.chat.draft = ta.value;
  el.hidden = !show;
  document.body.classList.toggle('dock-open', show);
  $('[data-action="toggle-dock"]')?.setAttribute('aria-pressed', String(Boolean(S.dock)));
  if (!show) {
    el.innerHTML = '';
    return;
  }
  const refocus = document.activeElement === ta || (S.dockFocusUntil ?? 0) > Date.now();
  el.innerHTML = `${shell.edge('dock')}<div class="dock-head"><span class="dock-title">${ICON.chat}Chat</span><span class="faint small">Ctrl+L</span>
      <a class="btn icon-btn ghost" href="#assistant" title="Open as a page" aria-label="Open the chat as a page">${ICON.external}</a>
      <button class="btn icon-btn ghost" data-action="toggle-dock" aria-label="Close the chat panel" title="Close (Ctrl+L)">${ICON.close}</button></div>
    <div class="dock-body">${chatBody(S.data, { docked: true })}</div>`;
  mountChat();
  if (refocus) {
    const input = $('#dock #chat-input');
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }
}

function toggleDock(force) {
  if (S.data?.demo) return toast('The chat works with your real data. Exit the demo to use it.');
  if (!S.data?.engine) {
    location.hash = '#assistant';
    return;
  }
  S.dock = force ?? !S.dock;
  writeStore('acc-dock', S.dock ? '1' : null);
  // The conversation loads a moment later and redraws the panel; keep the cursor in the message box through that.
  S.dockFocusUntil = S.dock ? Date.now() + 4000 : 0;
  if (S.dock && S.page === 'assistant') location.hash = '#dashboard';
  renderDock();
}

// ── Automations ──────────────────────────────────────────────────────────

/** The dashboard's Up next: queued and scheduled tasks, then the next automation runs. */
function upNext(d) {
  const scheduled = (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
  const autos = d.automations_paused ? [] : scheduled;
  const tasks = d.upcoming.slice(0, 6);
  const rows = [
    ...tasks.map((t) => taskRow(t, { compact: true })),
    ...autos.slice(0, Math.max(0, 6 - tasks.length)).map((a) => `<a class="row" href="#automations"><div class="status-ico s-scheduled">${ICON.repeat}</div>
      <div class="row-main"><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.schedule_text)} · ${esc(a.mode_label)}</div></div>
      <div class="row-time" title="${esc(when(a.next_run_at))}">${esc(rel(a.next_run_at))}</div></a>`),
    ...(d.automations_paused && scheduled.length ? [`<a class="row" href="#automations"><div class="status-ico s-queued">${ICON.pause}</div>
      <div class="row-main"><div class="row-title">Automations are paused</div><div class="row-sub">${plural(scheduled.length, 'automation')} won’t run until you resume them</div></div></a>`] : []),
  ];
  return rows.length ? `<div class="rows">${rows.join('')}</div>` : emptyBlock('Nothing is scheduled', 'Queued tasks and your next automation runs appear here.', !d.demo ? '<button class="btn small" data-action="new-automation">New automation</button>' : '');
}

function welcome() {
  const local = S.local;
  const first = local?.find((l) => l.installed && !l.connected_id); // the one primary button
  const item = (l) => {
    const state = !l.installed ? 'Not installed' : l.signed_in ? 'Installed and signed in' : l.signed_in == null ? 'Installed, sign-in not checked' : 'Installed, not signed in';
    return `<div class="welcome-app">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'sm')}<div class="min0"><b>${esc(l.name)}</b><span class="faint small block">${esc(state)} · ${esc(l.account_kind)}</span></div>
      ${l.connected_id ? `<a class="btn small" href="#tool-${l.connected_id}">Open</a>` : `<button class="btn small ${l === first ? 'primary' : ''}" data-action="connect-local" data-id="${esc(l.id)}">Connect</button>`}</div>`;
  };
  return `<section class="hero welcome">
    <div class="eyebrow">Welcome, ${esc(S.user.username)}</div>
    <h2>Run the right AI. See what it changed.</h2>
    <p>Connect the AI tools you already use to route jobs and track their usage. For work in a project folder, open the task afterward to review its file changes and undo them if needed.</p>
    <div class="welcome-apps">${local === null ? '<div class="faint small"><span class="spin"></span> Looking for AI apps on this computer…</div>' : local.map(item).join('')}</div>
    <div class="form-actions"><button class="btn" data-action="add-tool">${ICON.key}Connect with an API key or track a tool</button><button class="btn ghost" data-action="toggle-demo">Explore with demo data</button></div>
    <p class="small welcome-restore">Used RunFex on another computer? <button class="link" data-action="go-cloud-sync">Bring it here from your Cloud Runner</button></p>
  </section>`;
}

function assistantSetup(d) {
  // One suggestion at most: an app you already connected that still needs a step. Every other button stays neutral.
  const next = d.engines.find((e) => e.kind === 'cli' && e.integration_id && !e.ready);
  const action = (e) => (e.kind === 'api' ? `<a class="btn small" href="#settings">${e.ready ? 'Open Settings' : 'Add key'}</a>`
    : e.integration_id ? `<a class="btn small${e === next ? ' primary' : ''}" href="#tool-${e.integration_id}" aria-label="${e.ready ? 'Open' : 'Set up'} ${esc(e.label)}">${e.ready ? 'Open' : 'Set up'}</a>`
      : `<button class="btn small" data-action="connect-local" data-id="${e.id}" aria-label="Connect ${esc(e.label)}">Connect</button>`);
  return `<div class="assistant-setup">
    <div class="page-head"><div><h2>Choose an AI for the assistant</h2>
      <p>It answers questions about your tools and tasks, changes budgets, and runs tasks in the background. Connect an app signed in with your own account, or add a Claude API key.</p></div></div>
    <section class="card"><div class="rows">${d.engines.map((e) => `<div class="row">${engineLogo(e, 'sm')}<div class="row-main"><div class="row-title">${esc(e.label)}</div>
      <div class="row-sub">${esc(e.ready ? `Ready with ${e.via}` : e.integration_id ? e.reason : `Uses ${e.via}`)}</div></div>${action(e)}</div>`).join('')}</div></section>
  </div>`;
}

// ── Charts ───────────────────────────────────────────────────────────────

const taskOf = (id) => TASKS.known(id);

const AFTER = {
  diagnostics: () => void diagnostics.read(),
  dashboard() {
    const tools = S.data.tools.filter((t) => t.kind !== 'builtin');
    if ((!tools.length || !S.data.engine) && !S.demo && S.local === null) loadLocal().then(() => S.page === 'dashboard' && renderPage({ soft: true }));
  },
  assistant() {
    mountChat();
  },
};

// ── Events ───────────────────────────────────────────────────────────────

const FORMS = {
  async 'rename-thread'(fd, form) {
    const r = await api(`/api/assistant/threads/${form.dataset.id}`, { method: 'PATCH', body: { title: fd.title } });
    if (S.chat.thread?.id === r.id) S.chat.thread.title = r.title;
    const entry = S.chat.threads.find((x) => x.id === r.id);
    if (entry) entry.title = r.title;
    closeModal();
    toast('Conversation renamed');
    renderChat();
  },
};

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
    btn.textContent = kind === 'add-tool' || kind === 'secret' ? 'Testing connection…' : kind === 'login' ? 'Signing in…' : kind === 'setup' ? 'Creating account…' : kind === 'verify' ? 'Verifying…'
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
  async 'ask-tool'(el) {
    await useEngine(el.dataset.engine, { quiet: true });
    askAssistant(el.dataset.prompt);
  },
  'toggle-demo': toggleDemo,
  'set-theme': (el) => setTheme(el.dataset.theme),
  ask: (el) => askAssistant(el.dataset.prompt),
  'ask-here': (el) => sendChat(el.dataset.prompt),
  'alerts-csv'() {
    const list = [...(S.data?.notifications ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const rows = [['When', 'Severity', 'Title', 'Details', 'Read'], ...list.map((n) => [new Date(n.created_at).toLocaleString(), n.severity, n.title, n.body ?? '', n.read ? 'yes' : 'no'])];
    saveFile(`RunFex-alerts-${localDay()}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    toast(`Saved ${plural(list.length, 'alert')} as a CSV file`);
  },
  async 'wake-alerts'() {
    const r = await api('/api/notifications/wake', { method: 'POST' });
    toast(`Brought back ${plural(r.woken, 'alert')}`);
    await load({ force: true });
  },
  'new-chat'() {
    S.chat.thread = null;
    S.chat.draft = '';
    S.chat.files = [];
    if ($('#chat-input')) $('#chat-input').value = ''; // the side panel keeps what's typed across a redraw
    renderChat();
    $('#chat-input')?.focus();
  },
  'delete-chat'(el) {
    el.closest('.chat-bar').innerHTML = `<span class="muted small grow">Delete “${esc(S.chat.thread.title)}”? This can’t be undone.</span>
      <button class="btn danger" data-action="confirm-delete-chat">Delete</button><button class="btn ghost" data-action="cancel-delete-chat">Cancel</button>`;
  },
  'cancel-delete-chat': () => renderChat(),
  async 'confirm-delete-chat'() {
    const id = S.chat.thread.id;
    await api(`/api/assistant/threads/${id}`, { method: 'DELETE' });
    S.chat.threads = S.chat.threads.filter((t) => t.id !== id);
    S.chat.thread = null;
    toast('Conversation deleted');
    renderChat();
  },
  'ask-again': (el) => sendChat('', { again: el.dataset.engine }),
  async 'pin-chat'() {
    const th = S.chat.thread;
    if (!th) return;
    const r = await api(`/api/assistant/threads/${th.id}`, { method: 'PATCH', body: { pinned: !th.pinned } });
    th.pinned = r.pinned;
    const entry = S.chat.threads.find((x) => x.id === r.id);
    if (entry) entry.pinned = r.pinned;
    S.palThreads = null;
    S.chat.draft = $('#chat-input')?.value ?? S.chat.draft;
    renderChat();
    $('[data-action="pin-chat"]')?.focus();
    toast(r.pinned ? 'Pinned. It’s listed first and never cleaned up.' : 'Unpinned');
  },
  async 'stop-chat'() {
    if (S.chat.thread) await api(`/api/assistant/threads/${S.chat.thread.id}/stop`, { method: 'POST' });
  },
  async 'copy-reply'(el) {
    const it = S.chat.thread?.items?.[Number(el.dataset.index)];
    if (!it?.text) return;
    try {
      await navigator.clipboard.writeText(it.text);
      el.classList.add('done');
      setTimeout(() => el.isConnected && el.classList.remove('done'), 1500);
    } catch {
      toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
    }
  },
  'hero-mode'(el) {
    S.heroMode = ['team', 'compare'].includes(el.dataset.mode) ? el.dataset.mode : 'ask';
    writeStore('acc-hero-mode', S.heroMode);
    renderPage();
    $('.command-input')?.focus();
  },
  async 'map-chat'(el) {
    await useEngine(el.dataset.engine);
    location.hash = '#assistant';
  },
  'open-palette'() {
    openPalette();
  },
  'toggle-dock'() {
    toggleDock();
  },
  /** Good or Not good on a chat reply; pressing the one already chosen clears it. Not good then asks why (optional). */
  async 'rate-reply'(el) {
    const th = S.chat.thread;
    if (!th) return;
    const turn = Number(el.dataset.turn);
    const value = el.getAttribute('aria-pressed') === 'true' ? 0 : Number(el.dataset.value);
    const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value } });
    if (S.chat.thread?.id !== th.id) return;
    S.chat.thread.ratings = r.ratings;
    S.chat.why = value === -1 ? turn : null;
    S.statsAt = 0;
    renderMsgs();
    $(`#msgs [data-action="rate-reply"][data-turn="${turn}"][data-value="${el.dataset.value}"]`)?.focus();
    toast(value === 1 ? 'Thanks. Automatic takes your rating into account for this kind of request.' : value === -1 ? 'Noted. You can say why, if you like.' : 'Rating cleared');
  },
  async 'reply-reason'(el) {
    const th = S.chat.thread;
    if (!th) return;
    const turn = Number(el.dataset.turn);
    const reason = el.getAttribute('aria-pressed') === 'true' ? null : el.dataset.reason;
    const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value: -1, reason } });
    if (S.chat.thread?.id !== th.id) return;
    S.chat.thread.ratings = r.ratings;
    S.statsAt = 0;
    renderMsgs();
    $(`#msgs [data-action="reply-reason"][data-turn="${turn}"][data-reason="${el.dataset.reason}"]`)?.focus();
    toast(reason ? `Noted: ${RATE_REASONS[reason]}` : 'Reason taken back');
  },
  'open-conversation': (el) => openConversation(el.dataset.id),
  'rename-chat'() {
    const th = S.chat.thread;
    if (!th) return;
    openPanel('Rename conversation', `<form class="form" data-form="rename-thread" data-id="${th.id}">
      <div class="field"><label for="rn-title">Name</label><input class="input" id="rn-title" name="title" maxlength="80" required value="${esc(th.title)}" autocomplete="off"></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save name</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
      <div class="error-text" data-error></div></form>`, { center: true });
    $('#rn-title')?.select();
  },
  'save-chat'() {
    const th = S.chat.thread;
    if (!th?.items?.length) return;
    const slug = th.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'conversation';
    saveFile(`${slug}.md`, chatMarkdown(th), 'text/markdown');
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

/** The AI chosen for the chat, there or in Settings. */
async function pickEngine(el) {
  try {
    await useEngine(el.value);
  } catch (err) {
    toast(err.message, true);
  }
  renderPage();
  if (S.page !== 'assistant') renderDock();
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
  if (sending.change(el) || budgets.change(el) || teams.change(el) || home.change(el)) return;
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
  S, api, load, renderPage, openPanel, closeModal, afterRestore, budgets, cloudSyncCard, lineupStrip, loadCloudSync,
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
Object.assign(VIEWS,
  taskList.views, mapPage.views, projectsPage.views, automationsPage.views, security.views, privacyPage.views,
  settingsPage.views, toolsPage.views, usagePage.views, statsPage.views,
);
Object.assign(AFTER,
  taskList.after, mapPage.after, projectsPage.after, security.after, privacyPage.after, settingsPage.after, toolsPage.after,
  usagePage.after, statsPage.after,
);
Object.assign(ACTIONS,
  routing.actions, CHAT.actions, months.actions, statistics.actions, diagnostics.actions, standing.actions,
  projectSettings.actions, sending.actions, budgets.actions, shell.actions, alertsPage.actions, home.actions, about.actions,
  changes.actions, reviews.actions, updates.actions, localBackups.actions, ratings.actions, taskList.actions,
  cloudSync.actions, newTask.actions, frame.actions, projectsPage.actions, automationsPage.actions, signIn.actions,
  security.actions, privacyPage.actions, settingsPage.actions, toolsPage.actions, usagePage.actions, statsPage.actions,
  taskReports.actions, taskPanel.actions,
);
Object.assign(FORMS,
  standing.forms, projectSettings.forms, sending.forms, budgets.forms, localBackups.forms, taskList.forms, cloudSync.forms,
  newTask.forms, automationsPage.forms, signIn.forms, security.forms, privacyPage.forms, settingsPage.forms, toolsPage.forms,
  taskPanel.forms,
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
      if (e.target.closest?.('form[data-form="setup"], form[data-form="change-password"]') && ['f-pass', 'f-user', 'cp-next'].includes(e.target.id)) updatePasswordRules(e.target.form);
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
