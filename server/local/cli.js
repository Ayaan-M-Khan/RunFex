/**
 * Finding and running the AI command-line apps installed on this computer (Claude Code, Codex, Gemini CLI).
 * Nothing here goes through a shell, so prompts and paths are passed exactly as they are.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const IS_WIN = process.platform === 'win32';

const exists = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const expandHome = (p) => p.replace(/^~(?=$|[\\/])/, os.homedir()).replace(/%([A-Z_]+)%/gi, (m, v) => process.env[v] ?? m);

// Only full paths: a relative entry (".") would mean whatever folder a program happens to run in.
function pathDirs() {
  return (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d));
}

/**
 * A Windows program by its full path in System32. Started by name alone, Windows looks in the folder the program is to
 * run in before the system's, so a file of the same name in a project folder would run instead.
 */
export const systemExe = (name, { win = IS_WIN, root = process.env.SystemRoot } = {}) =>
  (win ? path.win32.join(root && path.win32.isAbsolute(root) ? root : 'C:\\Windows', 'System32', name) : name);

/** For programs run in one of your folders: Windows then finds the commands they start on PATH, never in that folder. */
export const NO_FOLDER_PROGRAMS = Object.freeze({ NoDefaultCurrentDirectoryInExePath: '1' });

/** Every match on PATH, in order. On Windows only real programs and .cmd launchers count, not npm's sh scripts. */
export function findAllOnPath(name) {
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat'] : [''];
  const out = [];
  for (const dir of pathDirs()) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      if (exists(p) && !out.includes(p)) out.push(p);
    }
  }
  return out;
}

/** Like `which`. */
export const findOnPath = (name) => findAllOnPath(name)[0] ?? null;

/** The node.exe to run JavaScript programs with: the system one if there is one, otherwise this app's own runtime. */
export function nodeRuntime() {
  const sys = findOnPath('node');
  if (sys) return { command: sys, env: {} };
  return { command: process.execPath, env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
}

/**
 * npm installs `.cmd` launchers on Windows. Node can't start those without a shell, so read the launcher and run the
 * program it points to: `"%dp0%\node_modules\@scope\pkg\cli.js" %*` becomes `node <that file>`.
 */
export function unwrapShim(file, text = fs.readFileSync(file, 'utf8')) {
  const targets = [...text.matchAll(/"?%~?dp0%?\\([^"%\r\n]+\.(?:js|mjs|cjs|exe))"?/gi)].map((m) => m[1].trim()).filter((t) => !/^node(\.exe)?$/i.test(t));
  const target = targets.at(-1);
  if (!target) return null;
  const abs = path.resolve(path.dirname(file), ...target.split('\\'));
  if (/\.exe$/i.test(abs)) return { command: abs, prefix: [], env: {} };
  const localNode = path.join(path.dirname(file), 'node.exe');
  if (exists(localNode)) return { command: localNode, prefix: [abs], env: {} };
  const rt = nodeRuntime();
  return { command: rt.command, prefix: [abs], env: rt.env };
}

const resolved = new Map();

/**
 * Locates a CLI. Returns { command, prefix, env, path } or null when it isn't installed. Cached for a minute.
 * `bin` may list several names. `skip` rejects launchers that aren't the real program, such as VS Code's copilot
 * launcher, which installs GitHub Copilot CLI when it runs.
 */
export function resolveCli(bin, candidates = [], skip = () => false) {
  const key = [].concat(bin).join('|');
  const hit = resolved.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.cli;
  let cli = null;
  const onPath = [].concat(bin).flatMap(findAllOnPath);
  const found = [...onPath, ...candidates.map(expandHome)].find((p) => exists(p) && !skip(p)) ?? null;
  if (found) {
    if (IS_WIN && /\.(cmd|bat)$/i.test(found)) {
      try {
        const r = unwrapShim(found);
        if (r && exists(r.prefix[0] ?? r.command)) cli = { ...r, path: found };
      } catch {
        cli = null;
      }
    } else {
      cli = { command: found, prefix: [], env: {}, path: found };
    }
  }
  resolved.set(key, { at: Date.now(), cli });
  return cli;
}

export const forgetResolved = () => resolved.clear();

/**
 * How you've set Claude Code up to sign in: a token, a cloud provider or gateway, a client certificate. Never removed,
 * because that choice is yours, not this app's. (A token passed as a file descriptor only works in the session it was
 * made for.) The host's own mark goes with them: without it, an address in your settings could replace the one its token
 * is for.
 */
const CLAUDE_SIGN_IN = /^CLAUDE_CODE_(OAUTH_(?!.*FILE_DESCRIPTOR)|USE_(BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_)|SKIP_\w+_AUTH$|CLIENT_(CERT|KEY)|API_KEY_HELPER_|PROVIDER_MANAGED_BY_HOST$)/;

/**
 * Environment for the CLIs.
 * - MCP_CONNECTION_NONBLOCKING is always removed: with it, Claude Code answers before the app's functions connect.
 * - When this app itself was started from a Claude Code session or an editor's terminal that Claude Code marks as its
 *   own, that session's variables are removed too, so the run behaves like one started from your desktop. Sign-in
 *   settings stay, and so does ANTHROPIC_BASE_URL: a gateway's token must only ever go to that gateway.
 */
export function childEnv(extra = {}) {
  const env = { ...process.env };
  const nested = Boolean(env.CLAUDECODE || env.CLAUDE_CODE_SESSION_ID);
  for (const k of Object.keys(env)) {
    // RunFex's own settings (ACC_*: its encryption key, data folder, database) are never passed on: an AI app could
    // read them, and a prompt injection could make it print them.
    if (/^(ACC|RUNFEX)_/i.test(k) || k === 'MERIDIAN_HANDED_OFF') delete env[k];
    else if (['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'MCP_CONNECTION_NONBLOCKING'].includes(k)) delete env[k];
    else if (nested && !CLAUDE_SIGN_IN.test(k) && (/^CLAUDE_CODE_|^CLAUDE_AGENT_SDK_|^CLAUDE_PREVIEW_|^MCP_SERVER_/.test(k) || ['CLAUDECODE', 'CLAUDE_PID'].includes(k))) delete env[k];
  }
  // A run the app starts shouldn't stop to update the CLI; your own use of it still updates as usual.
  env.DISABLE_AUTOUPDATER = '1';
  env.COPILOT_AUTO_UPDATE = 'false';
  return { ...env, ...extra };
}

const running = new Set(); // programs started here that haven't ended

/**
 * Ends a process and everything it started. On Windows, killing the parent alone can leave its children running;
 * elsewhere each run leads a process group of its own. `force` ends one that ignored being asked.
 */
export function killTree(child, { force = false } = {}) {
  if (!child?.pid) return;
  if (IS_WIN) {
    if (child.exitCode != null) return; // its number may belong to another program by now
    spawn(systemExe('taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      .on('error', () => child.kill())
      .on('exit', (code) => { if (code && child.exitCode == null) child.kill(); });
    return;
  }
  try {
    process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    if (child.exitCode == null && child.signalCode == null) child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
}

/**
 * Ends every program still running, at once, when the app closes: otherwise an AI could go on changing files in a
 * folder after RunFex, which lists its changes, is gone.
 */
export function stopAllRuns() {
  if (!running.size) return;
  const children = [...running];
  running.clear();
  if (IS_WIN) {
    const live = children.filter((c) => c.exitCode == null);
    if (live.length) spawnSync(systemExe('taskkill.exe'), [...live.flatMap((c) => ['/pid', String(c.pid)]), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
  } else for (const c of children) killTree(c, { force: true });
}
process.on('exit', stopAllRuns);

const KILL_AGAIN_MS = 4000; // asked to stop and still there: ended by force, again and again until it's gone
const DRAIN_MS = 2000; // after it ends, how long to wait for output that a program it left behind may hold open

/**
 * Runs a CLI to completion. `input` goes to stdin; `onLine` sees each stdout line as it arrives.
 * Resolves { code, stdout, stderr, timedOut, aborted } once it has ended, also when it was stopped, so nothing says it
 * stopped before it did; rejects only if the program can't be started. Already aborted, it isn't started at all.
 */
export function runCli(cli, args, { input, timeoutMs = 20_000, cwd, env, signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true });
      return;
    }
    let child;
    try {
      child = spawn(cli.command, [...cli.prefix, ...args], {
        cwd: cwd ?? os.homedir(),
        env: childEnv({ ...cli.env, ...env }),
        windowsHide: true,
        detached: !IS_WIN, // a group of its own, so killTree reaches what it starts
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = '';
    let stderr = '';
    let buf = '';
    let timedOut = false;
    let aborted = false;
    let again = null;
    let drain = null;
    let settled = false;
    running.add(child);
    const stop = () => {
      killTree(child);
      again ??= setInterval(() => killTree(child, { force: true }), KILL_AGAIN_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanUp = () => {
      settled = true;
      running.delete(child);
      for (const t of [timer, drain]) clearTimeout(t);
      clearInterval(again);
      signal?.removeEventListener('abort', onAbort);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      if (stdout.length < 4_000_000) stdout += d;
      if (!onLine) return;
      buf += d;
      if (buf.length > 8_000_000) buf = ''; // one runaway line without an end is dropped, not kept growing
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        if (line.trim()) {
          try {
            onLine(line);
          } catch (err) {
            console.error('[acc] cli line handler:', err);
          }
        }
      }
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < 200_000) stderr += d;
    });
    child.on('error', (err) => {
      if (settled || child.pid) return; // an error after it started (a failed kill, say) isn't the end of it
      cleanUp();
      reject(err);
    });
    const finish = (code) => {
      if (settled) return;
      // Stopped: nothing it started may outlive it.
      if ((aborted || timedOut) && !IS_WIN) killTree(child, { force: true });
      cleanUp();
      if (onLine && buf.trim()) {
        try {
          onLine(buf.replace(/\r$/, ''));
        } catch (err) {
          console.error('[acc] cli line handler:', err);
        }
      }
      resolve({ code, stdout, stderr, timedOut, aborted });
    };
    child.on('close', finish);
    // 'close' waits for the output to end, which a program it left running can hold open for ever.
    child.on('exit', (code) => {
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(code);
      }, DRAIN_MS);
    });
    child.stdin.on('error', () => {}); // the program may exit before reading all of stdin
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

const quoteWin = (s) => (/[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/**
 * Opens a console window running a command, for sign-in and install steps that need the person to interact.
 * Windows only. The window stays open afterwards so any message can be read. Returns false elsewhere.
 */
export function openConsole(command, args, { title = 'RunFex', cwd = os.homedir() } = {}) {
  if (!IS_WIN) return false;
  const line = [command, ...args].map(quoteWin).join(' ');
  const script = `title ${title.replace(/[&|<>^"]/g, '')} & ${line} & echo. & echo You can close this window now.`;
  const child = spawn(systemExe('cmd.exe'), ['/d', '/s', '/k', `"${script}"`], {
    cwd,
    env: childEnv(NO_FOLDER_PROGRAMS),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    windowsVerbatimArguments: true,
  });
  child.on('error', (err) => console.error('[acc] open console:', err.message));
  child.unref();
  return true;
}

/** Finds files with an extension under a folder, newest first, skipping anything older than `since`. */
export function walkFiles(root, ext, { since = 0, maxDepth = 6, limit = 4000 } = {}) {
  const out = [];
  const visit = (dir, depth) => {
    if (depth > maxDepth || out.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p, depth + 1);
      else if (e.isFile() && e.name.endsWith(ext)) {
        try {
          const st = fs.statSync(p);
          if (st.mtimeMs >= since) out.push({ path: p, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          /* removed while reading */
        }
      }
    }
  };
  visit(root, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}
