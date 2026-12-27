# Installing, updating and the window

For the Windows desktop app. To run RunFex from its source, see [Developing RunFex](developing.md).

## Install

Download `RunFex-Setup-<version>.exe` from [GitHub Releases](https://github.com/Ayaan-M-Khan/RunFex/releases/latest) and run it. It adds RunFex to the Start menu and the desktop. The installer is unsigned, so Windows may warn you: check its SHA-256 against the one in the release notes first. On a fresh install, open RunFex and choose a username and password.

The app keeps its data in `%APPDATA%\RunFex\data`. It syncs, raises alerts, runs tasks and accepts task reports only while it's running. Its local server listens on port 4317, or a free port if 4317 is taken.

## Update

- **Updates:** the app checks this project's GitHub releases every few hours and lets you know when there's a new version. Only the newest version's alert is kept, and it clears itself once that version is installed. **Settings → Updates** shows what's new and installs it: the app downloads the installer, checks it against the release (size and GitHub's SHA-256 checksum), starts the installer and closes only once the installer is running, then updates in place and opens again, with your data kept. A release without a published checksum, or an installer Windows won't start, leaves the app open with the reason, and the release page link still works. It won't install while tasks are running. Public releases are read directly; while the repository is private, the check and download use your GitHub CLI sign-in (`gh auth login`), and the app never handles the token. Turn the automatic check off under **Settings → Desktop app**.
- **While it downloads** you see the real progress and can stop it. After the restart, RunFex says whether the update went in.
- **To update by hand,** close RunFex and run the new installer over the installation. Don't uninstall first. If an update changes how data is stored, RunFex makes a [recovery point](../backups.md) before it.
- **Uninstalling** leaves your data in `%APPDATA%\RunFex`, and installing again picks it up. To remove it, use **Privacy & data → Delete everything** first.

## The window

- **The window** has no Windows title bar: the top row (tabs and explorer header) is the bar. Drag it to move the window, double-click to maximize; minimize, maximize and close are Windows' own buttons in the app's colors.
- **Closing the window** quits the app, unless tasks are running: then it asks whether to keep them going in the background. **Settings → Desktop app** can keep it running in the system tray every time, and start it in the tray when you sign in to Windows.
- **Windows notifications** show new alerts while the app isn't in front, including "AI team finished" and "Task failed" for tasks you started. Click one to open it. **Quiet hours** in Settings → Desktop app (for example 10 pm to 7 am) hold them back overnight; the alerts still wait on the Alerts page.
- **Shortcuts stay on the installed app:** the Start menu and desktop shortcuts are named RunFex. If a shortcut opens another copy, that copy hands off to the installed app, which repairs the shortcut target. Windows notifications are registered by the installed app, and test copies with their own data folders leave the shortcuts alone.
- **The layout** works like a code editor:
  - An icon bar on the left for each section.
  - An **Explorer** with your connected tools, what's running and what's up next.
  - **Tabs** for the pages you've opened (middle-click, × or Ctrl+W closes one; Ctrl+Shift+T opens it again), a breadcrumb bar, and a status bar along the bottom. The status bar shows which AI answers, your connections, live work, the next automation and the version.
  - In narrower windows the explorer folds away. On phones, the bottom tab bar takes over.
- **It remembers** its size and place, which panels you widened and what you viewed last. If the page stops responding it loads again, and if RunFex can't start it says why and leaves your data as it is.

## Overview and alerts

- **Overview** shows what needs you (changes waiting for review, failures, tools that need a sign-in), what's running, what just finished and how your backups stand. Its arrange button hides sections or puts them in another order.
- **Alerts** are grouped by day, with **All** and **Unread**, **Mark all as read**, and **Clear read** (it asks first; unread alerts stay, and a cleared alert isn't raised again as new). A task's finished alert has **Open task**. **Snooze** (the clock on an alert) hides one for an hour or until 8 am tomorrow; it comes back unread, and **Bring back now** returns every snoozed alert at once. The window's title counts unread alerts.
- **Settings** starts with **On this page** links to each section.
- **Repeats** of the same alert are grouped, and where it makes sense an alert has the fix on it, such as **Try again**.

## Search and shortcuts

- **Ctrl+P** or **Ctrl+K** opens the search and command palette: jump to any page, tool, task or conversation, or type **>** for commands (new task, run a saved prompt, pause automations, switch theme, check for updates and more). From three letters it also searches inside things, under **Found inside**: task results and instructions, what each AI in a team or Ask all wrote, your conversations, the names of files tasks changed, and automation prompts, with the words around each match. The search runs in the app's own database on this computer.
- **From any program:** choose keys under **Settings → Desktop app → Shortcut from anywhere** (Ctrl+Alt+M, Ctrl+Alt+Space or Ctrl+Shift+Space; off until you choose). They bring RunFex forward with the chat ready to type in. If another program already uses them, Settings says so and RunFex tries again every minute.
- **Ctrl+Shift+P** opens it straight on commands.
- **Ctrl+L** opens the chat as a side panel next to whatever page you're on.
- **/** jumps to the page's own search on Tasks and Projects (each says how many match, "3 of 12 tasks"), and to the overview's command bar anywhere else.
- **Ctrl+Tab** and **Ctrl+Shift+Tab** go to the next and previous tab, **Alt+1** to **Alt+9** to a tab by its place, and **Left** and **Right** move between the buttons of a filter row.
- **?** lists every shortcut. In the palette, **>** also finds each Settings section ("Settings: Backup"), **Close other tabs**, **Mark all alerts as read**, **Clear read alerts…** and downloads of your ratings or AI usage as CSV.

In the search box on Tasks and in Ctrl+P you can also type:

| Type | To find |
| --- | --- |
| `invoice export` | Both words, in any order |
| `"invoice export"` | That exact phrase |
| `-draft` | Leaves out what has this word |
| `tag:client-a` `ai:codex` `status:failed` | By tag, AI or how it went |
| `folder:website` `file:app.js` | By project folder or changed file |
| `is:pinned` `is:changed` `is:team` | Pinned, changed files, AI team |
| `after:2026-11-01` `before:2026-12-01` | By date |
