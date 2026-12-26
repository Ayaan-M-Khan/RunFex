/**
 * Sample work for Statistics in the demo: made-up runs, ratings and routing choices, one by one, in the shape period.js
 * reads. "Over time", Your week, Activity and How your AIs perform all count these same runs, so their figures agree.
 * It starts when the demo's usage does (demo-months.js). Nothing is random and nothing is stored.
 */
import { demoMonthData } from './demo-months.js';
import { demoProjects } from './demo.js';
import { addDays, startOfUtcDay, utcDay } from './util.js';

const MIN = 60_000;
const DAY = 86_400_000;
const NEWS = 2; // ids and names as on the demo's Automations page
const REPORT = 1;
const TIDY = 3;
const NAMES = { [REPORT]: 'Weekly AI usage report', [NEWS]: 'Morning AI news', [TIDY]: 'Tidy the project README' };
const ORIGIN = { 'claude-code': 'local', codex: 'local', 'copilot-cli': 'local', 'custom-agent': 'webhook' };

/** The same whole number for the same day and run, spread evenly enough to pick things by. */
const pick = (day, i, of) => {
  let h = Math.imul(day * 31 + i * 7 + 11, 2_654_435_761);
  h = Math.imul(h ^ (h >>> 15), 2_246_822_519);
  return ((h ^ (h >>> 13)) >>> 0) % of;
};

/** What an AI team or Ask all kept of its steps, one after the other, ending when the task did. */
function detailOf(mode, folder, failed, end, ms, asked) {
  const steps = mode === 'compare'
    ? [...['claude-code', 'codex', 'copilot-cli'].map((engine) => [`answer-${engine}`, 'Answer', engine, 0.7]), ['merge', 'Combine', 'claude-code', 0.3]]
    : [['plan', 'Plan', 'codex', 0.15], ['build', 'Build', 'claude-code', 0.6], ['review', 'Review', 'codex', 0.25]];
  let at = 0;
  return JSON.stringify({ mode, folder, stages: steps.map(([key, label, engine, share]) => {
    if (failed && key === 'review') return { key, label, engine, status: 'pending' };
    const from = end - ms + (mode === 'compare' && key !== 'merge' ? 0 : at);
    at = from - (end - ms) + ms * share;
    return { key, label, engine, status: failed && key === 'build' ? 'failed' : 'done', started_at: new Date(from).toISOString(), finished_at: new Date(from + ms * share).toISOString(),
      ...(key === 'review' ? { verdict: asked ? 'changes' : 'approve' } : {}) };
  }) });
}

function runsOf(day, now) {
  const n = Date.parse(`${day}T00:00:00Z`) / DAY;
  const week = new Date(n * DAY).getUTCDay();
  const weekend = week === 0 || week === 6;
  const [site, billing, handbook] = ['website', 'billing-service', 'handbook'].map((name) => `C:\\Users\\alex\\projects\\${name}`);
  const count = weekend ? pick(n, 0, 2) : 2 + pick(n, 0, 4);
  return Array.from({ length: count }, (_, i) => {
    const auto = weekend ? null : i === 0 ? NEWS : i === 1 && week === 1 ? REPORT : i === 1 && week === 5 ? TIDY : null;
    const kind = pick(n, i + 10, 100);
    const mode = auto === NEWS ? 'compare' : auto === TIDY || (!auto && kind < 24) ? 'team' : null;
    const runner = mode ? 'team' : auto === REPORT || kind < 60 ? 'claude-code' : kind < 86 ? 'codex' : 'copilot-cli';
    const failed = auto !== NEWS && pick(n, i + 20, 14) === 0;
    const where = pick(n, i + 30, 10);
    const folder = auto === TIDY ? site : mode === 'compare' || auto || where > 7 ? null : where < 4 ? site : where < 7 ? billing : handbook;
    const [least, spread] = mode === 'team' ? [8, 9] : mode ? [1.6, 1.4] : { 'claude-code': [2.5, 5], codex: [1.4, 2.4], 'copilot-cli': [0.4, 0.8] }[runner];
    const ms = Math.round((least + (spread * pick(n, i + 40, 100)) / 100) * MIN);
    // Nothing has finished later than now, and today's runs stay today's.
    const end = Math.max(n * DAY + 1, Math.min(n * DAY + (8 + 2 * i) * 60 * MIN + pick(n, i + 50, 90) * MIN, now.getTime() - (count - i) * MIN));
    return { id: n * 10 + i, status: failed ? 'failed' : 'completed', runner, outcome: null, folder, automation: auto, finished_at: new Date(end).toISOString(), started_at: new Date(end - ms).toISOString(),
      detail: mode ? detailOf(mode, folder, failed, end, ms, pick(n, i + 60, 4) === 0) : null };
  });
}

/** Ratings, matching "What your ratings taught Automatic" (demo.js): how many days ago, of whose work, Good or not. */
const RATED = [[0, 'claude-code', 1], [0, 'codex', 1], [0, 'claude-code', -1], [0, 'copilot-cli', 1], [1, 'codex', -1], [1, 'claude-code', 1], [2, 'codex', 1], [3, 'claude-code', 1], [4, 'claude-code', 1],
  [9, 'codex', 1], [10, 'claude-code', 1], [12, 'claude-code', 1], [13, 'copilot-cli', 1]];
/** Kinds of request and the AIs Automatic chose, over 30 days (demoStats in demo.js shows the same ones). */
export const ASKED = [['code', 21], ['writing', 13], ['planning', 9], ['debug', 7], ['quick', 5], ['research', 3]];
export const SENT = { code: { 'claude-code': 13, codex: 8 }, writing: { 'claude-code': 9, 'copilot-cli': 4 }, planning: { 'claude-code': 5, codex: 4 }, debug: { 'claude-code': 4, codex: 3 }, quick: { 'copilot-cli': 5 }, research: { codex: 2, 'copilot-cli': 1 } };

export function demoSource(now = new Date()) {
  const usage = demoMonthData(now);
  const adapterOf = new Map(usage.tools.map((t) => [t.id, t.adapter]));
  const rows = usage.rows.map((r) => ({ ...r, source: ORIGIN[adapterOf.get(r.integration_id)] ?? 'api' }));
  const first = usage.firsts.map((f) => f.day).sort()[0];
  const today = startOfUtcDay(now);
  const runs = [];
  for (let d = new Date(`${first}T00:00:00Z`); d <= today; d = addDays(d, 1)) runs.push(...runsOf(utcDay(d), now));
  const ratings = RATED.map(([ago, engine, value]) => ({ day: utcDay(addDays(today, -ago)), engine, value }));
  const totals = (key, list) => [...new Set(list.map((r) => r[key]))].map((k) => ({ [key]: k, up: list.filter((r) => r[key] === k && r.value > 0).length, down: list.filter((r) => r[key] === k && r.value < 0).length }));
  // A good rating belongs to that AI's latest task by then, while there is one; the rest were of chat replies.
  const free = new Set(runs.filter((r) => r.status === 'completed'));
  const ofTasks = ratings.flatMap((r) => {
    const task = r.value > 0 && [...free].findLast((t) => t.finished_at.slice(0, 10) <= r.day && t.runner === r.engine);
    if (!task) return [];
    free.delete(task);
    return [{ id: task.id, value: r.value }];
  });
  const picks = Object.entries(SENT).flatMap(([category, by]) => Object.entries(by).flatMap(([engine, n]) => Array.from({ length: n }, () => ({ category, engine }))));
  return {
    work: (from, before) => runs.filter((t) => t.finished_at.slice(0, 10) >= from && t.finished_at.slice(0, 10) < before),
    usage: (from, to) => rows.filter((r) => r.day >= from && r.day <= to),
    tools: () => usage.tools,
    firsts: () => usage.firsts,
    sessions: (from) => demoProjects(now).projects.flatMap((p) => p.items.filter((i) => i.kind === 'session').map((i) => ({ folder: p.folder, updated_at: i.last_at, session_tokens: i.tokens }))).filter((s) => s.updated_at.slice(0, 10) >= from),
    automations: () => Object.entries(NAMES).map(([id, name]) => ({ id: Number(id), name })),
    automationRuns: () => runs.filter((t) => t.automation).map((t) => ({ a: t.automation, t: t.id })),
    taskRatings: () => totals('id', ofTasks),
    ratings: (from, before) => totals('engine', ratings.filter((r) => r.day >= from && r.day < before)),
    // The same 58 choices every 30 days, spread over the days.
    routes: () => picks.map((p, i) => ({ ...p, at: addDays(now, -((i * 17) % 30)).toISOString() })),
    firstWork: () => first,
    keep: () => null,
  };
}
