/**
 * Which AI the assistant, background tasks and the daily summary run through. A signed-in app on this computer
 * (Claude Code, Codex, Gemini CLI) needs no API key; the Claude API engine uses the key from Settings.
 */
import { db, getSettings } from './db.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { hasClaudeApi } from './claude.js';
import { DisclosureError, refusal, whyNone } from './sending.js';
import { HttpError } from './util.js';
import { routeTask } from './router.js';
import { profileFor } from './profiles.js';
import { billedPerUse, nobody, signInRefusal, unagreed } from './provider-rules.js';

const ORDER = ['claude-code', 'claude-api', 'codex', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli'];

const NOT_READY = {
  missing: (n) => `${n} isn’t installed on this computer.`,
  signin: (n) => `${n} isn’t signed in.`,
  pending: (n) => `Still checking ${n}.`,
  error: (n) => `${n} has a problem. Open it in the sidebar to see what’s wrong.`,
};

/**
 * Every AI, and whether it's ready to use: connected, signed in, and allowed (in `folder`, if the work is in one).
 * One that's only held back by your settings has `held`: true and says so in `reason`. `uses`: what the work is, when its
 * sign-in has to cover more than work you start yourself (provider-rules.js); one held back by that has `rule`: true.
 * `billed`: false when what runs by itself may not use AIs billed per use.
 */
export function listEngines({ folder = null, uses = [], billed = null } = {}) {
  const ints = db.prepare('SELECT id, adapter, enabled, status, last_error FROM integrations').all();
  const out = LOCAL_ADAPTERS.map((a) => {
    const i = ints.find((x) => x.adapter === a.id);
    const ready = Boolean(i?.enabled && i.status === 'ok');
    return {
      id: a.id,
      label: a.engine.label,
      via: a.engine.via,
      vendor: a.vendor,
      kind: 'cli',
      tools: a.engine.mcp !== false,
      git: Boolean(a.engine.gitAccess),
      read_only: Boolean(a.engine.readOnly),
      confined: Boolean(a.engine.confined),
      integration_id: i?.id ?? null,
      ready,
      reason: ready ? null : !i ? `Connect ${a.name} first.` : !i.enabled ? `${a.name} is turned off.`
        : i.status === 'error' && i.last_error ? i.last_error : (NOT_READY[i.status] ?? NOT_READY.error)(a.name),
    };
  });
  const api = hasClaudeApi();
  out.push({ id: 'claude-api', label: 'Claude API', via: 'your Claude API key', vendor: 'Anthropic', kind: 'api', tools: true, git: false, read_only: false, confined: false, integration_id: null, ready: api, reason: api ? null : 'Add a Claude API key in Settings.' });
  for (const e of out) {
    const why = refusal(e.id, folder);
    if (why && e.ready) Object.assign(e, { ready: false, held: true, reason: why });
    e.per_use = e.ready && billedPerUse(e.id);
    if (!e.ready || !uses.length) continue;
    const no = signInRefusal(e.id, uses);
    const ask = no ? null : unagreed(e.id, uses, billed);
    if (no || ask) Object.assign(e, { ready: false, rule: true, unagreed: Boolean(ask), reason: no ?? ask });
  }
  return out.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

/** The AI the project in this folder prefers, or null (profiles.js). */
export const projectEngine = (folder) => profileFor(folder)?.engine ?? null;

/**
 * The engine to use: the one asked for, the one the project prefers while it can take the work, the one chosen in Settings, or, on Automatic, the best AI for this request
 * (router.js) when there's text to judge by, else the first that is ready. Throws a readable error.
 * A routed engine carries `route`: { category, label, why, by }.
 */
export function chooseEngine(id, { text = null, needsTools = false, needsFiles = false, needsGit = false, exclude = [], folder = null, isolation = null, uses = [], billed = null } = {}) {
  const want = id ?? getSettings().assistant_engine ?? 'auto';
  const list = listEngines({ folder, uses, billed });
  // Your own settings come before "connect an AI": it is connected, just not allowed here.
  const heldBack = () => {
    const why = whyNone(list.filter((x) => x.ready || x.held).map((x) => x.id), folder);
    return why && new DisclosureError(why);
  };
  // AIs that can't be kept to read only, or to a separate copy, aren't asked to be.
  const left = needsFiles && isolation ? [...exclude, ...list.filter((e) => !(isolation === 'read' ? e.read_only : e.confined)).map((e) => e.id)] : exclude;
  const prefer = id == null ? projectEngine(folder) : null;
  const routing = { needsTools, needsFiles, needsGit, exclude: left, folder, prefer, uses, billed };
  const routed = (r) => ({ ...r.engine, route: { category: r.category, label: r.label, why: r.why, by: r.by } });
  if (want !== 'auto' && prefer && text) {
    // The project's AI comes before your general one, which takes over when it can't.
    const r = routeTask(text, routing);
    if (r?.by === 'project') return routed(r);
  }
  if (want !== 'auto') {
    const e = list.find((x) => x.id === want);
    if (!e) throw new HttpError(400, 'That assistant isn’t available.');
    if (!e.ready) throw e.held ? new DisclosureError(e.reason) : e.rule ? nobody([e]) : new HttpError(400, e.reason);
    return e;
  }
  if (text) {
    const r = routeTask(text, routing);
    if (r) return routed(r);
    const held = heldBack();
    if (held) throw held;
    const rules = nobody(list.filter((x) => (!needsFiles || x.kind === 'cli') && (!needsGit || x.git)));
    if (rules) throw rules;
    if (needsGit) throw new HttpError(400, 'Git work needs GitHub Copilot or Claude Code connected and signed in on this computer.');
    if (needsFiles && isolation) throw new HttpError(400, isolation === 'read' ? 'Read only needs Claude Code, Codex or GitHub Copilot connected and signed in on this computer.' : 'Working in a separate copy needs Claude Code, Codex, Gemini CLI or GitHub Copilot connected and signed in on this computer.');
    if (needsFiles) throw new HttpError(400, 'Working in a folder needs an AI app on this computer: Claude Code, Codex, Gemini, GitHub Copilot or Cursor.');
  }
  const e = list.find((x) => x.ready);
  if (!e) throw heldBack() ?? nobody(list) ?? new HttpError(400, 'To use the assistant, connect Claude Code, Codex, Gemini, GitHub Copilot or Cursor with your account, or add a Claude API key in Settings.');
  return e;
}

export function currentEngine(opts = {}) {
  try {
    return chooseEngine(undefined, opts);
  } catch {
    return null;
  }
}
