/**
 * The Diagnostics page (server/diagnostics.js): how each AI connection is doing by what could be checked, how RunFex
 * itself is, and a report to copy that leaves out what's yours. app.js passes in its helpers.
 */
export function createDiagnostics(h) {
  const { S, esc, ICON } = h;
  let data = null; // { system, providers, report }
  let at = 0;
  let loading = false;
  let error = null;
  const busy = new Set(); // connections being checked
  const opened = new Set(); // rows you opened, kept across redraws

  const redraw = (soft = false) => S.page === 'diagnostics' && h.renderPage({ soft });
  const ago = (iso) => (iso ? h.rel(iso) : 'Never');

  async function read({ force = false } = {}) {
    if (S.data?.demo || loading || (!force && data && Date.now() - at < 20_000)) return;
    loading = true;
    try {
      data = await h.api('/api/diagnostics');
      error = null;
    } catch (err) {
      error = err.message;
    } finally {
      at = Date.now();
      loading = false;
    }
    redraw(!force);
  }

  async function run(key) {
    if (busy.has(key)) return;
    busy.add(key);
    redraw();
    try {
      data = await h.api(`/api/diagnostics/${encodeURIComponent(key)}`, { method: 'POST' });
      at = Date.now();
    } catch (err) {
      h.toast(err.message, true);
    } finally {
      busy.delete(key);
      redraw();
    }
  }

  /** What to do next, for the state it's in. */
  function steps(p) {
    const local = p.kind === 'local';
    const b = (label, attrs, icon = '') => `<button type="button" class="btn small" ${attrs}>${icon}${esc(label)}</button>`;
    const id = `data-id="${esc(p.adapter)}"`;
    const out = [];
    if (p.can_run) out.push(b(busy.has(p.key) ? 'Checking…' : 'Run diagnostics', `data-action="diag-run" data-key="${esc(p.key)}" ${busy.has(p.key) ? 'disabled' : ''}`, ICON.pulse));
    if (p.state === 'detected') out.push(b('Connect', `data-action="connect-local" ${id}`));
    if (local && p.installed && p.signed_in === false) out.push(b('Sign in', `data-action="local-login" ${id}`, ICON.signin));
    if (local && p.installed === false) out.push(b('Install', `data-action="local-install" ${id}`, ICON.download));
    if (p.state === 'account') out.push(b('Try this account again', `data-action="local-check" ${id}`, ICON.refresh));
    if (p.install_url && p.state !== 'available') out.push(`<a class="btn small" href="${esc(p.install_url)}" target="_blank" rel="noreferrer">${ICON.external}Installation help</a>`);
    if (p.integration_id) out.push(`<a class="btn small" href="#tool-${p.integration_id}">Open its page</a>`);
    if (p.key === 'claude-api') out.push('<a class="btn small" href="#settings">API key in Settings</a>');
    return out.join('');
  }

  const HELP = {
    missing: (p) => (p.key === 'claude-api' ? 'Optional. Apps signed in with your own account don’t need one.' : 'Install it, then run diagnostics again. If it’s installed somewhere unusual, make sure its command works in a new terminal window.'),
    signin: () => 'Choose Sign in and finish in the browser, then run diagnostics again.',
    unknown: (p) => (!p.integration_id ? null : 'The app didn’t answer when asked about its sign-in. Run diagnostics again; if it keeps happening, open the app itself to see what it says.'),
    limited: () => 'Automatic sends work to your other AIs until this resets.',
    offline: () => 'RunFex tries again at the next sync. Check your internet connection if others fail too.',
    key: () => 'Replace the key on its page.',
    account: () => 'Sign in there with another account, or use one of the other AIs.',
  };

  function row(p) {
    const facts = [
      ['Installed', p.installed == null ? null : p.installed ? `Yes${p.path ? `, at ${p.path}` : ''}` : 'No'],
      ['Version', p.version],
      ['Signed in', p.kind !== 'local' ? null : p.signed_in == null ? 'Not known' : p.signed_in ? `Yes. ${p.signed_in_basis ?? ''}` : 'No'],
      ['Last check', ago(p.last_check_at)],
      ['Last check that worked', ago(p.last_ok_at)],
      ['Resets', p.resets_at ? h.when(p.resets_at) : null],
      ['Plan limit used', p.plan_used == null ? null : `${Math.round(p.plan_used)}%, as it last reported`],
      ['Runs here this week', p.runs ? `${p.runs.ok} worked, ${p.runs.failed} failed` : null],
      ['Last run that worked', p.runs?.last_ok_at ? ago(p.runs.last_ok_at) : null],
      ['Last failed run', p.runs?.last_fail_at ? `${ago(p.runs.last_fail_at)}${p.runs.last_error ? `: ${p.runs.last_error}` : ''}` : null],
      ['Model', p.model ?? null],
      ['Models this key can use', p.models?.length ? p.models.join(', ') : null],
    ].filter(([, v]) => v != null);
    const help = HELP[p.state]?.(p);
    return `<details class="dg-row" data-diag="${esc(p.key)}" ${opened.has(p.key) ? 'open' : ''}>
      <summary>${h.logo({ vendor: p.vendor, name: p.name, adapter: p.adapter }, 'sm')}
        <span class="min0"><b>${esc(p.name)}</b><span class="faint small block ellipsis">${esc(p.detail ?? (p.last_check_at ? `Checked ${ago(p.last_check_at)}` : ''))}</span></span>
        <span class="dg-state ${p.tone}">${busy.has(p.key) ? 'Checking…' : esc(p.label)}</span>${ICON.chevron}</summary>
      <div class="dg-body">
        ${p.detail ? `<p class="small">${esc(p.detail)}</p>` : ''}${help ? `<p class="muted small">${esc(help)}</p>` : ''}
        <dl class="dg-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
          ${p.abilities.length ? `<div><dt>What it can do here</dt><dd>${p.abilities.map((x) => `<span class="block">${esc(x)}</span>`).join('')}</dd></div>` : ''}</dl>
        <div class="form-actions">${steps(p)}</div></div></details>`;
  }

  const size = (n) => (n == null ? 'Not known' : `${(n / 1_048_576).toFixed(1)} MB`);
  const uptime = (s) => (s < 60 ? 'Under a minute' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`);
  function systemCard(s) {
    const r = s.runtimes;
    const facts = [
      ['RunFex', s.version ?? 'Not known'],
      ['Running for', uptime(s.uptime_s)],
      ['System', s.os],
      ['Runs on', [`Node ${r.node}`, r.electron && `Electron ${r.electron}`, r.chromium && `Chromium ${r.chromium}`, `SQLite ${r.sqlite}`].filter(Boolean).join(' · ')],
      ['Database', size(s.database_bytes)],
      ['Tasks', `${s.tasks.toLocaleString()} and ${h.plural(s.sessions, 'session')}`],
      ['Conversations', s.conversations.toLocaleString()],
      ['Automations', `${s.automations.on} on of ${s.automations.total}${s.automations.paused ? ' · all paused' : ''}`],
      ['Last working sync', ago(s.last_sync_at)],
      ['Cloud backup', !s.cloud_backup.on ? 'Off' : `${s.cloud_backup.last_at ? `Last ${ago(s.cloud_backup.last_at)}` : 'None yet'}${s.cloud_backup.failing ? ' · the last try failed' : s.cloud_backup.pending ? ' · changes waiting' : ''}`],
      ['Update', s.update.available ? `${s.update.available} is available` : s.update.checked_at ? `None found ${ago(s.update.checked_at)}` : 'Not looked for yet'],
    ];
    return `<section class="card"><div class="card-head"><h3>RunFex</h3></div>
      <dl class="dg-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${s.update.error ? `<p class="small warn-text">Looking for updates failed: ${esc(s.update.error)}</p>` : ''}</section>`;
  }

  function page() {
    const head = (buttons = '') => `<div class="page-head"><div><h2>Diagnostics</h2><p>What RunFex could check about each AI and about itself. Running it never asks an AI anything, so it costs nothing.</p></div>${buttons}</div>`;
    if (S.data?.demo) return `${head()}<div class="callout info">Demo data has nothing to check. Exit the demo to see your own connections.</div>`;
    if (!data) return `${head()}${error ? `<div class="callout err">${esc(error)} <button type="button" class="btn small" data-action="diag-reload">Try again</button></div>` : '<p class="faint"><span class="spin"></span> Reading…</p>'}`;
    const all = data.providers.filter((p) => p.can_run);
    return `${head(`<button type="button" class="btn primary" data-action="diag-all" ${busy.size ? 'disabled' : ''}>${ICON.pulse}${busy.size ? 'Checking…' : `Check all ${all.length}`}</button>`)}
      ${error ? `<div class="callout err">${esc(error)}</div>` : ''}
      <section class="card"><div class="card-head"><h3>AI connections</h3></div><div class="dg-list">${data.providers.map(row).join('')}</div></section>
      ${systemCard(data.system)}
      <section class="card"><div class="card-head"><h3>Report for support</h3></div>
        <p class="muted small">Has the versions, counts and states above. It leaves out your prompts, results, names of tasks and projects, accounts, keys and folders. Read it before you share it.</p>
        <details class="dg-report" ${opened.has('report') ? 'open' : ''} data-diag="report"><summary>See the report</summary><pre tabindex="0">${esc(data.report)}</pre></details>
        <div class="form-actions"><button type="button" class="btn" data-action="diag-copy">${ICON.copy}Copy diagnostics</button></div></section>`;
  }

  document.addEventListener('toggle', (e) => {
    const key = e.target.dataset?.diag;
    if (!key) return;
    if (e.target.open) opened.add(key);
    else opened.delete(key);
  }, true);

  const actions = {
    'diag-run': (el) => run(el.dataset.key),
    'diag-all': () => Promise.all(data.providers.filter((p) => p.can_run).map((p) => run(p.key))),
    'diag-reload': () => read({ force: true }),
    /** From a tool's page: opens its row and checks it. */
    'diag-open'(el) {
      const key = el.dataset.key;
      opened.add(key);
      location.hash = '#diagnostics';
      return run(key);
    },
    async 'diag-copy'() {
      try {
        await navigator.clipboard.writeText(data.report);
        h.toast('Copied. Read it through before you share it.');
      } catch {
        opened.add('report');
        redraw();
        h.toast('Couldn’t copy. Select the text of the report instead.', true);
      }
    },
  };
  return { page, read, actions };
}
