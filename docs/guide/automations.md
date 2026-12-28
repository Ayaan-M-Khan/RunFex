# Automations

Prompts that run on a schedule, once, or when you start them.

The **Automations** page keeps prompts that run:

- **On a schedule:** every hour, every day, every weekday, once a week, on the days of the week you choose (say Monday, Wednesday and Friday), or once a month, at a time you choose (this computer's local time). A monthly one runs on a day from 1 to 31 or on the last day; a month without that day uses its last day.
- **Once:** on a date and at a time you pick, for example a long AI team task tonight while you're away. After its run it's kept, marked as run once, until you delete it or give it a new time.
- **Only when you run it:** a saved prompt you start with **Run now**, or from Ctrl+P (type its name). Useful for requests you repeat, like explaining a project or a release checklist.

**Fill-in blanks:** a saved prompt can hold up to 8 blanks, written like `{{topic}}`. Running it asks for each one first, with what you used last time filled in. `{{date}}` and `{{weekday}}` fill themselves in with this computer's local day, in scheduled runs too. A scheduled run, or one started by another automation, can't ask you anything, so a prompt with blanks of its own only runs when you run it.

**Coming up** lists the scheduled runs of the next 7 days by day, leaving out what's switched off, paused or skipped. One that runs every hour is a single line a day.

Each one runs as an assistant task or an AI team task (either optionally in a project folder) or Ask all. An assistant task with a git repository's folder can, for example, commit and push your notes every evening; it runs as a git task (see **Git work**).

- Every run goes through smart routing, shows up in Tasks with live progress, and alerts you when it finishes, like a task you start yourself.
- **Run now** tries one straight away; its switch pauses one without deleting it. **Skip next run** leaves out just the next one (it runs the time after, and the card says a run is skipped); **Don't skip** takes that back.
- **When a run completes, then run** (in an automation's form) chains another automation after it, for example a report and then a check of the report. Only completed runs set it off, never while automations are paused, at most 5 in a row, and a chain can't loop back round. **Duplicate** (the copy button on a card) opens a copy to change.
- Each card shows how its last 10 runs went and how long one usually takes. A repeating automation whose last 3 runs all failed is turned off, with an alert, so it doesn't keep running and failing; turn it back on once you've looked at why. One you run yourself is never turned off.
- **Pause all** stops every scheduled run until you resume, for example while you're travelling or saving your plans' usage. Runs that come due in between are skipped, not caught up, and a one-time run whose time passed is turned off with a note. Saved prompts and Run now still work.
- **Pause automations at the ceiling** (Settings → Budgets) does the same by itself when reported spending passes your monthly ceiling, with an alert saying so. It does it once a month: turn automations back on and they keep running.
- **History** on its card lists its runs, newest first, back to its first, with how each went, how long it took and how you rated it, and a line on how they went overall ("9 of 10 finished runs succeeded · usually takes 3 min").
- Runs happen while the app is open or in the tray. A run that was due while the app was closed is skipped and noted, instead of starting late or several times at once.
- **Which AIs it can use.** A scheduled or chained run happens without you there, so RunFex uses only a sign-in that covers that: an API key, a cloud provider, or GitHub Copilot. It doesn't use a Claude or ChatGPT plan, a Google account or Cursor for it, because their terms don't clearly allow it. A run with no such AI is skipped: the automation stays on, one alert says why, and **Run now** still works. [The list](../provider-compliance.md#what-runfex-uses-each-sign-in-for).
- **May use AIs billed per use**, in the form, is off until you turn it on. Until then a run waits rather than cost money by itself.
- The overview's **Up next** lists the next runs. Start from one of the ideas on the page or write your own.

## Checking one before you save it

The form's **Preview** shows the next five runs, which AI would take it, and what it may change. **Check without running** goes through the same checks as saving and starting it. It asks no AI and changes nothing.

## When a run didn't happen

**History** also lists the times an automation didn't run, and why: RunFex was closed or the computer asleep, automations were paused, you skipped it, a limit held it back, or the earlier run in a chain failed. Schedules follow this computer's clock through daylight-saving changes, and a run never starts twice for the same time.

An automation with **Review before applying** leaves its changes for you. One chained after it doesn't wait for your review, and the preview says so.
