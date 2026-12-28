import { app, BrowserWindow, Menu, Notification, Tray, dialog, globalShortcut, nativeImage, nativeTheme, powerMonitor, screen, shell } from 'electron';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { moveAppFolder, moveProfile } from './migrate.js';
import { explainStartError } from '../server/start-error.js';
import { startInstaller, startInstalledCopy, startOnPort, stillRunning } from './launch.js';
import { guardNavigation, guardPermissions, openFolder, openSignIn } from './navigation.js';
import { createNotifier } from './notify.js';
import { problemText, watchPage } from './page-health.js';
import { MIN_SIZE, placeWindow, reachable, readState, saveState } from './window-state.js';
import { systemExe } from '../server/local/cli.js';
import { canManageInstalledWindowsIntegration, handOffTarget, isNormalLaunch, parseInstallLocation, samePath, shortcutsToRepair } from './identity.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON = path.join(root, 'public', 'icon-512.png');
// The window buttons' colors, matching the app's frame in each theme.
const TITLE_BAR = { dark: { color: '#1f1e1d', symbolColor: '#b7b5a9' }, light: { color: '#f0eee6', symbolColor: '#5e5d59' } };
const TITLE_BAR_HEIGHT = 35;
// The keys you can choose (Settings → Desktop app) to bring RunFex forward from any program, as Electron names them.
const ACCELERATORS = { 'Ctrl+Alt+M': 'Control+Alt+M', 'Ctrl+Alt+Space': 'Control+Alt+Space', 'Ctrl+Shift+Space': 'Control+Shift+Space' };

// The app ID stays the same through the rename to Meridian, so installs update in place and keep their taskbar pin.
// A copy run from source gets its own ID, so its taskbar button (named "Electron") never stands in for Meridian's.
const APP_ID = 'com.aicommandcenter.desktop';
app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`);

// electron-builder's ID for this app: its install key (InstallLocation) and its "Installed apps" entry.
const INSTALL_KEY = String.raw`HKCU\Software\142f0647-14b0-5c03-a7de-b9cdb5cd6a52`;
const UNINSTALL_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\142f0647-14b0-5c03-a7de-b9cdb5cd6a52`;

const realPath = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

/** Where the installer put Meridian on this computer, or null (running from source, or installed some other way). */
const INSTALL_DIR = (() => {
  if (process.platform !== 'win32' || !app.isPackaged) return null;
  try {
    const dir = parseInstallLocation(execFileSync(systemExe('reg.exe'), ['query', INSTALL_KEY, '/v', 'InstallLocation'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }));
    return dir ? realPath(dir) : null;
  } catch {
    return null;
  }
})();
const isInstalledCopy = () => Boolean(INSTALL_DIR) && samePath(path.dirname(realPath(process.execPath)), INSTALL_DIR);

/**
 * On Windows only the installed copy shows Windows notifications, or even asks whether it can: the first time a copy
 * calls Notification.isSupported(), Electron registers it for notifications and writes a Start menu shortcut named
 * after the program (Meridian.exe → "Meridian"), pointing at that copy. A test or development copy would take over
 * Meridian's own Start menu shortcut, so the installed-copy check comes first.
 */
// Keep the launch context before boot sets a default ACC_DATA_DIR for the server.
const launchContext = { argv: process.argv.slice(), env: { ACC_DATA_DIR: process.env.ACC_DATA_DIR } };
const mayManageInstalledWindowsIntegration = () => canManageInstalledWindowsIntegration({ ...launchContext, installed: isInstalledCopy() });
const canNotify = () => (process.platform !== 'win32' || mayManageInstalledWindowsIntegration()) && Notification.isSupported();

/**
 * Opened through a shortcut that points at another copy of Meridian (see identity.js): open the installed one
 * instead, with the same arguments, and close this one. Never twice in a row.
 */
async function handOffToInstalledCopy() {
  if (process.env.MERIDIAN_HANDED_OFF) return false;
  const target = handOffTarget({ execPath: realPath(process.execPath), installDir: INSTALL_DIR, packaged: app.isPackaged, exists: fs.existsSync });
  if (!target) return false;
  try {
    return await startInstalledCopy(target, process.argv.slice(1), { spawnImpl: spawn, env: { ...process.env, MERIDIAN_HANDED_OFF: '1' } });
  } catch {
    return false;
  }
}

/** The installed copy points Meridian's Start menu, desktop and taskbar shortcuts back at itself (see identity.js). */
function repairShortcuts() {
  if (!mayManageInstalledWindowsIntegration()) return;
  const files = [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Meridian.lnk'),
    path.join(app.getPath('desktop'), 'Meridian.lnk'),
    path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', 'Meridian.lnk'),
  ];
  for (const file of [...files]) files.push(path.join(path.dirname(file), 'RunFex.lnk'));
  const shortcuts = [];
  for (const file of files) {
    try {
      if (fs.existsSync(file)) shortcuts.push({ file, link: shell.readShortcutLink(file) });
    } catch {
      /* leave anything we can't read alone */
    }
  }
  for (const { file, link } of shortcutsToRepair(shortcuts, process.execPath)) {
    try {
      shell.writeShortcutLink(file, 'update', {
        target: process.execPath, cwd: path.dirname(process.execPath), icon: process.execPath, iconIndex: 0, appUserModelId: link.appUserModelId || APP_ID,
      });
    } catch {
      /* a shortcut we can't write stays as it is */
    }
  }
}

/**
 * Up to 1.1 the app was called "AI Command Center", then Meridian, and Electron names the data folder after the app.
 * Move the profile (your account, data, sign-in and window settings) to the RunFex name the first time this version
 * starts: an AI Command Center folder first takes the Meridian name as before, then the whole Meridian folder becomes
 * RunFex in one rename. If a move can't happen, keep using the folder where the profile is, so nothing is ever left
 * behind or split.
 */
function moveDataFromOldName() {
  // Copies started with their own folders (tests, --user-data-dir) keep them.
  if (!app.isPackaged || !isNormalLaunch(launchContext)) return;
  const appData = app.getPath('appData');
  const configured = app.getPath('userData');
  const current = path.join(appData, app.getName());
  if (!samePath(configured, current)) return;
  const commandCenter = path.join(appData, 'AI Command Center');
  const meridian = path.join(appData, 'Meridian');
  const moved = fs.existsSync(path.join(current, 'data'));
  const legacy = !moved && moveAppFolder(commandCenter, meridian) === 'keep-legacy' ? commandCenter : meridian;
  const result = moveProfile(legacy, current);
  const profile = result === 'keep-legacy' ? legacy : current;
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  // Electron initializes its Chromium session path separately; keep cookies and localStorage with the profile.
  app.setPath('sessionData', profile);
}
moveDataFromOldName();

/**
 * Keeps Meridian's entry in Windows' "Installed apps" list showing the right name and version. The installer writes
 * it, but an update can occasionally leave the old version there. Only the installed copy touches it, and only its
 * name and version values.
 */
function syncInstalledAppsEntry() {
  if (!mayManageInstalledWindowsIntegration()) return;
  execFile(systemExe('reg.exe'), ['query', UNINSTALL_KEY], { windowsHide: true }, (err, out) => {
    if (err) return; // installed some other way: leave it alone
    const want = { DisplayName: `RunFex ${app.getVersion()}`, DisplayVersion: app.getVersion() };
    for (const [name, value] of Object.entries(want)) {
      const has = new RegExp(String.raw`\s${name}\s+REG_SZ\s+(.*)`).exec(out)?.[1]?.trim();
      if (has !== value) execFile(systemExe('reg.exe'), ['add', UNINSTALL_KEY, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true }, () => {});
    }
  });
}

/** Shortcuts named "AI Command Center" that now point at a program that no longer exists are removed. */
function removeDeadOldShortcuts() {
  if (!mayManageInstalledWindowsIntegration()) return;
  const links = [
    path.join(app.getPath('desktop'), 'AI Command Center.lnk'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'AI Command Center.lnk'),
  ];
  for (const lnk of links) {
    try {
      if (!fs.existsSync(lnk)) continue;
      const { target } = shell.readShortcutLink(lnk);
      if (target && !fs.existsSync(target)) fs.unlinkSync(lnk);
    } catch {
      /* leave anything we can't read alone */
    }
  }
}

if (await handOffToInstalledCopy() || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let server = null;
  let tray = null;
  let trayTimer = null;
  let quitting = false;
  let busyCount = () => 0;
  let replyingCount = () => 0;
  let desktopSettings = () => ({});
  // With cloud sync on, a last copy goes up before the app quits or installs an update (server/cloud-sync.js).
  let backUpBeforeExit = async () => 'off';
  let stopRuns = null;
  let exitBackupDone = false;
  // Started by Windows at sign-in: stay in the tray until opened.
  let startHidden = process.argv.includes('--hidden');

  // The screens' work areas (without the taskbar), the main one first.
  const workAreas = () => {
    const main = screen.getPrimaryDisplay();
    return [main, ...screen.getAllDisplays().filter((d) => d.id !== main.id)].map((d) => d.workArea);
  };

  /** A window hidden while its monitor was unplugged comes back on one that's there. */
  function ensureOnScreen() {
    if (!win || win.isMaximized() || win.isFullScreen()) return;
    const b = win.getNormalBounds();
    const areas = workAreas();
    if (reachable(b, areas)) return;
    const { x, y, width, height } = placeWindow(b, areas);
    win.setBounds({ x, y, width, height });
  }

  function showWindow({ hash = null, task = null } = {}) {
    if (!win) {
      startHidden = false; // still starting: it shows as soon as it's ready
      return;
    }
    if (win.isMinimized()) win.restore();
    ensureOnScreen();
    win.show();
    win.focus();
    if (task) win.webContents.executeJavaScript(`window.accOpenTask && window.accOpenTask(${Number(task)})`).catch(() => {});
    else if (hash) win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => {});
  }

  /** Quitting from the tray stops running tasks, like closing the window does, so it asks the same way. */
  function quitFromTray() {
    const work = stillRunning({ tasks: busyCount(), replies: replyingCount() });
    if (work) {
      const choice = dialog.showMessageBoxSync({
        type: 'question', title: 'RunFex', message: work.message,
        detail: `If you quit, ${work.many ? 'they stop' : 'it stops'}. What a task has changed so far stays, and you can run it again.`,
        buttons: ['Keep running', 'Quit anyway'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (choice !== 1) return;
    }
    quitting = true;
    app.quit();
  }

  function updateTrayMenu() {
    if (!tray) return;
    const busy = busyCount();
    tray.setToolTip(busy ? `RunFex · ${busy} task${busy === 1 ? '' : 's'} running` : 'RunFex');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open RunFex', click: () => showWindow() },
      { label: busy ? `${busy} task${busy === 1 ? '' : 's'} running` : 'Nothing running', enabled: false },
      { label: 'Tasks', click: () => showWindow({ hash: '#tasks' }) },
      { type: 'separator' },
      { label: 'Quit', click: quitFromTray },
    ]));
  }

  /** The tray icon that keeps the app reachable while its window is hidden. */
  function ensureTray() {
    if (tray) return;
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.on('click', () => showWindow());
    updateTrayMenu();
    trayTimer = setInterval(updateTrayMenu, 15_000);
  }

  function removeTray() {
    clearInterval(trayTimer);
    tray?.destroy();
    tray = null;
  }

  const notifier = createNotifier((options) => new Notification(options), { open: (to) => showWindow(to) });

  function hideToTray(firstTime) {
    ensureTray();
    win.hide();
    if (firstTime && canNotify()) {
      notifier.show({ title: 'RunFex is still running', body: 'Tasks, syncs and alerts keep going. Open it again from the icon in the system tray.', kind: 'my_task_done' }, { icon: ICON, silent: true });
    }
  }

  // Opened again while it runs. Windows starting it at sign-in (--hidden) isn't you opening it.
  app.on('second-instance', (_event, argv = []) => {
    if (!argv.includes('--hidden')) showWindow();
  });
  app.on('activate', () => showWindow());

  /** Brings the window forward with the chat ready to type in, from any program. */
  function quickAsk() {
    showWindow();
    win?.webContents.executeJavaScript('window.accQuickAsk && window.accQuickAsk()').catch(() => {});
  }

  let shortcut = null; // the accelerator registered now
  let shortcutTimer = null;
  /**
   * The keys that bring RunFex forward from any program. Off until you choose keys in Settings. If another program
   * already holds them, Settings says so, and the app tries again every minute in case that program lets go.
   */
  function applyShortcut(keys) {
    const want = ACCELERATORS[keys] ?? null;
    if (shortcut && shortcut !== want) {
      globalShortcut.unregister(shortcut);
      shortcut = null;
    }
    clearInterval(shortcutTimer);
    shortcutTimer = null;
    if (!want) {
      globalThis.accShortcutState = { keys: 'off', registered: false };
      return;
    }
    const attempt = () => {
      if (shortcut !== want) {
        try {
          if (globalShortcut.register(want, quickAsk) && globalShortcut.isRegistered(want)) shortcut = want;
        } catch {
          /* an accelerator this system can't register */
        }
      }
      globalThis.accShortcutState = { keys, registered: shortcut === want };
      return shortcut === want;
    };
    if (!attempt()) {
      shortcutTimer = setInterval(() => {
        if (attempt()) {
          clearInterval(shortcutTimer);
          shortcutTimer = null;
        }
      }, 60_000);
    }
  }

  async function boot() {
    // The desktop app keeps its own database in the user's app-data folder.
    process.env.ACC_DATA_DIR ??= path.join(app.getPath('userData'), 'data');
    const { startServer } = await import('../server/app.js');
    server = await startOnPort(startServer, 4317);
    const { getSettings } = await import('../server/db.js');
    const { runningCount } = await import('../server/runner.js');
    ({ stopAllRuns: stopRuns } = await import('../server/local/cli.js'));
    const { teamRunningCount } = await import('../server/team.js');
    ({ replyingCount } = await import('../server/assistant.js'));
    ({ backUpBeforeExit } = await import('../server/cloud-sync.js'));
    busyCount = () => runningCount() + teamRunningCount();
    desktopSettings = () => getSettings().desktop ?? {};
    const { inQuietHours } = await import('../server/util.js');
    const { wakeScheduler } = await import('../server/sync.js');

    const origin = `http://127.0.0.1:${server.port}`;
    Menu.setApplicationMenu(null);
    // No Windows title bar: the app's own top row is the bar, with Windows' minimize, maximize and close buttons drawn
    // over its right end in the app's colors. The window keeps its rounded corners, shadow and resizable edges.
    const startTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    const placeFile = path.join(app.getPath('userData'), 'window.json');
    const { maximized, ...place } = placeWindow(readState(placeFile), workAreas());
    win = new BrowserWindow({
      ...place,
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      title: 'RunFex',
      icon: ICON,
      backgroundColor: TITLE_BAR[startTheme].color, // matches the page, so there's no flash
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...TITLE_BAR[startTheme], height: TITLE_BAR_HEIGHT },
      show: false,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    // Shown once the page is drawn, or after a while even if it isn't: a window that's missing explains nothing.
    let firstShown = false;
    const firstShow = () => {
      if (firstShown || !win) return;
      firstShown = true;
      if (startHidden) return ensureTray();
      if (maximized) win.maximize();
      win.show();
    };
    win.once('ready-to-show', firstShow);
    const showAnyway = setTimeout(firstShow, 10_000);
    // Started hidden, the first time it's opened is when it takes up the whole screen again.
    let maximizeLater = startHidden && maximized;
    if (maximizeLater) win.once('show', () => {
      maximizeLater = false;
      win?.maximize();
    });

    let saving = null;
    const savePlace = () => {
      clearTimeout(saving);
      if (win && !win.isDestroyed() && !win.isMinimized()) saveState(placeFile, { ...win.getNormalBounds(), maximized: win.isMaximized() || maximizeLater });
    };
    const saveSoon = () => {
      clearTimeout(saving);
      saving = setTimeout(savePlace, 500);
    };
    for (const event of ['resize', 'move', 'maximize', 'unmaximize']) win.on(event, saveSoon);
    screen.on('display-removed', () => win?.isVisible() && ensureOnScreen());
    win.on('closed', () => {
      clearTimeout(saving);
      clearTimeout(showAnyway);
      win = null;
    });

    // Closing the window: hide to the tray when that's switched on; otherwise warn before stopping running tasks.
    let hiddenBefore = false;
    win.on('close', (event) => {
      savePlace();
      if (quitting) return;
      if (desktopSettings().keep_running) {
        event.preventDefault();
        hideToTray(!hiddenBefore);
        hiddenBefore = true;
        return;
      }
      const work = stillRunning({ tasks: busyCount(), replies: replyingCount() });
      if (!work) return;
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        title: 'RunFex',
        message: work.message,
        detail: `If you quit, ${work.many ? 'they stop. In the background they keep going' : 'it stops. In the background it keeps going'}, and the app stays in the system tray until you quit it there.`,
        buttons: ['Keep running in the background', 'Quit anyway', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      if (choice === 1) return;
      event.preventDefault();
      if (choice === 0) {
        hideToTray(!hiddenBefore);
        hiddenBefore = true;
      }
    });

    // Hooks the server calls. Only the desktop app sets them, so server mode works without them.
    globalThis.accDesktop = { version: app.getVersion() };
    globalThis.accPickFolder = async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for the AI team', properties: ['openDirectory'] });
      return r.canceled ? null : r.filePaths[0] ?? null;
    };
    /** New alerts become Windows notifications while the window isn't in front. Clicking one opens it. */
    globalThis.accDesktopNotify = (n) => {
      if (!canNotify() || desktopSettings().notifications === false) return;
      if (win && win.isVisible() && win.isFocused()) return;
      // Quiet hours: no pop-up; the alert still waits on the Alerts page.
      if (inQuietHours(desktopSettings().quiet)) return;
      notifier.show(n, { icon: ICON, silent: n.severity === 'info' });
    };
    globalThis.accApplyDesktopSettings = (d = desktopSettings()) => {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: Boolean(d.open_at_login), args: ['--hidden'] });
      if (d.keep_running) ensureTray();
      else if (win?.isVisible()) removeTray();
      applyShortcut(d.shortcut);
    };
    globalThis.accApplyDesktopSettings();
    /** The page tells the window which theme it's showing, so the window buttons match it. */
    globalThis.accSetTitleBar = (theme) => {
      if (!win || !TITLE_BAR[theme]) return;
      try {
        win.setTitleBarOverlay({ ...TITLE_BAR[theme], height: TITLE_BAR_HEIGHT });
        win.setBackgroundColor(TITLE_BAR[theme].color);
      } catch {
        /* platforms without a title bar overlay */
      }
    };
    globalThis.accOpenDataFolder = async () => {
      const err = await shell.openPath(process.env.ACC_DATA_DIR);
      if (err) throw new Error(err);
    };
    /** Opens Chromium's own notices, which come beside the program file. Always this one file. */
    globalThis.accOpenChromiumLicenses = async () => {
      const file = path.join(path.dirname(process.execPath), 'LICENSES.chromium.html');
      if (!fs.existsSync(file)) throw new Error('LICENSES.chromium.html is missing from the folder RunFex is installed in.');
      const err = await shell.openPath(file);
      if (err) throw new Error(err);
    };
    /** Opens a folder a task worked in, in File Explorer (navigation.js: only ever a folder). */
    globalThis.accOpenFolder = (dir) => openFolder(dir, { stat: fs.statSync, openPath: shell.openPath });

    // Only a registered Windows installation using its normal profile can replace the installed app.
    if (mayManageInstalledWindowsIntegration()) {
      const { verifyInstaller, handOffInstaller } = await import('../server/updates.js');
      globalThis.accInstallUpdate = async (file, asset) => {
        await backUpBeforeExit({ ms: 10_000 });
        await verifyInstaller(file, asset);
        await handOffInstaller({ busyCount: () => busyCount() + replyingCount(), launch: () => startInstaller(file, { spawnImpl: spawn }) });
        exitBackupDone = true;
        // Let the update request return while Setup waits for RunFex to exit.
        setTimeout(() => {
          quitting = true;
          app.quit();
        }, 150);
      };
    }

    // Sign in with Google: its page opens in your default browser, and the window comes forward once you're done there.
    globalThis.accOpenSignIn = (url) => openSignIn(url, (u) => shell.openExternal(u));
    globalThis.accSignInFinished = () => showWindow();

    // Links to other sites open in the default browser, never inside the app window.
    guardPermissions(win.webContents.session, origin);
    guardNavigation(win.webContents, origin, (url) => shell.openExternal(url));

    // The page is loaded again when it fails, hangs on "Loading RunFex…" (Windows pauses the network around sleep, and
    // a load caught in that never finishes) or crashes. When that keeps happening, you're asked (page-health.js).
    const askAboutPage = async (kind) => {
      if (!win || win.isDestroyed() || quitting) return false;
      if (!win.isVisible()) return new Promise((resolve) => win.once('show', () => resolve(true))); // hidden: tried again when you open it
      const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'RunFex', ...problemText(kind), buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 0, noLink: true });
      if (response === 0) return true;
      quitFromTray();
      return !quitting; // you kept the tasks running: then the page is tried again
    };
    const page = watchPage(win.webContents, { ask: askAboutPage });
    let waiting = null; // the question on screen while the page doesn't answer
    win.on('unresponsive', async () => {
      if (waiting || !win?.isVisible()) return;
      waiting = new AbortController();
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', title: 'RunFex', message: 'RunFex’s window isn’t responding', detail: 'You can wait, or load the page again. Tasks that are running go on either way. Text you typed and didn’t send is lost.',
        buttons: ['Wait', 'Load again'], defaultId: 0, cancelId: 0, noLink: true, signal: waiting.signal,
      }).catch(() => ({ response: 0 }));
      const answered = !waiting.signal.aborted;
      waiting = null;
      if (answered && response === 1 && win && !win.isDestroyed()) win.webContents.forcefullyCrashRenderer(); // watchPage loads it again
    });
    win.on('responsive', () => waiting?.abort());

    // After sleep, what came due meanwhile is looked at now, and the page shows how things stand.
    powerMonitor.on('resume', () => setTimeout(() => {
      wakeScheduler();
      if (!win || win.isDestroyed()) return;
      page.check();
      win.webContents.executeJavaScript('window.accRefresh && window.accRefresh()').catch(() => {});
    }, 3000)); // the network takes a moment to come back

    // On first run the window receives the one-time setup code, so nothing needs copying from a console.
    // A load that fails is taken care of above, so it doesn't end the app.
    await win.loadURL(server.setupCode ? `${origin}/?setup=${encodeURIComponent(server.setupCode)}` : origin).catch((err) => console.error('[acc] window:', err.message));
  }

  app.whenReady().then(() => {
    removeDeadOldShortcuts();
    syncInstalledAppsEntry();
    repairShortcuts();
    return boot();
  }).catch((err) => {
    console.error('[acc] start:', err);
    const e = explainStartError(err);
    const pick = dialog.showMessageBoxSync({ type: 'error', title: 'RunFex', message: e.title, detail: `${e.message}\n\n${e.detail}`, buttons: ['Try again', 'Open data folder', 'Quit'], defaultId: 0, cancelId: 2, noLink: true });
    if (pick === 0) app.relaunch();
    if (pick === 1) shell.showItemInFolder(e.file);
    exitBackupDone = true; // there's no open database to copy
    app.quit();
  });

  // Closing the window quits the app, like any other desktop application. When it's to go on in the tray, the window is
  // hidden instead (above), so one that closed is never waiting there with nothing left to open.
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    quitting = true;
    removeTray();
    // With cloud sync on and something changed since the last copy, that copy goes up first (a few seconds at most),
    // with the window already gone; then the app quits for real.
    if (!exitBackupDone) {
      exitBackupDone = true;
      event.preventDefault();
      if (win && !win.isDestroyed()) win.hide();
      backUpBeforeExit({ ms: 6000 }).catch(() => {}).finally(() => app.quit());
      return;
    }
    server?.close();
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    stopRuns?.(); // the AI apps still working end with RunFex
  });
}
