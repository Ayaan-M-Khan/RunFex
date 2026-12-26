/** Sample figures for "Over time" on Statistics in the demo, in the shape buildPeriod() returns (period.js). Made up. */
import { addDays, startOfUtcDay, utcDay } from './util.js';

const MIN = 60_000;
const work = (runs, failed, median, mean) => ({ runs, ok: runs - failed, failed, stopped: 0, success_pct: runs ? (100 * (runs - failed)) / runs : null, failed_pct: runs ? (100 * failed) / runs : null, median_ms: median * MIN, mean_ms: mean * MIN });

export function demoPeriod({ days, project }, now = new Date()) {
  const end = addDays(startOfUtcDay(now), 1);
  const start = addDays(end, -days);
  const k = { 7: 0.27, 30: 1, 90: 2.8, 365: 7 }[days];
  const n = (x) => Math.max(1, Math.round(x * k));
  const step = days <= 30 ? 1 : days <= 90 ? 7 : null;
  const points = [];
  for (let d = start; d < end;) {
    const next = step ? addDays(d, step) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const i = points.length;
    const size = step === 1 ? 1 : step === 7 ? 6 : 22;
    points.push({ from: utcDay(d), to: utcDay(addDays(next < end ? next : end, -1)), completed: (1 + ((i * 7) % 4)) * size, failed: i % 5 === 3 ? size : 0 });
    d = next;
  }
  const completed = points.reduce((a, p) => a + p.completed, 0);
  const failed = points.reduce((a, p) => a + p.failed, 0);
  const usage = project ? { tokens: null, requests: null, cost_usd: null } : { tokens: n(167_500_000), requests: n(40_016), cost_usd: n(6120) / 100 };
  const projects = [['C:\\Projects\\website', 21, 2, 4.4, 6.1, 11, 38_400_000], ['C:\\Projects\\invoices-api', 12, 1, 6.2, 8.8, 7, 21_100_000], ['C:\\Projects\\notes', 4, 0, 1.6, 1.9, 2, 1_900_000]]
    .map(([folder, r, f, med, avg, s, t]) => ({ folder, name: folder.split('\\').at(-1), ...work(n(r), Math.min(n(r), f), med, avg), sessions: n(s), session_tokens: n(t) }));
  const month = (i) => utcDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))).slice(0, 7);
  const monthRuns = [46, 61, 52, 38, 29, 17];
  return {
    demo: true, days, from: utcDay(start), to: utcDay(addDays(end, -1)), project,
    previous: { from: utcDay(addDays(start, -days)), to: utcDay(addDays(start, -1)) },
    history_from: utcDay(addDays(start, -days)), comparable: true, kept_days: null,
    projects_list: projects.map(({ folder, name, runs }) => ({ folder, name, n: runs })),
    totals: { ...work(completed + failed, failed, 3.4, 5.2), rated_good: n(11), rated_poor: n(2), ...usage },
    before: { ...work(Math.round((completed + failed) * 0.8), Math.round(failed * 1.4), 3.9, 5.6), rated_good: n(7), rated_poor: n(3), tokens: usage.tokens && Math.round(usage.tokens * 0.86), requests: usage.requests && Math.round(usage.requests * 0.9), cost_usd: usage.cost_usd && usage.cost_usd * 0.88 },
    trend: { unit: step === 1 ? 'day' : step ? 'week' : 'month', points },
    ais: [['claude-code', 'Claude Code', 'Anthropic', 52, 3, 4.2, 6, 6, 1], ['codex', 'Codex', 'OpenAI', 36, 2, 2.1, 3.3, 3, 1], ['copilot-cli', 'GitHub Copilot', 'GitHub', 15, 1, 0.7, 0.9, 2, 0]]
      .map(([id, name, vendor, r, f, med, avg, up, down]) => ({ id, name, label: name, vendor, ...work(n(r), Math.min(n(r), f), med, avg), rated_good: up, rated_poor: down })),
    projects: project ? projects.filter((p) => p.folder === project) : projects,
    automations: [['Morning summary', 22, 1, 1.2, 1.4], ['Weekly dependency check', 4, 0, 7.5, 7.9]].map(([name, r, f, med, avg], i) => ({ id: i + 1, name, ...work(n(r), Math.min(n(r), f), med, avg), rated_good: 2 - i, rated_poor: 0, last_at: addDays(now, -1 - i * 3).toISOString() })),
    teams: [{ mode: 'team', name: 'AI team', ...work(n(7), 1, 11, 14), rated_good: 4, rated_poor: 1, reviewed: n(6), passed: n(4), fails_at: { step: 'Build', n: 1 } }, { mode: 'compare', name: 'Ask all', ...work(n(4), 0, 2.4, 2.6), rated_good: 1, rated_poor: 0, reviewed: 0, passed: 0, fails_at: null }],
    tools: project ? [] : [[7, 'Claude Code', 'claude-code', 'Anthropic', 96_200_000, 21_400, null], [8, 'Codex', 'codex', 'OpenAI', 31_400_000, 9_800, null], [1, 'Claude API', 'anthropic', 'Anthropic', 22_100_000, 5_100, 38.2], [2, 'OpenAI API', 'openai', 'OpenAI', 12_600_000, 3_700, 23]]
      .map(([id, name, adapter, vendor, tokens, requests, cost]) => ({ id, name, adapter, vendor, in_plan: cost == null, tokens: n(tokens), requests: n(requests), cost_usd: cost == null ? null : cost * k, before: { tokens: n(tokens * 0.86), requests: n(requests * 0.9), cost_usd: cost == null ? null : cost * k * 0.9 }, counted_elsewhere: false })),
    months: monthRuns.map((r, i) => ({ month: month(i), current: i === 0, ...work(r, Math.round(r / 14), 3 + i / 4, 5 + i / 3), tokens: project ? null : (167 - i * 21) * 1_000_000, requests: project ? null : 40_016 - i * 5_000, cost_usd: project ? null : 61.2 - i * 8, runs_change: i < 5 ? r - monthRuns[i + 1] : r })),
  };
}
