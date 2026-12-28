/** The Settings page, the links to its sections, and downloading or restoring a copy of your data. */
import { $, glide, saveFile, toast } from '../core/dom.js';
import { cap1, esc, numOrNull, plural } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineLogo } from '../core/logos.js';
import { readStore } from '../core/store.js';
import { hasPassword, ownerField } from './parts.js';

const NOTIFY_LABELS = {
  my_task_done: ['Your tasks', 'When an assistant or AI team task you started finishes or fails'],
  security: ['Sign-in and security', 'New sign-ins, password changes and two-step verification changes'],
  update: ['App updates', 'When a new version of RunFex is available'],
  task_failed: ['Failed tasks', 'When a reported task fails'],
  task_completed: ['Completed tasks', 'When a reported task finishes'],
  task_stalled: ['Stalled tasks', 'When a task that reports progress stops updating'],
  task_overdue: ['Overdue tasks', 'When a task runs well past its expected finish'],
  scheduled: ['Upcoming scheduled tasks', 'An hour before a scheduled task starts'],
  usage_warning: ['Budget and limit warnings', 'When a budget or one of your limits passes its warning level'],
  limit_reached: ['Budgets and limits reached', 'When one is reached, and when work waits or stops because of it'],
  connection: ['Connection failures', 'When a tool can’t sync'],
  backup: ['Backup problems', 'When a scheduled backup or cloud sync doesn’t work'],
  review: ['Reviews waiting', 'When changes have waited a day for your review'],
  spike: ['Unusual spending', 'When a day costs far more than the previous week’s average'],
  reminder: ['Reminders', 'At the time you asked to be reminded about a task'],
  digest: ['Your week', 'Monday mornings: how last week went, in figures'],
};

const TEAM_ORDER = [['planner', 'Plan'], ['builder', 'Build'], ['reviewer', 'Review'], ['debugger', 'Debug']];

// Quiet hours for Windows notifications (server/util.js keeps the same list), and an hour as "10 pm".
const QUIET_HOURS = ['off', '21-7', '22-7', '23-8', '22-9'];
const hour12 = (h) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);

// Settings sections, in page order, for the "On this page" links.
export const SETTINGS_JUMPS = [['set-assistant', 'Assistant'], ['set-sending', 'What’s sent'], ['set-billing', 'Billed per use'], ['set-standing', 'Instructions'], ['set-routing', 'Routing'], ['set-team', 'AI team'], ['set-key', 'API key'], ['set-budgets', 'Budgets'], ['set-limits', 'Limits'], ['set-alerts', 'Alerts'], ['set-desktop', 'Desktop'], ['updates', 'Updates'], ['set-backup', 'Backup'], ['cloud-sync', 'Sync'], ['set-account', 'Account']];

export function createSettingsPage({
  S, api, load, renderPage, openPanel, closeModal, afterRestore, billed, budgets, cloudSyncCard, lineupStrip, loadCloudSync,
  loadLocal, localBackups, sending, standing, teams, updates,
}) {
  /** Scrolls Settings to one of its sections and moves focus there, opening Settings first if need be. */
  async function jumpToSetting(id) {
    if (!SETTINGS_JUMPS.some(([j]) => j === id)) return;
    if (S.page !== 'settings') {
      location.hash = '#settings';
      for (let i = 0; i < 30 && !document.getElementById(id); i++) await new Promise((r) => setTimeout(r, 50));
    }
    const sec = document.getElementById(id);
    if (!sec) return;
    jumpedTo = id;
    sec.scrollIntoView({ block: 'start', behavior: glide() });
    sec.focus({ preventScroll: true });
    markSettingsSection();
  }

  /** Marks the section in view in the row of Settings links, at most once a frame. One you jumped to stays marked until
      you scroll yourself, because the last sections can't reach the top of the page. */
  let jumpedTo = null;
  let markQueued = false;
  function markSettingsSection() {
    if (markQueued) return;
    markQueued = true;
    requestAnimationFrame(() => {
      markQueued = false;
      const nav = S.page === 'settings' && $('.page-settings .jump-links');
      if (!nav) return;
      const box = $('#content');
      const line = nav.getBoundingClientRect().bottom + 60;
      const links = [...nav.querySelectorAll('[data-to]')];
      const atEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      const on = links.find((l) => l.dataset.to === jumpedTo)
        ?? (atEnd ? links.at(-1) : links.findLast((l) => document.getElementById(l.dataset.to)?.getBoundingClientRect().top <= line) ?? links[0]);
      if (on.getAttribute('aria-current')) return;
      for (const l of links) l.removeAttribute('aria-current');
      on.setAttribute('aria-current', 'true');
      nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
    });
  }
  const forgetJump = () => { jumpedTo = null; };

  /** A backup file was chosen: what’s in it, and whether to go on. */
  async function chooseRestore(el) {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    try {
      const b = JSON.parse(await file.text());
      if (b?.format !== 'ai-command-center-backup') throw new Error('That file isn’t a RunFex backup.');
      S.pendingRestore = b;
      $('#restore-confirm').innerHTML = `<div class="callout warn restore-box">
        <b>Restore the backup from ${esc(String(b.exported_at ?? '').slice(0, 10) || 'an unknown date')}?</b>
        It has ${plural(b.integrations?.length ?? 0, 'tool')}, ${plural(b.tasks?.length ?? 0, 'task')} and ${plural(b.assistant_threads?.length ?? 0, 'conversation')}.
        They replace everything in the app now. Your account and Claude API key stay as they are; other tools’ keys need adding again. Automations come back switched off, so you can look them over and turn on the ones you want.
        <div data-preview></div>
        ${standing.restoreNote(b.standing)}${sending.restoreNote(b.disclosure)}
        ${ownerField('restore-password', 'Your password')}
        <div class="form-actions"><button class="btn danger" data-action="confirm-restore">Replace with the backup</button><button class="btn ghost" data-action="cancel-restore">Cancel</button></div></div>`;
      localBackups.previewFile($('#restore-confirm [data-preview]'), b);
    } catch (err) {
      toast(err instanceof SyntaxError ? 'That file isn’t valid JSON.' : err.message, true);
    }
  }

  /** One of the switches and lists on Settings. */
  async function changeSetting(el) {
    if ('desktopQuiet' in el.dataset) {
      try {
        await api('/api/settings', { method: 'PUT', body: { desktop: { quiet: el.value } } });
        toast(el.value === 'off' ? 'Quiet hours turned off' : `No Windows notifications from ${el.selectedOptions[0].textContent}`);
        await load({ force: true });
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }
    if ('desktopShortcut' in el.dataset) {
      try {
        await api('/api/settings', { method: 'PUT', body: { desktop: { shortcut: el.value } } });
        await load({ force: true });
        const sc = S.data.shortcut;
        const busy = el.value !== 'off' && sc && !sc.registered;
        toast(el.value === 'off' ? 'Shortcut turned off' : busy ? `Another program is using ${el.value}. Choose other keys.` : `Press ${el.value} in any program to bring RunFex forward`, busy);
      } catch (err) {
        toast(err.message, true);
      }
      if (S.page === 'settings') renderPage();
      return;
    }
    if ('summaryMode' in el.dataset) {
      try {
        await api('/api/settings', { method: 'PUT', body: { summary_mode: el.checked ? 'ai' : 'rules' } });
        toast(el.checked ? 'The summary is written by AI' : 'The summary is built from rules, without AI');
        await load({ force: true });
      } catch (err) {
        el.checked = !el.checked;
        toast(err.message, true);
      }
      return;
    }
    if (el.dataset.desktop) {
      try {
        await api('/api/settings', { method: 'PUT', body: { desktop: { [el.dataset.desktop]: el.checked } } });
        toast('Setting saved');
        await load({ force: true });
      } catch (err) {
        el.checked = !el.checked;
        toast(err.message, true);
      }
      return;
    }
    if (el.dataset.routePref) {
      try {
        await api('/api/settings', { method: 'PUT', body: { route_prefs: { [el.dataset.routePref]: el.value } } });
        toast(el.value === 'auto' ? 'Automatic picks the AI for this kind of task' : `${el.selectedOptions[0].textContent.split(' · ')[0]} is now your choice for this kind of task`);
        await load({ force: true });
      } catch (err) {
        toast(err.message, true);
        renderPage();
      }
      return;
    }
    if (el.dataset.teamRole) {
      try {
        await api('/api/settings', { method: 'PUT', body: { team_roles: { [el.dataset.teamRole]: el.value } } });
        toast('Team role saved');
        await load({ force: true });
        renderPage();
      } catch (err) {
        toast(err.message, true);
        renderPage();
      }
      return;
    }
    if (el.dataset.setting) {
      try {
        await api('/api/settings', { method: 'PUT', body: { [el.dataset.setting]: el.checked } });
        if (el.dataset.setting === 'ratings_steer' || el.dataset.setting === 'ratings_ask') S.statsAt = 0;
        toast('Setting saved');
        await load({ force: true });
      } catch (err) {
        el.checked = !el.checked;
        toast(err.message, true);
      }
      return;
    }
    if (el.dataset.notify) {
      try {
        await api('/api/settings', { method: 'PUT', body: { notify: { [el.dataset.notify]: el.checked } } });
        toast('Alert setting saved');
      } catch (err) {
        el.checked = !el.checked;
        toast(err.message, true);
      }
    }
  }

  const views = {
    settings() {
      const d = S.data;
      const st = d.settings;
      const dis = d.demo ? 'disabled' : '';
      const theme = readStore('acc-theme') ?? 'system';
      // Where each AI app stands on this computer, so the box says which ones one click connects.
      if (S.local === null && !d.demo) loadLocal().then(() => S.page === 'settings' && renderPage());
      const onPc = (e) => (e.integration_id || e.ready ? null : S.local?.find((l) => l.id === e.id) ?? null);
      // The reasons say "in Settings"; here the key box is further down this page.
      const here = (r) => String(r ?? '').replace(/ in Settings\.$/, ' below.');
      const engineNote = (e) => {
        if (e.ready) return `Ready · ${e.via}${e.per_use ? ' · billed per use' : ''}`;
        const l = onPc(e);
        if (!l) return here(e.reason);
        if (l.installed && l.signed_in) return 'Signed in on this computer. One click connects it.';
        if (l.installed) return l.signed_in == null ? 'Installed. Its sign-in couldn’t be checked.' : 'Installed, not signed in. Connect, then sign in.';
        return 'Not installed. Connect to see how to install it.';
      };
      return `<div class="page-head"><div><h2>Settings</h2><p>The assistant, alerts, appearance and your account.</p></div></div>
        <nav class="jump-links" aria-label="On this page">${SETTINGS_JUMPS.filter(([id]) => id !== 'set-desktop' || d.desktop_app).map(([id, label]) => `<button type="button" class="chip" data-action="jump-to" data-to="${id}">${label}</button>`).join('')}</nav>
        ${d.demo ? '<div class="callout warn">Settings are read-only while demo data is showing.</div>' : ''}
        <div class="grid-2">
          <section class="card span-2" id="set-assistant" tabindex="-1"><div class="card-head">${ICON.chat}<h3>Assistant</h3></div>
            <p class="muted small">The chat, background tasks and the daily summary run through one AI. Apps on this computer use the sign-in you set up in them. On a plan, their usage counts toward it.</p>
            <div class="engine-list" role="radiogroup" aria-label="Which AI the assistant uses">
              <label class="engine-opt ${st.assistant_engine === 'auto' ? 'on' : ''}"><input type="radio" name="engine" value="auto" data-action-change="set-engine" ${st.assistant_engine === 'auto' ? 'checked' : ''} ${dis}>
                <span class="logo sm hue-brand">${ICON.spark}</span><span class="min0"><b>Automatic</b><span class="faint small block">Each request goes to the AI best suited to it, using your plans first. Details in Smart routing below.</span></span></label>
              ${d.engines.map((e) => `<label class="engine-opt ${st.assistant_engine === e.id ? 'on' : ''} ${e.ready ? '' : 'off'}"><input type="radio" name="engine" value="${e.id}" data-action-change="set-engine" ${st.assistant_engine === e.id ? 'checked' : ''} ${e.ready ? '' : 'disabled'} ${dis}>
                ${engineLogo(e, 'sm')}<span class="min0"><b>${esc(e.label)}</b><span class="faint small block">${esc(engineNote(e))}</span></span>
                ${!e.ready && e.kind === 'cli' && !d.demo ? (e.integration_id ? `<a class="btn small" href="#tool-${e.integration_id}">Set up</a>` : `<button class="btn small ${onPc(e)?.installed && onPc(e)?.signed_in ? 'primary' : ''}" type="button" data-action="connect-local" data-id="${e.id}">Connect</button>`) : ''}</label>`).join('')}
            </div>
            <label class="switch summary-switch"><span><span class="switch-label">Write the daily summary with AI</span><span class="faint small">One short request every ${esc(st.summary_interval_hours)} hours, to an AI whose sign-in covers work that runs by itself. With none, or off: the summary is built from your data by fixed rules, with no AI use.</span></span><input type="checkbox" data-summary-mode ${st.summary_mode !== 'rules' ? 'checked' : ''} ${dis}></label>
          </section>

          ${sending.settingsCard(d, dis)}

          ${billed.settingsCard(d, dis)}

          ${standing.settingsCard(d, dis)}

          <section class="card span-2" id="set-routing" tabindex="-1"><div class="card-head">${ICON.pulse}<h3>Smart routing</h3></div>
            <p class="muted small">On Automatic, each request goes to the AI best suited to its kind of task, using your plans before any API key and passing over AIs at their limit or failing. Pick an AI here to always use it for that kind of task; Automatic still steps in if it’s at its limit or its last run failed.</p>
            <div class="role-grid two">${Object.entries(d.task_kinds ?? {}).map(([kind, label]) => {
              const cur = st.route_prefs?.[kind] ?? 'auto';
              return `<label class="role-opt"><span class="min0"><b>${esc(label)}</b></span>
                <select class="input" data-route-pref="${kind}" ${dis} aria-label="Preferred AI for ${esc(label)}">
                  <option value="auto" ${cur === 'auto' ? 'selected' : ''}>Automatic</option>
                  ${d.engines.map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''} ${e.ready || cur === e.id ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ` · ${esc(here(e.reason))}`}</option>`).join('')}
                </select></label>`;
            }).join('')}</div>
            <label class="switch summary-switch" for="s-steer"><span><span class="switch-label">Let my ratings steer Automatic</span><span class="faint small">Your Good and Not good from the last 90 days lean each kind of work toward the AIs whose work you like, by up to 10%. Off keeps your ratings but stops using them. <a href="#stats">See what they changed</a> · <button type="button" class="link" data-action="ratings-csv" data-all="1" ${dis}>Download all my ratings (CSV)</button></span></span><input type="checkbox" id="s-steer" data-setting="ratings_steer" ${st.ratings_steer !== false ? 'checked' : ''} ${dis}></label>
            <label class="switch summary-switch"><span><span class="switch-label">Ask me to rate recent work</span><span class="faint small">Overview says when finished work from the last two weeks is waiting for your rating, and Statistics lists up to three of those tasks with Good and Not good beside each.</span></span><input type="checkbox" data-setting="ratings_ask" ${st.ratings_ask !== false ? 'checked' : ''} ${dis}></label>
          </section>

          <section class="card span-2" id="set-team" tabindex="-1"><div class="card-head">${ICON.team}<h3>AI team</h3></div>
            <p class="muted small">For AI team tasks, your connected AIs split the work by role. Automatic gives each role to the best-suited AI that’s ready: Codex plans and reviews, Claude Code builds and fixes, and Gemini CLI debugs, with the others filling in. The reviewer is a different AI from the builder whenever one is available.</p>
            <div class="role-grid">${TEAM_ORDER.map(([role]) => {
              const r = d.team.roles[role];
              const now = d.team.lineup?.[role];
              const cur = st.team_roles?.[role] ?? 'auto';
              return `<label class="role-opt"><span class="min0"><b>${esc(r.title)}</b><span class="faint small block">${esc(r.does)}</span></span>
                <select class="input" data-team-role="${role}" ${dis} aria-label="${esc(r.title)}">
                  <option value="auto" ${cur === 'auto' ? 'selected' : ''}>Automatic${now ? ` (${esc(now.label)})` : ''}</option>
                  ${d.engines.map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ` · ${esc(here(e.reason))}`}</option>`).join('')}
                </select></label>`;
            }).join('')}</div>
            <div class="lineup-label">Right now</div>${lineupStrip(d.team.lineup)}
            ${teams.settingsRows(st, dis)}
          </section>

          <section class="card" id="set-key" tabindex="-1"><div class="card-head">${ICON.key}<h3>Claude API key (optional)</h3></div>
            <form class="form" data-form="summary">
              <p class="muted small">Only needed if you want the assistant to use the Claude API instead of an app signed in with your account. Use a regular API key, not the Admin key. Requests use Claude Opus 5.5 and are billed per token.</p>
              <div class="field"><label for="s-key">Claude API key</label><input class="input" id="s-key" name="summary_key" type="password" autocomplete="off" placeholder="${st.summary_key_set ? `Saved: ${esc(st.summary_key_hint)}` : 'sk-ant-…'}" ${dis}>
                <span class="help">${st.summary_key_set ? 'Leave empty to keep the saved key.' : 'Stored encrypted on this computer.'}</span></div>
              <div class="field"><label for="s-int">Regenerate the daily summary every (hours)</label><input class="input" id="s-int" name="summary_interval_hours" type="number" min="1" max="168" value="${esc(st.summary_interval_hours)}" ${dis}>
                <span class="help">Each AI summary is one short request.</span></div>
              <label class="switch"><span><span class="switch-label">Let Claude search the web</span><span class="faint small">With the Claude API key only. Searches are billed on top of tokens.</span></span><input type="checkbox" data-setting="assistant_web_search" ${st.assistant_web_search ? 'checked' : ''} ${dis}></label>
              <div class="form-actions"><button class="btn primary" type="submit" ${dis}>Save</button>
                ${st.summary_key_set ? `<button class="btn danger" type="button" data-action="remove-summary-key" ${dis}>Remove key</button>` : ''}
                <button class="btn" type="button" data-action="refresh-summary" ${dis}>Generate summary now</button></div>
              <div class="error-text" data-error></div>
            </form></section>

          <section class="card" id="set-budgets" tabindex="-1"><div class="card-head">${ICON.chart}<h3>Budgets and syncing</h3></div>
            <form class="form" data-form="alerts">
              <div class="form-row">
                <div class="field"><label for="s-ceil">Monthly ceiling, all tools ($)</label><input class="input" id="s-ceil" name="monthly_ceiling_usd" type="number" min="0" step="0.01" value="${esc(st.monthly_ceiling_usd ?? '')}" placeholder="None" ${dis}></div>
                <div class="field"><label for="s-warn">Warn at (% of a budget)</label><input class="input" id="s-warn" name="usage_warn_pct" type="number" min="1" max="99" value="${esc(st.usage_warn_pct)}" ${dis}></div>
              </div>
              <label class="switch"><span><span class="switch-label">Pause automations at the ceiling</span><span class="faint small">When reported spending passes the monthly ceiling, nothing runs on a schedule until you turn automations back on. Once a month: if you turn them back on, they keep running.</span></span><input type="checkbox" name="pause_at_ceiling" ${st.pause_at_ceiling ? 'checked' : ''} ${dis}></label>
              <div class="form-row">
                <div class="field"><label for="s-spike">Unusual spending at (× weekly average)</label><input class="input" id="s-spike" name="spike_multiplier" type="number" min="1.2" max="20" step="0.1" value="${esc(st.spike_multiplier)}" ${dis}></div>
                <div class="field"><label for="s-sync">Sync API tools every (minutes)</label><input class="input" id="s-sync" name="sync_minutes" type="number" min="5" max="1440" value="${esc(st.sync_minutes)}" ${dis}></div>
              </div>
              <div class="form-actions"><button class="btn primary" type="submit" ${dis}>Save</button></div>
              <div class="error-text" data-error></div>
            </form></section>

          ${budgets.settingsCard(dis)}

          <section class="card" id="set-alerts" tabindex="-1"><div class="card-head">${ICON.bell}<h3>Alerts</h3></div>
            <div class="switch-grid">${Object.entries(NOTIFY_LABELS).map(([k, [label, help]]) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" id="n-${k}" data-notify="${k}" ${st.notify[k] ? 'checked' : ''} ${dis}></label>`).join('')}</div>
          </section>

          ${d.desktop_app ? `<section class="card" id="set-desktop" tabindex="-1"><div class="card-head">${ICON.grid}<h3>Desktop app</h3></div>
            ${[
              ['keep_running', 'Keep running when the window is closed', 'Tasks, the AI team, syncs and alerts keep going. Open it again from the icon in the system tray, and quit it there.'],
              ['open_at_login', 'Start when you sign in to Windows', 'Starts in the system tray, so syncs and alerts run from the moment you sign in.'],
              ['notifications', 'Windows notifications', 'Show new alerts, such as a finished AI team task, as Windows notifications while the app isn’t in front.'],
              ['check_updates', 'Check for updates', 'Looks for a new version every few hours and lets you know. Nothing installs until you choose to.'],
            ].map(([k, label, help]) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" data-desktop="${k}" ${st.desktop?.[k] ? 'checked' : ''} ${dis}></label>`).join('')}
            ${(() => {
              const cur = st.desktop?.shortcut ?? 'off';
              const busy = cur !== 'off' && d.shortcut && !d.shortcut.registered;
              return `<div class="switch"><span><span class="switch-label">Shortcut from anywhere</span><span class="faint small">${busy ? `<span class="warn-text">Another program is using ${esc(cur)}. Choose other keys, or close that program: RunFex tries again every minute.</span>` : 'Brings RunFex forward with the chat ready to type in, from any program. Off unless you choose keys.'}</span></span>
                <select class="input pv-select" data-desktop-shortcut aria-label="Shortcut from anywhere" ${dis}>${['off', 'Ctrl+Alt+M', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'].map((k) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${k === 'off' ? 'Off' : esc(k)}</option>`).join('')}</select></div>`;
            })()}
            ${(() => {
              const q = st.desktop?.quiet ?? 'off';
              const label = (v) => (v === 'off' ? 'Off' : v.split('-').map((h) => hour12(Number(h))).join(' to '));
              return `<div class="switch"><span><span class="switch-label">Quiet hours</span><span class="faint small">No Windows notifications between these times. Alerts still wait on the Alerts page.</span></span>
                <select class="input pv-select" data-desktop-quiet aria-label="Quiet hours" ${dis}>${QUIET_HOURS.map((v) => `<option value="${v}" ${q === v ? 'selected' : ''}>${label(v)}</option>`).join('')}</select></div>`;
            })()}
          </section>` : ''}

          ${updates.card(d)}

          <section class="card" id="set-backup" tabindex="-1"><div class="card-head">${ICON.download}<h3>Backup</h3></div>
            <p class="muted small">Save your tools, tasks and their results, conversations, alerts and settings to a file. Backups never include your password, API keys, ingest tokens or alerts about your account. A backup file isn’t encrypted and holds your prompts, results and project folders, so keep it somewhere private. You add keys again after restoring.</p>
            <div class="form-actions"><button class="btn" data-action="backup-download" ${dis}>${ICON.download}Download a backup</button>
              <label class="btn ${d.demo ? 'disabled' : ''}">${ICON.folder}Restore from a backup…<input type="file" class="sr-only" accept="application/json,.json" data-action-change="backup-file" ${dis}></label></div>
            <div id="restore-confirm"></div>
            ${localBackups.block(d)}
          </section>

          ${cloudSyncCard(d)}

          <section class="card" id="set-account" tabindex="-1"><div class="card-head">${ICON.sun}<h3>Appearance, demo and account</h3></div>
            <div class="switch"><span><span class="switch-label">Theme</span><span class="faint small">Saved on this device</span></span>
              <div class="seg" role="group" aria-label="Theme">${['system', 'dark', 'light'].map((v) => `<button type="button" class="seg-btn" data-action="set-theme" data-theme="${v}" aria-pressed="${theme === v}">${cap1(v)}</button>`).join('')}</div></div>
            <label class="switch"><span><span class="switch-label">Show demo data</span><span class="faint small">Sample tools and tasks, labeled as demo. Your data is untouched.</span></span><input type="checkbox" id="s-demo" data-action-change="toggle-demo" ${S.demo ? 'checked' : ''}></label>
            <div class="switch static"><span><span class="switch-label">Signed in as <b>${esc(S.user.display_name ?? S.user.username)}</b></span><span class="faint small">Your name, picture, password, Google account and sessions</span></span><a class="btn small" href="#security">Manage account</a><button class="btn small" data-action="logout">Sign out</button></div>
          </section>
        </div>`;
    },
  };

  const after = {
    settings() {
      // Named functions, so a redraw doesn't add them twice.
      const box = $('#content');
      box.addEventListener('scroll', markSettingsSection, { passive: true });
      for (const ev of ['wheel', 'touchmove', 'pointerdown', 'keydown']) box.addEventListener(ev, forgetJump, { passive: true });
      if (!box.scrollTop) forgetJump();
      markSettingsSection();
      loadCloudSync();
    },
  };

  const forms = {
    async alerts(fd) {
      await api('/api/settings', { method: 'PUT', body: { ...fd, monthly_ceiling_usd: numOrNull(fd.monthly_ceiling_usd), pause_at_ceiling: fd.pause_at_ceiling === 'on' } });
      toast('Settings saved');
      await load({ force: true });
    },
    async summary(fd) {
      const body = { summary_interval_hours: fd.summary_interval_hours };
      if (fd.summary_key) body.summary_key = fd.summary_key;
      await api('/api/settings', { method: 'PUT', body });
      toast(fd.summary_key ? 'Claude API key saved' : 'Saved');
      await load({ force: true });
    },

    async 'backup-download'(fd) {
      const res = await fetch('/api/backup', { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: fd.password }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Backup failed (${res.status}).`);
      const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'RunFex-backup.json';
      saveFile(name, await res.blob());
      closeModal();
      toast('Backup saved');
    },
  };

  const actions = {
    // A copy of everything you have, so like restoring and erasing it asks for your password (a session alone isn't enough).
    'backup-download'() {
      openPanel('Download a copy of your data', `<form class="form" data-form="backup-download">
        <p class="muted small">The file has your tools, tasks and results, conversations, alerts, automations and settings, but never your password or keys. Confirm it’s you to download it.</p>
        ${ownerField('bk-pass', 'Your password')}
        <div class="form-actions"><button class="btn primary" type="submit">${ICON.download}Download</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
        <div class="error-text" data-error></div></form>`, { center: true });
    },
    async 'confirm-restore'(el) {
      el.disabled = true;
      const password = $('#restore-password')?.value ?? '';
      if (!password && hasPassword()) {
        el.disabled = false;
        $('#restore-password')?.focus();
        return toast('Enter your password to restore.', true);
      }
      let r;
      try {
        r = await api('/api/restore', { method: 'POST', body: { password, backup: S.pendingRestore } });
      } catch (err) {
        el.disabled = false;
        throw err;
      }
      S.pendingRestore = null;
      await afterRestore(r);
    },
    'cancel-restore'() {
      S.pendingRestore = null;
      $('#restore-confirm').innerHTML = '';
    },

    'go-update'() {
      if (S.page !== 'settings') location.hash = '#settings';
      setTimeout(() => document.getElementById('updates')?.scrollIntoView({ behavior: glide(), block: 'center' }), 60);
    },

    /** Settings "On this page": scrolls to the section and moves focus there, so the keyboard follows. */
    'jump-to'(el) {
      jumpToSetting(el.dataset.to);
    },

    async 'refresh-summary'(el) {
      const label = el.textContent;
      el.disabled = true;
      el.textContent = 'Generating…';
      try {
        const r = await api('/api/summary/refresh', { method: 'POST' });
        await load({ force: true });
        toast(r.error ? r.error : 'Summary updated', Boolean(r.error));
      } catch (err) {
        toast(err.message, true);
      } finally {
        if (el.isConnected) {
          el.disabled = false;
          el.textContent = label;
        }
      }
    },
    async 'remove-summary-key'() {
      await api('/api/settings', { method: 'PUT', body: { summary_key: null } });
      toast('Claude API key removed');
      await load({ force: true });
    },
  };

  return { changeSetting, chooseRestore, jumpToSetting, views, after, forms, actions };
}
