/**
 * Updates: checks the project's GitHub releases for a newer version of RunFex.
 *
 * Only the release list is read, and nothing from your data is sent (GitHub sees your IP address, as any site does). Public releases are read directly. When
 * the repository is private, GitHub only shows them to an account with access, so the check and the download go
 * through the GitHub CLI's own sign-in on this computer, if there is one (like the other apps here, no token is
 * handled by this app). The desktop app checks every few hours (Settings → Desktop app can turn that off) and can
 * download, verify and run the new installer for you. When run as a server, you get a link to the release instead.
 */
import { beginUpdate, isUpdateInstalling, releaseUpdate, setUpdateProgress, updateProgress } from './update-state.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db, getRaw, setRaw, notify } from './db.js';
import { resolveCli, runCli } from './local/cli.js';
import { APP_VERSION } from './version.js';
import { HttpError, nowIso } from './util.js';
import { readLimitedText } from './http-limits.js';

export const REPO = 'Ayaan-M-Khan/RunFex';
// Keep historical release aliases after the repository rename. Query the current repository by default.
const REPO_NAMES = [REPO, 'Ayaan-M-Khan/Meridian', 'Ayaan-M-Khan/ai-command-center'];
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;
/** Installers are only ever downloaded from this project's own releases. */
export const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
const fromThisProject = (url, kind = 'releases/download/') => REPO_NAMES.some((r) => String(url ?? '').toLowerCase().startsWith(`https://github.com/${r}/${kind}`.toLowerCase()));
const UPDATE_DIR = path.join(os.tmpdir(), 'runfex-updates');
const STAGING_PREFIX = 'runfex-setup-';
const ASSET_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const CHECK_EVERY_MS = 6 * 3_600_000;
const RETRY_CHECK_MS = 30 * 60_000; // after a check that failed: offline at the start, or GitHub was busy
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const STALE_STAGE_MS = 24 * 3_600_000;

function isReleaseAssetUrl(url, { tag, name }) {
  return typeof url === 'string' && REPO_NAMES.some((repo) =>
    url.toLowerCase() === `https://github.com/${repo}/releases/download/${tag}/${name}`.toLowerCase());
}

function isInstallerAsset(asset) {
  return Boolean(asset && /^[\w.-]*setup[\w.-]*\.exe$/i.test(asset.name ?? '')
    && /^[\w-][\w.-]*$/.test(asset.tag ?? '') && ['web', 'gh'].includes(asset.via)
    && isReleaseAssetUrl(asset.url, asset));
}

function hasIntegrityMetadata(asset) {
  return Number.isSafeInteger(asset?.size) && asset.size > 0 && /^[a-f0-9]{64}$/.test(asset.sha256 ?? '');
}

/** Compares two versions like 0.7.0 and v0.10.1, number by number. Returns -1, 0 or 1. */
export function compareVersions(a, b) {
  const parts = (v) => String(v ?? '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

const IS_WIN = process.platform === 'win32';
/** Runs the GitHub CLI if it's installed. Returns null when it isn't. `gh` prints no token for these commands. */
async function runGh(args, timeoutMs = 20_000, signal = undefined) {
  const gh = resolveCli('gh', [IS_WIN ? '%ProgramFiles%\\GitHub CLI\\gh.exe' : '/opt/homebrew/bin/gh']);
  if (!gh) return null;
  return runCli(gh, args, { timeoutMs, signal }).catch(() => null);
}

/** The latest release, read directly when it's public or through the GitHub CLI's sign-in when it isn't. */
async function latestRelease(fetchImpl, gh) {
  const res = await fetchImpl(RELEASES_API, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'RunFex-updater' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return { release: JSON.parse(await readLimitedText(res, 5 * 1024 * 1024)), via: 'web' };
  if (res.status === 404) {
    const r = await gh(['api', `repos/${REPO}/releases/latest`]);
    if (r?.code === 0) {
      try {
        return { release: JSON.parse(r.stdout), via: 'gh' };
      } catch {
        /* fall through to the message below */
      }
    }
    throw new Error(r
      ? 'The releases are private and your GitHub CLI sign-in can’t see them. Run “gh auth login” with an account that has access.'
      : 'The releases are private. Install the GitHub CLI and sign in (“gh auth login”) with an account that has access, so the app can check for updates.');
  }
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Try again later.');
  throw new Error(`GitHub answered with an error (${res.status}).`);
}

let checking = null;
/** Only fixed messages constructed here may reach the API as actionable failures. */
class UpdateError extends HttpError {
  constructor(message, status = 422) { super(status, message); }
}

/** Called after backup and verification, synchronously before spawning Setup. */
export async function handOffInstaller({ busyCount, launch }) {
  if (busyCount() > 0) throw new UpdateError('Tasks started while preparing the update. Wait for them to finish and try again.', 409);
  try {
    await launch();
  } catch {
    throw new UpdateError('The installer could not take over. Windows may have blocked it, or another installer may be running. Finish or close that installer and try again.');
  }
}

/**
 * Only the newest "new version" alert is kept: one for a version you already have, or older than the newest
 * release, is removed. So installing an update clears its alert, and several releases leave one alert, not many.
 */
export function pruneUpdateAlerts(current = APP_VERSION, latest = getRaw('update_check')?.latest ?? null) {
  const rows = db.prepare("SELECT id, dedupe_key FROM notifications WHERE kind = 'update'").all();
  const del = db.prepare('DELETE FROM notifications WHERE id = ?');
  let removed = 0;
  for (const r of rows) {
    const v = /^update:(.+)$/.exec(r.dedupe_key ?? '')?.[1] ?? null;
    const stale = !v || (current && compareVersions(v, current) <= 0) || (latest && compareVersions(v, latest) < 0);
    if (stale) removed += del.run(r.id).changes;
  }
  return removed;
}

/** Reads the latest release and remembers it. Raises an alert once per new version. */
export function checkForUpdate({ force = false, fetchImpl = fetch, gh = runGh, current = APP_VERSION } = {}) {
  const last = getRaw('update_check');
  const age = Date.now() - Date.parse(last?.checked_at ?? ''); // below zero when the clock was set back: then it checks
  if (!force && age >= 0 && age < (last.error ? RETRY_CHECK_MS : CHECK_EVERY_MS)) return Promise.resolve(last);
  checking ??= (async () => {
    let out;
    try {
      const { release: r, via } = await latestRelease(fetchImpl, gh);
      const tag = String(r.tag_name ?? '');
      const asset = (r.assets ?? []).map((a) => ({
        name: a.name, url: a.browser_download_url, tag, via, size: a.size ?? null,
        sha256: typeof a.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(a.digest) ? a.digest.slice(7).toLowerCase() : null,
      })).find((a) => isInstallerAsset(a) && hasIntegrityMetadata(a));
      out = {
        checked_at: nowIso(),
        latest: tag.replace(/^v/i, '') || null,
        name: r.name ?? null,
        url: typeof r.html_url === 'string' && fromThisProject(r.html_url, '') ? r.html_url : `https://github.com/${REPO}/releases`,
        notes: typeof r.body === 'string' ? r.body.slice(0, 6000) : null,
        published_at: r.published_at ?? null,
        via,
        asset: asset ?? null,
        error: null,
      };
    } catch (err) {
      out = { ...(last ?? {}), checked_at: nowIso(), error: err.name === 'TimeoutError' ? 'GitHub didn’t answer in time.' : /fetch failed|terminated/i.test(err.message) ? 'Couldn’t reach GitHub. Check your internet connection.' : err.message };
    }
    setRaw('update_check', out);
    if (!out.error) pruneUpdateAlerts(current, out.latest);
    if (!out.error && out.latest && current && compareVersions(out.latest, current) > 0) {
      notify({ kind: 'update', severity: 'info', title: `RunFex ${out.latest} is available`, body: `You have ${current}. Open Settings to see what’s new and install it.`, dedupe: `update:${out.latest}` });
    }
    return out;
  })().finally(() => {
    checking = null;
  });
  return checking;
}

let prunedFor = null;

/** Runs the automatic check in the desktop app, unless it's switched off. Never throws. */
export function maybeCheckForUpdate(settings) {
  // Once per start: alerts for the version now installed (or older) go, even with the check switched off.
  if (prunedFor !== APP_VERSION) {
    prunedFor = APP_VERSION;
    try {
      pruneUpdateAlerts();
    } catch (err) {
      console.error('[acc] update alerts:', err.message);
    }
  }
  if (!globalThis.accDesktop || settings?.desktop?.check_updates === false) return;
  checkForUpdate().catch((err) => console.error('[acc] update check:', err.message));
}

/** What the UI shows about updates. */
export function updateView(current = APP_VERSION) {
  const c = getRaw('update_check');
  const available = Boolean(c?.latest && current && compareVersions(c.latest, current) > 0);
  return {
    current,
    latest: c?.latest ?? null,
    available,
    url: c?.url ?? `https://github.com/${REPO}/releases`,
    notes: available ? c.notes ?? null : null,
    published_at: c?.published_at ?? null,
    checked_at: c?.checked_at ?? null,
    error: c?.error ?? null,
    can_install: available && isInstallerAsset(c?.asset) && hasIntegrityMetadata(c.asset) && typeof globalThis.accInstallUpdate === 'function',
    installing: isUpdateInstalling(),
    progress: updateProgress(),
    result: getRaw(RESULT) ?? null,
  };
}

// ── What became of the last update ──
const VERSION_ROW = 'app_version'; // the version that ran here last
const ATTEMPT = 'update_attempt'; // { from, to, at }: handed to the installer, not seen to finish yet
const RESULT = 'update_result'; // { ok, from, to, at, told }

/**
 * Once per start, before anything else: whether this is a newer version than last time, or an update was handed to the
 * installer and this is still the old one. The page says so once, and Settings keeps it.
 */
export function noteStart(current = APP_VERSION) {
  if (!current) return null;
  const attempt = getRaw(ATTEMPT);
  // Versions before 1.35 didn't write theirs down. Being told about this one means an older one ran.
  const last = getRaw(VERSION_ROW) ?? (db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(`update:${current}`) ? '0' : current);
  let result = null;
  if (compareVersions(current, last) > 0) result = { ok: true, from: last === '0' ? null : last, to: current };
  else if (attempt?.to && compareVersions(current, attempt.to) < 0) result = { ok: false, from: current, to: attempt.to };
  if (result) setRaw(RESULT, { ...result, at: nowIso(), told: false });
  if (attempt) setRaw(ATTEMPT, undefined);
  if (getRaw(VERSION_ROW) !== current) setRaw(VERSION_ROW, current);
  return result;
}

/** The page has said it, so it isn't said again at the next start. */
export function resultTold() {
  const r = getRaw(RESULT);
  if (r) setRaw(RESULT, { ...r, told: true });
}

async function fetchReleaseAsset(asset, fetchImpl, signal) {
  let url = new URL(asset.url);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetchImpl(url.href, { redirect: 'manual', signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location || hop === 5) throw new UpdateError('GitHub did not return a usable installer download.');
    url = new URL(location, url);
    const isAssetHost = url.protocol === 'https:' && !url.port && !url.username && !url.password && ASSET_HOSTS.has(url.hostname);
    if (!isReleaseAssetUrl(url.href, asset) && !isAssetHost) throw new UpdateError('GitHub redirected the installer download to an unexpected address.');
  }
}

/** Check the staged file again after any delay before launching the installer. */
export async function verifyInstaller(file, asset) {
  if (!hasIntegrityMetadata(asset)) throw new UpdateError('This release lists no checksum or size for its installer. Use the release page.');
  const info = await fs.promises.lstat(file).catch(() => null);
  if (!info?.isFile() || info.size !== asset.size) throw new UpdateError('The download was missing or incomplete. Try again.');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== asset.sha256) throw new UpdateError('The download didn’t match the release, so it wasn’t installed. Try again.');
}

async function pruneStaging(root) {
  const entries = await fs.promises.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^runfex-setup-[a-z0-9]{6}$/i.test(entry.name)) continue;
    const stage = path.join(root, entry.name);
    const info = await fs.promises.lstat(stage).catch(() => null);
    if (info?.isDirectory() && Date.now() - info.mtimeMs > STALE_STAGE_MS) {
      await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/** Downloads to a directory owned by this attempt and verifies the published size and SHA-256. */
export async function downloadInstaller(asset, { fetchImpl = fetch, gh = runGh, dir = UPDATE_DIR, signal: stop, onProgress = () => {} } = {}) {
  if (!isInstallerAsset(asset)) throw new UpdateError('That download isn’t from RunFex’s releases.');
  if (!hasIntegrityMetadata(asset)) throw new UpdateError('This release lists no checksum or size for its installer. Use the release page.');
  await fs.promises.mkdir(dir, { recursive: true });
  if (!(await fs.promises.lstat(dir)).isDirectory()) throw new UpdateError('The RunFex update folder is unavailable.');
  await pruneStaging(dir);
  const stage = await fs.promises.mkdtemp(path.join(dir, STAGING_PREFIX));
  const file = path.join(stage, asset.name);
  const signal = AbortSignal.any([AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), ...(stop ? [stop] : [])]);
  try {
    if (asset.via === 'gh') {
      const result = await gh(['release', 'download', asset.tag, '--repo', REPO, '--pattern', asset.name, '--dir', stage], DOWNLOAD_TIMEOUT_MS, signal);
      signal.throwIfAborted();
      if (result?.code !== 0) throw new UpdateError('The GitHub CLI couldn’t download the update. Check that it’s still signed in (“gh auth status”) and try again.');
    } else {
      const response = await fetchReleaseAsset(asset, fetchImpl, signal);
      if (!response.ok || !response.body) throw new UpdateError(response.status === 403 || response.status === 429 ? 'GitHub is limiting downloads right now. Try again later.' : 'GitHub could not download the installer. Try again later.');
      // As a Node stream, because pipeline can't stop a web stream that doesn't end by itself.
      await pipeline(Readable.fromWeb(response.body), async function* (source) {
        let written = 0;
        for await (const chunk of source) {
          written += chunk.length;
          if (written > asset.size) throw new UpdateError('The download exceeds the published size. Try again.');
          onProgress({ received: written });
          yield chunk;
        }
      }, fs.createWriteStream(file, { flags: 'wx' }), { signal });
    }
    onProgress({ phase: 'checking' });
    await verifyInstaller(file, asset);
    return file;
  } catch (err) {
    await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/** A reason to show for a download that failed. Anything unexpected stays out of it: it can hold private details. */
function downloadProblem(err, stopped) {
  if (stopped) return new UpdateError('The download was stopped. Nothing was installed or changed.', 409);
  if (err instanceof UpdateError) return err;
  const code = err?.cause?.code ?? err?.code;
  if (code === 'ENOSPC') return new UpdateError('The disk is full, so the update couldn’t be downloaded. Free some space and try again.');
  if (['EACCES', 'EPERM', 'EROFS'].includes(code)) return new UpdateError('RunFex isn’t allowed to save the download in the temporary folder. Check your security software, or use the release page.');
  if (err?.name === 'TimeoutError') return new UpdateError('The download took too long and was stopped. Check your connection and try again.');
  if (err instanceof TypeError || /^(ECONN|ENET|EHOST|ENOTFOUND|EAI_|ETIMEDOUT|EPIPE|UND_ERR)/.test(code ?? '')) return new UpdateError('The connection to GitHub was lost. Check your internet connection and try again.');
  return new HttpError(502, 'The update could not be completed. Try again or use the release page.');
}

/** Downloads, checks and runs the new installer (desktop app only). The app closes, updates and opens again. */
export async function installUpdate({ busy = 0, replying = 0, download = downloadInstaller } = {}) {
  const c = getRaw('update_check');
  if (typeof globalThis.accInstallUpdate !== 'function') throw new HttpError(501, 'Updates install from the desktop app. Download the new version from the release page.');
  if (!c?.latest || compareVersions(c.latest, APP_VERSION) <= 0) throw new HttpError(400, 'You already have the newest version.');
  if (!isInstallerAsset(c.asset) || !hasIntegrityMetadata(c.asset)) throw new HttpError(400, 'This release has no verifiable Windows installer. Use the release page.');
  if (busy > 0) throw new HttpError(409, `${busy} task${busy === 1 ? ' is' : 's are'} still running. Install the update when ${busy === 1 ? 'it finishes' : 'they finish'}, or cancel ${busy === 1 ? 'it' : 'them'} first.`);
  if (replying > 0) throw new HttpError(409, 'The assistant is still answering in a conversation. Install the update when it’s done, or stop it first.');
  const signal = beginUpdate({ version: c.latest, total: c.asset.size });
  let file;
  try {
    file = await download(c.asset, { signal, onProgress: setUpdateProgress });
    signal.throwIfAborted();
    setUpdateProgress({ phase: 'handing-over', received: c.asset.size });
    setRaw(ATTEMPT, { from: APP_VERSION, to: c.latest, at: nowIso() });
    setRaw(RESULT, undefined);
    await globalThis.accInstallUpdate(file, c.asset);
    return { ok: true, version: c.latest };
  } catch (err) {
    if (file) {
      await fs.promises.unlink(file).catch(() => {});
      await fs.promises.rmdir(path.dirname(file)).catch(() => {});
    }
    setRaw(ATTEMPT, undefined);
    releaseUpdate();
    throw downloadProblem(err, signal.aborted);
  }
}
