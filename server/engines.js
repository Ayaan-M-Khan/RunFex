/**
 * Runs a prompt through a signed-in CLI (Claude Code, Codex, Gemini CLI). The app's own functions are offered to it
 * through a per-run MCP bridge (local/mcp-bridge.cjs) that calls back to this server with a one-run token, so the
 * functions run here, exactly as they do for the Claude API engine. Events go to `emit` in the chat's format.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, db, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { FAKE_CALLS, workspaceDir } from './adapters/local.js';
import { NO_FOLDER_PROGRAMS, nodeRuntime, runCli } from './local/cli.js';
import { runTool } from './assistant-tools.js';
import { HttpError, failureLimiter, nowIso } from './util.js';

// A run's bridge token is long and random; this only stops a caller from trying many of them.
const bridgeFailures = failureLimiter({ max: 50 });
import { markUnusable } from './blocked.js';
import { LOCAL_ONLY_STOPPED, checkSend, cutSignal, localOnly, withCut } from './sending.js';
import { projectModel } from './profiles.js';
import { checkRun, signInOf } from './provider-rules.js';
import { gitGuardEnv } from './local/git-guard.js';

/** Where RunFex ran an AI app (app_runs in db.js) is kept 40 days. Called by the scheduler, and before a new one. */
export const dropOldAppRuns = (now = Date.now()) => db.prepare('DELETE FROM app_runs WHERE started_at < ?').run(new Date(now - 40 * 86_400_000).toISOString());
/** Notes a run in one of your folders. */
function noteAppRun(engineId, folder) {
  dropOldAppRuns();
  return Number(db.prepare('INSERT INTO app_runs(engine, folder, started_at) VALUES(?, ?, ?)').run(engineId, folder, nowIso()).lastInsertRowid);
}

/** `unusable`: the app couldn't take the work at all (not installed, didn't start, or its account can't use it), so nothing ran. */
export class EngineError extends Error {
  constructor(message, { unusable = false } = {}) {
    super(message);
    this.unusable = unusable;
  }
}

let bridgeBase = null;
/** Set once the HTTP server is listening, e.g. http://127.0.0.1:4317. */
export const setBridgeBase = (origin) => {
  bridgeBase = origin;
};

const runs = new Map(); // run id -> { token, tools, emit, engine }
// A plain path rather than a URL, so it also reads from inside a packaged (asar) app.
const BRIDGE_SRC = fileURLToPath(new URL('./local/mcp-bridge.cjs', import.meta.url));

function bridgeScript() {
  const dir = path.join(DATA_DIR, 'bridge');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); // a run's files hold its token
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
  const target = path.join(dir, 'mcp-bridge.cjs');
  // Copied out of the app's install folder, where a packaged app's files can't be run by an outside program.
  const src = fs.readFileSync(BRIDGE_SRC, 'utf8');
  let current = null;
  try {
    current = fs.readFileSync(target, 'utf8');
  } catch {
    current = null;
  }
  if (current !== src) fs.writeFileSync(target, src);
  return { dir, script: target };
}

function openBridge(tools, emit, engine) {
  if (!bridgeBase) throw new EngineError('The app’s server isn’t ready yet. Try again in a moment.');
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString('hex');
  const { dir, script } = bridgeScript();
  const rt = nodeRuntime();
  const server = { command: rt.command, args: [script, `${bridgeBase}/api/bridge/${id}`, token], env: rt.env };
  const claudeConfigPath = path.join(dir, `run-${id}.claude.json`);
  fs.writeFileSync(claudeConfigPath, JSON.stringify({ mcpServers: { acc: { type: 'stdio', ...server } } }));
  // Cursor and Gemini CLI read MCP servers from project files in the folder they run in, so each run gets a folder
  // of its own: .cursor/mcp.json and .gemini/settings.json (trust: true lets Gemini call the app's functions unasked).
  const runDir = path.join(dir, `run-${id}`);
  fs.mkdirSync(path.join(runDir, '.cursor'), { recursive: true });
  fs.mkdirSync(path.join(runDir, '.gemini'), { recursive: true });
  fs.writeFileSync(path.join(runDir, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { acc: server } }));
  fs.writeFileSync(path.join(runDir, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { acc: { ...server, trust: true, timeout: 180_000 } } }));
  runs.set(id, { token, tools, emit, engine });
  return {
    ...server,
    claudeConfigPath,
    runDir,
    close() {
      runs.delete(id);
      for (const f of [claudeConfigPath, runDir]) fs.rm(f, { force: true, recursive: true }, () => {});
    },
  };
}

const sameToken = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** True when the engine can call the app's functions; otherwise it reads a snapshot (see assistant.js). */
export const engineHasTools = (engineId) => engineId === 'claude-api' || adapters[engineId]?.engine?.mcp !== false;

/** POST /api/bridge/:run — called only by the MCP bridge of a run that is in progress. */
export async function bridgeHandler(req, res) {
  const run = runs.get(req.params.run);
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!run || !sameToken(token, run.token)) {
    bridgeFailures.check(req.ip); // only wrong tokens are limited, never a run in progress
    bridgeFailures.fail(req.ip);
    throw new HttpError(401, 'This run has ended.');
  }
  if (localOnly()) throw new HttpError(403, LOCAL_ONLY_STOPPED); // the run is being stopped: it reads nothing more
  const { op, name, arguments: args } = req.body ?? {};
  if (op === 'list') {
    res.json({ tools: run.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
    return;
  }
  if (op !== 'call') throw new HttpError(400, 'Unknown bridge operation.');
  const call = {
    id: `toolu_acc_${crypto.randomBytes(9).toString('hex')}`,
    name: String(name ?? '').replace(/^mcp__acc__|^mcp_acc_/, ''),
    input: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
  };
  const tool = run.tools.find((t) => t.name === call.name);
  let label = call.name;
  try {
    label = tool ? tool.label(call.input) : call.name;
  } catch {
    label = call.name;
  }
  run.emit({ type: 'tool', label, call });
  const r = await runTool(run.tools, call, { engine: run.engine });
  run.emit({ type: 'tool_done', label: r.label, ok: r.ok, error: r.error, call, result: r.result });
  res.json({ text: r.result.content, isError: !r.ok });
}

/** How an app is signed in now, asking it unless it was asked in the last minute. When it doesn't answer, as last known. */
async function signInNow(adapter) {
  const st = await adapter.status().catch(() => null);
  return st?.signed_in ? st.account?.method ?? null : signInOf(adapter.id);
}

/**
 * Runs one prompt to completion through a CLI engine. Resolves { text }: the final reply.
 * emit receives {type:'text', delta} {type:'turn'} {type:'notice', text} and, for app functions it calls,
 * {type:'tool', label, call} and {type:'tool_done', label, ok, error, call, result}.
 * `folder` runs the CLI in a folder of yours instead of the app's own, with `access` 'read' or 'edit' there. `confine`:
 * it's a separate copy (workspaces.js), so folders you've allowed in the app's own settings aren't writable either.
 * `project`: your own folder that copy was made from, whose list of allowed AIs applies.
 * `uses`: 'scheduled' and 'team', for work its sign-in has to cover; `billed`: the AIs billed per use that you agreed to for
 * it, checked against how the app is signed in now (provider-rules.js).
 * onUsage(usage | null) is told what the AI reported using once it has run, however that ended (run-usage.js).
 */
export async function runCliEngine(engineId, { system, prompt, tools = [], emit = () => {}, signal, timeoutMs = 10 * 60_000, access = 'none', folder = null, confine = false, project = folder, onUsage = null, uses = [], billed = null }) {
  // Every run of an AI app comes through here, whatever started it: the AIs you allow, and local-only mode (disclosure.js).
  checkSend(engineId, project);
  const cut = cutSignal();
  const adapter = adapters[engineId];
  if (!adapter?.engine) throw new EngineError('That assistant isn’t available.');
  const cli = adapter.resolve();
  if (!cli) throw new EngineError(`${adapter.name} isn’t installed on this computer.`, { unusable: true });
  checkRun(engineId, { uses, billed }, uses.length ? await signInNow(adapter) : signInOf(engineId));
  const refused = folder ? adapter.engine.refuseFolder?.(folder) : null;
  if (refused) throw new EngineError(refused, { unusable: true });
  const cwd = folder ?? workspaceDir(DATA_DIR);
  fs.mkdirSync(cwd, { recursive: true });
  // Engines without MCP support (engine.mcp === false) get no functions; callers give them a snapshot instead.
  const bridge = tools.length && adapter.engine.mcp !== false ? openBridge(tools, emit, engineId) : null;
  const parser = adapter.engine.parser(emit);
  try {
    const model = projectModel(engineId, project) ?? (getSettings().engine_models?.[engineId] || null);
    const inv = adapter.engine.invocation({ system, prompt, mcp: bridge, access: folder ? access : 'none', cwd, confine });
    if (model) inv.args.splice(adapter.engine.modelAt ?? 0, 0, ...adapter.engine.modelArgs(model));
    let run;
    // A run in your folder, or in this run's own folder (Gemini CLI, Cursor), leaves a session in that app's logs that the
    // log readers can't tell from yours by its folder alone; noting when and where keeps it off your sessions list.
    const runCwd = inv.cwd ?? cwd;
    const runId = folder || path.resolve(runCwd) !== path.resolve(workspaceDir(DATA_DIR)) ? noteAppRun(engineId, runCwd) : null;
    try {
      // With git access, every push in this run goes through the push check (no force-pushes, no remote deletes).
      const env = { ...inv.env, ...NO_FOLDER_PROGRAMS, ...(folder && access === 'git' ? gitGuardEnv(DATA_DIR, folder) : {}) };
      run = await runCli(cli, inv.args, { input: inv.input, env, cwd: inv.cwd ?? cwd, timeoutMs, signal: withCut(signal), onLine: parser.onLine });
    } catch (err) {
      throw new EngineError(`Couldn’t start ${adapter.name}: ${err.message}`, { unusable: true }); // nothing ran
    } finally {
      if (runId) db.prepare('UPDATE app_runs SET finished_at = ? WHERE id = ?').run(nowIso(), runId);
    }
    const ended = () => onUsage?.(parser.usage?.() ?? null);
    if (cut.aborted || run.aborted || run.timedOut) ended();
    if (cut.aborted && !signal?.aborted) throw new EngineError(LOCAL_ONLY_STOPPED);
    if (run.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
    if (run.timedOut) throw new EngineError(`${adapter.name} took longer than ${Math.round(timeoutMs / 60_000)} minutes and was stopped.`);
    const out = parser.finish(run);
    if (out.unusable) {
      const st = await adapter.status().catch(() => null);
      markUnusable(engineId, out.error, st?.signin_id ?? null);
      throw new EngineError(out.error, { unusable: true });
    }
    ended();
    if (out.error) throw new EngineError(out.error);
    // If the app's functions never reached the model, it may write imitation tool calls as text. That's not a reply.
    if (FAKE_CALLS.test(out.text ?? '')) throw new EngineError(`${adapter.name} couldn’t reach this app’s functions for that reply. Try again.`);
    if (out.emitAll && out.text) emit({ type: 'text', delta: out.text });
    return { text: out.text ?? '' };
  } finally {
    bridge?.close();
  }
}
