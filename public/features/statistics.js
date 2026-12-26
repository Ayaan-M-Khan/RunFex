/**
 * "Over time" on Statistics (server/period.js): a period you choose next to the one before it, one chart (runs, tokens or
 * spend), and one table at a time (by AI, project, automation, AI team, routing choice, tool or month), each as CSV. It loads when the
 * page opens or you change what's shown, not with the state poll. app.js passes its helpers in, as for months.js.
 */
const FRESH_MS = 60_000;
const RETRY_MS = 30_000;
const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']];
const MEASURES = [['runs', 'Runs'], ['tokens', 'Tokens'], ['cost_usd', 'Spend']];
// Who counted a tool's usage (usage_daily.source).
const ORIGIN = { api: 'Reported by its provider', local: 'Read from the app’s logs on this computer', app: 'Counted by RunFex from each reply', webhook: 'Sent by your script', manual: 'Entered by you' };
const VIEWS = [['ais', 'AIs'], ['projects', 'Projects'], ['automations', 'Automations'], ['teams', 'AI teams'], ['routing', 'Routing'], ['tools', 'Tools'], ['months', 'Months']];

export function createStatistics({ S, api, esc, ICON, fmtUsd, fmtNum, shortDay, plural, dur, rel, emptyBlock, engineById, logo, focusSpot, saveFile, toast }) {
  const fresh = (demo) => ({ demo, days: 30, project: '', view: 'ais', measure: 'runs', data: new Map(), error: null, errorAt: 0, loading: null, busy: false });
  let P = fresh(S.demo);
  const mine = () => (P.demo === S.demo ? P : (P = fresh(S.demo)));
  const root = () => (S.demo ? '/api/demo/stats/period' : '/api/stats/period');
  const query = (p = P) => new URLSearchParams({ days: String(p.days), ...(p.project ? { project: p.project } : {}) }).toString();
  const shown = () => P.data.get(query())?.value ?? null;

  const pct = (n) => (n == null ? null : `${Math.round(n)}%`);
  const time = (ms) => (ms == null ? null : dur(ms));
  const longMonth = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const cell = (v, na = '—') => `<td class="r">${v == null ? `<span class="faint">${na}</span>` : esc(v)}</td>`;
  const num = (n) => (n == null ? null : n.toLocaleString());

  /** One figure, and what it was in the period before. */
  function figure(label, cur, prev, fmt, { sub = '', comparable }) {
    const change = !comparable || cur == null || prev == null ? '' : fmt(cur) === fmt(prev) ? 'same as before' : `${cur > prev ? 'up' : 'down'} from ${fmt(prev)}`;
    return `<div class="week-fig"><span class="faint small">${esc(label)}</span><b class="num">${cur == null ? '<span class="faint">No data</span>' : esc(fmt(cur))}</b>
      ${[change, sub].filter(Boolean).map((x) => `<span class="faint small">${esc(x)}</span>`).join('')}</div>`;
  }

  function figures(d) {
    const { totals: t, before: b, comparable } = d;
    const one = (label, k, fmt, sub) => figure(label, t[k], b[k], fmt, { sub, comparable });
    const times = t.mean_ms != null ? `average ${dur(t.mean_ms)}` : '';
    return `<div class="week-figs st-figs">
      ${one('Runs', 'runs', num, t.stopped ? `and ${t.stopped} you stopped` : '')}
      ${one('Succeeded', 'success_pct', pct, t.runs ? `${num(t.ok)} of ${num(t.runs)}` : '')}
      ${one('Failed', 'failed', num, t.runs ? `${pct(t.failed_pct)} of runs` : '')}
      ${one('Usually take', 'median_ms', time, times)}
      ${d.project ? '' : `${one('Tokens', 'tokens', fmtNum, '')}${one('Spend reported', 'cost_usd', fmtUsd, '')}`}</div>`;
  }

  const UNIT = { day: 'a day', week: 'a week', month: 'a month' };
  function trend(d) {
    const { unit, points } = d.trend;
    const items = MEASURES.filter(([k]) => (k === 'runs' ? d.totals.runs : points.some((p) => p[k] != null)));
    if (!items.length) return '';
    const on = items.some(([k]) => k === P.measure) ? P.measure : items[0][0];
    const runs = on === 'runs';
    const fmt = { tokens: fmtNum, cost_usd: fmtUsd }[on];
    const max = Math.max(...points.map((p) => (runs ? p.completed + p.failed : p[on] ?? 0)));
    const name = (p) => (p.from === p.to ? shortDay(p.from) : `${shortDay(p.from)} to ${shortDay(p.to)}`);
    const figure = (p) => (p[on] == null ? 'not reported' : `${fmt(p[on])}${on === 'tokens' ? ' tokens' : ''}`);
    const said = (p) => `${name(p)}: ${runs ? `${p.completed} finished${p.failed ? `, ${p.failed} failed` : ''}` : figure(p)}`;
    const every = Math.ceil(points.length / 7); // about seven labels fit
    const part = (n, cls = '') => (n ? `<i class="${cls}" style="height:${(100 * n) / max}%"></i>` : '');
    const bars = points.map((p, i) => `<div class="st-col" title="${esc(said(p))}"><div class="st-plot">${runs ? part(p.failed, 'failed') + part(p.completed) : part(p[on])}</div>
      <span class="st-tick">${i % every === 0 ? esc(unit === 'month' ? new Date(`${p.from}T00:00:00Z`).toLocaleDateString([], { month: 'short', timeZone: 'UTC' }) : shortDay(p.from)) : ''}</span></div>`).join('');
    const label = `${MEASURES.find(([k]) => k === on)[1]} ${UNIT[unit]}`;
    const gaps = !runs && points.some((p) => p[on] == null) ? '. No bar means nothing was reported' : '';
    return `<div class="st-trend"><div class="lineup-label st-legend">${items.length > 1 ? seg('Chart', 'st-measure', items, on) : ''}<span class="st-cap">${esc(`${label}, at most ${runs ? num(max) : fmt(max)}${gaps}`)}</span>
        ${runs ? `<span aria-hidden="true"><i></i>Finished</span>${points.some((p) => p.failed) ? '<span aria-hidden="true"><i class="failed"></i>Failed</span>' : ''}` : ''}</div>
      <div class="st-cols" aria-hidden="true">${bars}</div>
      <table class="sr-only"><caption>${esc(label)}</caption><thead><tr><th>When</th>${runs ? '<th>Finished</th><th>Failed</th>' : `<th>${esc(label)}</th>`}</tr></thead><tbody>${points.map((p) => `<tr><td>${esc(name(p))}</td>${runs ? `<td>${p.completed}</td><td>${p.failed}</td>` : `<td>${esc(figure(p))}</td>`}</tr>`).join('')}</tbody></table></div>`;
  }

  const WORK_HEADS = '<th class="r">Runs</th><th class="r">Succeeded</th><th class="r">Failed</th><th class="r" title="The middle run: half took longer">Typical time</th><th class="r">Average</th>';
  const workCells = (r) => `${cell(num(r.runs))}${cell(pct(r.success_pct))}${cell(r.runs ? `${num(r.failed)}${r.failed ? ` (${pct(r.failed_pct ?? 100 - r.success_pct)})` : ''}` : null)}${cell(time(r.median_ms))}${cell(time(r.mean_ms))}`;
  const rated = (r) => cell(r.rated_good || r.rated_poor ? `${r.rated_good} good, ${r.rated_poor} not` : null);
  const table = (label, heads, rows) => `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(label)}"><table class="table-compact"><thead><tr>${heads}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const nameCell = (name, sub, icon = '') => `<td><span class="cell-tool">${icon}<span class="min0"><b class="ellipsis block">${esc(name)}</b>${sub ? `<span class="faint small ellipsis block" title="${esc(sub)}">${esc(sub)}</span>` : ''}</span></span></td>`;

  const was = (d) => (d.comparable ? '<th class="r" title="The period before this one">Before</th>' : '');

  const TABLES = {
    ais: (d) => (d.ais.length
      ? table('By AI', `<th>AI</th>${WORK_HEADS}<th class="r">You rated</th>`, d.ais.map((a) => `<tr>${nameCell(a.name, a.vendor, engineById(a.id, a.name))}${workCells(a)}${rated(a)}</tr>`).join(''))
        + `<p class="fine">Each step of an AI team counts for the AI that did it, so these can add up to more than the runs above.${d.project ? ' Ratings aren’t split by project.' : ''}</p>`
      : emptyBlock('No runs in this period', 'Start an assistant task, an AI team task or Ask all to compare how your AIs do.')),
    projects: (d) => (d.projects.length
      ? table('By project', `<th>Project</th>${WORK_HEADS}<th class="r">App sessions</th><th class="r">Session tokens</th>`, d.projects.map((p) => `<tr>${nameCell(p.name, p.folder)}${workCells(p)}${cell(p.sessions ? num(p.sessions) : null)}${cell(fmtNum(p.session_tokens))}</tr>`).join(''))
        + '<p class="fine">Runs that worked in a folder, and the sessions your AI apps keep there (RunFex lists each app’s latest 60 from the last 30 days). Providers don’t report spend by project.</p>'
      : emptyBlock('No projects in this period', 'Give a task a folder to work in, and it’s counted under that project here.')),
    automations: (d) => (d.automations.length
      ? table('By automation', `<th>Automation</th>${WORK_HEADS}<th class="r">You rated</th><th class="r">Last finished</th>`, d.automations.map((a) => `<tr>${nameCell(a.name, a.stopped ? `${a.stopped} stopped` : '')}${workCells(a)}${rated(a)}${cell(rel(a.last_at))}</tr>`).join(''))
      : emptyBlock('No automation runs in this period', 'Runs of your automations are counted here once they finish.')),
    teams: (d) => (d.teams.length
      ? table('AI teams', `<th>Kind</th>${WORK_HEADS}<th class="r" title="How often the first review approved the work as built">Approved at once</th><th class="r">Fails most at</th>`, d.teams.map((t) => `<tr>${nameCell(t.name, '')}${workCells(t)}${cell(t.reviewed ? `${t.passed} of ${t.reviewed}` : null)}${cell(t.fails_at ? `${t.fails_at.step} (${t.fails_at.n})` : null)}</tr>`).join(''))
      : emptyBlock('No AI team work in this period', 'Start an AI team task to have one AI plan, one build and one review.')),
    routing: (d) => (d.project ? emptyBlock('Routing isn’t split by project', 'Choose all projects to see which AIs Automatic picked.')
      : d.routing.length
        ? table('By routing choice', '<th>Kind of request</th><th>Sent to</th><th class="r">Requests</th><th class="r">Share of that kind</th>', d.routing.map((r) => `<tr>${nameCell(r.kind, '')}<td><span class="cell-tool">${engineById(r.id, r.name)}<span class="min0 ellipsis">${esc(r.name)}</span></span></td>${cell(num(r.requests))}${cell(pct(r.share_pct))}</tr>`).join(''))
          + `<p class="fine">Chat messages, tasks and AI teams that Automatic found an AI for. For an AI team or Ask all, the AI that built or combined.${d.routing_from ? ` RunFex keeps the latest 300 choices, so these start ${esc(shortDay(d.routing_from))}.` : ''}</p>`
        : emptyBlock('No routing choices in this period', 'With the assistant on Automatic, each request goes to the best AI for its kind, and the choice is counted here.')),
    tools: (d) => (d.project ? emptyBlock('Usage isn’t split by project', 'Providers report tokens and spend for a whole account. Choose all projects to see them.')
      : d.tools.length
        ? table('By tool', '<th>Tool</th><th class="r">Tokens</th>' + was(d) + '<th class="r">Requests</th><th class="r">Spend</th>' + was(d), d.tools.map((t) => `<tr>${nameCell(t.name, [t.origin.map((o) => ORIGIN[o]).filter(Boolean).join('; '), t.counted_elsewhere ? 'also in the Claude API’s figures, counted once in the totals' : ''].filter(Boolean).join(', '), logo(t, 'xs'))}
            ${cell(fmtNum(t.tokens))}${d.comparable ? cell(fmtNum(t.before.tokens)) : ''}${cell(num(t.requests))}${cell(fmtUsd(t.cost_usd), t.in_plan ? 'In plan' : '—')}${d.comparable ? cell(fmtUsd(t.before.cost_usd)) : ''}</tr>`).join(''))
          + '<p class="fine">Under each tool is who counted its figures. A dash means a figure wasn’t reported. It is not zero.</p>'
        : emptyBlock('No usage reported in this period', 'Connect a tool that reports usage on AI Tools.')),
    months: (d) => table('Month by month', `<th>Month (UTC)</th>${WORK_HEADS}<th class="r">Runs vs month before</th>${d.project ? '' : '<th class="r">Tokens</th><th class="r">Spend</th>'}`, d.months.map((m) => `<tr>${nameCell(longMonth(m.month), m.current ? 'So far' : '')}${workCells(m)}${cell(m.current || m.runs_change == null ? null : m.runs_change === 0 ? 'Same' : `${num(Math.abs(m.runs_change))} ${m.runs_change > 0 ? 'more' : 'fewer'}`)}${d.project ? '' : `${cell(fmtNum(m.tokens))}${cell(fmtUsd(m.cost_usd))}`}</tr>`).join(''))
      + '<p class="fine">Always the last 12 months, whatever period you chose. A change shows only next to a whole month on record. <a href="#usage">Usage & Costs</a> has each month’s tools and models.</p>',
  };

  const seg = (label, action, items, on) => `<div class="seg" role="group" aria-label="${label}">${items.map(([v, t]) => `<button type="button" class="seg-btn" data-action="${action}" data-value="${v}" aria-pressed="${String(on) === String(v)}">${t}</button>`).join('')}</div>`;

  function body() {
    const d = shown();
    const failed = P.error ? `<div class="callout err">Couldn’t load these figures: ${esc(P.error)} <button type="button" class="btn small ghost" data-action="st-retry">Try again</button></div>` : '';
    const list = d?.projects_list ?? [...P.data.values()].at(-1)?.value.projects_list ?? [];
    const picker = list.length || P.project ? `<label class="sr-only" for="st-project">Project</label><select class="input st-project" id="st-project" data-stat-project><option value="">All projects</option>${P.project && !list.some((p) => p.folder === P.project) ? `<option value="${esc(P.project)}" selected>${esc(P.project)}</option>` : ''}${list.map((p) => `<option value="${esc(p.folder)}" title="${esc(p.folder)}" ${p.folder === P.project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '';
    const controls = `<div class="st-controls">${seg('Period', 'st-days', PERIODS, P.days)}${picker}</div>`;
    if (!d) return `${controls}${failed || '<div class="empty">Loading…</div>'}`;
    const nothing = !d.totals.runs && !d.totals.stopped && d.totals.tokens == null && d.totals.cost_usd == null;
    const against = d.comparable ? `Compared with ${shortDay(d.previous.from)} to ${shortDay(d.previous.to)}.`
      : d.kept_days && d.kept_days < d.days * 2 ? `No comparison: finished work is deleted after ${d.kept_days} days (Privacy & data).${d.kept_days < d.days ? ' Earlier runs in this period may be gone too.' : ''}`
      : d.history_from ? `No comparison yet: your history here starts ${shortDay(d.history_from)}, ${d.history_from.slice(0, 4)}.` : '';
    const csv = P.view === 'months' ? d.months.length : d[P.view].length;
    return `${controls}${failed}
      ${nothing ? emptyBlock(d.project ? 'Nothing here for this project' : 'Nothing in this period yet', 'Figures appear once work finishes here or a tool reports usage. Try a longer period.')
        : `<p class="muted small st-note">${esc(`${shortDay(d.from)}${d.from.slice(0, 4) === d.to.slice(0, 4) ? '' : `, ${d.from.slice(0, 4)}`} to ${shortDay(d.to)}, ${d.to.slice(0, 4)}. Days here start at midnight UTC, as in providers’ reports, not in your time zone. ${against}`)}</p>${figures(d)}${trend(d)}`}
      <div class="st-split">${seg('Split by', 'st-view', VIEWS, P.view)}
        ${csv ? `<button type="button" class="btn small ghost" data-action="st-csv" title="This table, as a spreadsheet file">${ICON.download}Table as CSV</button>` : ''}</div>
      <div class="st-table">${TABLES[P.view](d)}</div>
      ${S.demo ? '' : `<div class="st-foot"><button type="button" class="btn small ghost" data-action="st-history">${ICON.download}Task history as CSV</button><span class="faint small">Every task in this period: name, AI, project, times, status, rating and tags. Not what you asked, results, errors, notes or folder paths.</span></div>`}`;
  }

  function redraw() {
    const el = document.querySelector('#st-body');
    if (!el) return;
    const html = body();
    if (el.lastHtml === html) return;
    const spot = focusSpot(el);
    el.innerHTML = html;
    el.lastHtml = html;
    if (spot) (el.querySelectorAll(spot.sel)[spot.i] ?? el.querySelector(spot.sel))?.focus({ preventScroll: true });
  }

  async function load({ force = false } = {}) {
    const p = mine();
    const q = query(p);
    const have = p.data.get(q);
    if (p.loading === q || (!force && ((have && Date.now() - have.at < FRESH_MS) || (p.error && Date.now() - p.errorAt < RETRY_MS)))) return;
    p.loading = q;
    try {
      const value = await api(`${root()}?${q}`);
      p.data.delete(q);
      p.data.set(q, { at: Date.now(), value });
      if (p.data.size > 8) p.data.delete(p.data.keys().next().value);
      if (query(p) === q) p.error = null; // you may have chosen something else while this loaded
    } catch (err) {
      if (query(p) === q) Object.assign(p, { error: err.message, errorAt: Date.now() });
    } finally {
      if (p.loading === q) p.loading = null;
    }
    if (p === P) redraw();
  }

  function choose(patch) {
    const p = mine();
    Object.assign(p, patch, { error: null });
    redraw();
    return load();
  }

  async function download(url, fallback) {
    const p = mine();
    if (p.busy) return;
    p.busy = true;
    try {
      const res = await fetch(url, { headers: { 'x-acc-request': '1' } });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Couldn’t make the file. Try again.');
      saveFile(/filename="([\w.-]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback, await res.blob());
      toast('Saved as a CSV file');
    } finally {
      p.busy = false;
    }
  }

  document.addEventListener('change', (e) => {
    if (e.target.matches?.('[data-stat-project]')) choose({ project: e.target.value });
  });

  return {
    html: () => {
      mine();
      return `<section class="card st-period" aria-labelledby="st-title"><div class="card-head"><h3 id="st-title">Over time</h3><span class="aside">Work your AIs did here, and usage your tools reported</span></div><div id="st-body">${body()}</div></section>`;
    },
    load,
    actions: {
      'st-days': (el) => choose({ days: Number(el.dataset.value) }),
      'st-view': (el) => {
        mine().view = el.dataset.value;
        redraw();
      },
      'st-measure': (el) => {
        mine().measure = el.dataset.value;
        redraw();
      },
      'st-retry': () => load({ force: true }),
      'st-csv': () => download(`${root()}/csv?${query(mine())}&by=${P.view}`, 'RunFex-statistics.csv'),
      'st-history': () => download(`/api/stats/history/csv?${query(mine())}`, 'RunFex-tasks.csv'),
    },
  };
}
