/**
 * Where a request would go, shown as you type it (POST /api/route: no AI is asked, so it costs nothing).
 * app.js passes in its helpers.
 */

/**
 * Asks once you pause, and shows an answer only while it's still the one you're waiting for: typing again, clearing the
 * text or leaving the form makes any answer on its way too late to show.
 */
export function latestOnly({ wait = 280, ask, show }) {
  let turn = 0;
  let timer = 0;
  return {
    ask(...input) {
      const mine = ++turn;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const answer = await ask(...input).catch(() => null);
        if (mine === turn && answer) show(answer, ...input);
      }, wait);
    },
    cancel() {
      turn += 1;
      clearTimeout(timer);
    },
  };
}

/** `h`: app.js's helpers. The same preview serves the command bar (chat) and the New task form. */
export function createRoutePreview(h) {
  const { S, $, esc, api } = h;
  let open = false; // "Details" stays open while you type

  const files = (r) => (r.access === 'read' ? 'Can read the folder, and can’t change anything in it.'
    : r.access === 'edit' && r.isolation ? 'Works in a separate copy of the folder. You decide what goes into yours.'
    : r.access === 'edit' ? 'Can read, create and change files in the folder.'
    : r.access === 'git' ? 'Can read the folder and run everyday git commands there. It can’t change files itself.'
      : 'None. It can’t open or change your files.');
  const cost = (r) => (!r.engine ? null : r.paid ? `${r.engine.label} is billed per use, to your own account with the provider. RunFex asks before using it unless you’ve turned that off.`
    : `Runs with ${r.engine.via}, not your API key. RunFex can’t see whether your plan charges extra.`);
  const rules = (r) => (r.standing.general && r.standing.project ? `Your general ones and the ones for ${r.standing.project}`
    : r.standing.project ? `The ones for ${r.standing.project}` : r.standing.general ? 'Your general ones' : 'None');

  function other(o) {
    const note = o.can ? o.notes.join('; ') : o.reason;
    return `<li><span class="rp-ai">${h.engineById(o.id, o.label)}<span>${esc(o.label)}</span></span>${note ? `<span class="faint small rp-note">${esc(note)}</span>` : ''}
      ${o.can ? `<button type="button" class="btn small" data-action="route-use" data-engine="${esc(o.id)}" aria-label="Use ${esc(o.label)} for this request">Use this</button>` : '<span class="faint small">Unavailable</span>'}</li>`;
  }

  /** What the project's own settings decided, or why the AI it prefers was passed over. */
  const project = (r) => {
    const p = r.project;
    if (!p) return '';
    const set = [p.engine && 'the AI', p.model && `the model (${p.model})`, p.way && 'how files may change'].filter(Boolean);
    return [set.length ? `Its settings chose ${set.length > 1 ? `${set.slice(0, -1).join(', ')} and ${set.at(-1)}` : set[0]}.` : '', p.passed ? `Its preferred AI, ${p.passed.label}, was passed over: ${p.passed.reason}` : ''].filter(Boolean).join(' ');
  };

  function html(r) {
    const why = String(r.why ?? '').replace(/^[^:]+:\s*/, '');
    const head = r.engine
      ? `<span class="rp-ai">${h.engineById(r.engine.id, r.engine.label)}<b>${esc(r.engine.label)}</b></span><span class="${r.problem ? 'warn-text' : 'route-why'}">${esc(r.problem ? `It can’t take this: ${r.problem}` : why)}</span>`
      : `<span class="warn-text">${esc(r.problem)}</span>`;
    return `<div class="rp"><div class="rp-head"><span class="route-kind">${esc(r.label)}</span>${head}
        ${r.mode === 'picked' ? '<button type="button" class="btn small" data-action="route-use" data-engine="">Back to your usual choice</button>' : ''}</div>
      <details class="rp-more" ${open ? 'open' : ''}><summary>Details and other AIs</summary>
        <dl class="rp-facts">${r.problem ? '' : `<div><dt>Files</dt><dd>${esc(files(r))}</dd></div>`}${!r.problem && cost(r) ? `<div><dt>Cost</dt><dd>${esc(cost(r))}</dd></div>` : ''}<div><dt>Standing instructions</dt><dd>${esc(rules(r))}</dd></div>
          ${project(r) ? `<div><dt>This project</dt><dd>${esc(project(r))}</dd></div>` : ''}
          ${r.recommended ? `<div><dt>Automatic would use</dt><dd>${esc(r.recommended.label)}</dd></div>` : ''}</dl>
        ${r.others.length ? `<ul class="rp-others" aria-label="Other AIs">${r.others.map(other).join('')}</ul>` : ''}</details></div>`;
  }
  document.addEventListener('toggle', (e) => {
    if (e.target.matches?.('.rp-more')) open = e.target.open;
  }, true);

  // ── The command bar ──
  const bar = latestOnly({
    ask: (text, mode) => api('/api/route', { method: 'POST', body: { text, mode, ...(mode === 'ask' && S.routePick ? { engine: S.routePick } : {}) } }),
    show(r, text, mode, input) {
      const hint = $('#route-hint');
      if (!input.isConnected || !hint) return; // the form was switched or redrawn meanwhile
      if (mode === 'team') {
        if (r.lineup) $('#team-lineup').innerHTML = h.lineupStrip(r.lineup);
        hint.innerHTML = `<span class="route-kind">${esc(r.label)}</span><span class="faint">Roles picked for this kind of task</span>`;
        return;
      }
      hint.innerHTML = html(r);
      const logo = $('#route-logo');
      if (logo && r.engine) logo.innerHTML = h.engineLogo(r.engine, 'sm');
    },
  });
  /** As you type. No AI is asked, so it costs nothing. */
  function typed(input) {
    const hint = $('#route-hint');
    if (!hint) return;
    const text = input.value.trim();
    if (text.length < 4) {
      bar.cancel();
      S.routePick = null;
      hint.innerHTML = '';
      return;
    }
    bar.ask(text, input.dataset.route, input);
  }
  /** The AI picked for the request being sent, once. */
  function takePick() {
    const id = S.routePick ?? null;
    S.routePick = null;
    bar.cancel();
    return id;
  }

  // ── The New task form ──
  const form = latestOnly({
    ask: async (body) => {
      try {
        return await api('/api/route', { method: 'POST', body });
      } catch (err) {
        return { error: err.message }; // a folder that can't be used, say
      }
    },
    show(r) {
      const box = $('#ct-route');
      const usual = $('#ct-engine option[value=""]');
      if (usual) {
        usual.dataset.usual ??= usual.textContent;
        usual.textContent = r.mode === 'project' ? `${r.engine.label} (this project’s choice)` : usual.dataset.usual;
      }
      if (box) box.innerHTML = r.error ? `<p class="warn-text small">${esc(r.error)}</p>` : html(r);
    },
  });
  function taskChanged() {
    const box = $('#ct-route');
    if (!box) return;
    const text = `${$('#ct-name').value}\n${$('#ct-ins').value}`.trim();
    if (text.length < 4) {
      form.cancel();
      box.innerHTML = '';
      return;
    }
    form.ask({ text, folder: $('#ct-folder').value.trim() || null, engine: $('#ct-engine').value || null, isolation: $('#ct-way')?.dataset.picked ? $('#ct-way [name="isolation"]:checked')?.value ?? null : undefined });
  }
  /** Which AI does the task: your usual choice, or one picked for it alone. */
  function picker(d) {
    const usual = d.engine_choice === 'auto' ? 'Automatic: the best AI for it' : `${d.engine?.label ?? 'The one in Settings'} (your choice in Settings)`;
    return `<div class="field"><label for="ct-engine">AI</label><select class="input" id="ct-engine" name="engine" data-ct-route>
        <option value="">${esc(usual)}</option>${d.engine_choice === 'auto' ? '' : '<option value="auto">Automatic: the best AI for it</option>'}
        ${d.engines.map((e) => `<option value="${esc(e.id)}" ${e.ready ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ` · ${esc(e.reason)}`}</option>`).join('')}</select></div>
      <div id="ct-route" aria-live="polite"></div>`;
  }
  document.addEventListener('input', (e) => {
    if (['ct-name', 'ct-ins', 'ct-folder', 'ct-engine'].includes(e.target.id)) taskChanged();
  });

  const actions = {
    'route-use'(el) {
      const id = el.dataset.engine;
      const select = el.closest('#ct-route') && $('#ct-engine');
      if (select) {
        select.value = id;
        taskChanged();
        select.focus();
        return;
      }
      S.routePick = id || null;
      const input = $('.command-input[data-route="ask"]');
      if (!input) return;
      input.focus();
      typed(input);
    },
  };
  return { typed, takePick, taskChanged, picker, actions };
}
