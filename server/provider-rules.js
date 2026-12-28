/**
 * What each AI's sign-in may be used for here, and what may cost money (docs/provider-compliance.md has the reasons).
 *
 * - Work nobody is there for (scheduled and chained automations, the daily summary written by itself) and work split
 *   between AIs (AI teams, Ask all) need a sign-in whose provider's own terms cover it. Where a plan's terms don't settle
 *   that, only an API key, a cloud provider or another official automation sign-in is used. What you start yourself, for
 *   one AI, isn't affected.
 * - An AI billed per use is only used once you've said yes: once for what you start yourself, every time for an AI team or Ask
 *   all, and on the automation or in Settings for what runs by itself. Work is never handed from a plan to one billed per use.
 *
 * Checked when work is started, when an AI is picked, and again right before an app runs (engines.js).
 */
import { db, getRaw, getSettings, setRaw } from './db.js';
import { COMPANIES } from './sending.js';
import { HttpError, nowIso } from './util.js';

/** The ways of signing in that are billed for each use, as the apps report them (statusCheck in adapters/local.js). */
export const PER_USE = new Set(['api_key', 'api_key_helper', 'API key', 'gemini-api-key', 'third_party', 'Vertex AI', 'vertex-ai', 'Amazon Bedrock', 'gateway']);

const KEY_OR_CLOUD = 'an API key or a cloud provider';
/**
 * What a sign-in that isn't in PER_USE may do. `scheduled`, `team`: true when the provider's published terms or
 * documentation describe that use. `use`: what works instead, null when RunFex has nothing to offer.
 */
const PLAN_RULES = {
  'claude-code': { scheduled: false, team: false, plan: 'a Claude plan', use: KEY_OR_CLOUD },
  codex: { scheduled: false, team: false, plan: 'a ChatGPT plan', use: 'an API key' },
  'gemini-cli': { scheduled: false, team: false, plan: 'a Google account', use: 'a Gemini API key or Vertex AI' },
  'antigravity-cli': { scheduled: false, team: true, plan: 'a Google account', use: null, instead: 'Gemini CLI with a Gemini API key can do it.' },
  'copilot-cli': { scheduled: true, team: true },
  'cursor-cli': { scheduled: false, team: false, plan: 'a Cursor account', use: null, instead: 'Choose another AI for it.' },
};
let testRules = null;
/** Tests about something else (handoffs, ratings, schedules…) let plan sign-ins do everything; null puts the real rules back. */
export const setPlanRulesForTests = (rules) => (testRules = rules);
/** OpenAI describes these tokens as made for "trusted scripts, schedulers, and private CI runners". */
const FOR_SCHEDULERS = { codex: 'access token' };

const labelOf = (id) => COMPANIES[id]?.label ?? String(id);
const inWords = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');

/** How an AI is signed in, from its last check: the method the app reports, or null when that isn't known. */
export function signInOf(engineId) {
  if (engineId === 'claude-api') return 'API key';
  const row = db.prepare('SELECT meta FROM integrations WHERE adapter = ? ORDER BY id LIMIT 1').get(engineId);
  try {
    return JSON.parse(row?.meta ?? 'null')?.account?.method ?? null;
  } catch {
    return null;
  }
}

/** Whether an AI is billed for each use, as it's signed in now. */
export const billedPerUse = (engineId, method = signInOf(engineId)) => engineId === 'claude-api' || PER_USE.has(method);

const WHAT = { scheduled: 'work that runs by itself', team: 'AI teams and Ask all' };
/**
 * Why this AI's sign-in isn't used for this work, or null when it is. `uses`: any of 'scheduled' and 'team'; none for
 * work you start yourself with one AI. A sign-in RunFex can't tell apart counts as a plan.
 */
export function signInRefusal(engineId, uses = [], method = signInOf(engineId)) {
  if (!uses.length || billedPerUse(engineId, method)) return null;
  const rule = testRules?.[engineId] ?? testRules?.any ?? PLAN_RULES[engineId] ?? { scheduled: false, team: false, plan: 'this account', use: null };
  const no = uses.find((u) => !rule[u] && !(u === 'scheduled' && FOR_SCHEDULERS[engineId] === method));
  if (!no) return null;
  const company = COMPANIES[engineId]?.company ?? 'Its maker';
  return `${labelOf(engineId)} is signed in with ${rule.plan}. ${company}’s terms don’t clearly allow that for ${WHAT[no]}, so RunFex doesn’t use it there. ${rule.use ? `Sign in to it with ${rule.use} for that, which is billed per use.` : rule.instead ?? ''}`.trim();
}

// ── Saying yes to what's billed ──
const KEY = 'billing_ok'; // { engines: { id: when }, summary }: its own settings row, so no backup file can say yes for you
const saved = () => {
  const v = getRaw(KEY);
  return { engines: v?.engines && typeof v.engines === 'object' ? v.engines : {}, summary: v?.summary === true };
};
export const billingView = () => {
  const s = saved();
  return { engines: Object.keys(s.engines), summary: s.summary };
};
/** Saves what you said: { engine, ok } for work you start with one AI, or { summary } for the daily summary. */
export function saveBilling(body) {
  const s = saved();
  if (typeof body?.summary === 'boolean') s.summary = body.summary;
  else if (Object.hasOwn(COMPANIES, body?.engine ?? '') && typeof body.ok === 'boolean') {
    if (body.ok) s.engines[body.engine] = nowIso();
    else delete s.engines[body.engine];
  } else throw new HttpError(400, 'Choose which AI may be used.');
  setRaw(KEY, s);
  return billingView();
}
export const summaryMayBill = () => saved().summary;

/** Work wasn't started because an AI billed per use hasn't been agreed to. The page asks, and sends it again on a yes. */
export class BillingError extends HttpError {
  constructor(message, engines, { team = false } = {}) {
    super(409, message);
    this.billing = { engines: engines.map((id) => ({ id, label: labelOf(id), company: COMPANIES[id]?.company ?? null })), team };
  }
}
/** No AI may do this work with the sign-ins there are. It isn't a failure: an automation it holds back stays on. */
export class SignInError extends HttpError {
  constructor(message) {
    super(409, message);
    this.signIn = true;
  }
}

/**
 * Called before work starts. `by`: 'you', 'ai' (an AI asked for it), 'schedule' or 'chain'. `agreed`: you were asked and
 * said yes. `automation`: the automation may use AIs billed per use. Returns the ones of `engines` you've agreed to, kept with the work.
 */
export function checkBilling({ by = 'you', agreed = false, engines = [], team = false, automation = false }) {
  const billed = [...new Set(engines)].filter((id) => billedPerUse(id));
  if (!billed.length) return [];
  const names = `${inWords(billed.map(labelOf))} ${billed.length === 1 ? 'is' : 'are'} billed per use`;
  if (by === 'schedule' || by === 'chain') {
    if (!automation) throw new SignInError(`${names}. ${ASK_AUTOMATION}`);
    return billed;
  }
  const ok = saved().engines;
  if (by === 'you' && agreed) return billed;
  if (!team && billed.every((id) => ok[id])) return billed;
  throw new BillingError(`${names}, so RunFex asks you first.${by === 'ai' ? ' Only the person can start it, on the Tasks page.' : ''}`, billed, { team });
}
const ASK_AUTOMATION = 'Edit this automation and allow AIs billed per use to run it that way.';

/** The AIs work may not be handed to: ones billed per use, unless you agreed to them or it was already billed. */
export const notByItself = (from, agreed = []) => (billedPerUse(from) ? [] : Object.keys(COMPANIES).filter((id) => billedPerUse(id) && !agreed.includes(id)));
export const NOT_BILLED = ' It wasn’t handed to an AI that’s billed per use, because you haven’t agreed to that for this work.';

/** For what runs by itself: why an AI is held back until you allow it, or null. `billed`: whether AIs billed per use are allowed. */
export const unagreed = (engineId, uses, billed) => (uses.includes('scheduled') && billed === false && billedPerUse(engineId) ? `${labelOf(engineId)} is billed per use, and that isn’t allowed yet for this.` : null);

/** When nobody can take work because of its sign-ins: the reasons. `list`: from listEngines with the same uses. */
export function nobody(list) {
  const held = list.filter((e) => e.rule);
  if (!held.length) return null;
  const plans = held.filter((e) => !e.unagreed);
  const billed = held.filter((e) => e.unagreed);
  return new SignInError([...plans.map((e) => e.reason), billed.length ? `${inWords(billed.map((e) => e.label))} ${billed.length === 1 ? 'is' : 'are'} billed per use. ${ASK_AUTOMATION}` : ''].filter(Boolean).join(' '));
}

/** Right before an app runs: its sign-in may have changed since the work was started. `method`: as it is now. */
export function checkRun(engineId, { uses = [], billed = null }, method) {
  const why = signInRefusal(engineId, uses, method);
  if (why) throw new SignInError(why);
  if (billed && billedPerUse(engineId, method) && !billed.includes(engineId)) {
    throw new SignInError(`${labelOf(engineId)} is now billed per use, which it wasn’t when this was started, so RunFex didn’t run it. Start it again to use it that way.`);
  }
}
/** Whether an error only says that these rules held the work back. */
export const heldBySignIn = (error) => /so RunFex doesn’t use it there|so RunFex didn’t run it|is billed per use, and that isn’t allowed yet|allow AIs billed per use to run it/.test(String(error ?? ''));

/**
 * The first start with these rules keeps what you had already chosen: if you'd picked an AI billed per use for everything,
 * you aren't asked about it again, and automations whose last run was all on AIs billed per use may go on using them.
 */
export function adoptBilling() {
  if (getRaw(KEY) !== undefined) return;
  const s = getSettings();
  const own = s.assistant_engine !== 'auto' && billedPerUse(s.assistant_engine) ? s.assistant_engine : null;
  for (const a of db.prepare(`SELECT a.id, t.runner, t.detail FROM automations a JOIN tasks t ON t.id = a.last_task_id WHERE a.billed_ok IS NULL`).all()) {
    let ran = [a.runner];
    if (a.runner === 'team') {
      try {
        ran = JSON.parse(a.detail).stages.filter((x) => x.role !== 'check').map((x) => x.engine);
      } catch {
        ran = [];
      }
    }
    if (ran.length && ran.every((id) => billedPerUse(id))) db.prepare('UPDATE automations SET billed_ok = 1 WHERE id = ?').run(a.id);
  }
  if (own) db.prepare("UPDATE automations SET billed_ok = 1 WHERE billed_ok IS NULL AND mode = 'task'").run();
  setRaw(KEY, { engines: own ? { [own]: nowIso() } : {}, summary: Boolean(own) && s.summary_mode !== 'rules' });
}
adoptBilling();
