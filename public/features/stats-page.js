/**
 * The Statistics page and your week. A period you choose is in features/statistics.js, your ratings in
 * features/ratings.js.
 */
import { $, saveFile, toast } from '../core/dom.js';
import { csvCell, dur, esc, fmtNum, fmtUsd, localDay, or, plural, rel, shortDay } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById, logo } from '../core/logos.js';
import { chartBase, palette } from './charts.js';
import { emptyBlock, tile } from './parts.js';
import { leanBar, rateRow, signPct } from './ratings.js';

/** Statistics' By tag: how the work under each of your tags went. Counts only; picking a tag shows its tasks. */
function tagCard(tags) {
  if (!tags?.length) return '';
  const rows = tags.map((g) => `<tr><td><button class="link tag-chip sm" data-action="tag-go" data-tag="${esc(g.tag)}" title="Show its tasks">${ICON.tag}${esc(g.tag)}</button></td><td class="r num">${g.tasks}</td><td class="r num">${g.completed}</td><td class="r num ${g.failed ? 'err-text' : ''}">${g.failed}</td><td class="r faint">${g.last_at ? esc(rel(g.last_at)) : ''}</td></tr>`).join('');
  return `<section class="card"><div class="card-head"><h3>By tag</h3><span class="aside">Your tags on tasks</span></div>
    <div class="table-wrap"><table class="table-compact"><thead><tr><th>Tag</th><th class="r">Tasks</th><th class="r">Finished</th><th class="r">Failed</th><th class="r">Last</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

/**
 * The last 12 weeks of finished work, a day per square, darker for busier days (one hue, never a rainbow). Each square
 * says its day and counts; the line under it sums it up.
 */
function activityCard(days) {
  if (!days?.length) return '';
  const total = days.reduce((a, d) => a + d.completed + d.failed, 0);
  const max = Math.max(1, ...days.map((d) => d.completed + d.failed));
  const level = (n) => (n ? Math.max(1, Math.ceil((4 * n) / max)) : 0);
  const long = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const wd = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });
  const weeks = Math.ceil(days.length / 7);
  const cells = days.map((d, i) => {
    const n = d.completed + d.failed;
    const label = `${long(d.day)}: ${n ? `${d.completed} finished${d.failed ? `, ${d.failed} failed` : ''}` : 'nothing'}`;
    return `<span class="heat-cell h${level(n)}" style="grid-column:${2 + Math.floor(i / 7)};grid-row:${2 + (i % 7)}" role="img" aria-label="${esc(label)}" title="${esc(label)}"></span>`;
  }).join('');
  // Month names over the week a month starts in; weekday names down the side (every other one, to keep it light).
  // A month that shows for fewer than 3 weeks before the next one starts gets no name, so names never run together.
  const starts = [];
  for (let w = 0; w < weeks; w++) {
    const m = new Date(`${days[w * 7].day}T00:00:00Z`).toLocaleDateString([], { month: 'short', timeZone: 'UTC' });
    if (m !== starts.at(-1)?.m) starts.push({ w, m });
  }
  const heads = starts
    .filter((s, i) => i === starts.length - 1 || starts[i + 1].w - s.w >= 3)
    .map(({ w, m }) => `<span class="heat-month" style="grid-column:${2 + w};grid-row:1">${esc(m)}</span>`).join('');
  const side = [0, 2, 4, 6].map((r) => `<span class="heat-day" style="grid-row:${2 + r}">${esc(wd(days[r].day))}</span>`).join('');
  const active = days.filter((d) => d.completed + d.failed).length;
  const busiest = days.reduce((a, b) => (b.completed + b.failed > a.completed + a.failed ? b : a));
  const sum = total
    ? `${plural(total, 'task')} your AIs ran here finished or failed on ${plural(active, 'day')}. Busiest: ${long(busiest.day)}, with ${busiest.completed + busiest.failed}.`
    : 'Nothing finished here in the last 12 weeks yet.';
  return `<section class="card activity"><div class="card-head"><h3>Activity</h3><span class="aside">Last 12 weeks</span>${total ? `<button type="button" class="btn small ghost" data-action="activity-csv">${ICON.download}CSV</button>` : ''}</div>
    <div class="heat-wrap"><div class="heat" style="grid-template-columns:auto repeat(${weeks}, var(--heat-size))">${heads}${side}${cells}</div>
      <div class="heat-legend" aria-hidden="true"><span class="faint small">Less</span>${[0, 1, 2, 3, 4].map((l) => `<span class="heat-cell h${l}"></span>`).join('')}<span class="faint small">More</span></div></div>
    <p class="fine">${esc(sum)} Days are in UTC, like the rest of Statistics.</p></section>`;
}

/** The week's figures, each with the week before: [label, this week, the week before, how to show a number]. */
function weekFigures(w) {
  const p = w.previous ?? {};
  const n = (v) => (v == null ? null : v.toLocaleString());
  return [
    ['Work finished', w.completed, p.completed, n, w.failed ? `${w.failed} failed` : 'none failed'],
    ['AI app sessions', w.sessions, p.sessions, n, null],
    ['Automation runs', w.automation_runs, p.automation_runs, n, null],
    ['Your ratings', w.good + w.poor, p.good + p.poor, n, w.good + w.poor ? `${w.good} Good · ${w.poor} Not good` : null],
    ['Tokens', w.tokens, p.tokens, fmtNum, w.busiest_day ? `Busiest: ${shortDay(w.busiest_day.day)}` : null],
    ['Spend reported', w.cost_usd, p.cost_usd, fmtUsd, null],
  ];
}
/** "up from 17", "down from $15.90", "same as before", or nothing when either week has no figure. */
function weekChange(cur, prev, fmt) {
  if (cur == null || prev == null) return '';
  if (cur === prev) return 'same as before';
  return `${cur > prev ? 'up' : 'down'} from ${fmt(prev)}`;
}
function weekCard(w) {
  const range = `${shortDay(w.from)} to ${shortDay(w.to)}`;
  const figs = weekFigures(w).map(([label, cur, prev, fmt, sub]) => `<div class="week-fig"><span class="faint small">${esc(label)}</span>
      <b class="num">${cur == null ? '<span class="faint">Not reported</span>' : esc(fmt(cur))}</b>
      ${[weekChange(cur, prev, fmt), sub].filter(Boolean).map((x) => `<span class="faint small">${esc(x)}</span>`).join('')}</div>`).join('');
  const max = Math.max(1, ...w.by_ai.map((a) => a.completed + a.failed));
  const byAi = w.by_ai.length
    ? `<div class="week-ai"><div class="lineup-label">Who did the work</div>${w.by_ai.map((a) => `<div class="hbar"><span class="min0 ellipsis">${esc(a.label)}</span><div class="bar thin"><i style="width:${(100 * (a.completed + a.failed)) / max}%"></i></div><b class="num">${a.completed}${a.failed ? ` <span class="faint">+ ${a.failed} failed</span>` : ''}</b></div>`).join('')}</div>`
    : '';
  const reason = w.top_reason ? `<p class="small muted">What you said was wrong most: <b>${esc(w.top_reason.label)}</b> (${w.top_reason.n})</p>` : '';
  return `<section class="card week" aria-labelledby="week-title"><div class="card-head"><h3 id="week-title">Your week</h3><span class="aside">${esc(range)}, against the 7 days before</span>
      <button type="button" class="btn small ghost" data-action="copy-week">Copy as Markdown</button></div>
    <div class="week-figs">${figs}</div>${byAi}${reason}</section>`;
}
/** The week as Markdown, to paste into notes or a message. Only the figures, no task names or results. */
function weekMarkdown(w) {
  const lines = [`## My AI week: ${shortDay(w.from)} to ${shortDay(w.to)}`, ''];
  for (const [label, cur, prev, fmt, sub] of weekFigures(w)) {
    const extra = [sub, weekChange(cur, prev, fmt)].filter(Boolean).join(', ');
    lines.push(`- **${label}:** ${cur == null ? 'not reported' : fmt(cur)}${extra ? ` (${extra})` : ''}`);
  }
  if (w.by_ai.length) {
    lines.push('', '**Who did the work**', '');
    for (const a of w.by_ai) lines.push(`- ${a.label}: ${a.completed} finished${a.failed ? `, ${a.failed} failed` : ''}`);
  }
  if (w.top_reason) lines.push('', `What I said was wrong most: ${w.top_reason.label} (${w.top_reason.n})`);
  return `${lines.join('\n')}\n`;
}

export function createStatsPage({ S, api, renderPage, allRatings, drawChart, statistics, toolColors }) {
  const views = {
    stats() {
      const st = S.stats;
      const head = `<div class="page-head"><div><h2>Statistics</h2><p>This month and the last 30 days (in UTC), from what your tools report and the work your AIs did here. Nothing is estimated.</p></div>
        <a class="btn" href="#usage">${ICON.chart}Usage & Costs</a></div>`;
      if (!st) return `${head}<div class="card">${emptyBlock('Loading statistics…', '')}</div>`;
      const t = st.totals;
      const pct = (n) => (n == null ? null : `${Math.round(n)}%`);
      const sev = (p) => (p < 60 ? 'err' : p < 90 ? 'warn' : '');
      const hbar = (name, value, max, fig, title = '') => `<div class="hbar"${title ? ` title="${esc(title)}"` : ''}>${name}<div class="bar thin"><i style="width:${(100 * value) / max}%"></i></div><b class="num">${esc(fig)}</b></div>`;
      const named = (icon, label) => `<span class="cell-tool">${icon}<span class="min0 ellipsis">${esc(label)}</span></span>`;

      // Share of tokens: a thin segmented bar above a list that names every part. Up to six tools keep the color they
      // have on Usage & Costs; any beyond that are folded into one gray part, so no color repeats.
      const top = st.share.slice(0, st.share.length > 6 ? 5 : 6);
      const slots = toolColors(top.map((s) => s.id));
      const parts = top.map((s) => ({ ...s, color: `var(--c${slots.get(s.id) + 1})` }));
      const rest = st.share.slice(top.length);
      if (rest.length) parts.push({ name: plural(rest.length, 'other tool'), tokens: rest.reduce((a, s) => a + s.tokens, 0), share: rest.reduce((a, s) => a + (s.share ?? 0), 0), color: 'var(--text-3)' });
      const share = parts.length ? `<div class="segbar" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${pct(p.share)}`).join(', '))}">${parts.map((p) => `<i style="flex-grow:${p.share ?? 0};background:${p.color}" title="${esc(`${p.name}: ${fmtNum(p.tokens)} tokens, ${pct(p.share)}`)}"></i>`).join('')}</div>
        <div class="share-list">${parts.map((p) => `<div class="share-row"><i style="background:${p.color}"></i><span class="grow min0 ellipsis">${esc(p.name)}</span><span class="num faint">${esc(fmtNum(p.tokens))}</span><b class="num">${esc(pct(p.share))}</b></div>`).join('')}</div>`
        : emptyBlock('No token usage yet', 'Shares appear once tools report tokens.');

      const hasDaily = st.daily.some((x) => x.tokens != null);
      const daily = hasDaily ? `<div class="chart chart-sm"><canvas id="ch-daily" aria-label="Tokens per day, last 30 days"></canvas></div>
        <table class="sr-only"><caption>Tokens per day</caption><thead><tr><th>Day</th><th>Tokens</th></tr></thead><tbody>${st.daily.map((x) => `<tr><td>${esc(shortDay(x.day))}</td><td>${x.tokens == null ? 'Not reported' : esc(fmtNum(x.tokens))}</td></tr>`).join('')}</tbody></table>`
        : emptyBlock('No usage yet', 'Daily totals appear once tools report tokens.');

      const perfRows = st.performance.map((p) => `<tr>
        <td>${named(engineById(p.id, p.label), p.label)}</td>
        <td class="r">${p.runs}</td>
        <td><div class="meter-cell" title="${esc(`${p.ok} of ${p.runs} finished successfully`)}"><span class="bar thin ${sev(p.success_pct)}"><i style="width:${p.success_pct}%"></i></span><span class="num">${esc(pct(p.success_pct))}</span></div></td>
        <td class="r">${or(p.median_ms == null ? null : dur(p.median_ms), '—')}</td>
        <td class="r"${p.reviewed ? ` title="${esc(`${pct(p.passed_review_pct)} of its work passed the first review`)}"` : ''}>${or(p.reviewed ? `${p.passed} of ${p.reviewed}` : null, '—')}</td>
        <td class="r">${or(p.reviews ? `${p.approved} of ${p.reviews}` : null, '—')}</td>
        <td class="r">${p.rated_good || p.rated_poor ? `<span class="rated" title="${esc(`You rated its work ${plural(p.rated_good, 'time')} good and ${plural(p.rated_poor, 'time')} not good`)}"><span class="good">${ICON.thumb}${p.rated_good}</span><span class="poor">${ICON.thumb}${p.rated_poor}</span></span>` : or(null, '—')}</td></tr>`).join('');

      const maxCat = Math.max(1, ...st.asks.by_category.map((c) => c.count));
      const maxEng = Math.max(1, ...st.asks.by_engine.map((c) => c.count));
      const asks = st.asks.by_category.length
        ? `<section class="card"><div class="card-head"><h3>What you ask for</h3><span class="aside">${st.asks.capped ? `Latest ${st.asks.total} requests` : plural(st.asks.total, 'request')}</span></div>
            <div class="hbars">${st.asks.by_category.map((c) => hbar(`<span class="ellipsis">${esc(c.label)}</span>`, c.count, maxCat, c.count)).join('')}</div></section>
          <section class="card"><div class="card-head"><h3>Where Automatic sent it</h3><span class="aside">${st.asks.capped ? 'The same requests' : 'Last 30 days'}</span></div>
            <div class="hbars">${st.asks.by_engine.map((c) => hbar(named(engineById(c.id, c.label), c.label), c.count, maxEng, c.count)).join('')}</div></section>`
        : `<section class="card span-2"><div class="card-head"><h3>What you ask for</h3></div>${emptyBlock('Nothing routed yet', 'With the assistant on Automatic, every request is sorted by kind and sent to the best AI for it.')}</section>`;
      const cache = `<section class="card"><div class="card-head"><h3>Cache reuse</h3><span class="aside">This month</span></div>
        ${st.cache.length ? `<div class="hbars">${st.cache.map((c) => hbar(named(logo({ vendor: c.vendor, name: c.name, adapter: c.adapter }, 'xs'), c.name), c.cache_pct, 100, pct(c.cache_pct), `${fmtNum(c.cache_read)} tokens read from cache`)).join('')}</div>
          <p class="fine">Input read back from the provider’s cache instead of sent fresh. Higher is cheaper.</p>`
          : emptyBlock('No cache figures yet', 'Shown for tools that report cache reads, such as Claude Code.')}</section>`;

      // Routing decisions: the reason repeats the kind of request first ("Debugging: …"), which the tag already shows.
      const routeRow = (r) => {
        const why = r.why && r.category && r.why.startsWith(`${r.category}: `) ? r.why.slice(r.category.length + 2) : r.why;
        return `<div class="route-row">${engineById(r.engine, r.engine_label)}
          <div class="min0"><div class="route-title ellipsis">${esc(r.preview || r.category)}</div>${why ? `<div class="route-why ellipsis" title="${esc(why)}">${esc(why)}</div>` : ''}</div>
          <span class="tag">${esc(r.category)}</span><span class="route-time">${esc(rel(r.at))}</span></div>`;
      };
      // What your ratings taught Automatic: for each kind of work, how far it leans toward or away from each AI you rated.
      const rt = st.ratings;
      const ratingsCard = (() => {
        if (!rt) return '';
        const head = `<div class="card-head">${ICON.thumb}<h3 id="ratings-title" tabindex="-1">What your ratings taught Automatic</h3><span class="aside">Last ${rt.window_days} days</span></div>`;
        const waiting = !st.demo && rt.waiting?.length
          ? `<div class="rate-waiting"><div class="lineup-label rate-list-head"><span>Waiting for your rating</span><button class="link" data-action="ratings-ask-off">Don’t ask me</button></div>
              ${rt.waiting.map((w) => `<div class="wait-row"><div class="wait-what min0"><button class="link" data-action="open-task" data-id="${w.task_id}"><span class="ellipsis">${esc(w.title)}</span></button><span class="faint small">Finished ${esc(rel(w.finished_at))}</span></div>${rateRow(w.task_id, w.part, w.engine, w.engine_label, null)}</div>`).join('')}${(() => {
                // More than these few waiting (of any age): Tasks → To rate lists them all, with Good and Not good.
                const all = S.data?.stats.to_rate ?? 0;
                return all > rt.waiting.length ? `<button class="link see-all-rate" data-action="open-torate">See all ${all} waiting</button>` : '';
              })()}</div>`
          : '';
        if (!rt.all_time) {
          return `<section class="card">${head}${waiting}${emptyBlock('No ratings yet', `Rate a task’s result, each AI’s part in an AI team, the answers in Ask all, or a reply in the chat. Automatic then leans toward the AIs whose work you like, by up to ${rt.max_pct}% for that kind of work.`)}</section>`;
        }
        const sign = signPct;
        const lean = (n) => leanBar(n, rt.max_pct);
        const kinds = rt.by_kind.map((k) => `<div class="lean-kind"><div class="lean-head"><b>${esc(k.label)}</b><span class="faint small">${plural(k.rated, 'rating')}</span></div>
          ${k.engines.map((e) => `<div class="lean-row" title="${esc(`${e.label}: ${e.up} Good, ${e.down} Not good`)}">${named(engineById(e.id, e.label), e.label)}${lean(e.lean_pct)}<b class="num">${esc(sign(e.lean_pct))}</b>
            <span class="sr-only">${esc(`${e.up} good, ${e.down} not good`)}</span></div>`).join('')}</div>`).join('');
        const reasons = rt.complaints.length ? `<p class="small rate-reasons"><span class="faint">What you said was wrong most:</span> ${rt.complaints.map((c) => `${esc(c.label)}: <b>${esc(c.reason_label)}</b>${c.n > 1 ? ` <span class="faint">(${c.n})</span>` : ''}`).join(' · ')}</p>` : '';
        const clear = st.demo ? '' : S.confirmClearRatings
          ? `<div class="callout warn inline del-confirm"><span class="grow"><b>Clear all ${plural(rt.all_time, 'rating')}?</b> Automatic goes back to choosing without them. This can’t be undone.</span>
              <button class="btn small danger" data-action="ratings-clear">${ICON.trash}Clear all ratings</button><button class="btn small ghost" data-action="ratings-clear-cancel">Keep them</button></div>`
          : `<div class="form-actions"><button class="btn small ghost" data-action="ratings-clear-ask">${ICON.trash}Clear all ratings</button></div>`;
        return `<section class="card">${head}
          ${rt.steer ? '' : '<div class="callout inline rate-off">Your ratings aren’t steering Automatic right now. <a href="#settings">Turn it back on in Settings → Smart routing.</a></div>'}
          ${waiting}
          <div class="rate-card">
            <div class="min0">${rt.total ? `<div class="lean-grid">${kinds}</div>` : `<p class="muted small">None of your ratings are from the last ${rt.window_days} days, so they don’t lean Automatic now.</p>`}${reasons}</div>
            <div class="min0">${allRatings(rt, st.demo)}</div>
          </div>
          <p class="fine">A rating counts for the kind of work it was: a plan for planning, a review for reviewing, a diagnosis for debugging, anything else for the kind of request. Each AI moves by ${rt.max_pct}% at most, so ratings settle close calls between AIs that are about as strong, and never outweigh a stronger AI, a plan limit or a failed run.</p>
          ${clear}</section>`;
      })();

      const routes = st.recent_routes;
      const recent = routes.length
        ? `<div class="route-list">${routes.slice(0, 5).map(routeRow).join('')}</div>${routes.length > 5 ? `<details class="route-more"><summary>Show ${routes.length - 5} more</summary><div class="route-list">${routes.slice(5).map(routeRow).join('')}</div></details>` : ''}`
        : emptyBlock('No decisions yet', 'They appear here when Automatic picks an AI for a chat, task or team.');

      return `${head}
        <div class="tiles tiles-5">
          ${tile('Tokens this month', fmtNum(t.tokens_mtd), 'All tools, cache included')}
          ${tile('Requests this month', t.requests_mtd?.toLocaleString() ?? null, 'Where tools report them')}
          ${tile('AI runs this month', t.runs_mtd, t.success_pct == null ? 'Tasks your AIs ran here' : `${pct(t.success_pct)} finished successfully`)}
          ${tile('AI team and Ask all', t.team_runs, t.team_median_ms == null ? 'Last 30 days' : `Usually take ${dur(t.team_median_ms)}`)}
          ${tile('Busiest day', t.busiest_day ? fmtNum(t.busiest_day.tokens) : null, t.busiest_day ? `${shortDay(t.busiest_day.day)}, in tokens` : 'In tokens', { na: 'No usage yet' })}
        </div>
        ${st.week ? weekCard(st.week) : ''}
        ${statistics.html()}
        <div class="stats-pair">
          ${activityCard(st.activity)}
          <section class="card"><div class="card-head"><h3>Share of tokens</h3><span class="aside">This month</span></div>${share}</section>
        </div>
        <div class="stats-top">
          <section class="card"><div class="card-head"><h3>Tokens per day</h3>${hasDaily ? '<div class="legend-inline" aria-hidden="true"><span><i></i>Tokens</span><span><i class="line"></i>7-day average</span></div>' : ''}</div>${daily}</section>
          ${tagCard(st.tags)}
        </div>
        <section class="card"><div class="card-head"><h3>How your AIs perform</h3><span class="aside">Last 30 days</span></div>
          ${perfRows ? `<div class="table-wrap"><table class="table-compact"><thead><tr><th>AI</th><th class="r">Runs</th><th>Succeeded</th><th class="r">Typical time</th><th class="r" title="How often the first review approved what this AI built">Work approved</th><th class="r" title="How often this AI approved the work it reviewed">Approvals given</th><th class="r" title="Good and Not good you gave its results, its parts in AI teams, its Ask all answers and its chat replies">You rated</th></tr></thead><tbody>${perfRows}</tbody></table></div>
            <p class="fine">Assistant tasks, AI team stages and Ask all answers. Smart routing steers work away from an AI that keeps failing here, and leans toward the AIs whose work you rate good for that kind of request.</p>`
            : emptyBlock('No runs yet', 'Start an assistant task, an AI team task or Ask all to see how each AI does.')}
        </section>
        ${ratingsCard}
        <div class="grid-3">${asks}${cache}</div>
        <section class="card"><div class="card-head"><h3>Recent routing decisions</h3><span class="aside">Newest first</span></div>${recent}</section>`;
    },
  };

  const after = {
    stats() {
      statistics.load();
      const fresh = S.stats && S.stats.demo === S.demo && Date.now() - S.statsAt < 60_000;
      if (!fresh) {
        if (S.statsLoading) return;
        S.statsLoading = true;
        api(S.demo ? '/api/demo/stats' : '/api/stats')
          .then((r) => {
            S.stats = { ...r, demo: S.demo };
            S.statsAt = Date.now();
            if (S.page === 'stats') renderPage({ soft: true });
          })
          .catch((err) => toast(err.message, true))
          .finally(() => (S.statsLoading = false));
        if (!S.stats || S.stats.demo !== S.demo) return;
      }
      if (!window.Chart) return;
      const { series: colors, text, line, grid } = palette();
      const st = S.stats;
      if ($('#ch-daily')) {
        const vals = st.daily.map((x) => x.tokens);
        const avg = vals.map((_, i) => {
          const win = vals.slice(Math.max(0, i - 6), i + 1).filter((v) => v != null);
          return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
        });
        const base = chartBase(text, grid);
        drawChart('#ch-daily', {
          type: 'bar',
          data: { labels: st.daily.map((x) => shortDay(x.day)), datasets: [
            { type: 'line', label: '7-day average', data: avg, borderColor: line, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 3, pointHoverBackgroundColor: line, pointHoverBorderWidth: 0, tension: 0.35, spanGaps: true, order: 0 },
            { label: 'Tokens', data: vals, backgroundColor: colors[0], hoverBackgroundColor: colors[0], borderRadius: 2, borderSkipped: 'start', maxBarThickness: 8, categoryPercentage: 0.8, barPercentage: 0.8, order: 1 },
          ] },
          options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
            scales: { x: { ...base.scales.x, stacked: false, ticks: { ...base.scales.x.ticks, maxTicksLimit: 6 } }, y: { ...base.scales.y, stacked: false, ticks: { ...base.scales.y.ticks, maxTicksLimit: 4, callback: (v) => fmtNum(v) } } } },
        });
      }
    },
  };

  const actions = {
    'activity-csv'() {
      const rows = [['Day (UTC)', 'Finished', 'Failed'], ...(S.stats?.activity ?? []).map((d) => [d.day, d.completed, d.failed])];
      saveFile(`RunFex-activity-${localDay()}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
      toast('Saved the last 12 weeks as a CSV file');
    },

    /** Statistics: copies Your week as Markdown (or saves it as a file if copying isn't allowed). */
    async 'copy-week'(el) {
      const w = S.stats?.week;
      if (!w) return;
      const text = weekMarkdown(w);
      try {
        await navigator.clipboard.writeText(text);
        toast('Copied your week as Markdown');
      } catch {
        saveFile(`my-ai-week-${w.to}.md`, text, 'text/markdown');
        toast('Couldn’t copy, so it’s saved as a file instead');
      }
      el.focus();
    },
  };

  return { views, after, actions };
}
