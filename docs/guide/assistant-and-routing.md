# The assistant and smart routing

Chat, background tasks, and how RunFex picks the AI for each request.

## The assistant

The **Assistant** page, the command bar on the overview, and **Ask** on each tool's page all go to one assistant. It runs through the first one ready of Claude Code, a Claude API key, Codex, Gemini CLI, Gemini (Antigravity), GitHub Copilot and Cursor, or the one you pick in **Settings → Assistant** or in the chat. The same choice runs:

- **The chat.** It reads your tools, tasks, spending and alerts through the app's own functions and answers from what they return. It can also set budgets and the monthly ceiling, mark alerts read, sync tools, and start, cancel or rerun background tasks, but only when you ask. It can't add or remove tools, change keys, or control tasks or sessions that other tools run.
- **Background tasks.** Choose **New assistant task** on the Tasks page, or ask for one in the chat. It works through the task on its own and reports its progress, so the Tasks page shows a live progress bar, the current step and an expected finish. The result is saved on the task. Two run at a time; others wait in the queue. They stop if you close the app.
- **The daily summary** on the overview. It's written by itself, so only an AI whose sign-in covers that writes it; otherwise it's built from your data without AI. **Settings → AIs billed per use** decides whether a paid one may.

**Follow-ups.** A finished or failed assistant task, AI team task or Ask all has **Continue from here** on its panel: write what to do next (“make it shorter”, “now add tests”) and a new task starts that runs the same way, in the same folder for an AI team, and gets the earlier request and result to build on. The earlier result is passed as material, not as instructions. The new task links back to the one it continues.

**Run again** repeats a finished task. For an assistant task you can pick which AI runs it this time, to compare how two AIs handle the same request. **Delete task** removes a finished task with its result and its list of changed files, after asking. Sessions read from AI apps' logs aren't deleted here; turn them off in Privacy & data instead.

**Folders.** Wherever you give a task a folder, the folders you used last are offered underneath, so one click fills it in.

**Conversations** can be renamed (the pencil above the chat) and saved as a Markdown file, with each reply labelled with the AI that wrote it. Ctrl+P finds them by name. **Pin** one (the pin above the chat) and it's listed first and never cleaned up; of the others, RunFex keeps the 50 you used last.

**Files.** Attach text files to a message with the paperclip, by dropping them on the chat, or by pasting them: code, Markdown, CSV, JSON or logs, up to 4 files, 40 KB each and 100 KB together. The AI gets each one marked as material you attached, not as instructions. Files that aren't text, and files that often hold passwords or keys (`.env`, private keys, credential files), are refused. Files from earlier messages go along with later ones, newest first, up to 100 KB; the AI is told by name about any left out. GitHub Copilot, Cursor and Gemini (Antigravity) take their prompt on the command line, which Windows keeps short, so they can take roughly 20 KB: with more, Automatic picks another AI, or the chat says so.

**Ask another AI**, under the latest reply, has another connected AI answer the same message afresh, without seeing the first answer. Both stay, labelled with who wrote them, and you can rate each; the conversation goes on from the newest. If the first answer already changed something, such as a budget, the second one only looks things up.

**How it runs.** When it runs through a command-line app, the app's functions are offered to it as an MCP server (`server/local/mcp-bridge.cjs`). That server only relays calls back to this app, with a token that works for that one run. The CLI's own tools are switched off or limited: no shell commands except git in a git task's folder, and no file changes outside tasks given a folder. It runs in its own folder inside the app's data folder, so its sessions stay apart from yours (a task given one of your folders runs there instead, and the app notes when and where so that run isn't listed again among your sessions), and its usage is counted under that tool from its logs. Runs the app starts also turn off the CLI's auto-update for that run, so a run never stops to update.

**Models.** Each AI app's page has **Model for runs from this app** (for example `sonnet` in Claude Code), used for everything the app runs through it; a lighter model uses less of your plan. **Settings → Assistant** can also build the daily summary from fixed rules only, so it never uses an AI.

**Standing instructions** are rules you write once, such as “Answer in British English”, up to 2,000 characters. **Settings → Standing instructions** has the ones for everything, and a project's card in **Projects** has its own. The chat gets the general ones; assistant tasks, AI teams (every step), Ask all and automations get them too, plus the project's when they work in its folder or one inside it (the nearest folder with its own wins). Follow-ups and new runs get whatever is current then. They're passed as preferences: what a run may touch, the git rules, progress reports and the reviewer's reply format stay RunFex's to decide. A task's panel and saved report show which ones applied, as they were when it ran. The daily summary doesn't get them.

**With a Claude API key** instead (**Settings → Claude API key**, a regular key, not the Admin key), it uses Claude Opus 5.5 and each response's tokens are recorded under the built-in **Assistant** tool. If you also connect the Claude API (Admin key) integration, your real spend appears there, and the assistant's tokens are left out of the totals so they aren't counted twice. Web search is available with an API key only, is off by default, and is billed on top of tokens.

## Smart routing

With the assistant on **Automatic** (Settings → Assistant), every request goes to the AI best suited to it, decided without asking an AI, so routing costs nothing:

1. **What kind of task it is:** building and coding, debugging, git, writing, research, analysis, planning or a quick question, from the words in the request.
2. **Who is strongest at it** (starting points in `server/router.js`):

   | Kind of work | Goes to first |
   | --- | --- |
   | Building and coding (“build me a landing page”, “add a dark mode feature”) | Claude Code |
   | Debugging (“fix this TypeError”, “why are my tests failing”) | Codex or Gemini, shared between them |
   | Git (commit, push, pull, branches, pull requests) | GitHub Copilot, else Claude Code |
   | Planning | Codex |
   | Research | Gemini |
   | Writing | Claude |
   | Quick questions | Copilot |

   Only connected, signed-in AIs count: with Codex not connected, debugging goes to Gemini.
3. **Credits:**
   - Plans you already pay for are preferred to an AI billed per use, whichever app that is.
   - RunFex asks before it uses an AI billed per use, unless you turned that off for it in **Settings → AIs billed per use**. It never moves work from a plan to one by itself.
   - An AI near its plan limit is used less, and one at its limit is skipped. Codex reports its limits; the others don't.
   - Among equally good AIs, the one used least today goes first, so no plan sits idle.
4. **Reliability:** an AI whose recent runs here failed (signed out, blocked, timing out) is tried after the others.
5. **Your ratings:** rate an AI's work **Good** or **Not good** and Automatic leans toward or away from that AI for that kind of work, from your ratings of the last 90 days.
   - **What you can rate:** a task's result, each answer in Ask all and the combined answer, each AI's part in an AI team (its plan, work, review or diagnosis, at the step where it did it), and each chat reply (point at a reply to see the thumbs).
   - **Which work it counts for:** a review counts toward picking the next reviewer, a plan toward planners and a diagnosis toward debugging; everything else counts for the kind of request it was.
   - **Saying why:** **Not good** asks, optionally, what was wrong: wrong or made up, incomplete, not what you asked, too slow or too long.
   - **How much:** the lean is at most 10% either way: enough to settle a close call between AIs that are about as strong, never enough on its own to outweigh a step of strength, a plan limit or a run that just failed. Once a few ratings have changed a choice, the reason says so.
   - **Being asked:** in **Tasks**, each task you rated shows a thumb (green Good, red Not good, amber when you rated its parts differently), and the **To rate** filter lists finished work you haven't rated yet, with **Good** and **Not good** on each row (**Rate finished work** in the command palette opens it). A task's panel has **Next to rate** to go straight to the next one. Tasks remembers the filter you last chose. **Rated Not good** lists the tasks you rated Not good in any part, with what you said was wrong, and searching Tasks finds those reasons too. Each automation's card asks how its last finished run was and counts how you rated its runs (runs from 1.27 on, plus the last one before), and so does the **Alerts** notice for a task that finished. In **Projects**, each project's card counts the tasks you rated Good or Not good and the ones still to rate, and asks about those right in the list. **Overview** says when finished work from the last two weeks is waiting for your rating, with **Rate them** to open To rate. Statistics also lists up to three tasks from the last two weeks you haven't rated, with Good and Not good beside each, and **See all** when more are waiting. **Don't ask me** there, or **Ask me to rate recent work** in Settings, turns that off.
   - **Your control:** press a rating again to clear it; **Undo** in the message puts it back, with the reason you gave. **Statistics → What your ratings taught Automatic** shows each AI's lean for each kind of work, what you said was wrong most, and your latest ratings; **See all** lists every rating, filtered by AI, by kind of work or by Good and Not good, with a button to remove any one, **Undo** to put it back, and **Download CSV** for the ratings shown. Each AI's own page shows your ratings of it: Good and Not good by month for the last six months, how they lean Automatic for each kind of work, what you said was wrong and the latest. **Let my ratings steer Automatic** in Settings turns the lean off without deleting your ratings, and **Clear all ratings** on Statistics deletes them.
6. **Hand-over:** if the AI it picked can't take the work at all (not installed, or its account can't use it), the next best AI gets it, and the task (**Handed over**) or the chat says so. Gemini CLI signed in with a personal Google account is one: Google now sends those accounts to Antigravity, so RunFex marks Gemini CLI not ready with that reason until you sign in there with an account that has Gemini Code Assist Standard or Enterprise, or press **Check again** on its page. Connect **Gemini (Antigravity)** to use Gemini with a personal account.

<p align="center"><img src="../screenshots/ratings.png" width="760" alt="Statistics: how your ratings lean Automatic for each kind of work, what you said was wrong most, and your latest ratings"><br><sub>What your ratings taught Automatic, on Statistics (demo data).</sub></p>

The command bar shows where a request will go as you type. Background tasks and the AI team's roles are routed the same way. A task's panel says, under **Why this AI**, which kind of work it was taken for and why that AI was picked. Pick a specific AI in Settings or the chat to turn routing off.

**In the chat**, each new piece of work goes to the AI best suited to it: ask for a component and Claude Code answers; ask next to debug it and the conversation moves to Codex or Gemini, with a note under your message saying where it went and why. Quick follow-ups (“thanks”, “make it shorter”) stay with the AI already answering, and so does anything that AI is about as good at, so a conversation doesn't hop around. Each reply shows which AI wrote it. If the AI a message went to isn't installed or its account can't use it, the next best AI answers instead and the note says why. If it fails another way (signed out, timed out), the conversation stays with the AI that was answering and your message comes back to send again.

**Git work.** Give a background task a folder (**New assistant task → Folder to work in**, or ask in the chat with the folder's full path). A git request there (commit, push, pull, branches) goes to GitHub Copilot, or Claude Code if Copilot isn't connected, and that AI may then read the files and run git commands in that folder only: no other commands and no file edits. `git reset`, `git clean`, `git filter-branch` and `git filter-repo` are refused outright (to unstage, the AI uses `git restore --staged`). Every push in a git task also goes through a check RunFex adds for that run only: it refuses any push that would overwrite or delete history on the remote, so a force-push is stopped whatever flags it uses (`--force`, `-f`, `--force-with-lease`, `+branch`), and so is deleting a remote branch. Your repository's own hooks still run. A push uses your own git setup and sign-in; if git asks for credentials or hits a merge conflict, the task stops and says so. Other tasks with a folder may read and change files there but run no commands. The AI team doesn't run git: its builder changes files, and you can follow up with an assistant task to commit.

To steer it without turning it off, choose an AI for a kind of task under **Settings → Smart routing**, for example Codex for planning or Gemini for research. Your choice goes first unless it isn't ready or is at its plan limit; then Automatic picks the next best and says why.

**Before you send,** the preview under the box says which AI a request would go to and why. It's worked out here and asks no AI.
