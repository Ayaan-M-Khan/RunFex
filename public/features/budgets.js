/**
 * Limits on what your AIs use (server/budgets.js): the card in Settings, a project's own on Projects, the form, and the
 * question when a run would pass one. The server counts and holds back; this only shows it. app.js passes in its helpers.
 */
const QUALITY = { exact: 'Exact', partial: 'Partial', info: 'Informational' };
const QUALITY_HELP = {
  exact: 'Everything it covers is counted.',
  partial: 'Some of it isn’t reported, so the real figure can be higher.',
  info: 'Typed in by you or sent by your scripts. RunFex can’t check it.',
};
const SCOPES = [['overall', 'Everything'], ['tool', 'One tool'], ['project', 'One project'], ['automation', 'One automation'], ['team', 'Each AI team task']];
const ACTIONS = {
  tell: ['Only tell me', 'You get an alert. Nothing is held back.'],
  pause: ['Pause the scheduled automations it covers', 'They wait until the next day or month, and stay on. What you start yourself still runs.'],
  ask: ['Ask before another run that counts', 'You can say yes. Scheduled automations and runs an AI starts wait instead.'],
  stages: ['Don’t start further AI team steps', 'The step under way finishes and its work is kept. You can pick the task up later.'],
};

export function createBudgets(h) {
  const { S, esc, ICON } = h;
  const list = () => S.data?.budgets ?? [];
  let options = null;
  let form = null; // the limit being edited: { id, scope, folder, … }

  const when = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d ? d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;
  };
  const tag = (b) => (b.quality ? `<span class="tag" title="${esc(QUALITY_HELP[b.quality])}">${QUALITY[b.quality]}</span>` : '');

  function row(b, { name = true } = {}) {
    const warnAt = Math.min(...(S.data.settings?.budget_warn ?? []), 100);
    const now = b.scope === 'team' ? '' : b.used == null ? '<span class="faint">Not available</span>' : `${esc(b.used_text)} so far`;
    return `<li class="limit-row"><div class="meter flat">
        <div class="meter-top"><span>${name ? `<b>${esc(b.covers)}</b> · ` : ''}${esc(b.limit_text)} ${tag(b)}</span><span class="num">${now}</span></div>
        ${b.pct == null ? '' : h.bar(b.pct, h.barCls(b.pct, warnAt), true)}
        <div class="meter-sub">${esc(ACTIONS[b.action][0])}${b.resets_at ? ` · starts again ${esc(when(b.resets_at))}` : ''}${b.why ? `<br>${esc(b.why)}` : ''}</div></div>
      ${S.data.demo ? '' : `<button class="btn small" type="button" data-action="limit-edit" data-id="${b.id}" aria-label="Change the limit on ${esc(b.covers)}, ${esc(b.limit_text)}">Change</button>`}</li>`;
  }

  /** The card in Settings. */
  function settingsCard(dis) {
    const warn = S.data.settings?.budget_warn ?? [];
    return `<section class="card" id="set-limits" tabindex="-1"><div class="card-head">${ICON.chart}<h3>Limits</h3></div>
      <p class="muted small">Optional limits for everything, a tool, a project, an automation or each AI team task. RunFex counts only what is really reported and says how complete that is. It never interrupts an AI that’s working. The monthly dollar budgets are under Budgets and syncing, and on each tool’s page.</p>
      ${list().length ? `<ul class="limit-list">${list().map((b) => row(b)).join('')}</ul>` : '<p class="faint small">No limits set.</p>'}
      <fieldset class="limit-warn" ${dis}><legend>Warn me before a limit is reached, at</legend>${[50, 75, 90].map((n) => `<label class="check"><input type="checkbox" data-action-change="limit-warn" value="${n}" ${warn.includes(n) ? 'checked' : ''}> ${n}%</label>`).join('')}<span class="faint small">Reaching 100% is always said.</span></fieldset>
      <div class="form-actions"><button class="btn" type="button" data-action="limit-new" ${dis}>${ICON.plus}Add a limit</button></div></section>`;
  }

  const ofProject = (p) => list().filter((b) => b.scope === 'project' && p.folder && b.folder.replace(/\\/g, '/').toLowerCase() === p.folder.replace(/\\/g, '/').toLowerCase());
  /** A project's own limits, on its open card. */
  function projectNote(p) {
    const mine = ofProject(p);
    return mine.length ? `<div class="stand-note"><div class="faint small">Limits</div><ul class="limit-list">${mine.map((b) => row(b, { name: false })).join('')}</ul></div>` : '';
  }
  const projectButtons = (p) => (S.data.demo || !p.folder || !p.can_work ? '' : `<button class="btn small" type="button" data-action="limit-new" data-folder="${esc(p.folder)}">${ICON.chart}Add a limit</button>`);

  // ── The form ──
  const opt = (v, text, cur, off = false) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''} ${off ? 'disabled' : ''}>${esc(text)}</option>`;
  const select = (name, label, html, help = '') => `<div class="field"><label for="lm-${name}">${label}</label><select class="input" id="lm-${name}" name="${name}">${html}</select>${help ? `<span class="help">${help}</span>` : ''}</div>`;

  /** Why each measure can't be counted for what's chosen, and what can happen at the limit. */
  function rules(f) {
    const tool = f.scope === 'tool' ? options.tools.find((t) => t.id === Number(f.integration_id)) ?? options.tools[0] : null;
    const no = tool ? { ...tool.no } : { usd: f.scope === 'overall' ? null : options.no_usd };
    if (!no.usd && f.period === 'month') no.usd = f.scope === 'overall' ? 'The monthly dollar ceiling is under Budgets and syncing.' : 'A tool’s monthly dollar budget is on its own page.';
    const measure = no[f.measure] ? ['runs', 'tokens', 'usd'].find((m) => !no[m]) : f.measure;
    const can = f.scope === 'team' ? ['tell', 'stages'] : tool?.no.runs ? ['tell'] : ['tell', ...(f.scope === 'tool' ? [] : ['pause']), 'ask', ...(measure === 'runs' ? [] : ['stages'])];
    return { no, measure, can, action: can.includes(f.action) ? f.action : 'tell' };
  }

  function draw() {
    const f = form;
    const r = rules(f);
    Object.assign(f, { measure: r.measure, action: r.action });
    const why = [...new Set(Object.values(r.no).filter(Boolean))];
    const measures = [['runs', f.scope === 'team' ? 'AI steps' : 'Runs'], ['tokens', 'Tokens'], ['usd', 'Dollars']];
    const counted = {
      runs: f.scope === 'team' ? 'Each time an AI does a step of the task.' : 'Tasks RunFex starts. Chats, and work you do in the AI apps yourself, aren’t counted.',
      tokens: ['project', 'automation', 'team'].includes(f.scope) ? 'What the AIs say they used at the end of each run. Claude Code, Codex, Antigravity and the Claude API do; the others don’t, and their runs show as missing.' : 'What your tools report, updated when they sync. Days and months are in UTC.',
      usd: 'What the provider reports, updated when it syncs. Days are in UTC.',
    }[f.measure];
    const target = f.scope === 'project' ? `<div class="field"><label for="lm-folder">Project folder</label><input class="input mono" id="lm-folder" name="folder" value="${esc(f.folder ?? '')}" list="lm-folders" autocomplete="off" spellcheck="false" ${f.id ? 'disabled' : ''}><datalist id="lm-folders">${(S.data.recent_folders ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>`
      : f.scope === 'automation' ? (options.automations.length ? select('automation_id', 'Automation', options.automations.map((a) => opt(a.id, a.name, f.automation_id)).join('')) : '<p class="muted small">You have no automations yet.</p>')
        : f.scope === 'tool' ? (options.tools.length ? select('integration_id', 'Tool', options.tools.map((t) => opt(t.id, t.name, f.integration_id)).join('')) : '<p class="muted small">None of your tools reports anything to count.</p>') : '';
    return `<form class="form" data-form="limit" id="limit-form">
      ${f.id ? `<p class="muted small">For <b>${esc(f.covers)}</b></p>` : `${select('scope', 'What it covers', SCOPES.map(([k, t]) => opt(k, t, f.scope)).join(''))}${target}`}
      <div class="form-row">
        ${select('measure', 'Count', measures.map(([k, t]) => opt(k, r.no[k] ? `${t} · not available` : t, f.measure, Boolean(r.no[k]))).join(''))}
        <div class="field"><label for="lm-amount">${f.measure === 'usd' ? 'Limit ($)' : 'Limit'}</label><input class="input" id="lm-amount" name="amount" type="number" min="${f.measure === 'usd' ? '0.01' : '1'}" step="${f.measure === 'usd' ? '0.01' : '1'}" required value="${esc(f.amount ?? '')}"></div>
        ${f.scope === 'team' ? '' : select('period', 'For', [['day', 'Each day'], ['month', 'Each month']].map(([k, t]) => opt(k, t, f.period)).join(''))}
      </div>
      <p class="faint small">${counted}${why.map((w) => ` ${esc(w)}`).join('')}</p>
      <fieldset class="limit-actions"><legend>At the limit</legend>${r.can.map((k) => `<label class="limit-action"><input type="radio" name="action" value="${k}" ${r.action === k ? 'checked' : ''}><span><span>${ACTIONS[k][0]}</span><span class="faint small">${ACTIONS[k][1]}</span></span></label>`).join('')}</fieldset>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button>${f.id ? '<button class="btn danger" type="button" data-action="limit-delete">Remove this limit</button>' : ''}</div>
      <div class="error-text" data-error></div></form>`;
  }

  function wire() {
    document.getElementById('limit-form')?.addEventListener('change', (e) => {
      const { name, value } = e.target;
      if (!name) return;
      form[name] = value;
      if (!['scope', 'integration_id', 'measure', 'period'].includes(name)) return;
      const box = document.getElementById('limit-form');
      form.amount = box.querySelector('[name="amount"]').value;
      box.outerHTML = draw();
      wire();
      document.getElementById(`lm-${name}`)?.focus();
    });
  }

  async function open(start) {
    try {
      options = (await h.api('/api/budgets')).options;
    } catch (err) {
      return h.toast(err.message, true);
    }
    form = { scope: 'overall', period: 'month', measure: 'runs', action: 'tell', ...start };
    h.openPanel(form.id ? 'Change a limit' : 'Add a limit', draw(), { center: true, focus: false });
    wire();
    document.getElementById(form.id || form.folder ? 'lm-amount' : 'lm-scope')?.focus();
  }

  async function done(message) {
    h.closeModal();
    h.toast(message);
    await h.load({ force: true });
  }

  return {
    settingsCard, projectNote, projectButtons,
    /** A run would pass a limit: asks, and says whether to go on. */
    async confirm(limits) {
      const go = await h.ask('Start it anyway?', `${limits.map((l) => `<p><b>${esc(l.covers)}</b> has reached its limit of ${esc(l.limit)}: ${esc(l.used)} so far.${l.resets_at ? ` It starts again ${esc(when(l.resets_at))}.` : ''}</p>`).join('')}
        <p class="muted small">You asked to be told before another run that counts. You can change the limit in Settings.</p>`, [['', 'Don’t start it'], ['ok', 'Start it anyway', 'primary']]);
      return go === 'ok';
    },
    /** The warning levels. false: not one of these. */
    change(el) {
      if (el.dataset.actionChange !== 'limit-warn') return false;
      const levels = [...document.querySelectorAll('[data-action-change="limit-warn"]:checked')].map((x) => Number(x.value));
      h.api('/api/settings', { method: 'PUT', body: { budget_warn: levels } }).then(() => {
        S.data.settings.budget_warn = levels;
        h.toast('Saved');
      }).catch((err) => {
        el.checked = !el.checked;
        h.toast(err.message, true);
      });
      return true;
    },
    actions: {
      'limit-new': (el) => open(el.dataset.folder ? { scope: 'project', folder: el.dataset.folder } : {}),
      'limit-edit': (el) => {
        const b = list().find((x) => x.id === Number(el.dataset.id));
        if (b) return open({ ...b });
      },
      async 'limit-delete'() {
        await h.api(`/api/budgets/${form.id}`, { method: 'DELETE' });
        await done('Limit removed');
      },
    },
    forms: {
      async limit(fd) {
        const f = form;
        const body = { measure: fd.measure, amount: Number(fd.amount), action: fd.action, ...(f.scope === 'team' ? {} : { period: fd.period }) };
        if (f.id) await h.api(`/api/budgets/${f.id}`, { method: 'PATCH', body });
        else await h.api('/api/budgets', { method: 'POST', body: { ...body, scope: f.scope, folder: fd.folder, automation_id: Number(fd.automation_id) || undefined, integration_id: Number(fd.integration_id) || undefined } });
        await done('Limit saved');
      },
    },
  };
}
