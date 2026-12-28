# Changelog

What changed in each version of RunFex. Installers are on the [Releases page](https://github.com/Ayaan-M-Khan/RunFex/releases).

## 1.36.0

### New features

- **Your account** in Sign-in & security: the name shown, dates, a copy of your account data, and signing out everywhere.
- **RunFex asks before an AI billed per use.** That's one signed in with an API key or a cloud account. You can turn the question off for each AI, in Settings under AIs billed per use. AI teams and Ask all ask every time, and each automation has its own switch.

### Changes to schedules and AI teams

- **Schedules, chains, AI teams, Ask all and the automatic daily summary no longer use a Claude plan, a ChatGPT plan, a Google account in Gemini CLI, or Cursor.** Those providers' terms don't clearly allow it. Use an API key or a cloud provider, or GitHub Copilot. Antigravity still works in AI teams, not on a schedule. [Which sign-in is used for what](docs/provider-compliance.md#what-runfex-uses-each-sign-in-for).
- Your automations stay as you set them. A run no sign-in covers is skipped, with an alert that says why, and **Run now** still works. Chats and tasks you start with one AI work as before.
- **Work never moves by itself from a plan to an AI billed per use.** Before, it could when an AI couldn't take a task or a chat.

### Improvements

- **A run you skipped stays skipped when you travel west.** If its time was still to come in the new time zone, the automation could run again the same day.
- **Alerts about your account stay on this computer.** No AI is shown them, and backups, cloud copies and the alerts CSV leave them out. Restoring a backup keeps the ones you have.
- **Usage counts no longer keep folder paths.** 1.35.0 kept the path of each task's folder for limits, also after you deleted the task, and put it in backups. RunFex now keeps a scrambled ID, and replaces stored paths when you update. Backups made earlier still have them: [what to check](docs/data-flow.md#copies-made-earlier).
- Those counts go after 62 days even when you start no new task.
- The installer no longer has the WinShell plug-in, which has no license. It sets up shortcuts with a part it already had.
- The app no longer brings its own H.264 and AAC decoders, which patents may cover. It never played video or sound.
- [Versions 0.1.0 to 1.5.9 are under the MIT License too](docs/historical-licensing.md). They named no license when they came out.
- An update download can be stopped even when the connection has gone quiet.
- Google clients you added yourself, linked accounts, passwords and two-step codes keep working. RunFex keeps a recovery point before it updates the database.

### Google sign-in

**Continue with Google isn't in this version.** RunFex's own Google client isn't ready for everyone yet, so the first run makes a local account, which does everything, offline too. If you added your own Google client, it keeps working, and these are new for you:

- Waiting for the browser has its own screen, with **Open browser again**, **Cancel** and a clear reason when it doesn't work.
- Signing in with Google uses a return address on this computer that exists only for that sign-in, and a maintained library checks Google's answer.
- Unlinking or changing Google signs out the sessions it opened, and linking raises an alert.
- You can change the linked Google account, and show its picture if you want it.
- Setting a forgotten password without the old one works for 10 minutes after signing in with Google. When that time is over, the form now asks for the old one.

## 1.35.0

### New features

- **Review before applying.** A task or AI team can work in a separate copy of a folder, or on a Git branch of its own. You accept or reject its changes by file or by part before anything reaches your folder. Read only is a choice too.
- **Project settings.** Each project can have its own preferred AI and model, way of changing files, AI team roles, check command, folders to leave out, and editor.
- **Limits.** Cap runs, tokens or dollars a day or a month, for everything or for one tool, project, automation or AI team task. RunFex can tell you, pause automations, or ask first.
- **What leaves this computer.** Choose which AIs may be used, for everything or for one project, or turn on local-only mode.
- **Backups on this computer,** made by hand or on a schedule, a preview before every restore, and recovery points you can go back to.
- **AI teams** can add a test engineer and a documentation writer, run up to three fix rounds, and finish with a summary built from what was recorded.
- **Automations** have a preview, a check that runs nothing, and a full history that says why a run didn't happen.
- **Statistics over time:** 7, 30 or 90 days or 12 months next to the period before, by AI, project, automation, team, routing choice, tool or month.
- **Diagnostics** checks each AI connection without asking an AI anything, and makes a report you can copy.
- **Overview** shows what needs you and what just finished, and you can arrange its sections.

### Improvements

- Tasks lists your whole history, with filters, sorting and search words such as `tag:`, `ai:` and `file:`.
- A preview says which AI a request will go to, and why, before you send it.
- Cancelled and interrupted work is told apart from failures everywhere, including in success rates.
- Put back shows what it would do to each file first.
- Repeated alerts are grouped, and alerts open what they're about.
- Back and forward, what you viewed last, and panel widths that stay as you set them.
- Updates show real progress, can be stopped, and say afterwards whether they went in.
- The window remembers its place, loads its page again if it stops responding, and explains a failed start.
- Every page was checked for keyboard use, names for screen readers, contrast and small windows, and what was found was fixed.

### Bug fixes

- **Put back** could delete files after a folder was read only partly, and could lose the only copy when a write failed. It now writes each file whole.
- An automation's run history was lost when a backup was restored.
- Schedules went wrong around daylight-saving changes, time-zone changes and a crash just as a run was due.
- Task counts on Overview left out older work, and pinned work could disappear behind running work.
- "Usually takes" and success rates were worked out in different ways on different pages.
- Closing RunFex could leave AI apps running, and work could start twice after a crash.
- Cloud backup could call an older copy current, and changes made just before closing weren't sent.
- "Turn on cloud sync" didn't open its form in some cases.
- A downloaded backup larger than 64 MB couldn't be restored. The limit is now 400 MB.
- Lists lost their arrow while pointed at or in focus, and the count of connected tools included the built-in assistant.

### Performance improvements

Measured with 100,000 tasks: Overview's data takes 210 ms instead of 509, Statistics 711 ms instead of 1,588, and the automations list 79 ms instead of 236. A refresh with nothing new sends nothing. [How it was measured](docs/performance.md).

### Compatibility changes

- Your data, sign-in, settings, install folder and shortcuts carry over. The program file is still `Meridian.exe`, so updates and shortcuts keep working.
- RunFex makes a recovery point before it upgrades the database. Earlier versions can't use what's new here, so go back with a recovery point or backup made before the update.
- Backups from earlier versions can be restored.
- After updating, RunFex shows once what is sent to which company. Until you press OK, no AI writes the daily summary.

### Privacy and security improvements

- Which AIs are allowed is checked right before each request, also for follow-ups, hand-overs and automations. An AI that isn't allowed in a project can't read about its tasks in the chat.
- Privacy, terms, security and data-flow documents, and every bundled package's license, can be read in the app.
- Wording about sign-in, billing and what stays on your computer was corrected where it claimed too much. The Anthropic SDK is now credited with its right license, Apache-2.0.
- Files that may hold passwords are never shown or kept in a review.

### Known limitations

- The installer is unsigned, so Windows may warn before running it.
- Cursor and Gemini (Antigravity) can't work in a separate copy or read only, because RunFex can't hold them to it.
- A separate copy isn't a sandbox for the whole computer. Folders you opened up in an AI app's own settings may still be reachable.
- No AI reports what one run cost, so limits in dollars work only for tools whose cost is reported.
- An automation chained after one that waits for review doesn't see the unaccepted changes.
- Restoring a backup brings back alerts you had cleared.
- Making a scheduled backup can hold the app up for about a second when there's a lot of data.

## 1.34.0 and earlier

See the notes on the [Releases page](https://github.com/Ayaan-M-Khan/RunFex/releases).
