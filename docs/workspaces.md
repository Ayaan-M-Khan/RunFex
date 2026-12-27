# Separate copies and review

A task that works in a folder can change it directly, as always, or work in a separate copy that you review first. This page says how that works, what is copied, and where the limits are.

## The choices

You choose when you start an assistant task or an AI team, and in an automation, once a folder is filled in.

| Choice | What happens |
| --- | --- |
| Apply directly (default) | The AI changes the files in your folder as it works. Put back can undo most of it. |
| Review before applying | The AI works in a separate copy. Nothing is in your folder until you accept it. |
| Separate Git branch and folder | The same, only for Git repositories, and refused when a Git copy can't be made. |
| Read only | The AI can read the folder and answer. Not for AI teams, which always build something. |

A choice is only offered where RunFex can hold the AI to it:

- Read only: Claude Code, Codex and GitHub Copilot, which have a way to run without edit tools or with a read-only sandbox.
- Separate copy: those three and Gemini CLI, which keep their file tools inside the folder they are started in.
- Cursor and Antigravity are left out of both. Automatic passes over an AI that can't be held to your choice, and so does handing over to another AI.

Git work, such as a commit or a push, can't wait for a review, so it is refused in a separate copy.

## How a copy is made

Copies are kept in RunFex's own data folder, under `workspaces/`. Your folder is locked only while a copy is made and while you apply something, so several tasks can work on the same project at once.

In a Git repository RunFex adds a Git worktree on a new branch, `runfex/<task>-<id>`, starting from your last commit. It works from a subfolder, from another worktree and with a detached HEAD. Review before applying uses a plain copy when a worktree isn't possible: no Git or a version older than 2.31, no commit yet, or submodules. The review says when that happened and why. A separate branch is refused in those cases.

Changes you haven't committed are copied in, unless you turn that off. They are read without touching your files, index or stash. An automation always includes them, as they are when it runs.

What stays out of a copy, and is listed in the review:

- files that may hold passwords or keys and that Git doesn't track;
- links, and repositories inside the folder;
- installed packages and other generated folders, such as `node_modules`;
- in a Git copy, files that Git ignores.

A project's check command may need some of those. An AI team skips the check when the packages are missing, and says so.

Limits: 20,000 files, 10,000 folders and 1 GB in the folder, 200 MB a file, and 100,000 files or 2 GB in the whole repository. Past them the task is refused with the reason, and nothing is changed.

## The review

The task's panel lists every added, changed and deleted file, with its line changes, the original and the proposed text. You can:

- accept or reject a file, everything that is left, or one part of a changed text file;
- search, filter by kind, expand and collapse, and copy the changes;
- undo a rejection until the review is finished;
- keep a Git copy as a branch, save what is still waiting as a patch, or discard it after confirming.

Before anything is written, the file in your folder is compared with the one the AI started from. If they differ, nothing is written and you choose: keep yours, take the AI's, or save the AI's next to yours. If the proposed file changed while you were looking at it, you are asked to look again.

A file is written whole or not at all. Earlier contents of ordinary text files are kept for 30 days, so Put back works for what you accepted. The review says when it won't, as for binary files, very large ones and files that may hold passwords. The contents of files that may hold passwords are never shown or stored.

Keep as a branch commits the changes to the copy's own branch, then removes the copy when nothing else waits in it. RunFex never commits to your branch, and never merges or pushes. Files that may hold passwords are left out of the commit, and a repository that uses content filters such as Git LFS for the changed files has to be committed by you.

## Afterwards

- A copy with undecided changes is never removed by itself. Its task can't be deleted before you decide, and the clean-up of old tasks leaves it alone.
- When everything is decided and nothing can be undone, the copy is removed. Otherwise it goes a day after your last decision, or when you choose Finish.
- A cancelled or failed task keeps what it had changed for you to review, marked as unfinished.
- After a restart, a task that was cut off is marked interrupted and its changes can be reviewed. If the database no longer knows a copy, it is listed again on the Tasks page.
- A follow-up goes on in the same copy while its review is open. What you rejected stays out, and can't be brought back after that.
- An automation that starts after another one doesn't wait for your review, so it doesn't see changes you haven't accepted. The preview says so.
- Backups hold what a review looked like, to look at only. They never hold the copies.

## Safety with Git

A repository can come from anywhere, and its settings can name programs for Git to run. RunFex runs its own Git commands without a shell and with hooks, the file monitor, external diff programs, content filters, pagers, signing, credential helpers and network access turned off. It doesn't change the repository's settings.

## What this doesn't do

- It isn't a sandbox for the whole computer. RunFex relies on each AI app to keep its file tools inside the folder it is started in. Folders you added in an AI app's own settings may still be open to it.
- A check command runs your project's code, in the copy, and that code can do anything you can.
- Links, changes in generated folders and changes inside nested repositories are named in the review, but can't be applied from it.
