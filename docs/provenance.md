# Where RunFex's code and artwork come from

Reviewed on 26 December 2026 against RunFex 1.34.0 (commit `82bcaf4`). This is an engineering review, not legal advice. Installed packages, fonts and the Electron runtime are in [licensing-audit.md](licensing-audit.md); this page covers what is in RunFex's own source tree.

**Finding no match is not proof that something is original.** See [Limits](#limits).

## In short

- One third-party source folder is in the tree: `vendor/temp` (MIT). Its licence is kept and its changes are listed.
- One third-party picture is in the tree: Google's "G". It is Google's trademark, not covered by RunFex's MIT License.
- Two short base32 functions closely match a published MIT package. Whether they were copied can't be told from the history.
- The interface icons did not match any of the icon sets compared, apart from simple shapes such as a cross.
- About three quarters of the commits name Claude as an author or co-author.

## Findings

| # | Item | Source and author | Licence | Credited in the tree? | Status | Action |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `vendor/temp/lib/temp.js` | [temp 0.9.4](https://github.com/bruce/node-temp), Bruce Williams | MIT | Yes: licence unchanged, README names the author | Confirmed, in order | Keep `LICENSE` with it. Build tool only; not in the app. |
| 2 | `GOOGLE_G` in `public/app.js` | Google LLC. A four-colour, 48-unit drawing of its "G" | Trademark. No open licence is claimed | The app says Google's names belong to Google; the drawing itself is not mentioned | Confirmed as Google's logo. The file it was copied from is not recorded | Use it only on a real Google sign-in button, unchanged. Say in the README or a comment that MIT does not cover it. Google offers a [download bundle](https://developers.google.com/identity/branding-guidelines); using that file would settle the source. |
| 3 | `base32Encode` and `base32Decode` in `server/totp.js` | Near match to [base32-encode](https://www.npmjs.com/package/base32-encode) 2.0.0 and [base32-decode](https://www.npmjs.com/package/base32-decode) 1.0.0, Linus Unnebäck: same steps, and the same names `bits` and `value` | MIT | No | Potential. This is the usual way to write base32, and a common origin or chance is possible | Cheapest safe choice: add that MIT notice to the third-party notices. Or write the functions again from [RFC 4648](https://www.rfc-editor.org/rfc/rfc4648). |
| 4 | `editScript` in `server/changes.js` | The method is Eugene W. Myers' published 1986 diff algorithm, named in the comment | A method, not copied code, as far as found | Yes, by name | No matching code found | None |
| 5 | Six-digit codes in `server/totp.js` | RFC 6238 and RFC 4226, named in the comment | A standard | Yes, by name | No matching code found | None |
| 6 | `md()`, `csvCell()` and `esc()` in `public/app.js` | Short common techniques. `esc()` uses the same five HTML entities as Lodash and others | None needed for a list of entities | No | No matching code found beyond that list | None |
| 7 | Colours `#faf9f5` and others in `public/design/foundation.css` | `#faf9f5` is also the "Light" colour in Anthropic's [published brand guidelines](https://raw.githubusercontent.com/anthropics/skills/main/skills/brand-guidelines/SKILL.md) | Single colours are not normally protected by copyright; overall look is a separate, trademark question | No | Confirmed that the value is equal. No sign either way of why it was chosen | See [trademark-review.md](trademark-review.md) |

## Icons

RunFex draws its interface icons as inline SVG, on a 16-unit grid with 1.4-unit rounded lines. They were compared in two ways with these sets, 80,852 pictures in all:

Lucide, Feather, Heroicons, Tabler, Phosphor, Bootstrap Icons, Material Symbols and Material Design Icons, VS Code Codicons, Primer Octicons, Remix Icon, Ionicons, Iconoir, Carbon, Eva, Fluent UI, Simple Icons, Akar, Charm, Gravity UI, Majesticons, Mynaui, Pixelarticons, ProIcons, Radix, Solar, System UIcons, Unicons, Devicon, Flat Color Icons and SVG Logos.

**Same path text.** 76 different paths, from today's files and from earlier versions in the history, were looked up in 130,200 SVG files and entries (the same sets with their variants).

| Match | Also in | What it is |
| --- | --- | --- |
| `M2 14h12` | Lucide `touchpad-off` | A 12-unit horizontal line |
| `M8 10v4` | Tabler `brand-teams`, Lucide `folder-kanban`, `sliders-horizontal` | A 4-unit vertical line |

No whole icon had the same paths.

**Same look.** Each of 50 icons was drawn at one size and scored against every picture (1.000 is identical).

| RunFex icon | Closest | Score | Reading |
| --- | --- | --- | --- |
| Close | Feather, Lucide and Tabler `x` | 1.000 | Two crossed lines. The same drawing at a different scale |
| Cross, tick, plus, minus, chevron, pause, arrow up | Several sets | 0.992 to 0.999 | Basic shapes |
| Eye | Akar `eye` | 0.997 | Different curves; the usual eye shape |
| Search | Ionicons `search` | 0.991 | A circle and a line |
| Four squares | Radix `dashboard` | 0.985 | Four rounded squares |
| Shield | Charm `shield-tick` | 0.972 | Same idea and grid, different numbers |
| Pulse | Charm `pulse` | 0.973 | Same idea and grid, different numbers |
| Spark | Tabler and Remix versions of the Gemini logo | 0.917 | A four-pointed star. See the trademark review |
| All others | | 0.77 to 0.99 | Common symbols with different geometry |

**Result:** no copied icon was found and no icon attribution is known to be needed. Icons this simple look alike across sets. If the owner knows they came from a set, that set's licence should be added.

## App icon and generated images

| File | How it is made | First seen | Notes |
| --- | --- | --- | --- |
| `assets/icon.svg` | Hand-sized SVG: a rounded square and one 13-corner shape | 17 November 2026 | Three earlier designs: a white star on violet, a globe outline (Meridian), and today's shape in apricot on plum (10 December). Black and white since 14 December. |
| `build/icon.png`, `public/icon-*.png`, `public/favicon.png`, `public/apple-touch-icon.png` | `npm run icons` draws them from `assets/icon.svg` | 17 November 2026 | No embedded text or tool names in the PNG files |

The commits that added the RunFex shape and its present colours name no AI tool. That does not show how it was drawn. Similarity to known logos is covered in the [trademark review](trademark-review.md).

## Other content

| Item | Source | Notes |
| --- | --- | --- |
| Chart colours `--c1` to `--c6` | Chosen in commit `21fed5d`, with contrast and colour-blindness checks | No named published palette found in the code or history |
| Typefaces | Inter and Newsreader, from npm packages | See the licence audit |
| `test/fixtures/fake-claude.mjs`, `scripts/dev-fake-claude.js` | Written for RunFex. They imitate the command-line format of Claude Code | No Anthropic code found in them |
| Demo data, `server/demo.js` | Written for RunFex. Example names and addresses | No real account data seen |
| `docs/screenshots/*.png` | Taken from RunFex in demo mode | Four of the nine were opened. They show product names and coloured initials, no provider logos, and a neutral account. No metadata in any of the nine |
| Documents and scripts in `docs/` and `scripts/` | Written for RunFex | Texts in `scripts/licenses/texts/` belong to their own authors |

## What changed in `vendor/temp`

Compared line by line with the published `temp-0.9.4.tgz`:

- `rimraf` and `mkdirp` are replaced by Node's own `fs.rm` and `fs.mkdir`.
- Cleanup removes exact paths, with retries.
- New folders are made with mode 0700.
- The upstream README is replaced by one that describes the patch. The copyright line it carried, "Copyright (c) 2010-2014 Bruce Williams", is also in `LICENSE`.
- `LICENSE` is unchanged.

MIT asks for the copyright and permission notice to stay with copies. It does.

## Searching for copied code

| Check | Result |
| --- | --- |
| The words Stack Overflow, CodePen, JSFiddle, gist, "adapted from", "copied from", "borrowed" and the icon set names, in the files and in every commit message | Nothing that points to copied code. One comment says the layout was "inspired by code editors like Cursor": an idea, not code |
| Every run of 14 code tokens in 82 RunFex source files, against 7,306 files in the installed packages plus base32, diff, Markdown and one-time-code packages | Only import lines, SQL placeholders and the HTML entity list. Longest run: 53 tokens, all of it imports |
| Reading the parts most often copied (base32, one-time codes, diff, Markdown, CSV, encryption) | Finding 3 |
| Web searches for distinctive lines from the base32, diff, CSV and Markdown code | No page with the same code found. Search engines handle code poorly, so this counts for little |

## Who wrote it

Counted from the full history at `82bcaf4`. A shallow clone shows fewer commits (111), so the count there is wrong.

| Commits | Count |
| --- | --- |
| All | 155 |
| Author is the owner (two spellings of his name) | 115 |
| Author is Claude | 40 |
| Author is the owner, with Claude as co-author | 76 |
| **Name Claude as author or co-author** | **116 (75%)** |
| Owner, no co-author: merges | 18 |
| Owner, no co-author: other | 21 |

GitHub lists two contributors on the main branch: the owner's account (113) and `claude` (39). All 26 pull requests were opened from the owner's account. **No outside contributor was found**, so nobody else's permission is known to be needed for a licence decision.

Co-author lines name Claude Opus 5.5 (95) and Claude Opus 5.6 (11). No other AI tool is named. A missing line doesn't show that no AI was used.

## AI assistance

| Category | What the history supports |
| --- | --- |
| Human | Can't be shown for any file. 21 non-merge commits by the owner name no AI; how they were written is not recorded |
| AI-assisted | 76 commits by the owner with Claude as co-author. The share each contributed is not recorded |
| AI-generated, or mostly | 40 commits authored by Claude, 11 of them merges. The owner's directions and edits are not visible in git |
| Third-party | Google's "G"; licence texts in `scripts/licenses/texts/` |
| Modified third-party | `vendor/temp`; possibly the two base32 functions |

Most large files, such as `public/app.js`, have commits of several kinds, so files can't be sorted cleanly.

### What this means for ownership

In the United States, copyright needs a human author. The Copyright Office's report, [Copyright and Artificial Intelligence, Part 2: Copyrightability](https://www.copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-2-Copyrightability-Report.pdf) (29 January 2025), says:

- Using AI as a tool to assist does not by itself stop a work being protected.
- Prompts "do not alone provide sufficient control" to make the user the author of the output.
- A person can own what they wrote, if it can be seen in the output, and creative selection, arrangement or changes.
- It depends on the facts of each case.

The Supreme Court declined on 2 March 2026 to review [*Thaler v. Perlmutter*](https://www.supremecourt.gov/docket/docketfiles/html/public/25-449.html), which left the human-authorship rule in place. A case about how much prompting is enough, *Allen v. Perlmutter*, was still open in [March 2026](https://www.mayerbrown.com/en/insights/publications/2026/03/supreme-court-denies-review-in-ai-authorship-case). Other countries have their own rules.

For RunFex:

- Some of the code may have **no copyright owner in the US**. The owner likely has rights in the parts he wrote, changed, chose and arranged. Which parts is not known.
- **The MIT License still works as permission.** It covers whatever rights the owner has. Where there are none, people don't need permission. Users are no worse off.
- What gets weaker is **enforcement**: requiring others to keep the notice, or stopping a closed copy. That would matter more under a strict licence such as the GPL.
- The copyright line is a claim about the owner's part. It should not be read as a claim that a person wrote every line.
- If the owner ever registers the copyright, the Office's [guidance](https://www.copyright.gov/ai/ai_policy_guidance.pdf) (in effect since 16 March 2023) says AI-generated content that is more than minimal must be disclosed and left out of the claim.
- AI output can resemble code it was trained on, without saying so. Finding 3 is the kind of thing to look for.

### Good habits

- Keep the `Co-Authored-By` lines.
- Keep the pull request disclosures that [CONTRIBUTING.md](../CONTRIBUTING.md) asks for.
- Write down where a picture, palette or copied snippet came from when it is added.

## Limits

- Only the icon sets and packages listed were compared. Paid sets, fonts, apps and most of GitHub were not.
- The picture score finds similar shapes. It can't tell copying from chance, and it misses redrawn or restyled copies.
- The token search misses code whose names were changed.
- Git shows who made a commit, not who thought of or typed each line.
- The history starts with one large commit on 17 November 2026. Anything before that is unknown.
- Web pages were read through a tool that summarises, so check quotes against the source before relying on them.

## Needs professional legal review

1. How far the owner's copyright reaches, given the amount of AI-generated code.
2. Whether the base32 match needs a notice, if the owner doesn't simply add one.
3. Whether the interface's colours and type come too close to another company's look. See the trademark review.
