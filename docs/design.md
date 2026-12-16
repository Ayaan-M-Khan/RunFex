# RunFex design: Graphite & Apricot

RunFex should feel like a calm, native desktop app: the restraint of macOS apps and the quiet focus of the Claude terminal. It should not look like a template dashboard.

## Files

`public/index.html` loads the stylesheets in this order. Each file wins over the ones before it for the same selector.

| File | Owns |
|---|---|
| `public/styles.css` | Legacy layout and components. Don't add new visual rules here. |
| `public/design/foundation.css` | Tokens, base type, window frame (activity bar, sidebar, tabs, top bar, status bar), buttons, inputs, switches, chips, cards, pills, tags, bars |
| `public/design/insights.css` | Overview, Usage & Costs, Statistics, charts |
| `public/design/work.css` | Assistant (page and side panel), Tasks and task details, Projects, Automations |
| `public/design/map.css` | Map |
| `public/design/system.css` | Settings, Sign-in & security, Privacy & data, Alerts, AI Tools and tool pages, the sign-in screen, dialogs, drawers, the command palette, toasts |

A page file only styles its own pages. To change a shared control, change `foundation.css`.

## Tokens

Use the variables, never raw colors. The exception is a chart palette that is checked for color-blind separation.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#1a1a1c` | `#ececee` | Window chrome: activity bar, sidebar, tab strip, status bar |
| `--canvas` | `#1f1f22` | `#f5f5f7` | The page area |
| `--surface` | `#27272a` | `#ffffff` | Cards and grouped content |
| `--surface-2` / `--surface-3` | `#2f2f33` / `#3a3a3f` | `#ededf0` / `#e2e2e6` | Controls; hover and selected |
| `--select` | white 8% | black 6% | Hover on rows and list items |
| `--text` / `--text-2` / `--text-3` | `#f2f2f3` / `#a8a8af` / `#8b8b93` | `#1d1d1f` / `#55555b` / `#6e6e73` | Primary, secondary and tertiary text |
| `--accent` / `--accent-ink` | apricot `#ffb56c` / `#ffc58e` | `#c4661c` / `#a3530f` | Focus, selection, links, the single primary action |
| `--primary-bg` / `--primary-fg` | apricot / plum ink `#351331` | same | Primary buttons |
| `--brand-tile` / `--brand-mark` | `#f2f2f3` / `#111111` | `#111111` / `#ffffff` | The RunFex mark, monochrome like the app icon (inverted in dark mode so it shows on the frame) |
| `--ok` `--warn` `--err` `--info`, each with a `-dim` | | | Status only, never decoration |
| `--font` / `--display` / `--mono` | | | The system UI face, display face and monospace |
| `--r-panel` 14, `--r` 12, `--r-sm` 8, `--r-xs` 6 | | | Radius by hierarchy |
| `--ease`, `--dur` (180 ms) | | | The only transition timing |

## Rules

1. **One accent, used rarely.** Apricot marks focus, the current selection and at most one primary button per view. Progress, charts and status use neutral or status colors, not the accent.
2. **Fill, not lines.** Surfaces are told apart by fill. Use hairlines (`--border-sub`) only between rows of a list. No card borders and no gradients.
3. **Sentence case.** No all-caps labels or letter-spaced eyebrows. Section labels are 11.5–12 px, weight 600, `--text-3`.
4. **Three weights:** 400, 500 and 600. Don't use 700.
5. **Type scale (px):** 11.5 meta · 12.5 secondary · 13 body · 14 card titles · 17 section · 22 page title · 28 hero. Display sizes use `--display` with negative tracking (`-0.02em`).
6. **Fewer badges.** One status signal per row. Queued and idle are plain `--text-3` text, not pills. Don't stack a pill, a tag and an icon that say the same thing.
7. **Motion only answers an action:** hover, press, open and expand, using `--dur` and `--ease`. No entrance animations or decorative pulses. `prefers-reduced-motion` turns transitions off.
8. **Terminal moments use `--mono`:** the Assistant composer, command output and file paths. Nothing else.
9. **Both themes, keyboard and contrast.** Check every change in dark and light. Text meets 4.5:1. Focus stays visible.
