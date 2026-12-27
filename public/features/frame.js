/**
 * What stays around the pages: the menu, open tabs, the explorer and the status bar. Going back, panel widths and what
 * you viewed last are in features/shell.js.
 */
import { $ } from '../core/dom.js';
import { esc, plural, rel, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById, logo } from '../core/logos.js';
import { PAGES } from '../core/pages.js';
import { setHtml } from '../core/patch.js';
import { readStore, writeStore } from '../core/store.js';
import { syncStanding } from './cloud-sync.js';
import { avatarHtml, toolStatus } from './parts.js';

/** Sets a part of the frame (tabs, explorer, status bar), touching only what differs. Returns whether anything did. */
function setFrame(el, html) {
  if (el.shownHtml === html) return false;
  setHtml(el, html);
  el.shownHtml = html;
  return true;
}

/** When tabs get too narrow to read, the ones in the background show only their icon (the title still names them). */
export function fitTabs() {
  const el = $('#wb-tabs');
  if (!el) return;
  el.classList.remove('tight');
  let tight = false;
  for (const tab of el.querySelectorAll('.wb-tab:not(.on)')) {
    const label = tab.querySelector('a > span:last-child');
    const cut = label.scrollWidth > label.clientWidth;
    tab.classList.toggle('cut', cut);
    if (cut && label.clientWidth < 40) tight = true;
  }
  el.classList.toggle('tight', tight);
  el.querySelector('.wb-tab.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

/** Every keyboard shortcut, for the "?" panel. */
const SHORTCUTS = [
  ['Ctrl K or Ctrl P', 'Search or run a command'],
  ['/', 'Go to the search on Tasks or Projects, or to the command bar'],
  ['Ctrl L', 'Open or close the chat panel'],
  ['Ctrl Tab', 'Next tab'],
  ['Ctrl Shift Tab', 'Previous tab'],
  ['Alt 1 to 9', 'Go to tab 1 to 9'],
  ['Alt ← or Alt →', 'Go back or forward to a page you were on'],
  ['Ctrl W', 'Close this tab'],
  ['Ctrl Shift T', 'Open the last closed tab again'],
  ['Enter', 'Send a chat message (Shift Enter starts a new line)'],
  ['Ctrl Enter', 'Send a follow-up, or save a note, on a task'],
  ['↑ or ↓', 'In the command bar: what you asked before'],
  ['← or →', 'Move along a row of filters, or change a panel’s width from its edge'],
  ['Esc', 'Close a panel or the palette'],
  ['?', 'Show these shortcuts'],
];

export function createFrame({ S, openPanel, loadLocal, sending, shell }) {
  function renderShell() {
    const act = (key) => `<a href="#${key}" class="wb-act" data-nav="${key}" title="${esc(PAGES[key].title)}" aria-label="${esc(PAGES[key].title)}">${ICON[PAGES[key].icon]}<span class="dot-badge" data-count="${key}" hidden></span></a>`;
    const tab = (key) => `<a href="#${key}" data-nav="${key}">${ICON[PAGES[key].icon]}<span>${PAGES[key].short}</span><span class="dot-badge" data-count="${key}" hidden></span></a>`;
    $('#root').innerHTML = `
    <button class="skip-link" data-action="skip">Skip to content</button>
    <div class="wb">
      <nav class="wb-activity" aria-label="Main">
        <a class="wb-logo" href="#dashboard" title="RunFex" aria-label="RunFex overview">${ICON.brand}</a>
        ${['dashboard', 'map', 'assistant', 'tasks', 'projects', 'automations', 'usage', 'stats', 'notifications'].map(act).join('')}
        <div class="wb-grow"></div>
        ${['tools', 'security', 'privacy', 'settings'].map(act).join('')}
      </nav>
      <aside class="wb-side sidebar" aria-label="Explorer">
        <div class="wb-side-head"><span>Explorer</span>
          <div class="wb-side-actions">
            <button class="wb-icon" data-action="open-palette" title="Search and commands (Ctrl+P)" aria-label="Search and commands">${ICON.search}</button>
            <button class="wb-icon" data-action="add-tool" title="Connect a tool" aria-label="Connect a tool">${ICON.plus}</button>
            <button class="wb-icon" data-action="reload" title="Refresh" aria-label="Refresh">${ICON.refresh}</button>
          </div></div>
        <div class="wb-tree nav">
          <details class="wb-sec" data-side="tools" ${shell.sectionOpen('tools')}><summary>${ICON.chevron}<span>Connected</span><span class="wb-sec-n" id="sec-n-tools"></span></summary><div class="nav-tools" id="nav-tools"></div></details>
          <details class="wb-sec" data-side="running" ${shell.sectionOpen('running')}><summary>${ICON.chevron}<span>Running</span><span class="wb-sec-n" id="sec-n-running"></span></summary><div id="nav-running"></div></details>
          <details class="wb-sec" data-side="next" ${shell.sectionOpen('next')}><summary>${ICON.chevron}<span>Up next</span><span class="wb-sec-n" id="sec-n-next"></span></summary><div id="nav-next"></div></details>
          <details class="wb-sec" data-side="recent" id="sec-recent" ${shell.sectionOpen('recent')} hidden><summary>${ICON.chevron}<span>Viewed last</span></summary><div id="nav-recent"></div></details>
        </div>
        <div class="sidebar-foot"><a class="sidebar-me" href="#security" title="Your account">${avatarHtml(S.user)}<span class="who">${esc(S.user.display_name ?? S.user.username)}</span></a><button class="btn small ghost" data-action="logout">Sign out</button></div>
        ${shell.edge('side')}
      </aside>
      <div class="wb-main main">
        <div class="wb-tabs" id="wb-tabs" role="tablist" aria-label="Open pages"></div>
        <header class="wb-bar topbar">
          <nav class="wb-crumbs topbar-title" aria-label="You are here"><span class="wb-crumb-root">RunFex</span><span class="wb-crumb-sep" aria-hidden="true">›</span><h1 id="page-title"></h1></nav>
          ${shell.ways()}
          <button class="wb-search" data-action="open-palette" aria-label="Search or run a command">${ICON.search}<span>Search</span><kbd>Ctrl P</kbd></button>
          <button class="btn icon-btn ghost" data-action="toggle-dock" aria-pressed="false" aria-label="Chat panel" title="Chat panel (Ctrl+L)">${ICON.chat}</button>
          <a class="btn icon-btn ghost" href="#notifications" aria-label="Alerts" title="Alerts">${ICON.bell}<span class="dot-badge" id="bell-count" hidden></span></a>
          <button class="btn icon-btn ghost hide-lg" data-action="open-palette" aria-label="All pages, search and commands" title="All pages, search and commands">${ICON.search}</button>
          <a class="btn icon-btn ghost hide-lg" href="#settings" aria-label="Settings">${ICON.gear}</a>
        </header>
        <div class="demo-banner" id="demo-banner" hidden>
          <span>You’re looking at demo data. None of it comes from your accounts.</span>
          <button class="btn small" data-action="toggle-demo">Exit demo</button>
        </div>
        <div class="wb-body">
          <main class="content" id="content" tabindex="-1"></main>
          <aside class="wb-dock" id="dock" aria-label="Chat" hidden></aside>
        </div>
        <nav class="tabbar" aria-label="Main">${['dashboard', 'map', 'assistant', 'tasks', 'tools'].map(tab).join('')}</nav>
      </div>
    </div>
    <footer class="wb-status" id="wb-status" aria-label="Status">
      <div class="wb-status-left" id="wb-status-left"></div>
      <div class="wb-status-right"><span class="wb-si updated" id="updated"></span><a class="wb-si update-pill" id="update-pill" href="#settings" data-action="go-update" hidden></a><span class="wb-si" id="wb-version"></span></div>
    </footer>
    <div id="palette-root"></div>`;
  }

  const tabKey = () => (S.page === 'tool' ? `tool-${S.toolId}` : S.page);
  S.tabs = (() => {
    try {
      const t = JSON.parse(readStore('acc-tabs') ?? '[]');
      return Array.isArray(t) ? t.filter((k) => typeof k === 'string' && (PAGES[k] || /^tool-\d+$/.test(k))).slice(0, 10) : [];
    } catch {
      return [];
    }
  })();
  const saveTabs = () => writeStore('acc-tabs', JSON.stringify(S.tabs));

  function tabLabel(key) {
    const m = key.match(/^tool-(\d+)$/);
    if (m) {
      const t = S.data?.tools.find((x) => x.id === Number(m[1]));
      return t ? { text: t.name, icon: logo(t, 'xs') } : null;
    }
    return PAGES[key] ? { text: PAGES[key].title, icon: ICON[PAGES[key].icon] } : null;
  }

  /** Open pages as tabs, like an editor: the current page is added, and tabs for removed tools disappear. */
  function updateTabs() {
    const el = $('#wb-tabs');
    if (!el) return;
    const cur = tabKey();
    if (!S.tabs.includes(cur)) {
      S.tabs.push(cur);
      while (S.tabs.length > 10) S.tabs.splice(S.tabs.findIndex((k) => k !== cur), 1);
    }
    // Until the data arrives, tool tabs can't be named yet; keep them rather than dropping them.
    if (S.data) S.tabs = S.tabs.filter((k) => tabLabel(k) || k === cur);
    saveTabs();
    const changed = setFrame(el, S.tabs.map((k) => {
      const l = tabLabel(k) ?? { text: currentTitle(), icon: ICON.grid };
      const on = k === cur;
      return `<div class="wb-tab ${on ? 'on' : ''}" role="presentation"><a role="tab" aria-selected="${on}" href="#${k}" title="${esc(l.text)}">${l.icon}<span>${esc(l.text)}</span></a>
        <button class="wb-tab-x" data-action="close-tab" data-key="${esc(k)}" aria-label="Close ${esc(l.text)}" title="Close">${ICON.close}</button></div>`;
    }).join(''));
    if (changed) fitTabs();
  }

  function closeTab(key) {
    const i = S.tabs.indexOf(key);
    if (i < 0) return;
    // Ctrl+Shift+T opens it again (the last 10 closed, this session only).
    (S.closedTabs ??= []).push(key);
    if (S.closedTabs.length > 10) S.closedTabs.shift();
    S.tabs.splice(i, 1);
    saveTabs();
    if (key === tabKey()) location.hash = `#${S.tabs[Math.min(i, S.tabs.length - 1)] ?? 'dashboard'}`;
    else updateTabs();
  }

  /** Opens the tab closed most recently, if its page still exists. */
  function reopenTab() {
    while (S.closedTabs?.length) {
      const k = S.closedTabs.pop();
      if (tabLabel(k)) return void (location.hash = `#${k}`);
    }
  }

  function openShortcuts() {
    const keys = (k) => k.split(' or ').map((alt) => alt.split(' ').map((x) => (x === 'to' ? '<span class="faint">to</span>' : `<kbd>${esc(x)}</kbd>`)).join(' ')).join(' <span class="faint">or</span> ');
    openPanel('Keyboard shortcuts', `<dl class="shortcuts">${SHORTCUTS.map(([k, what]) => `<dt>${keys(k)}</dt><dd>${esc(what)}</dd>`).join('')}</dl><p class="faint small">While you type in a box, keys do what they usually do there. Only the ones with Ctrl or Alt also work then, apart from Alt with an arrow.</p>`, { center: true });
  }

  /** The explorer's Running and Up next sections. */
  function updateExplorer() {
    const d = S.data;
    const run = $('#nav-running');
    const next = $('#nav-next');
    if (!d || !run || !next) return;
    const running = d.tasks.filter((t) => t.status === 'running').sort((a, b) => (a.kind === 'session') - (b.kind === 'session')).slice(0, 6);
    setFrame(run, running.length
      ? running.map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(`${t.name} · ${t.tool_name}`)}"><span class="nav-dot d-ok pulse"></span><span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${t.progress != null && t.kind !== 'session' ? `${Math.round(t.progress)}%` : t.kind === 'session' ? 'live' : ''}</span></button>`).join('')
      : '<div class="wb-empty">Nothing running</div>');
    const autos = d.automations_paused ? [] : (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
    const reminders = d.tasks.filter((t) => t.remind_at).sort((a, b) => a.remind_at.localeCompare(b.remind_at));
    const items = [
      ...reminders.slice(0, 3).map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(`Reminder: ${t.name} · ${when(t.remind_at)}`)}">${ICON.bell}<span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${esc(rel(t.remind_at))}</span></button>`),
      ...d.upcoming.slice(0, 3).map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(t.name)}">${ICON.clock}<span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${esc(t.status)}</span></button>`),
      ...autos.slice(0, 4).map((a) => `<a class="wb-item" href="#automations" title="${esc(`${a.name} · ${a.schedule_text}`)}">${ICON.repeat}<span class="wb-item-name">${esc(a.name)}</span><span class="wb-item-meta">${esc(rel(a.next_run_at))}</span></a>`),
    ];
    const paused = d.automations_paused && (d.automations ?? []).some((a) => a.enabled && a.next_run_at);
    setFrame(next, items.length || paused ? `${items.join('')}${paused ? `<a class="wb-item" href="#automations" title="Nothing runs on a schedule until you resume them">${ICON.pause}<span class="wb-item-name">Automations paused</span></a>` : ''}` : '<div class="wb-empty">Nothing scheduled</div>');
    updateRecent();
    const setN = (id, n) => {
      const e = $(id);
      if (e && e.textContent !== (n ? String(n) : '')) e.textContent = n ? String(n) : '';
    };
    setN('#sec-n-tools', d.tools.filter((t) => t.kind !== 'builtin').length);
    // How many there are, not how many are listed here.
    setN('#sec-n-running', d.stats.running);
    setN('#sec-n-next', reminders.length + d.upcoming.length + autos.length);
  }

  /** The explorer's Viewed last: hidden until there's something in it. */
  function updateRecent() {
    const box = $('#sec-recent');
    if (!box) return;
    const html = shell.recentHtml(6);
    box.hidden = !html;
    setFrame($('#nav-recent'), html);
  }

  /** The status bar: which AI answers, connections, live work, the next automation, and the app's version. */
  function updateStatus() {
    const d = S.data;
    const left = $('#wb-status-left');
    if (!left) return;
    if (!d) {
      setFrame(left, '');
      return;
    }
    const s = d.stats;
    const engine = d.engine_choice === 'auto' ? 'Automatic' : d.engine?.label ?? 'No AI';
    const next = (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0];
    const cloud = syncStanding(d.cloud_sync);
    const cloudDot = { ok: 'd-ok', pending: 'd-info', retry: 'd-warn', warn: 'd-warn' };
    setFrame(left, [
      d.demo ? '<button class="wb-si wb-si-demo" data-action="toggle-demo" title="Exit demo">Demo data</button>' : '',
      sending.statusItem() || `<a class="wb-si" href="#settings" title="${esc(sending.engineTitle(d))}">${ICON.spark}<span>${esc(engine)}</span></a>`,
      `<a class="wb-si ${s.needs_attention ? 'warn' : ''}" href="#tools" title="Connected tools"><span class="nav-dot ${s.needs_attention ? 'd-warn' : 'd-ok'}"></span><span>${plural(s.connected, 'tool')}${s.needs_attention ? ` · ${s.needs_attention} ${s.needs_attention === 1 ? 'needs' : 'need'} attention` : ''}</span></a>`,
      cloud ? `<button class="wb-si ${cloud.tone === 'warn' ? 'warn' : ''}" data-action="go-cloud-sync" title="Cloud sync">${cloud.tone === 'busy' ? '<span class="spin"></span>' : `<span class="nav-dot ${cloudDot[cloud.tone]}"></span>`}<span>${esc(cloud.text)}</span></button>` : '',
      `<a class="wb-si" href="#tasks" title="Running now">${ICON.play}<span>${s.running} running</span></a>`,
      next && d.automations_paused ? `<a class="wb-si hide-md" href="#automations" title="Nothing runs on a schedule until you resume them">${ICON.pause}<span>Automations paused</span></a>`
        : next ? `<a class="wb-si hide-md" href="#automations" title="${esc(next.name)}">${ICON.repeat}<span>${esc(next.name)} ${esc(rel(next.next_run_at))}</span></a>` : '',
    ].join(''));
    const v = $('#wb-version');
    if (v) v.textContent = d.update?.current ? `v${d.update.current}` : '';
  }

  function navTools() {
    const el = $('#nav-tools');
    if (!el) return;
    const tools = (S.data?.tools ?? []).filter((t) => t.kind !== 'builtin');
    // AI apps already installed and signed in on this computer but not connected here: one click connects them.
    if (S.local === null && !S.demo && S.data) loadLocal().then(() => navTools());
    // Checked against the tools too, so an app connected some other way (the AI Tools page, a restore) isn't offered again.
    const connected = new Set(tools.map((t) => t.adapter));
    const found = (S.demo ? [] : S.local ?? []).filter((l) => l.installed && l.signed_in && !l.connected_id && !connected.has(l.id));
    const foundRows = found.map((l) => `<button class="nav-tool nav-found" type="button" data-action="connect-local" data-id="${esc(l.id)}" title="${esc(`${l.name} is installed and signed in on this computer. Connect it to use it here.`)}">
        ${engineById(l.id, l.name)}<span class="nav-tool-name">${esc(l.name)}</span><span class="nav-found-tag">Connect</span></button>`).join('');
    if (!tools.length) {
      setFrame(el, `${foundRows}<button class="nav-empty" data-action="add-tool">Connect your first AI tool</button>`);
      return;
    }
    setFrame(el, tools.map((t) => {
      const st = toolStatus(t);
      const busy = t.sessions_running || t.current_activity;
      const cur = S.page === 'tool' && S.toolId === t.id ? 'aria-current="page"' : '';
      // Entries tracked by hand from early versions sit next to their sign-in replacements under the same name.
      const manual = t.replaced_by ? ' · tracked by hand' : '';
      return `<a href="#tool-${t.id}" class="nav-tool ${S.flashTool === t.id ? 'flash' : ''}" ${cur} title="${esc(`${t.name}${manual} · ${st.label}`)}">
        ${logo(t, 'xs')}<span class="nav-tool-name">${esc(t.name)}${manual ? '<span class="nav-tool-sub">manual</span>' : ''}</span>
        <span class="nav-dot d-${st.dot} ${busy ? 'pulse' : ''}" role="img" aria-label="${esc(st.label)}"></span></a>`;
    }).join('') + foundRows);
  }

  function currentTitle() {
    if (S.page === 'tool') return S.data?.tools.find((t) => t.id === S.toolId)?.name ?? 'Tool';
    return PAGES[S.page].title;
  }

  function updateChrome() {
    // Before sign-in, or while the app starts, there's no app frame to update yet.
    if (!$('#page-title')) return;
    const d = S.data;
    document.querySelectorAll('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === S.page || (S.page === 'tool' && a.dataset.nav === 'tools' && a.closest('.tabbar'));
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const put = (el, text) => {
      if (el.textContent !== text) el.textContent = text;
    };
    put($('#page-title'), currentTitle());
    // The window's title (and its taskbar button) says how many alerts are unread.
    document.title = `${d?.unread && !S.demo ? `(${d.unread}) ` : ''}${currentTitle()} · RunFex`;
    $('#demo-banner').hidden = !S.demo;
    put($('#updated'), S.loadError ? 'Couldn’t refresh' : d ? `Updated ${rel(d.generated_at)}` : '');
    const counts = d ? { tools: d.stats.needs_attention, tasks: d.stats.running, notifications: d.unread } : {};
    document.querySelectorAll('[data-count]').forEach((el) => {
      const n = counts[el.dataset.count];
      el.hidden = !n;
      put(el, String(n || ''));
      el.classList.toggle('alert', el.dataset.count !== 'tasks');
    });
    const bell = $('#bell-count');
    bell.hidden = !d?.unread;
    put(bell, String(d?.unread || ''));
    const up = $('#update-pill');
    if (up) {
      up.hidden = !d?.update?.available || d.demo;
      setFrame(up, d?.update?.available ? `${ICON.download}<span>Update to ${esc(d.update.latest)}</span>` : '');
    }
    updateTabs();
    shell.updateWays();
    updateExplorer();
    updateStatus();
    navTools();
  }

  function flash(id) {
    S.flashTool = id;
    setTimeout(() => {
      if (S.flashTool === id) {
        S.flashTool = null;
        navTools();
      }
    }, 2600);
  }

  const actions = {
    skip() {
      const main = $('#content');
      main?.focus();
      main?.scrollTo(0, 0);
    },

    'close-tab'(el) {
      closeTab(el.dataset.key);
    },
  };

  return {
    closeTab, flash, openShortcuts, renderShell, reopenTab, saveTabs, tabKey, updateChrome, updateRecent, updateStatus,
    updateTabs, actions,
  };
}
