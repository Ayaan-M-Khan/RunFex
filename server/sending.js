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
import path from 'node:path';
import { DATA_DIR, db, getRaw, setRaw } from './db.js';
import { folderKey, nearestProject, realFolder } from './folders.js';
import { HttpError } from './util.js';

const KEY = 'disclosure'; // its own settings row, so a restore can only go through restoreDisclosure (disclosure.js)

/**
 * Which company gets what you send to each AI. `also`: where that company passes it on, as its own documentation says
 * (checked 2026-12-26). `owner`: who it belongs to now, when that isn't plain from the name (cursor.com/blog/joining-spacex
 * and the rename announced on 2026-11-30). The one place these names come from.
 */
export const COMPANIES = {
  'claude-code': { label: 'Claude Code', company: 'Anthropic', also: null },
  'claude-api': { label: 'Claude API', company: 'Anthropic', also: null },
  codex: { label: 'Codex', company: 'OpenAI', also: null },
  'gemini-cli': { label: 'Gemini CLI', company: 'Google', also: null },
  'antigravity-cli': { label: 'Gemini (Antigravity)', company: 'Google', also: null },
  'copilot-cli': { label: 'GitHub Copilot', company: 'GitHub', owner: 'owned by Microsoft', also: 'the company that hosts the model it uses' },
  'cursor-cli': { label: 'Cursor', company: 'Anysphere', owner: 'now part of SpaceX’s Grok Build', also: 'the company whose model it uses' },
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

export const localOnly = () => Boolean(getRaw(KEY)?.local_only);

/** Throws in local-only mode. Called before anything goes to, or comes from, your Cloud Runner. */
export function checkCloud() {
  if (localOnly()) throw new DisclosureError(LOCAL_ONLY_CLOUD);
}

/** Whether an error only says that local-only mode stopped or refused the work: you did that, so there's no alert about it. */
export const stoppedLocally = (error) => /Cancelled because local-only mode was turned on|Local-only mode is on, so/.test(String(error ?? ''));

/** Whether a failed run failed because of these settings rather than anything the AI or your prompt did. */
export const stoppedByYou = (error) => /Cancelled because local-only mode|Local-only mode is on|isn’t on your list of allowed AIs|This project doesn’t allow |so RunFex doesn’t use it there|so RunFex didn’t run it/.test(String(error ?? ''));

// ── What's saved ──
/** A list of AIs in a fixed order, or null for all of them (AIs added in later versions included). */
export const cleanList = (v) => {
  const ids = ENGINE_IDS.filter((id) => v.includes(id));
  return ids.length === ENGINE_IDS.length ? null : ids;
};

/** A damaged value never lets more out: a list that can't be read allows nobody, and a switch that isn't plainly off is on. */
export function read() {
  const saved = getRaw(KEY);
  const raw = saved && typeof saved === 'object' ? saved : null;
  const list = (v) => (Array.isArray(v) ? ENGINE_IDS.filter((id) => v.includes(id)) : []);
  return {
    allowed: raw?.allowed == null ? null : list(raw.allowed),
    projects: (Array.isArray(raw?.projects) ? raw.projects : []).filter((p) => typeof p?.folder === 'string' && p.folder).map((p) => ({ folder: p.folder, engines: list(p.engines) })), // [{ folder, engines }]
    local_only: Boolean(raw?.local_only),
    confirm_many: Boolean(raw?.confirm_many), // ask before one request goes to several AIs
    same_company: Boolean(raw?.same_company), // never hand work to another company's AI by itself
    seen_at: typeof raw?.seen_at === 'string' ? raw.seen_at : null, // when you saw the notice about what's sent
    new_install: raw?.new_install === true, // the notice waits for your first request instead of showing when you open the app
  };
}
export const write = (patch) => setRaw(KEY, { ...read(), ...patch });

export const sameCompanyOnly = () => read().same_company;

// ── The rules ──
/**
 * Your own folder behind a path in one of the app's separate copies (workspaces.js), so a copy follows the list of the
 * folder it was made from. Any other path stays as it is; null when it isn't known which folder a copy belongs to.
 */
function ownFolder(folder) {
  const at = realFolder(folder);
  const root = path.join(DATA_DIR, 'workspaces');
  for (const r of new Set([root, realFolder(root)])) {
    const rel = path.relative(r, at);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
    const [id, , ...rest] = rel.split(path.sep);
    const ws = db.prepare("SELECT folder, CASE WHEN json_valid(data) THEN json_extract(data, '$.top') END AS top FROM workspaces WHERE id = ?").get(id.toLowerCase());
    return ws ? path.join(realFolder(ws.top || ws.folder), ...rest) : null; // a repository's copy holds all of it
  }
  return at;
}

/** The project list that counts in a folder, or null. */
export function projectFor(folder, projects) {
  if (!folder || !projects.length) return null;
  const at = ownFolder(folder);
  return at ? nearestProject(at, projects) : { folder, engines: [] };
}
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
