/** The AI Tools page, each tool’s own page, and connecting a tool or an AI app on this computer. */
import { $, sleep, toast } from '../core/dom.js';
import { esc, fmtNum, fmtPct, fmtUsd, numOrNull, or, plural, rel, shortDay, utcToday, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { logo } from '../core/logos.js';
import { billing } from './billing.js';
import { chartBase, palette } from './charts.js';
import {
  accountWho, bar, barCls, CAP_LONG, CAP_NAME, CAP_SHORT, capShort, emptyBlock, KIND_LABEL, limitMeters, pill,
  syncRecordText, syncRecordTone, tile, toolStatus,
} from './parts.js';

function ingestHelp(t, token) {
  const url = `${location.origin}/api/ingest/${t.id}`;
  const example = `curl -X POST ${url} \\
  -H "Authorization: Bearer ${token ?? 'YOUR_INGEST_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -d '{"task": {"id": "run-42", "name": "Nightly report", "status": "running", "progress": 40}}'`;
  return `${token ? `<div class="field"><label>Ingest token (shown once)</label><div class="secret-box"><code id="ingest-token">${esc(token)}</code><button class="btn" data-action="copy" data-target="ingest-token">Copy</button></div><span class="help">Store it in your script’s environment. Creating a new token stops the old one working.</span></div>` : ''}
    <p class="muted small">Send task updates to <code>${esc(url)}</code>. Status is one of running, queued, scheduled, completed or failed. Send <code>progress</code> with running tasks so the app can estimate when they’ll finish. You can also send <code>usage</code> rows; each row sets that day’s totals.</p>
    <pre class="code" id="ingest-example">${esc(example)}</pre>`;
}

export function createToolsPage({
  S, api, load, renderPage, openPanel, closeModal, drawChart, flash, shell, taskRow, toolRatingsCard, useEngine,
}) {
  function manageSection(t) {
    const confirm = S.confirmRemove === t.id;
    return `<section class="card manage">
      <div class="card-head">${ICON.gear}<h3>Manage</h3></div>
      <div class="manage-grid">
        ${t.engine ? `<form class="form" data-form="engine-model" data-adapter="${esc(t.adapter)}">
          <div class="field"><label for="t-model">Model for runs from this app</label><input class="input" id="t-model" name="model" maxlength="80" autocomplete="off" value="${esc(t.engine.model ?? '')}" placeholder="${esc(t.adapter_name)}’s default">
            <span class="help">Used for the chat, background tasks, the AI team and the summary. For example: ${esc(t.engine.model_hint ?? 'a model name')}. A lighter model uses less of your plan.</span></div>
          <div class="form-actions"><button class="btn" type="submit">Save model</button></div><div class="error-text" data-error></div></form>` : ''}
        ${t.kind === 'builtin' ? '' : `<form class="form" data-form="budget" data-id="${t.id}">
          <div class="field"><label for="t-budget">Monthly budget ($)</label><input class="input" id="t-budget" name="budget_usd" type="number" min="0" step="0.01" value="${esc(t.budget_usd ?? '')}" placeholder="None"><span class="help">${t.kind === 'local' ? 'Plan usage has no per-token price, so a budget only applies if you log costs.' : 'Drives the limit bar and budget alerts.'}</span></div>
          <div class="form-actions"><button class="btn" type="submit">Save budget</button></div><div class="error-text" data-error></div></form>`}
        ${t.kind === 'api' ? `<form class="form" data-form="secret" data-id="${t.id}">
          <div class="field"><label for="t-secret">Replace key</label><input class="input" id="t-secret" name="secret" type="password" autocomplete="off" required><span class="help">It is tested before it replaces the saved key.</span></div>
          <div class="form-actions"><button class="btn" type="submit">Test and save</button></div><div class="error-text" data-error></div></form>` : ''}
        ${t.capabilities.usage === 'manual' ? `<form class="form" data-form="manual-usage" data-id="${t.id}">
          <div class="form-row"><div class="field"><label for="m-day">Day (UTC)</label><input class="input" id="m-day" name="day" type="date" value="${utcToday()}" required></div>
            <div class="field"><label for="m-cost">Cost ($)</label><input class="input" id="m-cost" name="cost_usd" type="number" min="0" step="0.01"></div></div>
          <div class="form-row"><div class="field"><label for="m-req">Requests</label><input class="input" id="m-req" name="requests" type="number" min="0"></div>
            <div class="field"><label for="m-in">Input tokens</label><input class="input" id="m-in" name="input_tokens" type="number" min="0"></div>
            <div class="field"><label for="m-out">Output tokens</label><input class="input" id="m-out" name="output_tokens" type="number" min="0"></div></div>
          <span class="help">Saving the same day again replaces that day’s figures. For a subscription, log the plan price on the day it renews.</span>
          <div class="form-actions"><button class="btn" type="submit">Save usage</button></div><div class="error-text" data-error></div></form>` : ''}
        ${t.kind === 'builtin' || t.kind === 'local' ? '' : `<div class="form" id="ingest-section" data-mount><label class="field-label">Report tasks from your scripts</label>${ingestHelp(t)}
          <div class="form-actions"><button class="btn" data-action="rotate-token" data-id="${t.id}">Create new ingest token</button></div></div>`}
      </div>
      <div class="form-actions manage-actions">
        <button class="btn" data-action="toggle-tool" data-id="${t.id}" data-enabled="${t.enabled ? 0 : 1}">${t.enabled ? 'Turn off' : 'Turn on'}</button>
        ${confirm ? `<span class="callout err inline">Remove ${esc(t.name)}? Its usage history${t.kind === 'local' ? ' and sessions' : ', tasks and ingest token'} are deleted here. ${t.kind === 'local' ? `${esc(t.adapter_name)} itself stays installed and signed in.` : 'This can’t be undone.'}</span>
          <button class="btn danger" data-action="confirm-remove" data-id="${t.id}">Remove</button><button class="btn ghost" data-action="cancel-remove">Cancel</button>`
          : `<button class="btn danger" data-action="remove-tool" data-id="${t.id}">Remove</button>`}
      </div>
    </section>`;
  }

  /** Finds Claude Code, Codex, Gemini CLI, GitHub Copilot CLI and the Cursor CLI on this computer. */
  function loadLocal({ fresh = false } = {}) {
    if (S.demo) return Promise.resolve(null);
    if (!S.localLoading || fresh) {
      S.localLoading = api(`/api/local${fresh ? '?fresh=1' : ''}`, { timeout: 120_000 })
        .then((r) => (S.local = r))
        .catch(() => (S.local = []))
        .finally(() => (S.localLoading = null));
    }
    return S.localLoading;
  }

  async function openAddTool() {
    if (S.data?.demo) return toast('Demo data is read-only. Exit demo to add a tool.', true);
    S.add = { step: 'pick' };
    renderAdd();
    try {
      S.catalog ??= await api('/api/catalog');
      if (S.add?.step === 'pick') renderAdd();
      await loadLocal({ fresh: true });
      if (S.add?.step === 'pick') renderAdd();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderAdd() {
    const a = S.add;
    if (!a) return;
    if (a.step === 'pick') {
      const caps = (c) => `<div class="caps">${Object.entries(c.capabilities).filter(([, v]) => v !== 'none').map(([k, v]) => `<span class="cap">${CAP_NAME[k]}: <b>${esc(capShort(k, v))}</b></span>`).join('')}</div>`;
      const item = (c) => `<button class="cat-item" data-action="pick-adapter" data-id="${esc(c.id)}">${logo({ ...c, adapter: c.id })}<div class="min0">
        <b>${esc(c.name)}</b> <span class="faint small">${esc(c.vendor)}</span><p>${esc(c.description)}</p>${caps(c)}</div></button>`;
      const localItem = (c) => {
        const l = S.local?.find((x) => x.id === c.id);
        const state = !l ? '<span class="faint small"><span class="spin"></span> Checking this computer…</span>'
          : l.connected_id ? '<span class="state ok">Already connected</span>'
            : !l.installed ? '<span class="faint small">Not installed yet</span>'
              : l.signed_in ? `<span class="state ok">Installed and signed in${l.account?.email ? ` as ${esc(l.account.email)}` : ''}</span>` : l.signed_in == null ? '<span class="faint small">Installed, sign-in couldn’t be checked</span>' : '<span class="faint small">Installed, not signed in yet</span>';
        const action = l?.connected_id ? `<a class="btn small" href="#tool-${l.connected_id}" data-action="close">Open</a>` : `<button class="btn small ${l?.installed ? 'primary' : ''}" data-action="connect-local" data-id="${esc(c.id)}" ${l ? '' : 'disabled'}>Connect</button>`;
        return `<div class="cat-item local">${logo({ ...c, adapter: c.id })}<div class="min0"><div class="cat-top"><b>${esc(c.name)}</b> <span class="faint small">${esc(c.account)}</span>${state}</div><p>${esc(c.description.replace(' No API key.', ''))}</p></div>${action}</div>`;
      };
      openPanel('Connect a tool', `
        <div class="section"><h4>${ICON.signin} Use an AI app on this computer</h4><div class="catalog">${S.catalog ? S.catalog.filter((c) => c.kind === 'local').map(localItem).join('') : '<div class="faint small"><span class="spin"></span> Loading…</div>'}</div>
          <p class="fine">These use the app on this computer and the account it’s signed in with. If one isn’t installed or signed in yet, connect it anyway and its page walks you through it.</p></div>
        ${S.catalog ? `<div class="section"><h4>${ICON.key} Connect with an API key</h4><div class="catalog">${S.catalog.filter((c) => c.kind === 'api').map(item).join('')}</div></div>
        <div class="section"><h4>${ICON.pencil} Track without a connection</h4><div class="catalog">${S.catalog.filter((c) => c.kind === 'manual').map(item).join('')}</div></div>` : ''}`, { center: true, wide: true });
      return;
    }
    const c = a.adapter;
    if (a.step === 'form') {
      openPanel(`Add ${c.name}`, `
        <form class="form" data-form="add-tool">
          <div class="field"><label for="a-name">Name</label><input class="input" id="a-name" name="name" value="${esc(c.name)}" maxlength="80" required><span class="help">Use a different name if you connect more than one account.</span></div>
          ${c.credential ? `<div class="field"><label for="a-secret">${esc(c.credential.label)}</label><input class="input" id="a-secret" name="secret" type="password" autocomplete="off" placeholder="${esc(c.credential.placeholder)}" required><span class="help">${esc(c.credential.help)} It is stored encrypted and never shown again.</span></div>` : ''}
          <div class="field"><label for="a-budget">Monthly budget ($, optional)</label><input class="input" id="a-budget" name="budget_usd" type="number" min="0" step="0.01"></div>
          <div class="callout info"><ul class="notes">${c.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>
          <div class="form-actions"><button class="btn primary" type="submit">${c.credential ? 'Test and connect' : 'Add tool'}</button><button class="btn ghost" type="button" data-action="add-back">Back</button></div>
          <div class="error-text" data-error></div>
        </form>`, { center: true });
      $('#a-secret')?.focus();
      return;
    }
    openPanel(`${c.name} added`, `
      ${a.result.test?.detail ? `<div class="callout info">${esc(a.result.test.detail)}</div>` : ''}
      <p class="muted small">${esc(c.name)} is now in the sidebar.</p>
      ${a.result.ingest_token ? `<div class="form">${ingestHelp({ id: a.result.id }, a.result.ingest_token)}</div>` : ''}
      <div class="form-actions"><a class="btn primary" href="#tool-${a.result.id}" data-action="close">Open ${esc(c.name)}</a></div>`, { center: true });
  }

  /** After the app opens a sign-in or install window, checks back until it's done (or gives up quietly). */
  async function waitForLocal(adapterId, kind) {
    const done = (v) => (kind === 'install' ? v.installed : v.signed_in);
    S.waiting[adapterId] = kind;
    if (S.page === 'tool') renderPage();
    const end = Date.now() + (kind === 'install' ? 10 : 4) * 60_000;
    try {
      while (Date.now() < end && S.user && S.waiting[adapterId] === kind) {
        await sleep(kind === 'install' ? 8000 : 5000);
        const v = await api(`/api/local/${adapterId}/check`, { method: 'POST' }).catch(() => null);
        if (v && done(v)) {
          toast(kind === 'install' ? `${v.name} is installed. Next, sign in.` : `${v.name} is signed in and ready`);
          return v;
        }
      }
      return null;
    } finally {
      delete S.waiting[adapterId];
      await load({ force: true });
    }
  }

  const views = {
    tools() {
      const d = S.data;
      const warnAt = d.settings.usage_warn_pct;
      const card = (t) => {
        const st = toolStatus(t);
        // The pill has the status, so this line is only for what it can't say: the error itself, or the work under way.
        const activity = t.last_error
          ? `<span class="dotx err"></span><span class="err-text">${esc(t.last_error)}</span>`
          : t.current_activity ? `<span class="dotx on"></span><span>Running: ${esc(t.current_activity)}</span>` : '';
        const who = t.kind === 'local' ? `${t.vendor} · ${accountWho(t) ?? 'Your account'}` : t.status === 'tracked' ? t.vendor : `${KIND_LABEL[t.kind] ?? t.adapter_name} · ${t.vendor}`;
        const record = t.sync_record ? syncRecordText(t) : '';
        const last = t.last_activity_at ? `Active ${rel(t.last_activity_at)}` : t.last_usage_day ? `Last usage ${shortDay(t.last_usage_day)}` : 'No activity yet';
        return `<a class="card tool" href="#tool-${t.id}">
          <div class="tool-head">${logo(t)}
            <div class="min0" title="${esc(`${t.name} · ${KIND_LABEL[t.kind] ?? t.adapter_name} · ${t.vendor}${accountWho(t) ? ` · ${accountWho(t)}` : ''}`)}"><div class="tool-name">${esc(t.name)}</div><div class="tool-kind">${esc(who)}</div></div>
            ${pill(st.cls, st.label)}</div>
          <dl class="kv">
            <div><dt>Tokens this month</dt><dd class="${t.tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.tokens_mtd))}</dd></div>
            <div><dt>Spend this month</dt><dd class="${t.cost_mtd == null ? 'na' : ''}">${or(fmtUsd(t.cost_mtd), { plan: 'Included in plan', use: 'Billed per use' }[billing(t)] ?? 'Not available')}</dd></div>
          </dl>
          ${t.budget_usd ? `<div class="meter flat"><div class="meter-top"><span class="muted">Monthly budget</span><b>${t.budget_pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtPct(t.budget_pct))} of ${esc(fmtUsd(t.budget_usd))}`}</b></div>${bar(t.budget_pct ?? 0, barCls(t.budget_pct ?? 0, warnAt))}</div>` : ''}
          ${activity ? `<div class="tool-activity">${activity}</div>` : ''}
          <div class="tool-foot"><span class="tool-last"${record ? ` title="${esc(record)}"` : ''}>${esc(last)}${record ? ` · <span class="${syncRecordTone(t) ? 'warn-text' : ''}">${esc(record.split(' · ')[0])}</span>` : ''}</span><span class="go">${ICON.chevron}</span></div>
        </a>`;
      };
      return `<div class="page-head"><div><h2>AI Tools</h2><p>${plural(d.tools.length, 'tool')} · each card shows what that connection can actually see.</p></div>
        <div class="head-actions"><a class="btn" href="#diagnostics">${ICON.pulse}Diagnostics</a><button class="btn primary" data-action="add-tool" ${d.demo ? 'disabled title="Demo data is read-only"' : ''}>${ICON.plus}Connect a tool</button></div></div>
        ${d.tools.length ? `<div class="tools-grid">${d.tools.map(card).join('')}</div>` : `<div class="card">${emptyBlock('No tools yet', 'Connect one to start tracking it.', '<button class="btn primary" data-action="add-tool">Connect a tool</button>')}</div>`}
        <details class="tools-key"><summary>${ICON.chevron}What the labels mean</summary>
          <dl class="detail-grid">${Object.entries(CAP_SHORT).map(([k, v]) => `<dt>${esc(v)}</dt><dd>${esc(CAP_LONG[k])}</dd>`).join('')}<dt>Your budget</dt><dd>A monthly dollar budget you set. Provider plan limits are not read.</dd></dl>
        </details>`;
    },

    tool() {
      const d = S.data;
      const t = d.tools.find((x) => x.id === S.toolId);
      if (!t) return `<div class="card">${emptyBlock('This tool isn’t connected', 'It may have been removed.', '<a class="btn" href="#tools">See all tools</a>')}</div>`;
      const st = toolStatus(t);
      const demo = d.demo;
      const warnAt = d.settings.usage_warn_pct;
      const engine = d.engines.find((e) => e.integration_id === t.id);
      const waiting = t.cli ? S.waiting[t.adapter] : null;
      const tasks = d.tasks.filter((x) => x.integration_id === t.id);
      const series = d.usage.series.find((x) => x.id === t.id);
      const acct = accountWho(t);

      const actions = [];
      if (!demo && engine?.ready) actions.push(`<button class="btn primary" data-action="chat-with" data-engine="${engine.id}">${ICON.chat}Chat with ${esc(engine.label)}</button>`);
      if (!demo && t.kind === 'local' && t.status === 'signin') actions.push(`<button class="btn primary" data-action="local-login" data-id="${esc(t.adapter)}">${ICON.signin}Open ${esc(t.adapter_name)}’s sign-in</button>`);
      if (!demo && t.kind === 'local' && t.status === 'missing') actions.push(`<button class="btn primary" data-action="local-install" data-id="${esc(t.adapter)}">${ICON.download}Install ${esc(t.adapter_name)}</button>`);
      if (!demo && t.kind === 'local') actions.push(`<button class="btn" data-action="local-check" data-id="${esc(t.adapter)}">${ICON.refresh}Check again</button>`);
      if (!demo && t.kind === 'api') actions.push(`<button class="btn" data-action="sync" data-id="${t.id}">${ICON.refresh}Sync now</button>`);
      if (!demo && t.can_sync) actions.push(`<button class="btn" data-action="diag-open" data-key="${esc(t.kind === 'local' ? t.adapter : `tool-${t.id}`)}">${ICON.pulse}Run diagnostics</button>`);

      const setup = t.kind === 'local' && t.status !== 'ok' && t.status !== 'disabled' ? `
        <section class="card setup">
          <div class="card-head"><h3>Finish setting up ${esc(t.adapter_name)}</h3></div>
          <ol class="steps">
            <li class="${t.status !== 'missing' ? 'done' : 'now'}"><b>Install ${esc(t.adapter_name)}</b>
              <span>${t.status !== 'missing' ? `Installed${t.version ? ` (version ${esc(t.version)})` : ''}.` : `Run <code>${esc(t.cli?.install)}</code>, or choose Install and the app opens a window that does it.`}</span></li>
            <li class="${t.status === 'signin' ? 'now' : t.status === 'missing' || t.status === 'error' ? '' : 'done'}"><b>Sign in to ${esc(t.adapter_name)}</b>
              <span>${esc(t.cli?.login_help ?? '')}</span></li>
            <li><b>Use it here</b><span>Its usage and sessions appear on this page, and the assistant can run through it.</span></li>
          </ol>
          ${waiting ? `<div class="callout info waiting"><span class="spin"></span>${waiting === 'install' ? 'Waiting for the install to finish. This page updates when it’s done.' : 'Waiting for you to finish signing in. This page updates when you’re signed in.'}</div>` : ''}
          ${t.last_error ? `<div class="callout err">${esc(t.last_error)}${shell.copyButton(t.last_error, 'Copy error')}</div>` : ''}
        </section>` : '';

      const capRows = Object.entries(t.capabilities).map(([k, v]) => `<tr><td><b>${CAP_NAME[k]}</b><div class="faint small">${esc(k === 'limits' && v === 'manual' ? 'The monthly budget you set below' : CAP_LONG[v])}</div></td><td>${pill(v === 'none' ? 's-queued' : v === 'api' || v === 'local' ? 's-ok' : 's-info', capShort(k, v))}</td></tr>`).join('');

      return `
        <section class="tool-hero">
          ${logo(t, 'xl')}
          <div class="tool-hero-main">
            <div class="eyebrow">${esc(KIND_LABEL[t.kind] ?? '')} · ${esc(t.vendor)}</div>
            <h2>${esc(t.name)}</h2>
            <div class="tool-hero-meta">${pill(st.cls, st.label)}${acct ? `<span>${esc(acct)}</span>` : ''}${t.version ? `<span class="faint">v${esc(t.version)}</span>` : ''}${t.secret_hint ? `<span class="faint">key ${esc(t.secret_hint)}</span>` : ''}</div>
          </div>
          <div class="tool-hero-actions">${actions.join('')}</div>
        </section>
        ${t.replaced_by && !demo ? (() => {
          const have = d.tools.find((x) => x.adapter === t.replaced_by.id);
          return `<div class="callout info upgrade">${ICON.signin}<span class="grow">${esc(t.notes[0] ?? '')} This entry is tracked by hand.</span>${have ? `<a class="btn small primary" href="#tool-${have.id}">Open ${esc(have.name)}</a>` : `<button class="btn small primary" data-action="connect-local" data-id="${esc(t.replaced_by.id)}">Connect ${esc(t.replaced_by.name)}</button>`}</div>`;
        })() : ''}
        ${t.last_error && !setup ? `<div class="callout err">${esc(t.last_error)}${shell.copyButton(t.last_error, 'Copy error')}</div>` : ''}
        ${t.status === 'pending' ? '<div class="callout info">The first check hasn’t finished yet.</div>' : ''}
        ${setup}

        <div class="tiles tiles-5">
          ${tile('Tokens this month', fmtNum(t.tokens_mtd), t.input_tokens_mtd != null ? `${fmtNum(t.input_tokens_mtd)} in · ${fmtNum(t.output_tokens_mtd)} out, plus cache` : 'Input, output and cache', { icon: 'bolt' })}
          ${tile('Tokens today', fmtNum(t.tokens_today), 'UTC day', { trend: series?.tokens.slice(-14) })}
          ${tile('Requests this month', t.requests_mtd?.toLocaleString() ?? null, t.kind === 'local' ? 'Model responses in its logs' : 'Where the tool reports them')}
          ${tile('Spend this month', fmtUsd(t.cost_mtd), t.budget_usd ? `Budget ${fmtUsd(t.budget_usd)}${t.budget_pct != null ? ` · ${fmtPct(t.budget_pct)} used` : ''}` : { plan: 'Plan usage isn’t priced per token', use: 'Billed to your API key or cloud account' }[billing(t)] ?? 'No budget set', { na: { plan: 'Included in plan', use: 'Billed per use' }[billing(t)] ?? 'Not reported', cls: t.budget_pct == null ? '' : barCls(t.budget_pct, warnAt) })}
          ${tile(t.kind === 'local' ? 'Live sessions' : 'Running tasks', t.kind === 'local' ? t.sessions_running : tasks.filter((x) => x.status === 'running').length, t.last_activity_at ? `Last active ${rel(t.last_activity_at)}` : 'No activity yet', { icon: 'play' })}
        </div>

        <div class="${(engine?.ready && !demo) || t.limits ? 'grid-2' : t.can_sync ? 'tool-split' : 'tool-solo'}">
          <section class="card">
            <div class="card-head"><h3>Daily tokens</h3><span class="aside">Last 30 days</span></div>
            ${series ? '<div class="chart"><canvas id="ch-tool" aria-label="Daily tokens"></canvas></div>' : emptyBlock('No usage yet', t.kind === 'local' ? `Usage appears after ${t.adapter_name} has been used on this computer.` : 'Charts fill in once usage is reported.')}
          </section>
          ${engine?.ready && !demo ? `<section class="card ask-tool">
            <div class="card-head">${ICON.chat}<h3>Ask ${esc(engine.label)}</h3></div>
            <p class="muted small">Ask about your tools and tasks, or hand it work. It runs with ${esc(engine.via)} and can use this app’s functions.</p>
            <form class="command compact" data-form="ask-tool" data-engine="${engine.id}"><input class="command-input" name="text" placeholder="e.g. Draft a summary of this week’s usage" autocomplete="off" maxlength="8000" aria-label="Ask ${esc(engine.label)}"><button class="btn primary" type="submit">${ICON.send}</button></form>
            <div class="chips">${['What did I use this for today?', 'Am I close to any limits?', 'Start a task: write a weekly usage report'].map((p) => `<button class="chip" data-action="ask-tool" data-engine="${engine.id}" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
          </section>` : t.limits ? `<section class="card"><div class="card-head"><h3>Plan limits</h3></div>${limitMeters(t)}</section>` : t.can_sync ? `<section class="card"><div class="card-head"><h3>Connection</h3></div><dl class="fact-rows">
            <div><dt>Last ${t.kind === 'local' ? 'check' : 'sync'}</dt><dd>${or(t.last_sync_at && when(t.last_sync_at), 'Not yet')}</dd></div>
            ${t.sync_record ? syncRecordText(t).split(' · ').map((x, i) => `<div><dt>${i === 0 ? 'Record' : x.startsWith('usually') ? 'Usual time' : 'Last failed'}</dt><dd class="${!i && syncRecordTone(t) ? 'warn-text' : ''}">${esc(i ? x.replace(/^(usually|last failed) /, '') : x)}</dd></div>`).join('') : ''}
            ${t.data_refreshed_at && t.kind === 'api' ? `<div><dt>Data complete to</dt><dd>${esc(when(t.data_refreshed_at))}</dd></div>` : ''}
            <div><dt>Budget</dt><dd>${t.budget_usd ? `${esc(fmtUsd(t.budget_usd))}${t.budget_pct != null ? ` · ${esc(fmtPct(t.budget_pct))} used` : ''}` : '<span class="faint">Not set</span>'}</dd></div>
          </dl></section>` : ''}
        </div>
        ${engine?.ready && t.limits && !demo ? `<section class="card"><div class="card-head"><h3>Plan limits</h3></div>${limitMeters(t)}</section>` : ''}
        ${toolRatingsCard(engine)}

        <section class="card">
          <div class="card-head"><h3>${t.kind === 'local' ? 'Sessions' : 'Tasks'}</h3><span class="aside">${plural(tasks.length, t.kind === 'local' ? 'session' : 'task')}</span></div>
          ${tasks.length ? `<div class="rows">${tasks.slice(0, 12).map((x) => taskRow(x)).join('')}</div>` : emptyBlock(t.kind === 'local' ? 'No sessions in the last 30 days' : 'No tasks reported yet', t.kind === 'local' ? `Sessions appear here when you use ${t.adapter_name} on this computer.` : t.kind === 'builtin' ? 'Background tasks the assistant runs are listed here.' : 'Your scripts can report tasks with the ingest token below.')}
        </section>

        <div class="grid-2">
          <section class="card"><div class="card-head"><h3>What this connection can see</h3></div><table class="cap-table"><tbody>${capRows}</tbody></table></section>
          <section class="card"><div class="card-head"><h3>Good to know</h3></div><ul class="notes">${t.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></section>
        </div>

        ${demo ? '<div class="callout warn">Demo data is read-only.</div>' : manageSection(t)}`;
    },
  };

  const after = {
    tool() {
      const engine = S.data.engines.find((e) => e.integration_id === S.toolId);
      const tr = S.toolRatings;
      if (engine && !S.data.demo && !S.toolRatingsLoading && (tr?.engine !== engine.id || Date.now() - tr.at > 30_000)) {
        S.toolRatingsLoading = true;
        api(`/api/ratings?engine=${encodeURIComponent(engine.id)}&limit=5`)
          .then((data) => {
            S.toolRatings = { engine: engine.id, at: Date.now(), data };
            if (S.page === 'tool' && S.toolId === engine.integration_id) renderPage({ soft: true });
          })
          .catch((err) => toast(err.message, true))
          .finally(() => (S.toolRatingsLoading = false));
      }
      const series = S.data.usage.series.find((x) => x.id === S.toolId);
      if (!window.Chart || !series || !$('#ch-tool')) return;
      const { series: colors, text, grid } = palette();
      const base = chartBase(text, grid);
      drawChart('#ch-tool', {
        type: 'bar',
        data: { labels: S.data.usage.days.map(shortDay), datasets: [{ label: 'Tokens', data: series.tokens, backgroundColor: colors[0], borderRadius: 3, maxBarThickness: 16 }] },
        options: { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => `Tokens: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
          scales: { ...base.scales, y: { ...base.scales.y, ticks: { color: text, callback: (v) => fmtNum(v) } } } },
      });
    },
  };

  const forms = {
    async budget(fd, form) {
      await api(`/api/integrations/${form.dataset.id}`, { method: 'PATCH', body: { budget_usd: numOrNull(fd.budget_usd) } });
      toast('Budget saved');
      await load({ force: true });
    },
    async secret(fd, form) {
      await api(`/api/integrations/${form.dataset.id}`, { method: 'PATCH', body: { secret: fd.secret } });
      toast('Key replaced');
      await load({ force: true });
    },
    async 'manual-usage'(fd, form) {
      const body = { day: fd.day };
      for (const k of ['cost_usd', 'requests', 'input_tokens', 'output_tokens']) body[k] = numOrNull(fd[k]);
      await api(`/api/integrations/${form.dataset.id}/manual-usage`, { method: 'POST', body });
      toast('Usage saved');
      await load({ force: true });
    },
    async 'engine-model'(fd, form) {
      await api('/api/settings', { method: 'PUT', body: { engine_models: { [form.dataset.adapter]: fd.model ?? '' } } });
      toast(fd.model?.trim() ? `Runs from this app now use ${fd.model.trim()}` : 'Runs from this app use the default model');
      await load({ force: true });
    },

    async 'add-tool'(fd) {
      const result = await api('/api/integrations', { method: 'POST', body: { adapter: S.add.adapter.id, ...fd, budget_usd: numOrNull(fd.budget_usd) } });
      S.add = { ...S.add, step: 'done', result };
      flash(result.id);
      renderAdd();
      load({ force: true });
    },
  };

  const actions = {
    'add-tool': openAddTool,
    'pick-adapter': (el) => {
      S.add = { step: 'form', adapter: S.catalog.find((c) => c.id === el.dataset.id) };
      renderAdd();
    },
    'add-back': () => {
      S.add = { step: 'pick' };
      renderAdd();
    },
    async 'connect-local'(el) {
      if (S.demo) return toast('Demo data is read-only. Exit demo to connect a tool.', true);
      el.disabled = true;
      const label = el.innerHTML;
      el.textContent = 'Connecting…';
      try {
        const r = await api('/api/integrations', { method: 'POST', body: { adapter: el.dataset.id } });
        closeModal();
        S.local = null;
        flash(r.id);
        await load({ force: true });
        location.hash = `#tool-${r.id}`;
        const t = S.data.tools.find((x) => x.id === r.id);
        toast(r.status === 'ok' ? `${t?.name ?? 'It'} is connected and ready` : `${t?.name ?? 'It'} is in the sidebar. Finish setting it up there.`);
      } finally {
        if (el.isConnected) {
          el.disabled = false;
          el.innerHTML = label;
        }
      }
    },
    async 'local-login'(el) {
      el.disabled = true;
      const r = await api(`/api/local/${el.dataset.id}/login`, { method: 'POST' });
      if (r.opened) {
        toast('A sign-in window opened. Follow it to sign in with your account.');
        waitForLocal(el.dataset.id, 'signin');
      } else {
        el.disabled = false;
        openPanel('Sign in', `<p class="muted">Run this in a terminal, then come back and choose Check again:</p><div class="secret-box"><code id="cmd-login">${esc(r.command)}</code><button class="btn" data-action="copy" data-target="cmd-login">Copy</button></div><p class="faint small">${esc(r.help ?? '')}</p>`, { center: true });
      }
    },
    async 'local-install'(el) {
      el.disabled = true;
      const r = await api(`/api/local/${el.dataset.id}/install`, { method: 'POST' });
      if (r.opened) {
        toast('An install window opened. It closes its work when done; you can then sign in.');
        waitForLocal(el.dataset.id, 'install');
      } else {
        el.disabled = false;
        openPanel('Install', `<p class="muted">Run this in a terminal, then come back and choose Check again:</p><div class="secret-box"><code id="cmd-install">${esc(r.command)}</code><button class="btn" data-action="copy" data-target="cmd-install">Copy</button></div>`, { center: true });
      }
    },
    async 'local-check'(el) {
      el.disabled = true;
      el.textContent = 'Checking…';
      const v = await api(`/api/local/${el.dataset.id}/check`, { method: 'POST' });
      await load({ force: true });
      toast(!v.installed ? `${v.name} isn’t installed yet` : v.signed_in ? `${v.name} is signed in` : v.signed_in == null ? `Couldn’t check whether ${v.name} is signed in` : `${v.name} isn’t signed in yet`, !v.signed_in);
    },
    async 'chat-with'(el) {
      await useEngine(el.dataset.engine);
      S.chat.thread = null;
      location.hash = '#assistant';
    },

    async sync(el) {
      el.disabled = true;
      el.textContent = 'Syncing…';
      const r = await api(`/api/integrations/${el.dataset.id}/sync`, { method: 'POST' });
      toast(r.ok ? 'Sync finished' : r.error, !r.ok);
      await load({ force: true });
    },
    async 'toggle-tool'(el) {
      await api(`/api/integrations/${el.dataset.id}`, { method: 'PATCH', body: { enabled: el.dataset.enabled === '1' } });
      await load({ force: true });
    },
    'remove-tool'(el) {
      S.confirmRemove = Number(el.dataset.id);
      renderPage();
    },
    'cancel-remove'() {
      S.confirmRemove = null;
      renderPage();
    },
    async 'confirm-remove'(el) {
      await api(`/api/integrations/${el.dataset.id}`, { method: 'DELETE' });
      S.confirmRemove = null;
      S.local = null;
      toast('Tool removed');
      location.hash = '#tools';
      await load({ force: true });
    },
    async 'rotate-token'(el) {
      const { ingest_token } = await api(`/api/integrations/${el.dataset.id}/ingest-token`, { method: 'POST' });
      $('#ingest-section').innerHTML = `<label class="field-label">Report tasks from your scripts</label>${ingestHelp({ id: Number(el.dataset.id) }, ingest_token)}`;
      toast('New ingest token created. The old one no longer works.');
    },
  };

  return { loadLocal, openAddTool, views, after, forms, actions };
}
