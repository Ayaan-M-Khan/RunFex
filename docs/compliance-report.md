# Licensing, privacy and provider review: final report

26 December 2026. It covers RunFex **1.34.0 as published** (commit `7e62d21` and
its Windows installer) and **this branch** (1.35.0, not yet released).

**This is an engineering review. It isn't legal advice, and it doesn't guarantee
that RunFex meets any law, licence or provider's terms.** No lawyer and no
provider has reviewed it. "Confirmed" below means the fact was checked, not that
a breach was established.

> **Later findings, 28 December 2026.** A review of 1.35.0 and `main` found that
> 1.35.0 kept the folder path of each task it counted for limits, also after the
> task was deleted, while PRIVACY.md said those counts held no names; and that
> development builds after 1.35.0 wrote the linked Google address into an alert that
> an AI could look up and a backup held. Both are corrected after 1.35.0 and tested
> in `test/private-records.test.js`. [What older copies can still hold](data-flow.md#copies-made-earlier).
> L6 and L7 below are still open: [installer-sources.md](installer-sources.md).

## Executive summary

| Version | Result |
| --- | --- |
| **1.34.0, as published** | **Technical corrections required before public distribution** |
| **This branch** | **Legal or provider clarification recommended before commercial distribution** |

**Why 1.34.0 is in the first group.** The unpacked installer is missing notices
that licences ask for, names one licence wrongly, and makes statements about
privacy and providers that the code or the providers' pages contradict. These are
faults of fact that don't need a lawyer to see.

**Why this branch is in the second.** Those faults are corrected, and a Windows
build of it passes the licence check. What is left can't be settled by changing
code: how Anthropic's and others' terms apply, what LGPL asks about source code,
two files with unclear terms, and the name. Several of these questions apply to
**free** distribution too, so ask them before promoting RunFex widely, not only
before selling it.

**The branch corrects nothing for users until it is released.** Until then the
download is still 1.34.0.

RunFex is already open source under the MIT License, and the recommendation is to
[keep it](licensing-strategy.md).

### What matters most

1. Release the corrected version.
2. Ask Anthropic, or a lawyer, whether distributing RunFex needs the Commercial
   Terms, and whether plan sign-ins may be used for scheduled and team runs.
3. Decide how to offer the source of the LGPL parts.
4. Have PRIVACY.md and TERMS.md, which are still drafts, reviewed.
5. Get a trademark clearance search before spending on the name.

## Findings register

All sources were reviewed on 26 December 2026. Pages marked † were read through a
tool that summarises them. "Potential" means it depends on an answer nobody has
given yet.

### Licences and notices

| # | Issue | Risk | Files | Dependency or provider | License or policy | Official source | Confirmed or potential | Impact | Correction | Implemented? | Verification | Remaining uncertainty |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | Anthropic SDK shown as MIT; it is Apache-2.0 | Medium | `public/app.js` (1.34.0) | `@anthropic-ai/sdk` 1.10.0 | Apache-2.0, older parts MIT | [Package](https://registry.npmjs.org/@anthropic-ai/sdk/-/sdk-1.10.0.tgz) | Confirmed | Users are told the wrong terms. The right license files did ship | About reads a generated list | Yes | `test/licenses.test.js`, `test/about.test.js` | None known |
| L2 | Newsreader missing from the credits | Low | `public/app.js`, README (1.34.0) | Newsreader | OFL-1.1 | [OFL.txt](https://raw.githubusercontent.com/productiontype/Newsreader/master/OFL.txt) | Confirmed | A font went uncredited in the app. Its license file did ship | Listed with its text | Yes | Generated index | None known |
| L3 | RunFex's own LICENSE not packaged | Medium | `package.json` | RunFex | MIT | [MIT text](https://opensource.org/license/mit) | Confirmed | Copies went out without the notice MIT asks people to keep | LICENSE added to the app | Yes | Fails on 1.34.0, passes on this branch | None known |
| L4 | No license text for `standardwebhooks` | Medium | `node_modules/standardwebhooks` | standardwebhooks 1.3.0 (Svix) | MIT | [LICENSE, v1.3.0](https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/v1.3.0/libraries/LICENSE) | Confirmed | MIT asks for its notice in every copy | Text added from the project's tag | Yes | As L3 | None known |
| L5 | Installer parts credited nowhere: NSIS, StdUtils, Nsis7z, UAC, WinShell, `elevate.exe` | Medium | Windows installer | electron-builder 26.18.0's NSIS files | Zlib, LGPL-2.1-or-later, MIT, "Freeware" | [LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt)†, [StdUtils](https://raw.githubusercontent.com/lordmulder/stdutils/1.14/LGPL.txt) | Confirmed | LGPL asks for a clear notice and a copy of the license | Notices and texts added | Yes | DLLs matched by SHA-256; [audit](licensing-audit.md#installer-and-lgpl) | See L6 and L7 |
| L6 | How to offer the source of the LGPL parts | Medium | Installer, `ffmpeg.dll` | StdUtils, Nsis7z, FFmpeg | LGPL 2.1, sections 4 and 6 | As L5 | Potential | A link to the author may not be enough. The Nsis7z source was found on 28 December 2026 | Attach the source to releases, or get advice | Partly: links only | Read against the text | Needs a lawyer |
| L7 | Two files with unclear terms | Medium | `WinShell.dll`, `d3dcompiler_47.dll` | NSIS plug-in; Microsoft, through Electron | "Freeware", no text; Microsoft's terms | [WinShell page](https://nsis.sourceforge.io/WinShell_plug-in)† | Potential | Permission to pass them on is not written down where we could find it | Disclosed in the notices. WinShell was replaced after 1.35.0. The Microsoft file is on the Windows SDK's [redistribution list](https://learn.microsoft.com/en-us/legal/windows-sdk/redist) | Partly | License check lists the Microsoft file for a person | Needs a lawyer |
| L8 | Inter's copyright line names "Google Inc." | Low | Fontsource's LICENSE | Inter | OFL-1.1 | [Inter LICENSE](https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt) | Confirmed | Wrong holder named | Upstream line and text used | Yes | Name tables of all 42 Inter files | None known |
| L9 | Code copied inside packages, credited incompletely | Low | `qrcode-svg`, the SDK | qrcodejs, QRCode for JavaScript, partial-json-parser | MIT | [qrcodejs](https://raw.githubusercontent.com/davidshimjs/qrcodejs/master/LICENSE) | Confirmed | Those notices were missing | Texts added | Yes | Generated notices | Other copied code may be unnoticed |
| L10 | Nothing stopped a new dependency from breaking this again | Low | `.github/workflows/` | All packages | Project policy | [Audit](licensing-audit.md#keeping-it-current) | Confirmed | Notices would go out of date | License check and package check on every pull request | Yes | `npm run licenses:check`: 0 failed | A person must still judge what it flags |

### Privacy

| # | Issue | Risk | Files | Dependency or provider | License or policy | Official source | Confirmed or potential | Impact | Correction | Implemented? | Verification | Remaining uncertainty |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Absolute claims: "everything stays on your computer", "nothing leaves this computer", data leaves "only when you use them" | High | README, `public/app.js` (1.34.0) | All connected services | Truthful statements; FTC Act, section 5, if it applies | [15 U.S.C. 45](https://uscode.house.gov/us/usc/t15/s45/)† | Confirmed that they were wrong | The daily summary, usage stats and update checks run by themselves | Rewritten to say what is sent | Yes | `test/about.test.js`; [data flow](data-flow.md) | Whether that law reaches the project |
| P2 | The AI-written daily summary went out without asking first | Medium | `server/summary.js` | The connected AI | Consent and notice | [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng)† | Confirmed behaviour; duty potential | Dashboard data sent without a clear notice | It waits for OK on a one-time notice | Yes | `test/disclosure.test.js` | Whether the notice is enough |
| P3 | No way to limit which company gets what | Medium | `server/sending.js` | All AIs | Good practice | None | Confirmed | Work could move between companies | Allowed AIs, local-only mode, ask first, same company | Yes | `test/disclosure.test.js` | AI apps' own traffic is outside RunFex's control |
| P4 | An AI could look up the account email of another AI's app | Medium | `server/assistant-tools.js` | All AIs | Data minimisation | None | Confirmed | One company could see your email with another | Email and user name left out | Yes | `test/provider-terms.test.js` | None known |
| P5 | Backup file called "safe to keep" though it isn't encrypted | Medium | README (1.34.0) | None | Truthful statements | None | Confirmed | People might store it carelessly | README and policy say it isn't encrypted | Yes | Read against `server/backup.js` | None known |
| P6 | Delete everything left names and recent prompts in the window's storage | Low | `public/features/stored.js` | None | Truthful statements | None | Confirmed | Less was erased than people expect | Erase clears it | Yes | `test/provider-terms.test.js` | Cookies and caches stay until the folder is deleted, as the policy says |
| P7 | New recovery points keep whole copies of the database | Medium | `server/recovery.js` | None | Truthful statements on deletion | None | Confirmed; new in this branch | Deleted work, password hashes and encrypted keys stay in older copies | Explained in the app and every privacy document. Delete everything removes them | Yes | Read in the code; `test/local-backups.test.js` | Whether telling users is enough |
| P8 | No privacy policy or terms | Medium | `PRIVACY.md`, `TERMS.md` | None | Several laws, if they apply | [Privacy rules](privacy-regulations.md) | Confirmed | Users had no single account of it | Drafts written, and readable in the app | Drafts only | Checked against the code | Need the owner and a lawyer |

### Providers, sign-in and branding

| # | Issue | Risk | Files | Dependency or provider | License or policy | Official source | Confirmed or potential | Impact | Correction | Implemented? | Verification | Remaining uncertainty |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | README called the providers' apps "the supported way" to use an account | High | README (1.34.0) | Anthropic, OpenAI, Google, GitHub, Cursor | Providers' terms | [Provider review](provider-compliance.md) | Confirmed: no provider says that | Read as approval nobody gave | Removed; says they haven't reviewed RunFex | Yes | `test/provider-terms.test.js` | See V3 |
| V2 | Gemini CLI described as for "paid Gemini accounts" | Medium | `server/adapters/local.js` (1.34.0) | Google | Who Google serves | [Gemini CLI README](https://github.com/google-gemini/gemini-cli) | Confirmed | Google AI Pro and Ultra users sent to a tool that refuses them | Text corrected | Yes | README read as raw text again for this report | Google's pages differ on Workspace |
| V3 | Plan sign-ins used through another app, on a schedule or by a team | High | `server/engines.js` | Anthropic, OpenAI, Google, Cursor | Consumer terms and product rules | [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance) | Potential | An account could be limited, or the use not allowed | Users are told, and pointed to API keys. They can limit AIs | Partly | Quotes read again for this report | Providers haven't answered |
| V4 | Whether RunFex "runs Claude Code in a product" | High | Distribution | Anthropic | Commercial Terms | As V3 | Potential | The maintainer might need to accept those terms | None possible in code | No | As V3 | Needs Anthropic or a lawyer |
| V5 | Text-only use of Antigravity as a possible "raw model proxy" | Medium | `server/assistant.js` | Google | Antigravity terms, section 6 | [Terms](https://antigravity.google/terms/)† | Potential | That use might not be allowed | Disclosed | No | Read again for this report | Google hasn't answered |
| V6 | Google's "G" on buttons that don't open Google sign-in | Medium | `public/app.js` (1.34.0) | Google | Branding guidelines | [Guidelines](https://developers.google.com/identity/branding-guidelines)† | Confirmed | Against Google's button rules | Only on "Continue with Google" | Yes | `test/provider-terms.test.js` | None known |
| V7 | The name RunFex was not cleared | Medium | Name and logo | runx, RUNFLEX and others | Trademark law | [USPTO guidance](https://www.uspto.gov/trademarks/search/likelihood-confusion) | Potential | A later conflict could force a new name | Preliminary search only | No | Official registers could not be read | Needs a clearance search |
| V8 | Two short functions closely match an MIT package | Low | `server/totp.js` | base32-encode, base32-decode | MIT | [Package](https://www.npmjs.com/package/base32-encode) | Potential | A notice may have been missing | Add the notice | Yes, as a precaution | [Provenance](provenance.md) | Can't be told from the history |
| V9 | About three quarters of commits name an AI as author or co-author | Low | Whole repository | Claude | US copyright law | [Copyright Office report](https://www.copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-2-Copyrightability-Report.pdf)† | Confirmed count; effect potential | Enforcing any license could be harder | Disclosed; keep MIT | Yes, disclosed | Counted from git | Needs a lawyer |

## What was checked for this report

- The published 1.34.0 app was unpacked and read, and the package check was run on
  it. It fails four ways: no LICENSE, no notices file, no license index, and no
  text for `standardwebhooks`.
- A Windows app was built from a clean copy of the merged branch and passed the
  same check: 78 packages, 0 failed. The installer itself was not built or run on
  Windows for this report.
- `npm run licenses:check` gave 0 failures, 12 items for a person to decide and 14
  notes about build tools. The 12 are the parts named in L6 and L7.
- The policies, the README, the in-app list of data flows and these documents were
  compared with the code and with each other. A script checked every relative link
  and anchor; the README's links to `releases` only work on GitHub.
- Anthropic's, Google's and Electron's key passages were read again. Most other web
  links could not be opened by the script from the review machine, so they rest on
  the reading recorded in each document.

## The deliverables

| # | Deliverable | Where |
| --- | --- | --- |
| 1 | This report | `docs/compliance-report.md` |
| 2 | Third-party license audit | [licensing-audit.md](licensing-audit.md) |
| 3 | Inventory and bill of materials | [inventory.json](../licenses/inventory.json), [sbom.cdx.json](../licenses/sbom.cdx.json) |
| 4 | Third-party notices, in the app too | [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), [public/licenses](../public/licenses/) |
| 5 | Automatic license checks | [compliance.yml](../.github/workflows/compliance.yml), [scripts/licenses](../scripts/licenses/) |
| 6 | License comparison and recommendation | [licensing-strategy.md](licensing-strategy.md) |
| 7 | Provider terms | [provider-compliance.md](provider-compliance.md) |
| 8 | Sign in with Google | [google-oauth.md](google-oauth.md) |
| 9 | Data flow | [data-flow.md](data-flow.md) |
| 10 | Privacy policy (draft) and rules that might apply | [PRIVACY.md](../PRIVACY.md), [privacy-regulations.md](privacy-regulations.md) |
| 11 | Usage notes and terms (draft) | [TERMS.md](../TERMS.md) |
| 12 | Security policy and contribution rules | [SECURITY.md](../SECURITY.md), [CONTRIBUTING.md](../CONTRIBUTING.md) |
| 13 | Origin of the code and artwork; name and logo | [provenance.md](provenance.md), [trademark-review.md](trademark-review.md) |
| 14 | Open questions | [legal-review-questions.md](legal-review-questions.md) |
