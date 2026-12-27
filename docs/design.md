# RunFex design: Graphite & Apricot

RunFex should feel like a calm, native desktop app, restrained and quiet, with its own look. Don't copy another product's branding. It should not look like a template dashboard.

## Files

`public/index.html` loads the stylesheets in this order. Each file wins over the ones before it for the same selector.

| File | Owns |
|---|---|
| `public/styles.css` | Legacy layout and components. Don't add new visual rules here. |
| `public/design/foundation.css` | Tokens, base type, window frame (activity bar, sidebar, the row with tabs and search, the page sheet, status bar), buttons, inputs, switches, chips, cards, pills, tags, bars |
| `public/design/insights.css` | Overview, Usage & Costs, Statistics, charts |
| `public/design/work.css` | Assistant (page and side panel), Tasks and task details, Projects, Automations |
| `public/design/map.css` | Map |
| `public/design/system.css` | Settings, Sign-in & security, Privacy & data, Alerts, AI Tools and tool pages, the sign-in screen, dialogs, drawers, the command palette, toasts |

A page file only styles its own pages. To change a shared control, change `foundation.css`.

## Tokens

Use the variables, never raw colors. The exception is a chart palette that is checked for color-blind separation.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#1f1e1d` | `#f0eee6` | Window chrome: activity bar, sidebar, tab strip, status bar |
| `--canvas` | `#262624` | `#faf9f5` | The page area: one rounded sheet set into the frame |
| `--surface` | `#2d2c2a` | `#ffffff` | Cards and grouped content |
| `--surface-2` / `--surface-3` | `#363532` / `#42413d` | `#f0eee6` / `#e6e3d8` | Controls; hover and selected |
| `--select` | warm white 7% | warm ink 5.5% | Hover on rows and list items |
| `--chrome-on` | `#363532` | warm ink 8.5% | The selected item in the window frame: left bar, tree, pressed toolbar buttons. It must differ from `--bg` and `--canvas` |
| `--text` / `--text-2` / `--text-3` | `#f5f4ef` / `#b7b5a9` / `#a3a19a` | `#1f1e1d` / `#5e5d59` / `#67655f` | Primary, secondary and tertiary text |
| `--accent` / `--accent-ink` | apricot `#ffb56c` / `#ffc58e` | `#c4661c` / `#a3530f` | Focus, selection, links, the single primary action |
| `--primary-bg` / `--primary-fg` | apricot / plum ink `#351331` | same | Primary buttons |
| `--brand-tile` / `--brand-mark` | `#f5f4ef` / `#111111` | `#1f1e1d` / `#ffffff` | The RunFex mark, monochrome like the app icon (inverted in dark mode so it shows on the frame) |
| `--ok` `--warn` `--err` `--info`, each with a `-dim` | | | Status only, never decoration |
| `--c1` … `--c6` | clay `#d6775a`, slate `#6a94da`, teal `#3fa785`, ochre `#c2952f`, rose `#e06c86`, violet `#8b8cee` | `#d4734f`, `#4a78c2`, `#2f9576`, `#b8861c`, `#c15d8a`, `#7867c9` | Chart series in this fixed order. Each set passes the color-blind, normal-vision and 3:1 contrast checks on its own theme's cards, so re-check any change |
| `--font` / `--display` / `--mono` | | | The system UI face, display face and monospace |
| `--serif` | | | Newsreader, bundled under `/vendor/fonts/newsreader/`: page titles, the greeting, dialog titles and the assistant's replies |
| `--r-panel` 16, `--r` 14, `--r-sm` 9, `--r-xs` 6 | | | Radius by hierarchy |
| `--ease`, `--dur` (180 ms) | | | The only transition timing |

## Rules

1. **One accent, used rarely.** Apricot marks focus, the current selection and at most one primary button per view. Progress, charts and status use neutral or status colors, not the accent.
2. **Fill and a hairline.** Surfaces are told apart by fill plus a 0.5 px `--border` edge (`--card-shadow`); never a 1 px box or a gradient. Rows of a list are split by `--border-sub`.
3. **Sentence case.** No all-caps labels or letter-spaced eyebrows. Section labels are 11.5–12 px, weight 600, `--text-3`.
4. **Three weights:** 400, 500 and 600. Don't use 700. Serif headings are 400.
5. **Serif for voice, sans for work.** Headings and the assistant's own words use `--serif`; everything you type, every control, label and number uses `--font`.
6. **Type scale (px):** 11.5 meta · 12.5 secondary · 13 body · 14 card titles · 16 replies · 27 page title · 34 greeting. Serif sizes track at `-0.01em`; sans display sizes at `-0.02em`.
7. **Fewer badges.** One status signal per row. Queued and idle are plain `--text-3` text, not pills. Don't stack a pill, a tag and an icon that say the same thing. Tags and chips are soft fills (`--select`) with no outline; outlines belong to buttons and fields.
8. **Motion only answers an action:** hover, press, open and expand, using `--dur` and `--ease`. No entrance animations or decorative pulses. `prefers-reduced-motion` turns transitions off.
9. **`--mono` is for machine text:** code, command output, tool actions and file paths. Nothing you type in the composer.
10. **Both themes, keyboard and contrast.** Check every change in dark and light. Text meets 4.5:1. Focus stays visible. `node scripts/check-accessibility.mjs` measures both on every page; it needs Playwright. On a tinted or raised fill (`--accent-dim`, `--surface-2` in a dialog) small text is `--text-2`, because `--text-3` doesn’t reach 4.5:1 there.
    Color never carries a status alone: say it, or give it a shape too (see `.nav-dot`).
11. **One quiet frame.** Tabs, Back and Forward, search and the chat button share one 40 px row. The page is a single `--canvas` sheet inside `--bg`, so don't add a second bar, a breadcrumb or a frame border. Tabs shrink, then show only their icon, before they would scroll.
12. **No boxes inside boxes.** Group things in one card and split them with `--border-sub` rows. A greeting, a page title or an intro sits straight on the canvas.
13. **Color a figure only when it needs you.** A tool with 19 of 20 syncs working is fine; `syncRecordTone()` decides when a sync record turns `--warn`.
