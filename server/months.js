/**
 * Month by month, on Usage & Costs: the last 12 calendar months (UTC) of reported spend and tokens, one month in
 * detail, and that month as CSV. It loads when the page opens, apart from the state the app polls.
 *
 * What usage_daily holds, and so what this can cover:
 *  - Rows are never pruned: "Keep finished work for" leaves daily totals alone. They go when their tool is removed
 *    (cascade) or everything is erased. A backup carries only 'manual', 'webhook' and 'app' rows.
 *  - A sync (sync.js) reads each tool back to the 1st of the month or 8 days, whichever is earlier, and never further.
 *    So a tool's history starts around when it was connected, and a longer stretch with the app closed can leave days out.
 * A month where the history begins partway is therefore reported with the day it starts, never as a full one.
 *
 * Counting follows the state endpoint: tools that are on, null for "not reported", cache tokens included, and the
 * assistant's own Claude requests once (countedOnce in state.js).
 */
import { db, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { countedOnce } from './state.js';
import { csvCell } from './stats.js';
import { demoMonthData } from './demo-months.js';
import { HttpError, nowIso, rowTokens, sumField, sumNullable, utcDay } from './util.js';

const MONTHS = 12;
const OLDEST = '2000-01';

const monthOf = (now) => utcDay(now).slice(0, 7);
/** The month `n` before (or after, when negative) this one, as 'YYYY-MM'. */
function monthsBefore(month, n) {
  const [y, m] = month.split('-').map(Number);
  return utcDay(new Date(Date.UTC(y, m - 1 - n, 1))).slice(0, 7);
}
const daysIn = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const dayIn = (month, d) => `${month}-${String(d).padStart(2, '0')}`;
const inMonth = (rows, month) => rows.filter((r) => r.day.slice(0, 7) === month);
const reports = (r) => rowTokens(r) != null || r.cost_usd != null || r.requests != null;

export function cleanMonth(v, now = new Date()) {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v) || v < OLDEST) throw new HttpError(400, 'Give a month as YYYY-MM, like 2026-11.');
  if (v > monthOf(now)) throw new HttpError(400, 'That month hasn’t started yet.');
  return v;
}

/** Tools that are on, and their rows from the 1st of `from` up to the end of `to`. */
function load(from, to) {
  const tools = db.prepare('SELECT id, adapter, name FROM integrations WHERE enabled = 1 ORDER BY id').all();
  const on = 'integration_id IN (SELECT id FROM integrations WHERE enabled = 1)';
  const rows = db.prepare(`SELECT * FROM usage_daily WHERE day >= ? AND day <= ? AND ${on} ORDER BY day, integration_id, model`)
    .all(dayIn(from, 1), dayIn(to, 31)).filter(reports);
  const firsts = db.prepare(`SELECT integration_id AS id, MIN(day) AS day, MIN(CASE WHEN source = 'api' THEN day END) AS api_day FROM usage_daily
    WHERE ${on} AND COALESCE(input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, cost_usd) IS NOT NULL GROUP BY integration_id`).all();
  return { tools, rows, firsts, ceiling: getSettings().monthly_ceiling_usd ?? null };
}

/**
 * Whether a row's tokens and requests count toward totals. While the Claude API is connected, the assistant's own
 * requests are in that tool's figures too. This month follows the state endpoint exactly; in earlier months they are
 * left out only from the first day the Claude API was read, since before it the assistant's rows are the only record.
 */
function counting({ tools, firsts }, now) {
  const counted = new Set(countedOnce(tools).map((t) => t.id));
  const twice = new Set(tools.filter((t) => t.adapter === 'anthropic').map((t) => t.id));
  const since = [dayIn(monthOf(now), 1), ...firsts.filter((f) => twice.has(f.id) && f.api_day).map((f) => f.api_day)].sort()[0];
  return (r) => counted.has(r.integration_id) || r.day < since;
}

function totals(rows, counts) {
  const once = rows.filter(counts);
  return { cost_usd: sumField(rows, 'cost_usd'), tokens: sumNullable(once.map(rowTokens)), requests: sumField(once, 'requests') };
}

/** The day the history starts, or null with none. */
const startOf = (data) => data.firsts.map((f) => f.day).sort()[0] ?? null;
/** The day data starts when that's partway through this month, else null. */
const partialFrom = (first, month) => (first?.slice(0, 7) === month && !first.endsWith('-01') ? first : null);

export function monthList(data, now = new Date()) {
  const current = monthOf(now);
  const counts = counting(data, now);
  const start = startOf(data);
  return {
    generated_at: nowIso(),
    current,
    history_from: start,
    months: Array.from({ length: MONTHS }, (_, i) => monthsBefore(current, MONTHS - 1 - i))
      .map((month) => ({ month, ...totals(inMonth(data.rows, month), counts), partial_from: partialFrom(start, month) })),
  };
}

/** Up or down from the earlier figure. No percentage when that one is missing, zero, or covers only part of its days. */
function change(cur, prev, partial) {
  if (cur == null || prev == null) return null;
  return { diff: cur - prev, pct: prev > 0 && !partial ? (100 * (cur - prev)) / prev : null };
}

export function monthDetail(data, month, now = new Date()) {
  const counts = counting(data, now);
  const start = startOf(data);
  const rows = inMonth(data.rows, month);
  const once = rows.filter(counts);
  const sum = totals(rows, counts);
  const current = month === monthOf(now);

  const days = [...new Set(rows.map((r) => r.day))].sort();
  const byDay = days.map((day) => ({ day, ...totals(rows.filter((r) => r.day === day), counts) }));
  // Busiest by tokens, like Statistics; by spend when nothing reports tokens.
  const by = sum.tokens != null ? 'tokens' : 'cost_usd';
  const busiest = byDay.reduce((a, d) => ((d[by] ?? 0) > (a?.[by] ?? 0) ? d : a), null);

  const tools = data.tools.map((t) => {
    const own = rows.filter((r) => r.integration_id === t.id);
    if (!own.length) return null;
    const left = own.filter((r) => !counts(r)).length;
    const a = adapters[t.adapter];
    return {
      id: t.id, name: t.name, adapter: t.adapter, adapter_name: a?.name ?? t.adapter, vendor: a?.vendor ?? 'Unknown', kind: a?.kind ?? 'manual',
      ...totals(own, () => true),
      from: partialFrom(data.firsts.find((f) => f.id === t.id)?.day, month),
      counted_elsewhere: !left ? null : left === own.length ? 'all' : 'part',
    };
  }).filter(Boolean).sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0) || (b.cost_usd ?? 0) - (a.cost_usd ?? 0));

  const models = [...new Set(rows.map((r) => r.model).filter(Boolean))]
    .map((model) => ({ model, ...totals(rows.filter((r) => r.model === model), counts) }))
    .filter((m) => m.tokens != null || m.cost_usd != null || m.requests != null)
    .sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0) || (b.cost_usd ?? 0) - (a.cost_usd ?? 0));

  // This month so far is set against as many days of the one before (all of it when it's shorter).
  const before = monthsBefore(month, 1);
  const upTo = Math.min(current ? now.getUTCDate() : 31, daysIn(before));
  const to = dayIn(before, upTo);
  const prev = totals(inMonth(data.rows, before).filter((r) => r.day <= to), counts);
  const partial = partialFrom(start, before);

  return {
    month,
    current,
    days_in_month: daysIn(month),
    days_with_data: days.length,
    first_day: days[0] ?? null,
    last_day: days.at(-1) ?? null,
    partial_from: partialFrom(start, month),
    totals: sum,
    busiest_day: busiest ? { ...busiest, by } : null,
    tools,
    models,
    no_model: { cost_usd: sumField(rows.filter((r) => !r.model), 'cost_usd'), tokens: sumNullable(once.filter((r) => !r.model).map(rowTokens)) },
    previous: {
      month: before, to, days: upTo, whole: upTo === daysIn(before), partial_from: partial, totals: prev,
      change: Object.fromEntries(Object.keys(prev).map((k) => [k, change(sum[k], prev[k], partial)])),
    },
    ceiling: data.ceiling > 0 ? { usd: data.ceiling, pct: sum.cost_usd == null ? null : (100 * sum.cost_usd) / data.ceiling } : null,
  };
}

/** The month's rows as CSV: one per day, tool and model. An empty cell means "not reported". */
export function monthCsv(data, month, now = new Date()) {
  const counts = counting(data, now);
  const name = new Map(data.tools.map((t) => [t.id, t.name]));
  const groups = new Map();
  for (const r of inMonth(data.rows, month)) {
    // A day can hold the same model twice, from a sync and from your scripts; the totals add them, so does this.
    const k = JSON.stringify([r.day, r.integration_id, r.model ?? '']);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const head = ['day_utc', 'tool', 'model', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'total_tokens', 'requests', 'cost_usd', 'tokens_in_month_total'];
  const lines = [...groups.values()].map((rows) => {
    const cost = sumField(rows, 'cost_usd');
    return [rows[0].day, name.get(rows[0].integration_id), rows[0].model, ...['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'].map((f) => sumField(rows, f)),
      sumNullable(rows.map(rowTokens)), sumField(rows, 'requests'), cost == null ? null : Number(cost.toFixed(6)), counts(rows[0]) ? 'yes' : 'no'].map(csvCell).join(',');
  });
  return `${[head.join(','), ...lines].join('\r\n')}\r\n`;
}

export function monthRoutes(app) {
  const serve = (base, dataFor, demo) => {
    app.get(base, (req, res) => {
      const now = new Date();
      res.json({ demo, ...monthList(dataFor(monthsBefore(monthOf(now), MONTHS - 1), monthOf(now), now), now) });
    });
    app.get(`${base}/:month`, (req, res) => {
      const now = new Date();
      const month = cleanMonth(req.params.month, now);
      res.json({ demo, ...monthDetail(dataFor(monthsBefore(month, 1), month, now), month, now) });
    });
    app.get(`${base}/:month/csv`, (req, res) => {
      const now = new Date();
      const month = cleanMonth(req.params.month, now);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="RunFex-usage-${month}${demo ? '-demo' : ''}.csv"`);
      res.send(`\uFEFF${monthCsv(dataFor(month, month, now), month, now)}`);
    });
  };
  serve('/api/usage/months', load, false);
  serve('/api/demo/usage/months', (from, to, now) => demoMonthData(now), true);
}
