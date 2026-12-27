# Tasks, projects and file changes

Following work, reviewing what an AI changed in your files, and undoing it.

## The Tasks page

Everything your AIs did, your live sessions, and work you start here, back to your first task. The filters along the top show how many tasks each has. **Filters** narrows the list by AI, project, dates and more, and **Search tasks** takes the same words as [Ctrl+P](installing.md#search-and-shortcuts).

- **Completed, failed, cancelled and interrupted** are kept apart. Work you stopped, or that ended because RunFex closed, doesn't count as a failure in the statistics.
- **After a failure** the task's panel offers what fits: run it again, choose another AI, or for an AI team pick up from the step that stopped.

## Reviewing changes before they're applied

When you give a task a folder, choose how the AI may change it:

| Choice | What happens |
| --- | --- |
| Apply directly (default) | The AI changes your files as it works. **Put back** can undo most of it. |
| Review before applying | The AI works in a separate copy. Nothing is in your folder until you accept it. |
| Separate Git branch and folder | The same, on a branch of its own. |
| Read only | The AI can read the folder and answer, but change nothing. |

With a review, the task's panel lists every changed file with its lines. Accept or reject a file, a part of one, or everything that's left. If you changed the same file meanwhile, RunFex writes nothing and asks which version you want. Changes waiting for you are listed on Overview and at the top of Tasks. RunFex never commits to your branch, merges or pushes. [How separate copies work, and their limits](../workspaces.md).

## What a task changed

When an assistant task or an AI team works in a folder, its panel lists **What changed**: every file it added, changed or deleted, with the lines added and removed, and a line-by-line diff of each text file when you open it. **Open** next to the folder shows it in File Explorer.

<p align="center"><img src="../screenshots/changes.png" width="720" alt="What changed on a finished AI team task: a Put back button and three files with lines added and removed, one of them open to show its diff"></p>

- RunFex reads the folder when the task starts and again when it ends, and compares the two. It only reads files: it runs no programs in the folder (not even git), and never follows links that lead out of it.
- Files that often hold passwords or keys (`.env`, private keys, credential files) are listed when they change, but their contents are never kept, so they don't end up in the app's data or in a backup.
- Generated and downloaded folders (`.git`, `node_modules`, `dist`, `.venv` and the like) aren't read. Binary files are listed without a diff, and so are very large ones. A very large folder is read up to 20,000 files, and the panel says when some changes may be missing.
- Changes you or other programs made in the folder while the task ran are included too, since the app can't tell them apart.
- The list is kept with the task: deleting the task, or the retention clean-up in Privacy & data, removes it. Backups and your downloaded copy include it.

### Putting it back

**Put back** in **What changed** undoes the task's changes in the folder: changed files get their earlier contents, files it added are deleted (with any folders it created, once they're empty), and files it deleted come back. Each file's row can also be put back on its own. It asks first, in plain words.

- A file is touched only if it's still exactly as the task left it, checked by its contents. Anything you or another program changed since is left as it is, and the panel says which files, and why, before and after you choose Put back.
- Changed files come back byte for byte, line endings and all. To make that possible, RunFex keeps a copy of each text file the task changed or deleted, as it was before the run, for 30 days (up to 8 MB per task). Files that often hold passwords or keys, binary files and very large files aren't kept, so they're listed as not put back.
- It writes only inside the task's folder: never through a link or junction, never into `.git` or the other folders it doesn't read, and never while another task is working in the same folder.
- Git tasks can't be put back here, since their work may already be committed or pushed: undo those with git.
- Backups and your downloaded copy leave out the earlier copies, so a task restored from a backup shows its changes but can't put them back.

## Projects

**Projects** in the icon bar shows the folders your AI apps worked in recently, newest first:

- **Where they come from:** the sessions listed on Tasks, which Claude Code, Codex, Gemini CLI and GitHub Copilot CLI record on this computer (this month's, and always at least the last 8 days, up to 60 per app; each session's folder is in its app's own logs, and Gemini CLI writes its project's folder to a `.project_root` file), and the tasks RunFex ran in a folder. Sessions whose app didn't record a folder are grouped last, and projects whose folder has since been deleted wait in a closed section at the bottom.
- **Moved sessions:** a Claude Code session can start in one folder and move to another (the Claude desktop app does this). Claude Code files it under the folder it moved to and only finds it again from there, so that's its project and where Resume runs it.
- **For each project:** which apps worked there and how many sessions each, the tokens they recorded (left out, not counted as zero, where an app doesn't record them), when it was last active, and whether a session is active now. Open one to see its sessions, or **Open folder** in File Explorer.
- **New task here** opens the assistant task form with the project's folder filled in, and **Add instructions** gives the project its own standing instructions. Neither is offered for a deleted folder or one a task can't work in, such as your home folder.
- **Search** finds projects by name or folder, and sessions by what you first typed in them, their app or model.
- **Open ones stay open:** the projects you open are remembered on this computer until you sign out.
- **Resume** opens a session again in its own app, in a new window in its folder, continuing that conversation. It runs each app's own command: `claude --resume <id>`, `codex resume <id>`, `gemini --resume <id>` or `copilot --resume=<id>`. A session's panel on Tasks has the same button and shows the command. Resume isn't offered when the app didn't record the session's ID or folder, the folder no longer exists, or Claude Code filed the session under a folder it never ran in, and the row says why.

<p align="center"><img src="../screenshots/projects.png" width="720" alt="Projects: three project folders, newest first. billing-service is open and active now, with its Claude Code and Codex sessions, their tokens and models, and a Resume button on each"></p>

In the demo, Projects shows sample folders and sessions; Resume and Open folder are off there.

### A project's own settings

**Project settings** on a project's card holds what you usually want in that folder: the AI and model it prefers, how AIs may change files, who does what in an AI team, the check command, folders to leave out of change tracking, and the editor to open it in. A choice you make for one request always wins, and a project can't allow an AI you've turned off.

## Pins, notes and reports

- **Pin** a task in its panel to list it first on Tasks (with a **Pinned** filter, and first in the palette) and keep it when the clean-up in Privacy & data removes old work.
- **Your note** in a task's panel is for anything you want to remember about it (up to 4,000 characters; Ctrl+Enter saves). The row shows its first line and the Tasks search finds it. Notes stay on this computer and in your backups (with cloud sync on, encrypted in your runner too), and are never sent to an AI: the assistant's view of your tasks leaves them out.
- **Save report** saves the whole task as a Markdown file: what it was, who ran it and when, why that AI, your note, each step of an AI team, the result, the files it changed and how you rated it.
- **Tags** in a task's panel (up to 5, like "client-a" or "release") show on its row, and a **Tags** row on Tasks shows just the tasks with one. **Remind me** in the same place sends an alert (and a Windows notification in the desktop app) in an hour, in 3 hours, tomorrow at 9 am or next Monday at 9 am. Tags and reminders are kept like notes and are never sent to an AI.
- With a tag picked on Tasks, **Rename** changes it on every task that has it, and **Remove from all** takes it off them. Tags that differ only in case count as one. **Reminders** on the same row shows the tasks with a reminder set, and the next ones are listed under **Up next** in the Explorer. Ctrl+P finds tasks by their tags too.
- **Select** on Tasks ticks several tasks at once (click rows or their boxes, or **Select all shown**) to pin, unpin or delete them together. Delete asks first and leaves out sessions and work still going.
- With tasks selected, **Add tag** tags them all, and **Compare** (with two selected) shows their results side by side, with who ran each and how long it took.
- **Edit and run again** opens a new task with this one's request filled in, to change before you start it. **Save as automation** keeps the request as a saved prompt you run from Automations or Ctrl+P, or give it a schedule.
- **What's failing:** the **Failed** filter opens with where the failures came from and the errors that came back more than once.
- **Ctrl+P finds your notes** too, marked "Your note". The palette's search stays on this computer and isn't sent to an AI.
- **The command bar remembers:** press **Up** in it to bring back what you asked before (the last 30, on this computer, forgotten when you sign out). It never replaces something you've started typing.

## Task ETAs and the watcher

For every running task, the app works out an expected finish and says what it's based on:

1. **Reported:** the task sent an `eta`.
2. **From its progress:** a line fitted through its recent `progress` reports, extended to 100%.
3. **From earlier runs:** the usual length of finished runs with the same name on the same tool.

If none of these is available, the app shows "No finish estimate yet" rather than a guess. Every minute it also checks for two kinds of problems and raises an alert for each one (both can be switched off in Settings):

- **Stalled:** a task that reports progress regularly has gone quiet for much longer than usual.
- **Overdue:** a task is well past its expected finish.
