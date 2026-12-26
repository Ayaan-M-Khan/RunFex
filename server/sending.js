/**
 * What may leave this computer, and to which company: the AIs you allow, local-only mode, and what the app tells you
 * before it sends something.
 *
 * - Allowed AIs: one list for everything, and one per project folder. In a folder, the nearest one with its own list
 *   counts (like standing instructions), and it can only narrow the general list, never add to it.
 * - Local-only mode: nothing you write, and none of your work, goes to an AI provider or to your Cloud Runner.
 *
 * Both are enforced where a request leaves, whatever started it: checkSend() runs in runCliEngine (engines.js), which
 * starts every AI app, and in claudeClient (claude.js), which every Claude API request goes through. checkCloud() runs
 * where the Cloud Runner's address and key are read. listEngines() uses the same rules, so routing, AI teams and Ask all
 * pick from the AIs that are allowed, and the pages say why the others aren't ready.
 */
import { getRaw, setRaw } from './db.js';
import { folderKey, nearestProject, realFolder } from './folders.js';
import { HttpError } from './util.js';

const KEY = 'disclosure'; // its own settings row, so a restore can only go through restoreDisclosure (disclosure.js)

/**
 * Which company gets what you send to each AI. `also`: where that company passes it on, as its own documentation says
 * (checked 2026-12-26). The one place these names come from.
 */
export const COMPANIES = {
  'claude-code': { label: 'Claude Code', company: 'Anthropic', also: null },
  'claude-api': { label: 'Claude API', company: 'Anthropic', also: null },
  codex: { label: 'Codex', company: 'OpenAI', also: null },
  'gemini-cli': { label: 'Gemini CLI', company: 'Google', also: null },
  'antigravity-cli': { label: 'Gemini (Antigravity)', company: 'Google', also: null },
  'copilot-cli': { label: 'GitHub Copilot', company: 'GitHub (Microsoft)', also: 'the company that hosts the model it uses' },
  'cursor-cli': { label: 'Cursor', company: 'Anysphere', also: 'the company whose model it uses' },
};
export const ENGINE_IDS = Object.keys(COMPANIES);

/** The company an AI belongs to. An AI this version doesn't know is its own company, so it's never taken for another's. */
export const companyOf = (engineId) => COMPANIES[engineId]?.company ?? String(engineId);
const labelOf = (engineId) => COMPANIES[engineId]?.label ?? String(engineId);

/** "Anthropic, OpenAI and Google" */
const inWords = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');

export const LOCAL_ONLY = 'Local-only mode is on, so nothing is sent to an AI. Turn it off in Settings → What leaves this computer.';
export const LOCAL_ONLY_CLOUD = 'Local-only mode is on, so RunFex doesn’t contact your Cloud Runner. Turn it off in Settings → What leaves this computer.';
/** What work that was under way says. It starts like any cancelled run, so it isn't held against the AI (router.js). */
export const LOCAL_ONLY_STOPPED = 'Cancelled because local-only mode was turned on.';

/** The app refused to send something. `unusable`: nothing ran, so on Automatic another allowed AI may take it. */
export class DisclosureError extends HttpError {
  constructor(message, { unusable = false } = {}) {
    super(403, message);
    this.unusable = unusable;
    this.disclosure = true;
  }
}

export const localOnly = () => getRaw(KEY)?.local_only === true;

/** Throws in local-only mode. Called before anything goes to, or comes from, your Cloud Runner. */
export function checkCloud() {
  if (localOnly()) throw new DisclosureError(LOCAL_ONLY_CLOUD);
}

/** Whether a failed run failed because of these settings rather than anything the AI or your prompt did. */
export const stoppedByYou = (error) => /Cancelled because local-only mode|Local-only mode is on|isn’t on your list of allowed AIs|This project doesn’t allow /.test(String(error ?? ''));

// ── What's saved ──
/** A list of AIs in a fixed order, or null for all of them (AIs added in later versions included). */
export const cleanList = (v) => {
  const ids = ENGINE_IDS.filter((id) => v.includes(id));
  return ids.length === ENGINE_IDS.length ? null : ids;
};

export function read() {
  const raw = getRaw(KEY);
  return {
    allowed: Array.isArray(raw?.allowed) ? raw.allowed : null,
    projects: Array.isArray(raw?.projects) ? raw.projects : [], // [{ folder, engines }]
    local_only: raw?.local_only === true,
    confirm_many: raw?.confirm_many === true, // ask before one request goes to several AIs
    same_company: raw?.same_company === true, // never hand work to another company's AI by itself
    seen_at: typeof raw?.seen_at === 'string' ? raw.seen_at : null, // when you saw the notice about what's sent
    new_install: raw?.new_install === true, // nothing goes out by itself until you've seen it
  };
}
export const write = (patch) => setRaw(KEY, { ...read(), ...patch });

export const sameCompanyOnly = () => read().same_company;

// ── The rules ──
/** The project list that counts in a folder, or null. */
export const projectFor = (folder, projects) => (folder ? nearestProject(realFolder(folder), projects) : null);
export const allows = (list, engineId) => !list || list.includes(engineId);

/** Why an AI may not be used (in this folder), or null when it may. */
export function refusal(engineId, folder = null) {
  const s = read();
  if (s.local_only) return LOCAL_ONLY;
  if (!allows(s.allowed, engineId)) return `${labelOf(engineId)} isn’t on your list of allowed AIs. You can change it in Settings → What leaves this computer.`;
  const p = projectFor(folder, s.projects);
  if (p && !p.engines.includes(engineId)) return `This project doesn’t allow ${labelOf(engineId)}.`;
  return null;
}

/** Throws a readable error unless this AI may be sent something now. Called right before anything goes to it. */
export function checkSend(engineId, folder = null) {
  const why = refusal(engineId, folder);
  if (why) throw new DisclosureError(why, { unusable: !localOnly() });
}

/** When no AI is ready: the reason, if it's these settings. `ready`: the ids that would be ready without them. */
export function whyNone(ready, folder = null) {
  if (localOnly()) return LOCAL_ONLY;
  const blocked = ready.filter((id) => refusal(id, folder));
  if (!blocked.length || blocked.length < ready.length) return null;
  const s = read();
  return blocked.every((id) => !allows(s.allowed, id))
    ? `None of the AIs you allow is ready. ${inWords(blocked.map(labelOf))} ${blocked.length === 1 ? 'is' : 'are'} connected but not on your list of allowed AIs.`
    : `This project doesn’t allow ${inWords(blocked.map(labelOf))}, and no other AI is ready.`;
}

/** Whether work may move from one AI to another by itself, under "Stay with the same company". */
export const mayMove = (from, to) => !sameCompanyOnly() || companyOf(from) === companyOf(to);

/** What a hand-over says about where the work goes now: only when the company changed. */
export const movedNote = (from, to) => (companyOf(from) === companyOf(to) ? '' : ` It now goes to ${companyOf(to)} instead of ${companyOf(from)}.`);
/** Added to an error when the setting is why nobody took over. */
export const STAYED = ' It wasn’t handed to another company’s AI, as you chose in Settings.';

// ── Stopping what's under way ──
let cut = new AbortController();
/** Aborts when local-only mode is turned on. Every request to an AI or the Cloud Runner listens to it. */
export function cutSignal() {
  if (cut.signal.aborted && !localOnly()) cut = new AbortController();
  return cut.signal;
}
export const withCut = (signal) => AbortSignal.any([cutSignal(), ...(signal ? [signal] : [])]);

/** Stops every request under way. Called once local-only mode is saved as on. */
export const cutNow = () => cut.abort();
