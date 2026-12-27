/** Charts: the theme’s colors, which color each tool gets, and drawing one only when something in it changed. */
import { $ } from '../core/dom.js';
import { plural, sumOrNull } from '../core/format.js';

export function palette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { series: ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'].map(v), text: v('--text-3'), line: v('--text-2'), other: v('--text-3'), surface: v('--surface'), grid: v('--border-sub'),
    ink: v('--text'), ink2: v('--text-2'), pop: v('--raised'), edge: v('--border-strong'), font: v('--font') };
}

/** Thin marks, hairline gridlines, quiet ticks and a tooltip in the app's own style, read from the theme at render time. */
export function chartBase(text, grid) {
  const p = palette();
  const font = { family: p.font, size: 11 };
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: p.pop, titleColor: p.ink, bodyColor: p.ink2, borderColor: p.edge, borderWidth: 0.5, cornerRadius: 8,
        padding: { x: 10, y: 8 }, caretSize: 0, caretPadding: 8, boxWidth: 8, boxHeight: 8, boxPadding: 4, usePointStyle: true,
        titleFont: { family: p.font, size: 12, weight: '600' }, bodyFont: { family: p.font, size: 12 }, titleMarginBottom: 6,
      },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, border: { color: grid }, ticks: { color: text, font, maxTicksLimit: 6, maxRotation: 0, padding: 6 } },
      y: { stacked: true, beginAtZero: true, grid: { color: grid, drawTicks: false }, border: { display: false }, ticks: { color: text, font, maxTicksLimit: 5, padding: 8 } },
    },
  };
}

export function createCharts({ S }) {
  /** Draws a chart, unless the one on screen already shows the same figures in the same colors. */
  function drawChart(sel, config) {
    const canvas = $(sel);
    const sig = JSON.stringify(config);
    const have = S.charts.find((c) => c.canvas === canvas);
    if (have?.sig === sig) return;
    if (have) {
      have.destroy();
      S.charts = S.charts.filter((c) => c !== have);
    }
    const chart = new window.Chart(canvas, config);
    chart.sig = sig;
    S.charts.push(chart);
  }

  /**
   * Chart colors follow the tool, never its rank: a tool keeps the color of its place on Usage & Costs, so it looks the
   * same on every chart. Returns id → color slot (0–5). There are six colors; ids past that get none and are shown as
   * one gray "other" part instead of a repeated color.
   */
  function toolColors(ids) {
    const order = (S.data?.usage?.series ?? []).map((s) => s.id);
    const out = new Map();
    const used = new Set();
    for (const id of ids) {
      const i = order.indexOf(id);
      if (i >= 0 && i < 6 && !used.has(i)) {
        out.set(id, i);
        used.add(i);
      }
    }
    for (const id of ids) {
      if (out.has(id)) continue;
      const free = [0, 1, 2, 3, 4, 5].find((i) => !used.has(i));
      if (free == null) break;
      out.set(id, free);
      used.add(free);
    }
    return out;
  }

  /** Up to six tools as their own series; with more, the five biggest stay and the rest become one gray series. */
  function foldSeries(sets, field) {
    if (sets.length <= 6) return sets.map((s, i) => ({ id: s.id, name: s.name, data: s[field], slot: i }));
    const total = (s) => s[field].reduce((a, v) => a + (v ?? 0), 0);
    const keep = new Set([...sets].sort((a, b) => total(b) - total(a)).slice(0, 5).map((s) => s.id));
    const slots = toolColors([...keep]);
    const rest = sets.filter((s) => !keep.has(s.id));
    return [
      ...sets.filter((s) => keep.has(s.id)).map((s) => ({ id: s.id, name: s.name, data: s[field], slot: slots.get(s.id) })),
      { id: null, name: plural(rest.length, 'other tool'), data: sets[0][field].map((_, d) => sumOrNull(rest.map((s) => s[field][d]))), slot: null },
    ];
  }

  return { drawChart, foldSeries, toolColors };
}
