// 1.34: month by month on Usage & Costs. This month equals the state endpoint's totals, gaps stay gaps, partial months
// say so, comparisons are fair, and a month downloads as CSV. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-months134-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db, setRaw } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { cleanMonth, monthCsv, monthDetail, monthList } = await import('../server/months.js');
const { demoMonthData } = await import('../server/demo-months.js');
const { demoState } = await import('../server/demo.js');
const { pruneOldData } = await import('../server/privacy.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a CSV file */ }
  return { status: r.status, json, text, headers: r.headers };
};
const near = (a, b, msg) => (b == null ? assert.equal(a, b, msg) : assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} vs ${b}`));

const addTool = (adapter, name, enabled = 1) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, enabled, created_at) VALUES(?, ?, 'ok', ?, ?)").run(adapter, name, enabled, new Date().toISOString()).lastInsertRowid);
const addUsage = (id, day, source, model, u) => db.prepare(`INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, cost_usd)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, day, model, source, u.in ?? null, u.out ?? null, u.cr ?? null, u.cw ?? null, u.req ?? null, u.cost ?? null);
const now = new Date();
const dayOf = (back, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, d)).toISOString().slice(0, 10);

test('needs a sign-in; then setup', async () => {
  assert.equal((await call('GET', '/api/usage/months')).status, 401);
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  const empty = (await call('GET', '/api/usage/months')).json;
  assert.equal(empty.months.length, 12);
  assert.equal(empty.history_from, null);
  assert.ok(empty.months.every((m) => m.cost_usd === null && m.tokens === null && m.requests === null), 'nothing reported is null, not 0');
});

test('this month equals the state endpoint’s totals: tools that are on, cache tokens, the assistant counted once', async () => {
  const assistant = addTool('claude-assistant', 'Assistant');
  const codex = addTool('codex', '=Codex, "mine"');
  const off = addTool('openai', 'Off', 0);
  addUsage(assistant, dayOf(0, 1), 'app', 'claude-opus-5-5', { in: 1000, out: 200, cr: 50, cw: 25, req: 3 });
  addUsage(codex, dayOf(0, 1), 'local', 'gpt-5-codex', { in: 700, cr: 9000, req: 5 });
  addUsage(codex, dayOf(0, 1), 'webhook', 'gpt-5-codex', { out: 11, cost: 0.1 });
  addUsage(off, dayOf(0, 1), 'api', 'gpt-5', { in: 999_999, req: 999, cost: 99 });
  addUsage(assistant, dayOf(1, 1), 'app', 'claude-opus-5-5', { in: 400, req: 2 });

  const check = async () => {
    const { stats } = (await call('GET', '/api/state')).json;
    const list = (await call('GET', '/api/usage/months')).json;
    const d = (await call('GET', `/api/usage/months/${list.current}`)).json;
    for (const t of [list.months.at(-1), d.totals]) {
      near(t.cost_usd, stats.cost_mtd, 'spend');
      assert.equal(t.tokens, stats.tokens_mtd);
      assert.equal(t.requests, stats.requests_mtd);
    }
    return { stats, list, d };
  };
  assert.equal((await check()).stats.tokens_mtd, 1000 + 200 + 50 + 25 + 700 + 9000 + 11);

  const api = addTool('anthropic', 'Claude API');
  addUsage(api, dayOf(0, 1), 'api', 'claude-opus-5-5', { in: 5000, out: 500, req: 9, cost: 1.25 });
  const { stats, list, d } = await check();
  assert.equal(stats.tokens_mtd, 5500 + 9711, 'the assistant’s own tokens are in the Claude API’s now');
  assert.equal(d.tools.find((t) => t.id === assistant).counted_elsewhere, 'all');
  assert.equal(d.models.find((m) => m.model === 'claude-opus-5-5').tokens, 5500, 'models add up to the total too');
  assert.ok(!d.tools.some((t) => t.name === 'Off'));
  assert.equal(list.months.at(-2).tokens, 400, 'before the Claude API was read, the assistant’s rows are the only record');
});

test('daily totals outlive “Keep finished work for”', async () => {
  const before = (await call('GET', '/api/usage/months')).json.months;
  pruneOldData(30, Date.now() + 400 * 86_400_000);
  assert.deepEqual((await call('GET', '/api/usage/months')).json.months, before);
});

test('CSV: a row per day, tool and model, formulas defused, empty for not reported, and it adds up', async () => {
  const month = dayOf(0, 1).slice(0, 7);
  const r = await call('GET', `/api/usage/months/${month}/csv`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), new RegExp(`filename="RunFex-usage-${month}\\.csv"`));
  const lines = r.text.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines.length, 4, 'the two sources of one day, tool and model are one row');
  assert.ok(lines.includes(`${dayOf(0, 1)},"'=Codex, ""mine""",gpt-5-codex,700,11,9000,,9711,5,0.1,yes`), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes(',Assistant,') && l.endsWith(',no')));
  const empty = await call('GET', '/api/usage/months/2001-02/csv');
  assert.equal(empty.text.replace(/^\uFEFF/, '').trim().split('\r\n').length, 1);
});

test('months are checked strictly', async () => {
  const next = dayOf(-1, 1).slice(0, 7);
  for (const bad of ['2026-13', '2026-00', '2026-1', '26-01', 'latest', '2026-01-01', '1999-12', '2026-01%27', next]) {
    for (const url of [`/api/usage/months/${bad}`, `/api/usage/months/${bad}/csv`, `/api/demo/usage/months/${bad}`]) {
      const r = await call('GET', url);
      assert.equal(r.status, 400, url);
      assert.ok(r.json.error);
    }
  }
  assert.throws(() => cleanMonth(['2026-01']), /YYYY-MM/);
});

test('today’s ceiling, and none without one', async () => {
  const month = dayOf(0, 1).slice(0, 7);
  assert.equal((await call('GET', `/api/usage/months/${month}`)).json.ceiling, null);
  setRaw('settings', { monthly_ceiling_usd: 10 });
  const c = (await call('GET', `/api/usage/months/${month}`)).json.ceiling;
  assert.equal(c.usd, 10);
  near(c.pct, 13.5);
  assert.equal((await call('GET', `/api/usage/months/${dayOf(1, 1).slice(0, 7)}`)).json.ceiling.pct, null, 'no spend reported: no comparison');
});

// ── Dates, on made-up rows with a fixed clock ──
const row = (day, tokens, cost = null, extra = {}) => ({ integration_id: 1, day, model: '', source: 'local', input_tokens: tokens, output_tokens: null, cache_read_tokens: null, cache_write_tokens: null, requests: null, cost_usd: cost, ...extra });
const data = (rows) => ({ tools: [{ id: 1, adapter: 'codex', name: 'Codex' }], rows, firsts: rows.length ? [{ id: 1, day: rows.map((r) => r.day).sort()[0], api_day: null }] : [], ceiling: null });
const at = (s) => new Date(`${s}T12:00:00Z`);

test('this month is compared with the same days of the last one', () => {
  const d = monthDetail(data([row('2026-11-01', 100), row('2026-11-10', 100), row('2026-11-11', 5000), row('2026-12-02', 300)]), '2026-12', at('2026-12-10'));
  assert.equal(d.previous.to, '2026-11-10');
  assert.equal(d.previous.totals.tokens, 200);
  assert.equal(d.previous.change.tokens.pct, 50);
  assert.equal(d.previous.whole, false);
  assert.equal(d.previous.change.cost_usd, null);
  // An earlier month is compared whole; a shorter one is used up entirely.
  assert.equal(monthDetail(data([row('2026-10-01', 1), row('2026-11-30', 1)]), '2026-11', at('2026-12-10')).previous.to, '2026-10-31');
  const mar = monthDetail(data([row('2026-02-01', 1), row('2026-02-28', 1), row('2026-03-31', 4)]), '2026-03', at('2026-03-31'));
  assert.deepEqual([mar.previous.to, mar.previous.whole, mar.previous.totals.tokens], ['2026-02-28', true, 2]);
  assert.equal(monthDetail(data([row('2025-12-05', 2), row('2026-01-05', 4)]), '2026-01', at('2026-02-01')).previous.month, '2025-12');
});

test('no percentage from zero, from nothing, or from a month that was only partly covered', () => {
  const pct = (rows) => monthDetail(data(rows), '2026-11', at('2026-12-10')).previous.change.tokens;
  assert.deepEqual(pct([row('2026-10-01', 0), row('2026-11-01', 5)]), { diff: 5, pct: null });
  assert.equal(pct([row('2026-11-01', 5)]), null);
  assert.deepEqual(pct([row('2026-10-14', 5), row('2026-11-01', 10)]), { diff: 5, pct: null });
});

test('a month the history starts in says from which day; gaps in between are null', () => {
  const all = data([row('2026-09-14', 5, 0), row('2026-12-01', 7)]);
  const list = monthList(all, at('2026-12-10'));
  assert.equal(list.months[0].month, '2026-01');
  const by = Object.fromEntries(list.months.map((m) => [m.month, m]));
  assert.equal(by['2026-09'].partial_from, '2026-09-14');
  assert.equal(by['2026-09'].cost_usd, 0, 'a reported zero stays zero');
  assert.equal(by['2026-10'].tokens, null);
  assert.equal(by['2026-12'].partial_from, null);
  assert.equal(monthList(data([row('2026-09-01', 5)]), at('2026-12-10')).months[8].partial_from, null);
  const gap = monthDetail(all, '2026-10', at('2026-12-10'));
  assert.deepEqual([gap.days_with_data, gap.busiest_day, gap.tools.length], [0, null, 0]);
});

test('the busiest day is by tokens, or by spend when nothing reports tokens', () => {
  const t = monthDetail(data([row('2026-11-02', 5, 9), row('2026-11-03', 8, 1)]), '2026-11', at('2026-12-10')).busiest_day;
  assert.deepEqual([t.day, t.by], ['2026-11-03', 'tokens']);
  const c = monthDetail(data([row('2026-11-02', null, 9), row('2026-11-03', null, 1)]), '2026-11', at('2026-12-10')).busiest_day;
  assert.deepEqual([c.day, c.by], ['2026-11-02', 'cost_usd']);
});

test('the demo agrees with its own totals on any day, and writes nothing', async () => {
  const rows = () => db.prepare('SELECT COUNT(*) AS n FROM usage_daily').get().n;
  const n = rows();
  for (const day of ['2026-12-26', '2026-12-01', '2026-03-31', '2028-02-29']) {
    const t = at(day);
    const { stats } = demoState(t);
    const d = monthDetail(demoMonthData(t), day.slice(0, 7), t);
    near(d.totals.cost_usd, stats.cost_mtd, day);
    near(d.totals.tokens, stats.tokens_mtd, day);
    near(d.totals.requests, stats.requests_mtd, day);
    assert.equal(monthList(demoMonthData(t), t).months.filter((m) => m.tokens == null).length, 4);
    assert.match(monthCsv(demoMonthData(t), day.slice(0, 7), t), /Claude Code/);
  }
  assert.equal((await call('GET', '/api/demo/usage/months')).json.demo, true);
  assert.match((await call('GET', `/api/demo/usage/months/${dayOf(0, 1).slice(0, 7)}/csv`)).headers.get('content-disposition'), /-demo\.csv"/);
  assert.equal(rows(), n);
});
