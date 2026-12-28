# AI teams and Ask all

Several AIs on one goal: split the work, or compare their answers.

The overview's command bar has three modes: **Ask** (the assistant), **AI team** (split the work) and **Ask all** (compare answers).

**Ask all** sends one request to every connected AI that can take part (up to six) at the same time. Each answers on its own, then the builder (Claude Code first) combines the answers into one, saying where they disagreed. The task keeps every AI's answer, so you can compare them. If combining fails, the separate answers are still saved.

- **One slow AI doesn't hold it up.** Once two AIs have answered, the rest get as long again as that took (at least a minute). Any still answering then are left out, the answers in hand are combined, and the task says who was left out.
- **Which AIs take part.** AI teams and Ask all use AIs signed in with an API key or a cloud provider, GitHub Copilot, and Gemini through Antigravity. Claude and ChatGPT plans, Gemini CLI with a Google account and Cursor are left out, because their terms don't clearly allow it. Those still work for one task at a time. [The list](../provider-compliance.md#what-runfex-uses-each-sign-in-for).
- **What it costs.** If one of them is billed per use, RunFex asks each time before it starts.
- **Who gets it.** The command bar names each AI and its company before you send. **Settings → What leaves this computer** can also ask you first each time one request goes to several AIs (scheduled runs don't ask), and keep work from moving to another company by itself when an AI can't finish.
- **Go on with one AI.** **Continue from here** on an Ask all task can ask them all again, or **Go on with** one of the AIs that answered: it continues from its own answer, as an assistant task with that AI.

## The AI team

Give one goal to several AIs that split the work. Switch the command bar to **AI team**, or choose **New AI team task** on the Tasks page. Your connected AIs split the work, each doing the part it's best suited to:

| Stage | Role | First choice, then |
| --- | --- | --- |
| Plan | Planner | Codex, Claude Code, Gemini, Copilot, Cursor |
| Build | Builder | Claude Code, Claude API, Cursor, Copilot, Codex |
| Review | Reviewer | Codex, Claude Code, Gemini, Copilot (a different AI from the builder when one is ready) |
| Debug | Debugger | Gemini CLI, Gemini (Antigravity), Codex, Claude Code, Copilot |
| Fix | Builder | The builder applies the reviewer's and debugger's fixes |
| Final check | Reviewer | One more look |

If the review approves the work, the debug and fix stages are skipped. If an AI can't do its part (signed out, blocked, timed out), the next one suited to that role takes over, and the task shows who did. Change who does what in **Settings → AI team**.

Without a folder, the result is text (a draft, a plan, code to copy), saved on the task. With a folder (**Choose…** opens a folder picker), the builder creates and changes files in it, while the planner, reviewer and debugger can only read them. None of them run commands that change anything; Codex reads files by listing and printing them, inside its own sandbox (on Windows, Codex's unelevated Windows sandbox, which needs no admin rights, unless you chose another in Codex's `config.toml`). Use a folder you have a copy of, such as a git project. Working in a folder needs AI apps on this computer; the Claude API can't read or change files.

Each team task shows on the Tasks page with live progress, an expected finish, and a timeline of the stages, including what each AI wrote and how long the one working now has been at it. The assistant can also start one when you ask it to have the team do something.

- **Side by side.** Up to three AI team and Ask all tasks run at once, so a quick Ask all doesn't wait behind a long build. Two tasks never work in the same folder (or one inside it) at the same time, and that includes assistant tasks: one that needs a busy folder waits, and its row says which task it's waiting for.
- **Picking up where it stopped.** When a team task stops partway (the review timed out, say), **Pick up from Review** starts a new attempt that keeps the steps it finished, with what they wrote, and runs from the step that stopped, each step with the AI now best suited to it. **Start over** runs every step again. In a folder, the kept steps' file changes are listed on the earlier attempt.

## Checking the work with your tests

With a folder, you can give the team a **check command**, such as `npm test`, `pytest -q` or `cargo test`. RunFex itself runs it in the folder after the build (**Run check**) and again after the fixes (**Check again**), and the reviewer, debugger and fixer see what it printed. A failing check sends the team on to fix it even when the review approved the work, and the result says if it still fails at the end.

- **Remembered for the folder.** Later team tasks there, follow-ups, new attempts and automations run it too. Clear the field to stop.
- **Only what you typed.** One program and its arguments, run without a shell (so `&&`, `|` and `>` are refused), in the folder, for up to 10 minutes, and without RunFex's own settings in its environment. No AI can set or change the command. A program can be one on your PATH or one inside the folder; on Windows, put `cmd /c` before a `.cmd` or `.bat` script.
- **It runs your project's code, including what the AI just wrote.** That's what makes it useful, and why it's off until you choose a command. Use it only for a folder you trust.
- **It asks first when the AI changed what the command runs.** If the AI changed `package.json`, a Makefile, `pyproject.toml`, a test runner's config, or a script the command names (including in the attempt a task picks up from), the team stops with **Run the check** and **Skip it**, and you get an alert. With no answer in 30 minutes, the check is skipped and the team carries on.
- If the program isn't installed, the step is skipped and the team carries on without it.

### Extra roles and fix rounds

In **Settings → AI team** (a project's settings can also say who does what there):

- **Test engineer** writes tests after the build, and **Documentation writer** updates the project's documents. Both are off until you add them, and work only in a folder.
- **Fix rounds:** from 1 to 3. Each round is debug, fix, check and a last review. The team stops at the first round that passes.
- **The reviewer gets the measured changes,** worked out by RunFex from the files, not the builder's own account of them.
- **The summary** of a finished team is put together from what RunFex recorded: what changed, what the check printed, how the review went, and what's still open.
