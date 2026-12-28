/** The Usage & Costs page. Its months are in features/months.js. */
import { $, saveFile } from '../core/dom.js';
import {
  csvCell, esc, fmtNum, fmtPct, fmtUsd, or, plural, rel, reportingCost, shortDay, sumOrNull, utcToday, when,
} from '../core/format.js';
import { ICON } from '../core/icons.js';
import { logo } from '../core/logos.js';
import { billing } from './billing.js';
import { chartBase, palette } from './charts.js';
import { bar, barCls, capShort, dailyTotal, emptyBlock, pill, syncRecordHtml, tile, toolStatus } from './parts.js';

/**
 * Where this month's reported spend would end if every remaining day cost what the days so far did on average (UTC
 * days, today included). null before the 3rd of the month or without cost data: too little to go on. A guide, not a
 * bill: providers report late, and plan usage has no per-token cost.
 */
function paceOf(costMtd, now = new Date()) {
  if (costMtd == null) return null;
  const day = now.getUTCDate();
  if (day < 3) return { projected: null };
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daily = costMtd / day;
  return { daily, projected: daily * days, month_end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), days)) };
}
function paceText(s, tools) {
  const p = paceOf(s.cost_mtd);
  if (!p) return 'Needs a tool that reports cost';
  if (p.projected == null) return 'From the 3rd of the month';
  const end = p.month_end.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const over = tools.filter((t) => t.enabled && t.budget_usd > 0 && paceOf(t.cost_mtd)?.projected > t.budget_usd);
  const ceil = s.ceiling_usd ? (p.projected > s.ceiling_usd ? `over ${fmtUsd(s.ceiling_usd)} ceiling` : `within ${fmtUsd(s.ceiling_usd)} ceiling`) : null;
  return [`${fmtUsd(p.daily)} a day to ${end}`, ceil, over.length ? `${over.map((t) => t.name).join(', ')} over budget` : null].filter(Boolean).join(' · ');
}
function paceCls(s, warnAt) {
  const p = paceOf(s.cost_mtd);
  if (!p?.projected || !s.ceiling_usd) return '';
  return barCls((p.projected / s.ceiling_usd) * 100, warnAt);
}

export function createUsagePage({ S, drawChart, foldSeries, months }) {
  const views = {
    usage() {
      const d = S.data;
      const s = d.stats;
      const warnAt = d.settings.usage_warn_pct;
      const ceilPct = s.ceiling_usd && s.cost_mtd != null ? (s.cost_mtd / s.ceiling_usd) * 100 : null;
      const synced = d.tools.filter((t) => t.can_sync && t.enabled);
      const rows = d.tools.filter((t) => t.enabled).map((t) => `<tr>
        <td><a class="cell-tool" href="#tool-${t.id}">${logo(t, 'xs')}<span><b>${esc(t.name)}</b>${t.adapter_name && t.adapter_name !== t.name ? `<span class="faint small block">${esc(t.adapter_name)}</span>` : ''}</span></a></td>
        <td class="r ${t.cost_mtd == null ? 'na' : ''}">${or(fmtUsd(t.cost_mtd), { plan: 'In plan', use: 'Per use' }[billing(t)] ?? '—')}</td>
        <td class="r ${t.tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.tokens_mtd), '—')}</td>
        <td class="r ${t.input_tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.input_tokens_mtd), '—')}</td>
        <td class="r ${t.output_tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.output_tokens_mtd), '—')}</td>
        <td class="r ${t.requests_mtd == null ? 'na' : ''}">${or(t.requests_mtd == null ? null : t.requests_mtd.toLocaleString(), '—')}</td>
        <td class="budget-cell">${t.budget_pct != null ? `<div class="row-progress"><div>${bar(t.budget_pct, barCls(t.budget_pct, warnAt), true)}</div><span class="num">${esc(fmtPct(t.budget_pct))}</span></div>` : `<span class="faint">${t.budget_usd ? 'No cost data' : 'No budget'}</span>`}</td>
        <td class="muted small">${esc(capShort('usage', t.capabilities.usage))}</td>
      </tr>`).join('');
      const models = d.usage.by_model.map((m) => `<tr><td><code>${esc(m.model)}</code></td><td class="r">${or(fmtNum(m.tokens), '—')}</td><td class="r">${or(fmtUsd(m.cost_usd), '—')}</td><td class="r">${or(m.requests?.toLocaleString(), '—')}</td></tr>`).join('');
      const hasSeries = d.usage.series.length > 0;
      const hasCost = d.usage.series.some((x) => x.cost.some((v) => v != null));

      return `<div class="page-head"><div><h2>Usage & Costs</h2><p>This month so far. Days are in UTC, the same as the providers report.</p></div>
        ${hasSeries ? `<button class="btn" data-action="usage-csv">${ICON.download}Download CSV</button>` : ''}</div>
        <div class="tiles tiles-5">
          ${tile('Spend this month', fmtUsd(s.cost_mtd), reportingCost(s.tools_reporting_cost), { na: 'No cost data' })}
          ${tile('Tokens this month', fmtNum(s.tokens_mtd), 'Input, output and cache', { trend: dailyTotal(d, 'tokens', 30) })}
          ${tile('Requests this month', s.requests_mtd?.toLocaleString() ?? null, 'Where tools report them')}
          ${tile('At this pace', paceOf(s.cost_mtd)?.projected == null ? null : fmtUsd(paceOf(s.cost_mtd).projected), paceText(s, d.tools), { na: paceOf(s.cost_mtd) ? 'Too early to tell' : 'No cost data', cls: paceCls(s, warnAt) })}
          ${tile('Ceiling used', ceilPct == null ? null : fmtPct(ceilPct), s.ceiling_usd ? `Of ${fmtUsd(s.ceiling_usd)} this month` : 'Set a ceiling in Settings', { cls: ceilPct == null ? '' : barCls(ceilPct, warnAt), na: s.ceiling_usd ? 'No cost data' : 'No ceiling' })}
        </div>
        <div class="grid-2">
          <section class="card"><div class="card-head"><h3>Daily tokens</h3><span class="aside">Last 30 days</span></div>
            ${hasSeries ? '<div class="chart"><canvas id="ch-tokens" aria-label="Daily tokens by tool"></canvas></div><div class="legend" id="lg-tokens" data-mount></div>' : emptyBlock('No usage data yet', 'Token counts appear for tools that report them.')}</section>
          <section class="card"><div class="card-head"><h3>Daily spend</h3><span class="aside">Last 30 days</span></div>
            ${hasCost ? '<div class="chart"><canvas id="ch-cost" aria-label="Daily spend by tool"></canvas></div><div class="legend" id="lg-cost" data-mount></div>' : emptyBlock('No cost data yet', 'Spend appears for API tools and tools you log costs for. AI apps on this computer don’t report theirs.')}</section>
        </div>
        <section class="card"><div class="card-head"><h3>By tool</h3><span class="aside">This month</span></div>
          ${rows ? `<div class="table-wrap"><table><thead><tr><th>Tool</th><th class="r">Spend</th><th class="r">Tokens</th><th class="r">Input</th><th class="r">Output</th><th class="r">Requests</th><th>Budget</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyBlock('No tools yet', 'Add a tool to see its usage.')}
          <p class="fine">A dash means the tool does not report that figure. It is not zero. “In plan” means usage counts toward your subscription instead of being billed per token. “Per use” means that app is signed in with an API key or cloud account, which bills you for it.</p></section>
        <section class="card"><div class="card-head"><h3>By model</h3><span class="aside">This month</span></div>
          ${models ? `<div class="table-wrap"><table><thead><tr><th>Model</th><th class="r">Tokens</th><th class="r">Spend</th><th class="r">Requests</th></tr></thead><tbody>${models}</tbody></table></div>` : emptyBlock('No model data', 'Per-model figures come from API tools and AI apps on this computer.')}
          <p class="fine">OpenAI reports cost per day without a model split, so its models show tokens but no spend.</p></section>
        ${months.html()}
        ${synced.length ? `<section class="card"><div class="card-head"><h3>Data freshness</h3></div><div class="rows">${synced.map((t) => `<div class="row">${logo(t, 'xs')}<div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${t.last_sync_at ? `${t.kind === 'local' ? 'Logs read' : 'Synced'} ${esc(rel(t.last_sync_at))}` : 'Not synced yet'}${t.sync_record ? ` · ${syncRecordHtml(t)}` : ''}${t.data_refreshed_at && t.kind === 'api' ? ` · provider data complete up to ${esc(when(t.data_refreshed_at))}` : ''}</div></div>${pill(toolStatus(t).cls, toolStatus(t).label)}</div>`).join('')}</div>
          <p class="fine">Anthropic usually publishes usage within 4 hours (up to 24). OpenAI cost data is daily. Apps on this computer are read every 2 minutes.</p></section>` : ''}`;
    },
  };

  const after = {
    usage() {
      months.load();
      if (!window.Chart || !S.data.usage.series.length) return;
      const { series, other, surface, text, grid } = palette();
      const labels = S.data.usage.days.map(shortDay);
      const base = chartBase(text, grid);
      const sets = S.data.usage.series;
      const color = (f) => (f.slot == null ? other : series[f.slot]);
      // Stacked parts are kept apart by a hairline gap in the card's own color, not by outlines.
      const bars = (list) => list.map((f) => ({ label: f.name, data: f.data, backgroundColor: color(f), hoverBackgroundColor: color(f), borderColor: surface, borderWidth: { top: 1.5, right: 0, bottom: 0, left: 0 }, borderRadius: 2, maxBarThickness: 10, categoryPercentage: 0.8, barPercentage: 0.8 }));
      const legend = (list) => list.map((f) => `<span><i style="background:${color(f)}"></i>${esc(f.name)}</span>`).join('');
      const tokens = foldSeries(sets, 'tokens');
      if ($('#ch-tokens')) {
        drawChart('#ch-tokens', {
          type: 'bar',
          data: { labels, datasets: bars(tokens) },
          options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
            scales: { ...base.scales, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: (v) => fmtNum(v) } } } },
        });
        $('#lg-tokens').innerHTML = legend(tokens);
      }
      if ($('#ch-cost')) {
        // The same tools and colors as the tokens chart: a tool keeps its color even when others report no cost.
        const slotOf = new Map(tokens.filter((f) => f.id != null).map((f) => [f.id, f.slot]));
        const priced = sets.filter((s) => s.cost.some((v) => v != null));
        const rest = priced.filter((s) => !slotOf.has(s.id));
        const cost = [
          ...priced.filter((s) => slotOf.has(s.id)).map((s) => ({ name: s.name, data: s.cost, slot: slotOf.get(s.id) })),
          ...(rest.length ? [{ name: plural(rest.length, 'other tool'), data: rest[0].cost.map((_, d) => sumOrNull(rest.map((s) => s.cost[d]))), slot: null }] : []),
        ];
        drawChart('#ch-cost', {
          type: 'bar',
          data: { labels, datasets: bars(cost) },
          options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtUsd(c.raw)}` } } },
            scales: { ...base.scales, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: (v) => `$${v}` } } } },
        });
        $('#lg-cost').innerHTML = legend(cost);
      }
    },
  };

  const actions = {
    'usage-csv'() {
      // One row per tool per day for the last 30 days. Empty cells mean the tool didn't report that figure.
      const d = S.data;
      const cell = csvCell;
      const lines = [['day_utc', 'tool', 'tokens', 'cost_usd'].join(',')];
      d.usage.days.forEach((day, i) => {
        for (const s of d.usage.series) {
          if (s.tokens[i] == null && s.cost[i] == null) continue;
          lines.push([day, s.name, s.tokens[i], s.cost[i] == null ? null : s.cost[i].toFixed(4)].map(cell).join(','));
        }
      });
      saveFile(`ai-usage-${utcToday()}${d.demo ? '-demo' : ''}.csv`, `${lines.join('\r\n')}\r\n`, 'text/csv');
    },
  };

  return { views, after, actions };
}
