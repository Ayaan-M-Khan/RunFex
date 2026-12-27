/**
 * Overview: its sections, how you arranged them (hidden, or in another order), and the ones that say what needs you,
 * what just finished and how your backups stand. What needs you is worked out by the server (server/attention.js).
 * app.js draws the other sections and passes in its helpers.
 */

/**
 * The sections in their usual order. `col`: the wider column, the narrower one, or across both. The server knows the
 * same ids (OVERVIEW_SECTIONS in server/settings-rules.js).
 */
export const SECTIONS = [
  { id: 'numbers', label: 'Today’s numbers', col: 'wide' },
  { id: 'attention', label: 'Needs you', col: 'main', note: 'Shown while something needs you' },
  { id: 'running', label: 'Running now', col: 'main' },
  { id: 'recent', label: 'Recently finished', col: 'main' },
  { id: 'tools', label: 'Your AI tools', col: 'main' },
  { id: 'summary', label: 'Daily summary', col: 'side' },
  { id: 'upcoming', label: 'Up next', col: 'side' },
  { id: 'backup', label: 'Backups', col: 'side' },
  { id: 'activity', label: 'Recent activity', col: 'side' },
  { id: 'limits', label: 'Budgets and limits', col: 'wide' },
];
const byId = new Map(SECTIONS.map((s) => [s.id, s]));
const COLS = { main: 'Left column', side: 'Right column', wide: 'Full width' };

/**
 * Every section in your order: [{ id, label, col, hidden }]. One you haven't placed, because a later version added it,
 * comes right after the section it usually follows. Ids this version doesn't know are passed over.
 */
export function arranged(saved) {
  const order = [...new Set(saved?.order ?? [])].filter((id) => byId.has(id));
  SECTIONS.forEach((s, i) => {
    if (order.includes(s.id)) return;
    const before = SECTIONS.slice(0, i).reverse().find((x) => order.includes(x.id));
    order.splice(before ? order.indexOf(before.id) + 1 : 0, 0, s.id);
  });
  const hidden = new Set(saved?.hidden ?? []);
  return order.map((id) => ({ ...byId.get(id), hidden: hidden.has(id) }));
}

/** Whether two sections can be seen to change places: in the same column, or one of them across both. */
const crosses = (a, b) => !b.hidden && (a.col === b.col || a.col === 'wide' || b.col === 'wide');

/** The list with a section moved one place up (-1) or down (1) as you see it, or null when it's already at that end. */
export function moved(list, id, by) {
  const from = list.findIndex((s) => s.id === id);
  if (from < 0) return null;
  let to = from + by;
  while (list[to] && !crosses(list[from], list[to])) to += by;
  if (!list[to]) return null;
  const out = [...list];
  const [s] = out.splice(from, 1);
  out.splice(to, 0, s);
  return out;
}

/** Sections across both columns stand alone; the others between them share two columns, each in your order. */
export function blocks(list) {
  const out = [];
  for (const s of list) {
    if (s.col === 'wide') out.push({ wide: s });
    else {
      if (!out.at(-1)?.main) out.push({ main: [], side: [] });
      out.at(-1)[s.col].push(s);
    }
  }
  return out;
}

export function createHome(h) {
  const { S, esc, ICON, rel, plural } = h;
  let saving = Promise.resolve();
  const list = () => arranged(S.data.settings?.overview);

  /** The page under the greeting. `html`: each section's id → what it shows, '' for one with nothing to say now. */
  function layout(html) {
    const shown = list().filter((s) => !s.hidden && html[s.id]);
    if (!shown.length) return `<section class="card a-empty">${h.emptyBlock('Every section is hidden', 'Choose which ones to show.', '<button class="btn small" data-action="home-arrange">Arrange Overview</button>')}</section>`;
    return blocks(shown).map((b) => {
      if (b.wide) return html[b.wide.id];
      const alone = !b.main.length || !b.side.length;
      return ['main', 'side'].filter((c) => b[c].length).map((c) => `<div class="dash-col a-${c}${alone ? ' a-alone' : ''}">${b[c].map((s) => html[s.id]).join('')}</div>`).join('');
    }).join('');
  }

  const arrangeButton = () => (S.data.demo ? '' : `<button class="btn icon-btn ghost home-arrange" data-action="home-arrange" aria-label="Arrange Overview" title="Arrange Overview">${ICON.sliders}</button>`);

  const LINE_ICON = { question: 'chat', review: 'file', failed: 'x', interrupted: 'warn', connection: 'warn', backup: 'warn', limit: 'chart', update: 'download' };
  function attention() {
    const l = S.data.attention ?? [];
    if (!l.length) return '';
    return `<section class="card a-attention" aria-labelledby="home-needs"><div class="card-head"><h3 id="home-needs">Needs you</h3><a class="aside" href="#notifications">Alerts ${ICON.chevron}</a></div>
      <div class="rows">${l.map((x) => `<button class="row" data-action="home-go" data-key="${esc(x.kind)}"><div class="status-ico s-${esc(x.severity)}">${ICON[LINE_ICON[x.kind]] ?? ICON.info}</div>
        <div class="row-main"><div class="row-title">${esc(x.title)}</div><div class="row-sub">${esc(x.text)}</div></div><span class="row-go">${ICON.chevron}</span></button>`).join('')}</div></section>`;
  }

  function recent() {
    const l = S.data.recent ?? [];
    return `<section class="card a-recent"><div class="card-head"><h3>Recently finished</h3><a class="aside" href="#tasks">All tasks ${ICON.chevron}</a></div>
      ${l.length ? `<div class="rows">${l.map((t) => h.taskRow(t, { compact: true })).join('')}</div>` : h.emptyBlock('Nothing has finished yet', 'Finished and failed tasks show up here.')}</section>`;
  }

  /** Whether your work is backed up, here and in the cloud. */
  function backup() {
    const b = S.data.backup;
    const cloud = h.syncStanding(S.data.cloud_sync);
    const EVERY = { day: 'every day', week: 'every week' };
    const here = b.last_error ? { tone: 'warn', text: `The last one didn’t work: ${b.last_error}` }
      : { tone: b.last_at ? 'ok' : 'off', text: [b.last_at ? `Last backup ${rel(b.last_at)}` : 'No backup yet', EVERY[b.every] ?? 'only when you make one'].join(', ') };
    const away = S.data.demo ? { tone: 'off', text: 'Off' } : !cloud ? { tone: 'off', text: 'Off' } : { tone: cloud.tone === 'warn' ? 'warn' : cloud.tone === 'ok' ? 'ok' : 'off', text: cloud.text };
    const row = (icon, name, s) => `<button class="row" data-action="jump-to" data-to="set-backup" data-key="${name}"><div class="status-ico s-${s.tone === 'off' ? 'queued' : s.tone}">${ICON[s.tone === 'warn' ? 'warn' : s.tone === 'ok' ? 'check' : icon]}</div>
      <div class="row-main"><div class="row-title">${name}</div><div class="row-sub">${esc(s.text)}</div></div></button>`;
    return `<section class="card a-backup"><div class="card-head"><h3>Backups</h3></div><div class="rows">${row('clock', 'On this computer', here)}${row('clock', 'Cloud sync', away)}</div></section>`;
  }

  // ── Arranging ──
  function panelBody() {
    const l = list();
    return `<p class="muted small">Choose what Overview shows and in which order. Sections keep to their column, and your choice is kept with your settings.</p>
      <ul class="arrange" aria-label="Sections">${l.map((s) => {
        const btn = (by, word) => `<button class="btn small ghost icon-btn ${by < 0 ? 'up' : 'down'}" type="button" data-action="home-move" data-id="${s.id}" data-by="${by}" aria-label="Move ${esc(s.label)} ${word}" title="Move ${word}" ${!s.hidden && moved(l, s.id, by) ? '' : 'disabled'}>${ICON.chevron}</button>`;
        return `<li><label class="check"><input type="checkbox" data-action-change="home-show" value="${s.id}" ${s.hidden ? '' : 'checked'}><span><span class="switch-label">${esc(s.label)}</span><span class="faint small">${esc(s.note ? `${COLS[s.col]}. ${s.note}` : COLS[s.col])}</span></span></label><span class="arrange-move">${btn(-1, 'up')}${btn(1, 'down')}</span></li>`;
      }).join('')}</ul>
      <p class="sr-only" role="status" id="arrange-said"></p>
      <div class="form-actions"><button class="btn ghost" type="button" data-action="home-reset" ${S.data.settings?.overview ? '' : 'disabled'}>Put everything back</button></div>`;
  }

  /** Draws the open panel again, with focus on the control used, or its neighbor when that one is now switched off. */
  function redraw(focus, said) {
    const body = document.querySelector('#modal-root .home-panel');
    if (!body) return;
    body.innerHTML = panelBody();
    const el = focus.map((sel) => body.querySelector(sel)).find((x) => x && !x.disabled);
    el?.focus();
    body.querySelector('#arrange-said').textContent = said;
  }

  /** Shows the change at once and saves it after the ones before it. One that can't be saved is taken back. */
  function save(l, focus, said) {
    const overview = l && { order: l.map((s) => s.id), hidden: l.filter((s) => s.hidden).map((s) => s.id) };
    S.data.settings.overview = overview;
    h.renderPage({ soft: true });
    redraw(focus, said);
    saving = saving.then(() => h.api('/api/settings', { method: 'PUT', body: { overview } })).catch(async (err) => {
      h.toast(`That couldn’t be saved. ${err.message}`, true);
      await h.load({ force: true });
      redraw(focus, '');
    });
    return saving;
  }

  const actions = {
    'home-arrange'() {
      h.openPanel('Arrange Overview', `<div class="home-panel">${panelBody()}</div>`);
    },
    'home-move'(el) {
      const { id, by } = el.dataset;
      const l = moved(list(), id, Number(by));
      if (!l) return null;
      const at = l.findIndex((s) => s.id === id);
      const next = l.slice(at + 1).find((s) => !s.hidden);
      return save(l, [`[data-id="${id}"][data-by="${by}"]`, `[data-id="${id}"][data-by="${-by}"]`], `${byId.get(id).label} is now ${next ? `above ${next.label}` : 'last'}`);
    },
    'home-reset': () => save(null, ['[data-action="home-reset"]', 'input'], 'Everything is back where it was'),
    'home-go'(el) {
      const x = S.data.attention?.find((a) => a.kind === el.dataset.key);
      return x && h.go(x.link);
    },
  };

  /** A section switched on or off. false: not one of these boxes. */
  function change(el) {
    if (el.dataset.actionChange !== 'home-show') return false;
    save(list().map((s) => (s.id === el.value ? { ...s, hidden: !el.checked } : s)), [`input[value="${el.value}"]`], `${byId.get(el.value).label} ${el.checked ? 'shown' : 'hidden'}`);
    return true;
  }

  return { change, layout, arrangeButton, attention, recent, backup, actions, waitingNote: (s) => (s.queued ? `<button class="aside link" data-action="home-waiting">${plural(s.queued, 'task')} waiting</button>` : '') };
}
