/**
 * Which usage counts toward totals. Every page that adds tokens or requests across tools goes through here, so they
 * agree: tools that are on, and the assistant's own Claude requests once (countedOnce below).
 */
import { db } from './db.js';
import { utcDay } from './util.js';

/**
 * The tools whose tokens and requests add up to the totals, out of those that are on. The assistant's own Claude
 * requests are also in an Anthropic Admin integration's figures; count them once. `counting` below applies the same rule to other periods.
 */
export function countedOnce(enabled) {
  const hasAnthropicApi = enabled.some((t) => t.adapter === 'anthropic');
  return enabled.filter((t) => !(hasAnthropicApi && t.adapter === 'claude-assistant'));
}

const ON = 'integration_id IN (SELECT id FROM integrations WHERE enabled = 1)';

export const enabledTools = () => db.prepare('SELECT id, adapter, name, enabled FROM integrations WHERE enabled = 1 ORDER BY id').all();

/** The first day each tool that's on reported anything, and the first one its own provider's report covers. */
export const firstDays = () => db.prepare(`SELECT integration_id AS id, MIN(day) AS day, MIN(CASE WHEN source = 'api' THEN day END) AS api_day FROM usage_daily
    WHERE ${ON} AND COALESCE(input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, cost_usd) IS NOT NULL GROUP BY integration_id`).all();

/** Usage of tools that are on, over these UTC days (both included). */
export const usageBetween = (from, to) => db.prepare(`SELECT * FROM usage_daily WHERE day >= ? AND day <= ? AND ${ON} ORDER BY day, integration_id, model`).all(from, to);

/**
 * Whether a row's tokens and requests count toward totals. While the Claude API is connected, the assistant's own
 * requests are in that tool's figures too. This month follows the state endpoint exactly; in earlier months they are
 * left out only from the first day the Claude API was read, since before it the assistant's rows are the only record.
 */
export function counting({ tools, firsts }, now = new Date()) {
  const counted = new Set(countedOnce(tools).map((t) => t.id));
  const twice = new Set(tools.filter((t) => t.adapter === 'anthropic').map((t) => t.id));
  const since = [`${utcDay(now).slice(0, 7)}-01`, ...firsts.filter((f) => twice.has(f.id) && f.api_day).map((f) => f.api_day)].sort()[0];
  return (r) => counted.has(r.integration_id) || r.day < since;
}
