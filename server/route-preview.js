/**
 * What would happen to a request if you sent it now: which AI would get it and why, what the others are missing, what it
 * may do to files, whether it could cost money, and which standing instructions it would get. No AI is asked, so it
 * costs nothing. The start of the task decides again the same way, so a change in between (an app signed out, a limit
 * reached) can still send it elsewhere.
 */
import { getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { listEngines, projectEngine } from './engine-list.js';
import { profileFor, projectModel, usualWay } from './profiles.js';
import { classify, rankEngines, routeTask } from './router.js';
import { whyNone } from './sending.js';
import { standingFor } from './standing.js';
import { cleanFolder } from './team.js';
import { HttpError } from './util.js';
import { GIT_WORK, cleanIsolation, isolationProblem } from './workspaces.js';

/** Why an AI that's ready still can't take this request, or null when it can. */
function unsuited(e, { folder, git, isolation }) {
  if (folder && e.kind !== 'cli') return 'Can’t work in a folder.';
  if (git && !e.git) return 'Can’t be limited to git commands.';
  const loose = folder ? isolationProblem(e, isolation) : null;
  if (loose) return loose;
  return folder ? adapters[e.id]?.engine?.refuseFolder?.(folder) ?? null : null;
}

/**
 * `engine`: the AI you picked for this one request, else the one in Settings. `folder`: where a task would work, which
 * gives it access to files. Throws a readable error for a folder no task may use.
 */
export function previewRoute(text, { engine: picked = null, folder = null, isolation: wanted = undefined } = {}) {
  const dir = cleanFolder(folder || null);
  const kind = classify(text);
  const isolation = cleanIsolation(wanted === undefined ? usualWay(dir) : wanted, { folder: Boolean(dir) });
  const git = Boolean(dir) && isolation !== 'read' && kind.category === 'git';
  if (git && isolation) throw new HttpError(400, GIT_WORK);
  const list = listEngines({ folder: dir }); // with the AIs this project allows
  const problem = new Map(list.map((e) => [e.id, e.ready ? unsuited(e, { folder: dir, git, isolation }) : e.reason]));
  const opts = { folder: dir, needsTools: true, needsFiles: Boolean(dir), needsGit: git, exclude: list.filter((e) => e.ready && problem.get(e.id)).map((e) => e.id) };
  // The AI this project prefers comes before your general choice, unless you picked one for this request (engine-list.js).
  const prefer = picked == null ? projectEngine(dir) : null;
  const routed = routeTask(text, { ...opts, prefer });
  const byProject = routed?.by === 'project';
  const want = byProject ? 'auto' : picked ?? getSettings().assistant_engine ?? 'auto';
  const best = byProject ? routeTask(text, opts) : routed;
  const project = dir ? profileFor(dir) : null;
  const chosen = want === 'auto' ? routed?.engine ?? null : list.find((e) => e.id === want) ?? null;
  const why = want === 'auto' ? routed?.why ?? null : picked && picked !== 'auto' ? 'You picked it for this request.' : 'Your choice for everything, in Settings.';
  // Connected, but held back by your own settings: that's the reason to give, as when the task starts.
  const held = chosen ? null : whyNone(list.filter((e) => (e.ready || e.held) && (!dir || e.kind === 'cli')).map((e) => e.id), dir);
  const notes = new Map(rankEngines(text, opts).ranking.map((r) => [r.engine.id, r.notes]));
  const standing = standingFor(dir);
  return {
    ...kind,
    mode: byProject ? 'project' : want === 'auto' ? 'auto' : picked && picked !== 'auto' ? 'picked' : 'settings',
    why,
    engine: chosen ? { id: chosen.id, label: chosen.label, vendor: chosen.vendor, via: chosen.via } : null,
    // An AI that was picked but can't take it: nothing else is used in its place.
    problem: chosen ? problem.get(chosen.id) ?? null : held ?? (dir ? (git ? 'Git work needs GitHub Copilot or Claude Code connected and signed in on this computer.' : 'Working in a folder needs an AI app on this computer that’s signed in.') : 'No AI is ready yet. Connect one on the AI Tools page.'),
    // The one Automatic would use, when you picked another.
    recommended: best && best.engine.id !== chosen?.id ? { id: best.engine.id, label: best.engine.label } : null,
    others: list.filter((e) => e.id !== chosen?.id).map((e) => ({ id: e.id, label: e.label, vendor: e.vendor, can: !problem.get(e.id), reason: problem.get(e.id) ?? null, notes: problem.get(e.id) ? [] : notes.get(e.id) ?? [] })),
    access: !dir ? 'none' : isolation === 'read' ? 'read' : git ? 'git' : 'edit',
    isolation,
    folder: dir,
    // Only the Claude API engine is paid per request here. What a signed-in app's own account charges isn't known.
    paid: chosen?.kind === 'api',
    // What this project's settings decided here (profiles.js), and why its preferred AI was passed over, if it was.
    project: project ? {
      folder: project.folder, engine: byProject, way: wanted === undefined && Boolean(project.way), model: chosen ? projectModel(chosen.id, dir) : null,
      passed: prefer && !byProject ? { label: list.find((e) => e.id === prefer)?.label ?? prefer, reason: problem.get(prefer) ?? routed?.pref?.skipped ?? 'It isn’t available for this.' } : null,
    } : null,
    standing: { general: Boolean(standing?.general), project: standing?.project?.folder ?? null },
  };
}
