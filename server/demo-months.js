/**
 * Sample usage for "Month by month" in the demo: made-up daily rows in the shape months.js reads, so the demo goes
 * through the same counting. This month adds up to the figures the rest of the demo shows. History starts partway
 * through a month, seven months back, to show how that looks. Nothing is stored.
 */
import { demoState } from './demo.js';
import { lastNDays, utcDay } from './util.js';

const FIELDS = [['cost_usd', 'cost_mtd'], ['input_tokens', 'tokens_mtd'], ['requests', 'requests_mtd']];
// Same split as the demo's By model table; the other tools report no model.
const MODELS = {
  1: [['claude-opus-5-5', { cost_usd: 0.7, input_tokens: 150 / 210, requests: 160 / 260 }], ['claude-haiku-5-5', { cost_usd: 0.3, input_tokens: 60 / 210, requests: 100 / 260 }]],
  2: [['gpt-5-mini', { cost_usd: null, input_tokens: 1, requests: 1 }], ['', { cost_usd: 1, input_tokens: null, requests: null }]], // OpenAI's costs come without a model
};
// What each tool uses in a full month before this one.
const USUAL = {
  1: { cost_usd: 96, input_tokens: 20_000_000, requests: 25_000 },
  2: { cost_usd: 68, input_tokens: 26_000_000, requests: 28_000 },
  3: { cost_usd: 19, input_tokens: 4_700_000, requests: 1_700 },
  7: { cost_usd: null, input_tokens: 188_000_000, requests: 2_090 },
  8: { cost_usd: null, input_tokens: 30_000_000, requests: 500 },
};

/** Spreads a total over days by weight; the parts add up to it exactly. */
function spread(total, weights, whole) {
  if (total == null) return weights.map(() => null);
  const all = weights.reduce((a, b) => a + b, 0);
  let seen = 0;
  let given = 0;
  return weights.map((w) => {
    seen += w;
    const upTo = whole ? Math.round((total * seen) / all) : (total * seen) / all;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

export function demoMonthData(now = new Date()) {
  const state = demoState(now);
  const tools = state.tools.filter((t) => t.enabled).map((t) => ({ id: t.id, adapter: t.adapter, name: t.name }));
  const rows = [];
  for (let back = 7; back >= 0; back--) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const last = back ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 0)) : now;
    const days = lastNDays(last.getUTCDate(), last).filter((d) => back < 7 || d >= `${utcDay(first).slice(0, 7)}-14`);
    for (const t of state.tools) {
      if (!USUAL[t.id]) continue;
      const share = (days.length / 30) * (1 - back * 0.07 + (((back * 5 + t.id) % 4) - 1.5) * 0.08);
      const weights = days.map((d, i) => ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) ? 0.5 : 1) + ((i * 7 + t.id) % 5) * 0.12);
      for (const [model, part] of MODELS[t.id] ?? [['', { cost_usd: 1, input_tokens: 1, requests: 1 }]]) {
        const made = Object.fromEntries(FIELDS.map(([field, mtd]) => {
          const usual = USUAL[t.id][field];
          const total = back ? (usual == null ? null : usual * share) : t[mtd];
          return [field, spread(total == null || part[field] == null ? null : total * part[field], weights, field !== 'cost_usd')];
        }));
        days.forEach((day, i) => rows.push({ integration_id: t.id, day, model, source: 'demo', input_tokens: made.input_tokens[i], output_tokens: null, cache_read_tokens: null, cache_write_tokens: null,
          requests: made.requests[i], cost_usd: made.cost_usd[i] }));
      }
    }
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.integration_id - b.integration_id);
  const firsts = tools.map((t) => ({ id: t.id, day: rows.find((r) => r.integration_id === t.id)?.day ?? null, api_day: null })).filter((f) => f.day);
  return { tools, rows, firsts, ceiling: state.stats.ceiling_usd };
}
