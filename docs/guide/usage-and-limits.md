# Usage, costs, limits and statistics

What your tools report, the limits you can set, and how your AIs did.

## Usage & Costs

- **Month by month** on Usage & Costs shows reported spend and tokens for the last 12 months. Pick a month (click a bar, or use the previous and next buttons) for its totals, busiest day, tools and models, the change from the month before, and how it compares with the ceiling set today. This month is compared with the same number of days of the last one, and there's no percentage when the earlier figure is missing or zero. **Month as CSV** saves a row for each day, tool and model.
- **How far back that goes:** daily totals are kept until you remove a tool or erase everything; **Keep finished work for** doesn't shorten them. Each sync reads back to the start of the month, or 8 days if that's earlier, so use from before you connected a tool, or from a longer stretch with the app closed, can be missing. A month where your history starts partway says so ("from Nov 14"), and a month nobody reported is a gap, not zero. Tools that are off or removed aren't counted, and a backup carries only the usage you logged, your scripts sent or the assistant used through the Claude API.
- **At this pace** on Usage & Costs says where this month's reported spend would end if the rest of the month cost what the days so far did, and whether that's within your ceiling and each tool's budget. It's a guide from the 3rd of the month on, not a bill: providers report late, and plan usage has no per-token cost.
- **On pace to pass your ceiling:** from the 5th, if this month's daily average would take total spending past your monthly ceiling before the month ends, an alert says around which day, once a month. **Your week** comes as an alert on Monday mornings too (figures only); both can be turned off in Settings → Alerts.
- **Exports:** **Usage & Costs** downloads the last 30 days as CSV. A task's result, a whole task (**Save report**) and a whole conversation each save as a Markdown file.
- **Downloads as CSV** (usage, ratings) put a ' before any cell that starts like a spreadsheet formula, so a tool or task name can't run as one.

## Budgets and limits

Everything here is off until you set it.

- **Monthly budgets** in dollars, for one tool on its page or for everything in **Settings → Budgets**. They count only costs a provider, your scripts or you report.
- **Limits** in **Settings → Limits**, or on a project's card: a number of runs, tokens or dollars, a day or a month, for everything, one tool, one project, one automation or each AI team task.
- **At a limit** RunFex tells you, pauses the scheduled automations it covers, or asks before another run, whichever you chose. It never stops an AI that's already working.
- **Unknown stays unknown.** A plan has no price per token and no AI says what one run cost, so projects and automations can be limited by runs or tokens, not dollars. A figure nobody reports never sets a limit off.

## Statistics

The **Statistics** page fits on about one screen:

- A strip of this month's totals: tokens, requests, AI runs, AI team tasks and the busiest day.
- **Your week:** the last 7 days next to the 7 before: work your AIs finished (and how much failed), sessions in your AI apps, automation runs, your ratings, tokens and reported spend, which AI did the work, and what you said was wrong most. **Copy as Markdown** puts it on the clipboard for notes or a message, with figures only, no task names or results.
- **Activity:** the last 12 weeks of work your AIs ran here, a square per day, darker for busier days (one color, lighter to darker). Each square says its day and how many finished and failed.
- **CSV** on Activity saves those 84 days as a spreadsheet file.
- **By tag** shows each of your tags with how many tasks have it, how many finished and failed, and when one was last updated. Pick a tag to see its tasks.
- **CSV** on Alerts saves every alert in the list as a spreadsheet file, and **Save as Markdown** in Compare saves the two results side by side.
- Tokens per day for 30 days with a 7-day average, and each tool's share of this month's tokens.
- How each AI did on the work it ran here: success rate, typical time, how often its work passed the first review, approvals it gave, and how you rated its work.
- What your ratings taught Automatic: for each kind of work, how far your ratings lean it toward or away from each AI, what you said was wrong most, and your latest ratings, each a link to what you rated. See all lists every rating, newest first, filtered by AI, kind of work or Good and Not good, removes any one (with Undo), and downloads them as CSV. Above them, recent work waiting for your rating.
- What kinds of requests you send, where Automatic sent them, and how much input each tool reused from its cache.
- The latest routing decisions with their reasons (the rest are one click away).

Every figure comes from reported usage, runs here and routing decisions; nothing is estimated. A tool keeps the same chart color on Statistics and Usage & Costs, the colors are checked to stay distinguishable for color-blind readers, and every chart has its figures beside it or in a table. With more than six tools, the smallest are grouped as one gray "other tools" part instead of repeating a color.

**Over time** covers the last 7, 30 or 90 days or 12 months next to the period before, for all projects or one: runs, how many succeeded, how long they usually take (the median), tokens and spend. It splits them by AI, project, automation, AI team, routing choice, tool or month, each with a CSV. Work you cancelled is counted apart. Days here are in UTC, as providers report them.

## The map

**Map** in the icon bar on the left shows your setup as a map you can explore:

- **The command center** sits in the middle ("You are here"). Your AI tools are places around it, grouped into regions by company: Anthropic, OpenAI, Google, GitHub and so on.
- **Distance means usage.** The closer a place is to the center, the more you used it this month. A tool with no usage reported sits out at the edge, so nothing is guessed.
- **Routes** run from the center to each place, in its company's color, wider the more requests smart routing sent there in the last 30 days. Dotted routes haven't been used.
- **Layers** you can switch on and off (each switch shows the mark it draws):
  - **Live work:** moving dashes along a route while something runs there, and "N running" under the place's name.
  - **Team hand-offs:** dashed arcs between AIs that passed work to each other in AI team tasks.
  - **Plan limits:** a ring around a place showing how much of its plan limit is used.
  - **Companies:** the regions.
- **Moving around:**
  - The map fills the window. Drag to move, and scroll or pinch to zoom. Names stay readable when it's zoomed out to show everything.
  - **+**, **−** and the compass (which shows the whole map again) sit at the bottom right. A minimap shows where you are; click it to jump.
  - **Search the map** finds a place and flies there.
- **Place cards:** click a place to open its card: status, tokens today and this month, requests routed there, how often its runs finished well, plan limits, and buttons to open it or chat with it.
- **Without a mouse:** with the map focused, the arrow keys move it, **+** and **−** zoom, **0** shows everything, Tab moves between places, Enter opens one and Escape closes its card. **Every place as a list** under the map has the same facts as a table.
