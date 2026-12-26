/** "Coming up" on the Automations page: what runs on its schedule today and in the 6 days after, grouped by day. */
import { nextRun } from './automations.js';

const DAYS_SHOWN = 7;
const pad = (n) => String(n).padStart(2, '0');

/**
 * `automations`: as listAutomations() gives them. Each one starts from the next run it really has, so a run you skipped
 * isn't listed. An hourly one is a single line a day, from its first run that day. Empty days are left out.
 */
export function comingUp(automations, { paused = false, now = new Date() } = {}) {
  if (paused) return [];
  const days = Array.from({ length: DAYS_SHOWN }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { start, end: new Date(now.getFullYear(), now.getMonth(), now.getDate() + i + 1), runs: [] };
  });
  const end = days.at(-1).end;
  for (const a of automations) {
    if (!a.enabled || !a.next_run_at) continue;
    const due = new Date(a.next_run_at);
    // One that's due this minute is about to start: list what comes after it.
    const first = due > now ? due : nextRun(a.schedule, now);
    const hourly = a.schedule.every === 'hour';
    for (let at = first; at && at < end;) {
      const day = days.find((d) => at >= d.start && at < d.end);
      day.runs.push({ id: a.id, name: a.name, mode: a.mode, at: at.toISOString(), time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, hourly });
      at = nextRun(a.schedule, hourly ? new Date(day.end.getTime() - 1) : at);
    }
  }
  return days.map((d, i) => ({
    date: `${d.start.getFullYear()}-${pad(d.start.getMonth() + 1)}-${pad(d.start.getDate())}`,
    label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    // Hourly lines go last: they aren't at one time.
    runs: d.runs.sort((x, y) => x.hourly - y.hourly || x.at.localeCompare(y.at) || x.id - y.id),
  })).filter((d) => d.runs.length);
}
