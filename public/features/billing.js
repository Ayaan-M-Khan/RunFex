/**
 * How an AI app on this computer is signed in, in words, and whether its use comes out of a plan or is billed per use.
 * The methods are the ones the apps report themselves (statusCheck in server/adapters/local.js). PER_USE matches the one in
 * server/provider-rules.js.
 */
const NAMES = {
  api_key: 'an API key', api_key_helper: 'an API key', 'API key': 'an API key', 'gemini-api-key': 'an API key',
  third_party: 'a cloud provider', 'Amazon Bedrock': 'Amazon Bedrock', gateway: 'a gateway', 'access token': 'an access token', 'Vertex AI': 'Vertex AI', 'vertex-ai': 'Vertex AI', oauth_token: 'a sign-in token',
};
const PER_USE = new Set(['api_key', 'api_key_helper', 'API key', 'gemini-api-key', 'third_party', 'Vertex AI', 'vertex-ai', 'Amazon Bedrock', 'gateway']);

export const methodName = (method) => (Object.hasOwn(NAMES, method ?? '') ? NAMES[method] : method);

/** 'plan', 'use' (billed to an API key or cloud account), or null when that isn't known: not signed in, a sign-in
 *  that could be either, or not an app on this computer. */
export function billing(tool) {
  if (tool?.kind !== 'local' || !tool.account) return null;
  const { method } = tool.account;
  if (PER_USE.has(method)) return 'use';
  return method === 'oauth_token' ? null : 'plan'; // Claude Code says this for a plan's token and for a gateway's
}

/** AIs that a sign-in rules out for AI teams and Ask all (server/provider-rules.js) aren't counted in there. */
export const teamReady = (engines = []) => engines.filter((e) => e.ready && !e.not_for?.team);

const words = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');

/**
 * The question before an AI billed per use is used, and the card in Settings with what you've said yes to. The server asks for it
 * (server/provider-rules.js) and starts nothing until the page sends the request again with your yes. `h.ask`: the dialog.
 */
export function createBilling(h) {
  const { S, esc, ICON } = h;
  const save = async (body) => {
    const view = await h.api('/api/billing', { method: 'PUT', body });
    if (S.data && !S.data.demo) S.data.billing = view;
  };
  return {
    /** Resolves to whether to go on. `b`: { engines: [{ id, label, company }], team }. */
    async confirm(b) {
      const names = words(b.engines.map((e) => e.label));
      const one = b.engines.length === 1;
      let always = false;
      const go = await h.ask(`Use ${names}, billed per use?`, `<p>${esc(names)} ${one ? 'is' : 'are'} signed in with an API key or a cloud account, so each request costs money. ${esc(words([...new Set(b.engines.map((e) => e.company).filter(Boolean))]))} or your cloud provider bills your own account; RunFex charges nothing.</p>
        ${b.team ? '<p>An AI team or Ask all sends several requests, so it costs more than one question. You’re asked each time.</p>'
          : `<label class="check"><input type="checkbox" name="always"> Don’t ask again for ${esc(names)} when I start one request or task</label>`}
        <p class="muted small">RunFex can’t tell the price before it runs. Set a spending limit with the provider if you want one.</p>`,
      [['', 'Cancel'], ['ok', 'Use it', 'primary']], (box) => (always = Boolean(box.querySelector('[name="always"]')?.checked)));
      if (go !== 'ok') return false;
      if (always) for (const e of b.engines) await save({ engine: e.id, ok: true });
      return true;
    },

    /** The card in Settings. */
    settingsCard(d, dis) {
      const ok = d.billing ?? { engines: [], summary: false };
      const paid = (d.engines ?? []).filter((e) => e.per_use || ok.engines.includes(e.id));
      const held = (d.engines ?? []).filter((e) => e.not_for?.scheduled || e.not_for?.team);
      return `<section class="card span-2" id="set-billing" tabindex="-1"><div class="card-head">${ICON.chart}<h3>AIs billed per use</h3></div>
        <p class="muted small">An AI signed in with an API key or a cloud account costs money for each request. RunFex asks before it uses one, and never moves work from a plan to one by itself. AI teams and Ask all ask every time, and each automation has its own switch.</p>
        ${paid.map((e) => `<label class="switch"><span><span class="switch-label">Use ${esc(e.label)} without asking</span><span class="faint small">For chat messages and tasks you start yourself.</span></span><input type="checkbox" data-action-change="billing-ok" data-engine="${esc(e.id)}" ${ok.engines.includes(e.id) ? 'checked' : ''} ${dis}></label>`).join('')
          || '<p class="faint small">None of your connected AIs is billed per use.</p>'}
        <label class="switch"><span><span class="switch-label">Let the daily summary use an AI billed per use</span><span class="faint small">It’s written by itself every few hours. Off: a plan that covers this writes it, or it’s built on this computer without AI.</span></span><input type="checkbox" data-action-change="billing-ok" data-summary="1" ${ok.summary ? 'checked' : ''} ${dis}></label>
        ${held.length ? `<div class="lineup-label">What your plans aren’t used for</div><ul class="small billing-held">${held.map((e) => `<li>${esc(e.not_for.scheduled ?? e.not_for.team)}${e.not_for.scheduled && e.not_for.team ? ' The same goes for AI teams and Ask all.' : ''}</li>`).join('')}</ul>` : ''}</section>`;
    },

    /** A switch of the card. false: not one of these. */
    change(el) {
      if (el.dataset.actionChange !== 'billing-ok') return false;
      save(el.dataset.summary ? { summary: el.checked } : { engine: el.dataset.engine, ok: el.checked }).then(() => h.toast('Saved')).catch((err) => {
        el.checked = !el.checked;
        h.toast(err.message, true);
      });
      return true;
    },
  };
}
