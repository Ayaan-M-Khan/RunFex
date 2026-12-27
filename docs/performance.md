# Performance with a long history

RunFex answers from one SQLite database, in the same process that serves the page, so a slow query holds up everything. `node scripts/measure-dashboard.mjs 1000 100000` times the main views over made-up tasks in a temporary folder.

Measured on 2026-12-26, before and after the changes below, on a shared 4-core Linux machine (medians of five). One task in five is an AI team task with 12 KB of stage output, completed tasks hold a 5 KB result, about 800 tasks are live or pinned, and 30 automations made about 20% of the runs.

| Tasks | Dashboard before | after | Statistics before | after | Automations list before | after |
|---|---|---|---|---|---|---|
| 500 | 35 ms | 21 ms | 6 ms | 4 ms | 5.6 ms | 2 ms |
| 10,000 | 82 ms | 55 ms | 119 ms | 71 ms | 24 ms | 13 ms |
| 25,000 | 145 ms | 97 ms | 323 ms | 201 ms | 54 ms | 26 ms |
| 100,000 | 509 ms | 210 ms | 1,588 ms | 711 ms | 236 ms | 79 ms |

The dashboard lists more than it did in the "after" column (up to 250 each of running, queued, scheduled and pinned tasks), because the old single limit hid pinned tasks behind running ones.

Measured again on 2026-12-26 after the Statistics period, backups and history work was added (same script, same kind of machine, quieter this time, so compare with "after" only for order of size):

| Tasks | Dashboard | Statistics | Automations list | Over time, 30 days | Over time, 12 months | Task history file |
|---|---|---|---|---|---|---|
| 500 | 15 ms | 3 ms | 1.4 ms | 5 ms | 10 ms | 5 ms |
| 25,000 | 46 ms | 84 ms | 14 ms | 143 ms | 331 ms | 262 ms |
| 100,000 | 137 ms | 375 ms | 54 ms | 694 ms | 1,868 ms | 1,167 ms |

"Over time" is not part of the dashboard's refresh. It is asked for when Statistics opens or you change the period, and kept for a minute. Most of its time goes to reading AI team steps, 12 KB a task here.

What made the difference:

- **Results aren't read for lists.** A result can be 100,000 characters. The dashboard only asks whether there is one.
- **Four indexes** on `tasks`: live tasks, finished tasks by time (with the columns Statistics counts by), each tool's latest task, and pinned tasks. Three more serve the Tasks page (below). For a database of 100,000 tasks the first four take 6 MB and are made once, in under a second, on the first start after the update. Later starts open it in about 20 ms.
- **An automation's runs to rate** are worked out once per finished run instead of on every refresh.

SQLite reads a row's columns in order, so a column stored after `result` or `detail` is slow to reach in a table scan. Count by columns an index holds.

## Refreshing the page

The page asks for the state every 30 seconds (10 while something runs) and when you come back to it. Measured on 2026-12-26 with 25,000 tasks (about 1,000 listed) in Chromium, five refreshes a page with nothing new, before and after `server/unchanged.js`, `public/core/refresh.js` and `public/core/patch.js`:

| Page | Sent before | after | Main thread per refresh before | after | Elements changed before | after |
|---|---|---|---|---|---|---|
| Overview | 1,264 KB | 0 (304) | 29 ms | 7 ms | 83 | under 40 |
| Tasks | 1,264 KB | 0 (304) | 122 ms | 10 ms | 127 | under 40 |
| Usage & Costs | 1,264 KB | 0 (304) | 42 ms | 10 ms, charts kept | 101 | under 40 |
| Statistics | 1,264 KB | 0 (304) | 65 ms | 20 ms, charts kept | 122 | under 40 |

The server still builds the state to tell whether it changed (the times above). When something did change, the page is brought up to date in place, so focus, typed text, scrolling and unchanged charts stay. While the window is hidden nothing is asked for.

## Task history and search

The Tasks page reads its list a page at a time (`server/history.js`), and Ctrl+P searches everything (`server/search.js`). Measured the same day over 25,000 tasks with 5 KB results, one in five an AI team task with 12 KB of steps, 12,500 changed files with 3 KB diffs and 500 conversations of 20 KB (about 230 MB of text):

| What | 1,000 tasks | 25,000 tasks |
|---|---|---|
| First page of Tasks with every filter's count | 12 ms | 26 ms |
| Newest or oldest first | 5 ms | 17 ms |
| Longest first | 5 ms | 126 ms |
| Tasks search, a word nothing has (reads everything) | 3 ms | 76 ms |
| Tasks search, a common word | 4 ms | 5 ms |
| Ctrl+P, a word nothing has | 7 ms | 107 ms |

So search stays a plain read through the rows (`LIKE`). A full-text index (FTS5) answered faster, but over 100,000 tasks it took 18 seconds to build and tripled the database's size, and it would have to be kept in step with every change and deletion. Changed lines are searched in the latest 1,000 tasks that changed files.
