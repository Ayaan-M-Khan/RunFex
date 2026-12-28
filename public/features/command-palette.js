/** The command palette: Ctrl+P finds pages, tasks and text inside your work, Ctrl+Shift+P runs a command. */
import { $, giveBackFocus, toast } from '../core/dom.js';
import { esc } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { logo } from '../core/logos.js';
import { PAGES } from '../core/pages.js';
import { writeStore } from '../core/store.js';
import { teamReady } from './billing.js';
import { toolStatus } from './parts.js';
import { SETTINGS_JUMPS } from './settings-page.js';
import { markTerms, taskStatus } from './tasks.js';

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

/** What the palette searches inside (results, AI team outputs, conversations, changed files), for a query of 3+ letters. */
const deepQuery = (raw) => (raw.startsWith('>') ? '' : raw.replace(/\s+/g, ' ').trim());

export function createCommandPalette({
  S, api, load, renderPage, closeModal, about, ACTIONS, chatOnScreen, diagnostics, jumpToSetting, loadProjects, openAddTool,
  openAutomation, openAutomationHistory, openConversation, openNewTask, openProject, openShortcuts, openTask, openTaskFile,
  openTaskFilter, openTeamTask, openToRate, reopenTab, saveTabs, setTheme, shell, showTasksWith, tabKey, toggleDemo,
  toggleDock, updateRecent, updateTabs,
}) {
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
      if (teamReady(d.engines).length > 1) cmd('Ask all your AIs the same thing', () => {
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

  const actions = {
    'open-palette'() {
      openPalette();
    },
  };

  return { closePalette, openPalette, renderPalette, runPalette, searchInside, actions };
}
