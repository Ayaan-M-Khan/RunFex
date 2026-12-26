/**
 * "Month by month" on Usage & Costs: the last 12 months as bars, and one month in detail (server/months.js).
 * It loads when the page opens and at most once a minute after that, not with the state poll. The month you picked is
 * kept here, so a refresh or a redraw doesn't lose it. app.js passes its helpers in, as it does for the map.
 */
import { billing } from './billing.js';

const FRESH_MS = 60_000;
const RETRY_MS = 30_000;
const MODEL_ROWS = 10;

export function createMonths({ S, api, esc, ICON, fmtUsd, fmtNum, fmtPct, shortDay, plural, tile, bar, barCls, logo, emptyBlock, focusSpot, saveFile, toast }) {
  const fresh = (demo) => ({ demo, list: null, at: 0, picked: null, details: new Map(), error: null, errorAt: 0, loading: false, said: '' });
  let M = fresh(S.demo);
  /** The demo and your own data never share anything loaded or picked. */
  const mine = () => (M.demo === S.demo ? M : (M = fresh(S.demo)));
  const root = () => (S.demo ? '/api/demo/usage/months' : '/api/usage/months');

  const date = (month) => new Date(`${month}-01T00:00:00Z`);
  const longName = (month) => date(month).toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const midName = (month) => date(month).toLocaleDateString([], { month: 'long', timeZone: 'UTC' });
  const shortName = (month) => date(month).toLocaleDateString([], { month: 'short', timeZone: 'UTC' });
  const count = (n) => (n == null ? null : n.toLocaleString());
  const cell = (v, na = '—') => `<td class="r ${v == null ? 'na' : ''}">${v == null ? `<span class="faint">${na}</span>` : esc(v)}</td>`;

  /** The month on show: the one you picked while it's still among the 12, else this month. */
  const shown = () => (M.list.months.some((m) => m.month === M.picked) ? M.picked : M.list.current);
  const covers = (m) => (m.month === M.list.current ? 'so far' : m.partial_from ? `from ${shortDay(m.partial_from)}` : null);

  function chart() {
    const { months, current } = M.list;
    const on = shown();
    const top = (k) => Math.max(0, ...months.map((m) => m[k] ?? 0));
    const max = { cost_usd: top('cost_usd'), tokens: top('tokens') };
    // No bar and no baseline where nothing was reported; a reported zero still gets a sliver on the baseline.
    const mark = (m, k) => `<span class="mo-plot ${k === 'tokens' ? 'mo-tokens' : 'mo-spend'} ${m[k] == null ? 'gap' : ''}">${m[k] == null ? '' : `<i class="${m.partial_from || m.month === current ? 'part' : ''}" style="height:${max[k] ? Math.max(2, (100 * m[k]) / max[k]) : 2}%"></i>`}</span>`;
    const cols = months.map((m) => {
      const said = m.cost_usd == null && m.tokens == null && m.requests == null ? 'nothing reported' : `${m.cost_usd == null ? 'spend not reported' : fmtUsd(m.cost_usd)}, ${m.tokens == null ? 'tokens not reported' : `${fmtNum(m.tokens)} tokens`}`;
      const label = `${longName(m.month)}${covers(m) ? ` (${covers(m)})` : ''}: ${said}`;
      return `<button type="button" class="mo-col" data-action="month-pick" data-value="${m.month}" aria-pressed="${m.month === on}" aria-label="${esc(label)}" title="${esc(label)}">${mark(m, 'cost_usd')}${mark(m, 'tokens')}<span class="mo-name">${esc(shortName(m.month))}</span></button>`;
    }).join('');
    const cap = (k, cls, name, fmt) => `<span class="mo-cap ${cls}"><i></i>${name}<span class="faint">${months.some((m) => m[k] != null) ? `highest ${esc(fmt(max[k]))}` : 'not reported'}</span></span>`;
    const start = months.find((m) => m.partial_from);
    return `<div class="mo-chart" role="group" aria-label="Reported spend and tokens by month. Choose a month to see it.">
        ${cap('cost_usd', 'mo-spend', 'Spend', fmtUsd)}${cap('tokens', 'mo-tokens', 'Tokens', fmtNum)}
        <div class="mo-cols">${cols}</div></div>
      <p class="fine">Striped bars cover part of a month: ${start && start.month !== current ? `${esc(midName(start.month))} from ${esc(shortDay(start.partial_from))}, and ` : ''}${esc(midName(current))} ${start?.month === current ? `from ${esc(shortDay(start.partial_from))} ` : ''}so far. A gap means nothing was reported, not zero.</p>`;
  }

  /** "Up 12% from $40.00": this figure next to the earlier one, with a percentage only where the server gives one. */
  function changeText(d, key, fmt) {
    const p = d.previous;
    const c = p.change[key];
    if (d.totals[key] == null) return 'No tool reported it';
    if (!c) return `Nothing to compare in ${midName(p.month)}`;
    const was = fmt(p.totals[key]);
    if (c.diff === 0) return `No change from ${was}`;
    const way = c.diff > 0 ? 'Up' : 'Down';
    if (c.pct == null) return `${way} from ${was}`;
    return Math.abs(c.pct) < 0.5 ? `About the same as ${was}` : `${way} ${Math.round(Math.abs(c.pct)).toLocaleString()}% from ${was}`;
  }

  function comparedWith(d) {
    const p = d.previous;
    const name = midName(p.month);
    if (Object.values(p.totals).every((v) => v == null)) return `Nothing was reported for ${d.current && !p.whole ? `the first ${plural(p.days, 'day')} of ${name}` : name}, so there’s no comparison.`;
    const range = d.current ? (p.whole ? `all ${plural(p.days, 'day')} of ${name}` : `the same ${plural(p.days, 'day')} of ${name}, up to ${shortDay(p.to)}`) : name;
    return `Compared with ${range}.${d.current ? ' Today isn’t over yet.' : ''}${p.partial_from ? ` ${name}’s data only starts ${shortDay(p.partial_from)}, so no percentages.` : ''}`;
  }

  function detail(d) {
    const name = longName(d.month);
    if (!d.days_with_data) return emptyBlock(`Nothing reported for ${name}`, 'No tool that’s on now has usage in that month. Your tools may not have been connected yet, or RunFex was closed for long.');
    const t = d.totals;
    const busy = d.busiest_day;
    const spanDays = d.partial_from ? `Data starts ${shortDay(d.partial_from)}, so this isn’t the whole month. ` : '';
    const tools = d.tools.map((x) => {
      const sub = [x.from ? `First data ${shortDay(x.from)}` : null,
        x.counted_elsewhere ? `${x.counted_elsewhere === 'part' ? 'Partly also' : 'Also'} in the Claude API’s figures; tokens and requests are counted once` : null].filter(Boolean).join(' · ');
      return `<tr><td><a class="cell-tool" href="#tool-${x.id}">${logo(x, 'xs')}<span><b>${esc(x.name)}</b>${sub ? `<span class="faint small block">${esc(sub)}</span>` : ''}</span></a></td>
        ${cell(fmtUsd(x.cost_usd), { plan: 'In plan', use: 'Per use' }[billing(S.data?.tools.find((a) => a.id === x.id) ?? x)] ?? '—')}${cell(fmtNum(x.tokens))}${cell(count(x.requests))}</tr>`;
    }).join('');
    const models = d.models.slice(0, MODEL_ROWS).map((m) => `<tr><td><code>${esc(m.model)}</code></td>${cell(fmtUsd(m.cost_usd))}${cell(fmtNum(m.tokens))}${cell(count(m.requests))}</tr>`).join('');
    const bare = [d.no_model.tokens ? `${fmtNum(d.no_model.tokens)} tokens` : null, d.no_model.cost_usd ? fmtUsd(d.no_model.cost_usd) : null].filter(Boolean).join(' and ');
    const more = d.models.length - MODEL_ROWS;
    const c = d.ceiling;
    const heads = '<th class="r">Spend</th><th class="r">Tokens</th><th class="r">Requests</th>';
    return `<p class="muted small mo-note">${esc(`${spanDays}Usage on ${d.days_with_data} of ${plural(d.current ? Math.max(new Date().getUTCDate(), d.days_with_data) : d.days_in_month, 'day')}${d.current ? ' so far' : ''}. ${comparedWith(d)}`)}</p>
      <div class="tiles tiles-4">
        ${tile('Spend reported', fmtUsd(t.cost_usd), changeText(d, 'cost_usd', fmtUsd), { na: 'No cost data' })}
        ${tile('Tokens', fmtNum(t.tokens), changeText(d, 'tokens', fmtNum))}
        ${tile('Requests', count(t.requests), changeText(d, 'requests', count))}
        ${tile('Busiest day', busy ? shortDay(busy.day) : null, busy ? (busy.by === 'tokens' ? `${fmtNum(busy.tokens)} tokens` : fmtUsd(busy.cost_usd)) : 'No tokens or spend', { na: 'None' })}
      </div>
      ${c ? `<div class="meter flat mo-ceiling"><div class="meter-top"><span>Against today’s ceiling</span><b>${c.pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtUsd(t.cost_usd))} of ${esc(fmtUsd(c.usd))} · ${esc(fmtPct(c.pct))}`}</b></div>
        ${c.pct == null ? '' : bar(c.pct, barCls(c.pct, S.data.settings.usage_warn_pct), true)}
        <div class="meter-sub">The monthly ceiling set now in Settings, which may not be the one you had ${d.current ? 'when the month began' : `in ${esc(midName(d.month))}`}.</div></div>` : ''}
      <div class="grid-2 mo-tables">
        <div class="min0"><div class="table-wrap" tabindex="0" role="region" aria-label="By tool, ${esc(name)}"><table><thead><tr><th>Tool</th>${heads}</tr></thead><tbody>${tools}</tbody></table></div></div>
        <div class="min0">${models ? `<div class="table-wrap" tabindex="0" role="region" aria-label="By model, ${esc(name)}"><table><thead><tr><th>Model</th>${heads}</tr></thead><tbody>${models}</tbody></table></div>` : emptyBlock('No model data', 'No tool said which model it used.')}
          ${models && bare ? `<p class="fine">${esc(bare)} came without a model name.</p>` : ''}${more > 0 ? `<p class="fine">${esc(plural(more, 'more model'))} in the CSV.</p>` : ''}</div>
      </div>`;
  }

  function body() {
    if (!M.list) return M.error ? `<div class="callout err">Couldn’t load your months: ${esc(M.error)} <button type="button" class="btn small ghost" data-action="months-retry">Try again</button></div>` : '<div class="empty">Loading…</div>';
    if (!M.list.history_from) return emptyBlock('No history yet', 'Months appear once your tools report usage.');
    const on = shown();
    const at = M.list.months.findIndex((m) => m.month === on);
    const d = M.details.get(on);
    // aria-disabled rather than disabled at either end, so the button you're pressing keeps the keyboard focus.
    const step = (by, label, cls) => {
      const to = M.list.months[at + by]?.month;
      return `<button type="button" class="btn icon-btn ghost ${cls}" data-action="month-step" data-value="${by}" ${to ? '' : 'aria-disabled="true"'} aria-label="${label}" title="${to ? esc(longName(to)) : 'No more months here'}">${ICON.chevron}</button>`;
    };
    return `${chart()}
      <div class="mo-head">${step(-1, 'Previous month', 'mo-back')}<h4>${esc(longName(on))}</h4>${step(1, 'Next month', '')}
        ${d?.days_with_data ? `<button type="button" class="btn small ghost mo-csv" data-action="month-csv" data-value="${on}" title="A row for each day, tool and model">${ICON.download}Month as CSV</button>` : ''}</div>
      <div class="mo-detail">${d ? detail(d) : M.error ? `<div class="callout err">Couldn’t load ${esc(longName(on))}: ${esc(M.error)} <button type="button" class="btn small ghost" data-action="months-retry">Try again</button></div>` : '<div class="empty">Loading…</div>'}</div>
      <p class="fine">Your history here starts ${esc(shortDay(M.list.history_from))}, ${M.list.history_from.slice(0, 4)}. RunFex keeps daily totals until you remove a tool or erase everything, whatever “Keep finished work for” says. It counts only tools that are on now. Each sync reads back to the start of the month, or 8 days if that’s earlier, so use from before you connected a tool, or from longer stretches with RunFex closed, can be missing.</p>`;
  }

  /** Redraws only this card, with keyboard focus and sideways scrolling back where they were. */
  function redraw() {
    const el = document.querySelector('#months-body');
    if (!el) return;
    const html = body();
    if (el.lastHtml === html) return;
    const spot = focusSpot(el);
    el.innerHTML = html;
    el.lastHtml = html;
    if (spot) (el.querySelectorAll(spot.sel)[spot.i] ?? el.querySelector(spot.sel))?.focus({ preventScroll: true });
  }

  async function load({ force = false } = {}) {
    const m = mine();
    if (m.loading) return;
    if (!force && (Date.now() - m.at < FRESH_MS || Date.now() - m.errorAt < RETRY_MS)) return;
    m.loading = true;
    try {
      m.list = await api(root());
      const on = m === M ? shown() : m.list.current;
      const d = await api(`${root()}/${on}`);
      // Other months are read again when you go to them, so a sync or an edit since then shows.
      const keep = m === M ? shown() : on; // you may have moved on while this loaded
      m.details = new Map([...[...m.details].filter(([k]) => k === keep), [on, d]]);
      Object.assign(m, { at: Date.now(), error: null, errorAt: 0 });
    } catch (err) {
      Object.assign(m, { error: err.message, errorAt: Date.now() });
    } finally {
      m.loading = false;
    }
    if (m === M) redraw();
  }

  /** Shows a month: at once if it's loaded, and from the server if not. */
  async function pick(month) {
    const m = mine();
    if (!m.list?.months.some((x) => x.month === month)) return;
    m.picked = month === m.list.current ? null : month; // null stays on "this month" when the next one begins
    m.error = null;
    redraw();
    if (!m.details.has(month)) {
      try {
        m.details.set(month, await api(`${root()}/${month}`));
      } catch (err) {
        if (m === M && shown() === month) m.error = err.message;
      }
      if (m !== M || shown() !== month) return; // you moved on while it loaded
      redraw();
    }
    const live = document.querySelector('#months-live');
    const d = m.details.get(month);
    if (live && d) live.textContent = `${longName(month)}: ${d.days_with_data ? `${fmtUsd(d.totals.cost_usd) ?? 'no'} spend reported, ${fmtNum(d.totals.tokens) ?? 'no'} tokens` : 'nothing reported'}`;
  }

  return {
    html: () => {
      mine();
      return `<section class="card months" aria-labelledby="months-title"><div class="card-head"><h3 id="months-title">Month by month</h3><span class="aside">Last 12 months, in UTC</span></div>
        <div id="months-body">${body()}</div><p class="sr-only" id="months-live" role="status"></p></section>`;
    },
    load,
    actions: {
      'month-pick': (el) => pick(el.dataset.value),
      'month-step'(el) {
        const { months } = mine().list;
        const to = months[months.findIndex((x) => x.month === shown()) + Number(el.dataset.value)];
        return to ? pick(to.month) : undefined;
      },
      async 'months-retry'() {
        const m = mine();
        if (m.list && m.picked) return pick(m.picked);
        return load({ force: true });
      },
      /** Downloads the month on show: a row per day, tool and model. */
      async 'month-csv'(el) {
        const month = el.dataset.value;
        const res = await fetch(`${root()}/${month}/csv`, { headers: { 'x-acc-request': '1' } });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Couldn’t make the file. Try again.');
        saveFile(/filename="([\w.-]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `RunFex-usage-${month}.csv`, await res.blob());
        toast(`Saved ${longName(month)} as a CSV file`);
      },
    },
  };
}
