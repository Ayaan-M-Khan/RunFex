import { AdapterError, addDays, sumNullable } from '../util.js';
import { readLimitedText } from '../http-limits.js';

const BASE = 'https://api.openai.com/v1/organization';
const dayOfUnix = (s) => new Date(s * 1000).toISOString().slice(0, 10);

/** `input_tokens` includes cached tokens, so cached ones are split out to avoid counting them twice. */
export function mapUsageBuckets(buckets) {
  const out = [];
  for (const b of buckets) {
    for (const r of b.results ?? []) {
      const cached = r.input_cached_tokens ?? null;
      out.push({
        day: dayOfUnix(b.start_time),
        model: r.model ?? '(all models)',
        input_tokens: r.input_tokens == null ? null : Math.max(0, r.input_tokens - (cached ?? 0)),
        cache_read_tokens: cached,
        output_tokens: r.output_tokens ?? null,
        requests: r.num_model_requests ?? null,
      });
    }
  }
  return out;
}

/** Costs are reported per day without a model breakdown. A day with no costs is a reported zero; a cost without an amount isn't. */
export function mapCostBuckets(buckets) {
  return buckets.map((b) => ({
    day: dayOfUnix(b.start_time),
    model: '',
    cost_usd: b.results?.length ? sumNullable(b.results.map((r) => (r.amount?.value == null ? null : Number(r.amount.value)))) : 0,
  }));
}

async function getPages(path, params, key, fetchImpl = fetch) {
  const out = [];
  let page = null;
  for (let i = 0; i < 50; i++) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) qs.append(k, String(v));
    if (page) qs.set('page', page);
    let res;
    try {
      // A stuck connection gives up after 30 s, and the key is never sent on to another address.
      res = await fetchImpl(`${BASE}${path}?${qs}`, { headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new AdapterError('Could not reach api.openai.com. Check the network connection.', 'offline');
    }
    if (res.status === 401 || res.status === 403)
      throw new AdapterError('OpenAI rejected the key. Usage and costs need an Admin key (sk-admin…) from your organization settings.', 'key');
    if (res.status === 429) throw new AdapterError('OpenAI rate-limited the request. It will retry on the next sync.', 'limit');
    if (!res.ok) {
      const body = await readLimitedText(res, 64 * 1024).catch(() => '');
      throw new AdapterError(`OpenAI returned an error (${res.status}): ${body.slice(0, 200)}`, 'server');
    }
    let json;
    try {
      json = JSON.parse(await readLimitedText(res, 16 * 1024 * 1024));
    } catch {
      throw new AdapterError('OpenAI sent a reply that couldn’t be read. It will retry on the next sync.', 'reply');
    }
    out.push(...(json.data ?? []));
    if (!json.has_more || !json.next_page) break;
    page = json.next_page;
  }
  return out;
}

export default {
  id: 'openai',
  name: 'OpenAI API',
  vendor: 'OpenAI',
  kind: 'api',
  description: 'Completions token usage by model and daily cost for your OpenAI organization.',
  credential: {
    label: 'Admin key',
    placeholder: 'sk-admin-…',
    help: 'Create one in the OpenAI platform under Organization → Admin keys.',
  },
  capabilities: { usage: 'api', cost: 'api', limits: 'manual', tasks: 'webhook', control: 'none' },
  notes: [
    'Usage comes from the organization Usage API (completions) and cost from the Costs API, which reports whole days without a per-model split.',
    'ChatGPT Plus, Pro and Team message limits are not available through any OpenAI API.',
    'The limit shown is the monthly budget you set here.',
    'Tasks appear only if your own agents report them with this tool’s ingest token.',
  ],

  async test({ secret, fetchImpl }) {
    await getPages('/usage/completions', { start_time: Math.floor(addDays(new Date(), -1) / 1000), limit: 1 }, secret, fetchImpl);
    return { ok: true, detail: 'Connected.' };
  },

  async sync({ secret, since, fetchImpl }) {
    const start = Math.floor(since.getTime() / 1000);
    const usage = await getPages(
      '/usage/completions',
      { start_time: start, bucket_width: '1d', group_by: 'model', limit: 31 },
      secret,
      fetchImpl,
    );
    const costs = await getPages('/costs', { start_time: start, bucket_width: '1d', limit: 31 }, secret, fetchImpl);
    return { rows: [...mapUsageBuckets(usage), ...mapCostBuckets(costs)], dataRefreshedAt: null };
  },
};
