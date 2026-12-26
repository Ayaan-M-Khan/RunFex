# Which licence RunFex should use

Written on 26 December 2026 for the owner. It is a recommendation, not a decision, and not legal advice.

## Recommendation: keep MIT

RunFex is **already open source**. The repository is public, it has an MIT [LICENSE](../LICENSE) that names the owner, `package.json` says MIT, and the [Open Source Initiative](https://opensource.org/license/mit) approves MIT. Nothing more is needed to "make it open source".

Keep MIT unless you have a strong reason to change, because:

1. It does what you asked for. Anyone may use, change and share RunFex.
2. It is short and well known, so people can use RunFex without asking a lawyer.
3. It fits everything RunFex contains today.
4. A stricter licence depends on copyright you can enforce. Much of RunFex was written with AI, so how much of it you own is uncertain (see [provenance.md](provenance.md)).
5. Copies already released under MIT stay MIT. A change now would only cover new versions.

**The cost:** anyone may sell RunFex or build a closed product from it, and owes you only the copyright and licence notice. If that is not acceptable to you, that is the strong reason to look at the alternatives below.

## Reasons that could justify a change

| If you want | Look at | What you give up |
| --- | --- | --- |
| Changed versions that others pass on to stay open | GPLv3 | Some companies avoid it. Licence questions about bundled Microsoft and "freeware" files |
| The same, also when someone runs a changed version as an online service | AGPLv3 | As above, and more companies avoid it |
| Written patent permission and clearer rules, but still permissive | Apache-2.0 | A longer licence and a few more duties. The nearest alternative to MIT |
| Income from companies that can't accept GPL or AGPL | Dual licence | You must hold, or be licensed for, the rights in everything, including contributions |
| To keep some features paid | Open core: MIT base, closed extras | Two products to maintain, and a line to draw between them |
| To stop competing sellers | Source-available or proprietary | **RunFex would no longer be open source** |

## Comparison

"Yes" means the licence allows it.

| | MIT | Apache-2.0 | GPLv3 | AGPLv3 |
| --- | --- | --- | --- | --- |
| Open source | Yes | Yes | Yes | Yes |
| Commercial use | Yes | Yes | Yes | Yes |
| Passing on copies | Yes | Yes | Yes, with source | Yes, with source |
| Changing it | Yes | Yes, mark changed files | Yes, mark changes | Yes, mark changes |
| Selling copies | Yes | Yes | Yes, and buyers may pass it on free | Same as GPLv3 |
| Competing products | Yes, closed ones too | Yes, closed ones too | Yes, but must be GPL if based on RunFex and passed on | Yes, but must be AGPL |
| Credit | Copyright and licence notice | The same, plus any NOTICE file | Copyright and licence notices | Copyright and licence notices |
| Must share source | No | No | When passing on copies | Also when others use a changed version over a network |
| Someone hosts it as a service | Free to, no source owed | Free to, no source owed | Free to, no source owed | Must offer users the source of a changed version |
| Patents | Not mentioned | Written permission, lost if you sue over patents | Written permission | Written permission |
| Your name and logo | Not mentioned, so not granted | Says they are not granted | You may add a term that withholds them | You may add a term that withholds them |
| Taking contributions | Simple | Simple | Simple, but changing licence later needs everyone's agreement | Same as GPLv3 |
| Fits what RunFex ships | Yes | Yes | Mostly. See below | Mostly. See below |
| Ways to earn | Support, paid builds, hosting, donations, a paid add-on | Same as MIT | Same, and selling exceptions | Same, and selling exceptions |
| Enforcing it | Little to enforce: the notice | Little to enforce | Needs provable copyright and effort | Same, and a hidden service is harder to spot |

| | Dual (GPL or AGPL, plus paid) | Open core | Source-available | Proprietary |
| --- | --- | --- | --- | --- |
| Open source | The open edition is | The base is, the extras are not | **No** | **No** |
| Commercial use | Under either set of terms | Base: yes. Extras: as you set | Usually limited | As you set |
| Passing on copies | With source, or as the paid terms say | Base: yes. Extras: no | Usually limited | No |
| Changing it | Yes | Base: yes | Often, with limits | No |
| Selling copies | Yes, under the open terms | Base: yes | Usually no | No |
| Competing products | Must be open, or pay | Can use the base | Usually barred | Barred |
| Credit | As the licence says | As the licence says | As you set | As you set |
| Must share source | Unless they pay | Not for MIT parts | Varies | No |
| Someone hosts it as a service | Shares changes under AGPL, or pays | Can host the base | Usually barred | No |
| Taking contributions | Needs a contributor agreement or everyone's consent | Simple for the base | Needs clear terms; fewer people help | Needs an agreement |
| Fits what RunFex ships | As GPLv3 or AGPLv3 | Yes | Yes, with notices kept | Yes, with notices kept |
| Ways to earn | Paid licences | Paid extras | Paid licences | Sales |
| Enforcing it | Depends on copyright strength | Depends on it for the extras | Depends on it, and the terms need a lawyer | Same |

**Source-available is not open source.** The [Open Source Definition](https://opensource.org/osd) says "Open source doesn't just mean access to the source code": a licence may not stop anyone selling the software or using it in a particular field. The OSI [objects](https://opensource.org/?p=19727) to calling limited licences open source. If RunFex took one, the README, site and release notes would have to stop using the words.

## Does each licence fit what RunFex contains?

From [licensing-audit.md](licensing-audit.md): the parts that ship are MIT (72), ISC, Apache-2.0, BSD, zlib, Unlicense and the Open Font License, plus LGPL libraries, one Microsoft file and one "freeware" installer plug-in.

| Part | With MIT or Apache-2.0 | With GPLv3 or AGPLv3 |
| --- | --- | --- |
| MIT, ISC, BSD, zlib, Unlicense | Fine. Keep the notices | [Compatible](https://www.gnu.org/licenses/license-list.html) |
| Apache-2.0: the Anthropic SDK and OpenTelemetry API | Fine. Keep the licence and notices | Compatible with version 3. **Not with GPL version 2 only** |
| Inter and Newsreader (Open Font License) | Fine | Fonts stay under their own licence |
| FFmpeg, StdUtils, Nsis7z (LGPL) | Fine as separate files, with their duties | Compatible |
| `d3dcompiler_47.dll` (Microsoft) | Follow Microsoft's terms | **Open question**: is it a system library or a separate program? If not, you would need to add a written exception |
| `WinShell.dll` ("freeware", no licence text) | Already an open question | A bigger one |
| Claude Code, Codex and other apps RunFex starts | Not included in RunFex, so not affected | Not included. Separate programs |

The licence never changes the providers' terms. MIT gives nobody rights to Claude Code, Codex, Gemini or any account.

## If you change your mind later

- **Released copies stay MIT.** MIT has no end date and no clause for taking it back. Whoever has a copy may keep using and sharing it. Treat it as permanent. (The Free Software Foundation says the same of the [GPL](https://www.gnu.org/licenses/gpl-faq.html): the right "cannot be withdrawn".) A fork from the last MIT version would always be possible.
- **You can choose another licence for new versions** of the parts you own. You can also offer the same version under several licences at once.
- **Your right to do so depends on who owns the parts.** Today no outside contributor was found, which is the simplest position. Once you accept someone's work, they keep their copyright. MIT lets you use their part in a differently licensed product if you keep the MIT notice, but you can't remove their MIT permission.
- **Third-party parts keep their own licences** whatever you choose.
- **AI-written parts** may have no copyright owner. A new licence would not restrict those parts.

### Versions from before the licence

`LICENSE` was added on 27 November 2026. The tags up to v1.5.9 don't contain it; v1.5.10 and later do. A public repository with no licence still lets GitHub users [view and fork it on GitHub](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#5-license-grant-to-other-users), but [gives no wider permission](https://choosealicense.com/no-permission/). If you want those old versions to be MIT too, one sentence in the README does it: "All earlier versions of this project are also available under the MIT License." That is optional, and yours to decide.

## The copyright line

Today: `Copyright (c) 2026 Ayaan-M-Khan`

| Question | Finding |
| --- | --- |
| Is the year right? | Yes. The first commit is from 17 November 2026 and the first release from 18 November. US law asks for "the year of first publication". It doesn't have to change every year. |
| Is a GitHub name allowed? | US law accepts the owner's name, a recognisable abbreviation, or "a generally known alternative designation" ([17 USC 401](https://uscode.house.gov/us/usc/119-120/t17/s401/)). A handle that leads to a public profile is common. Whether it is "generally known" is not certain. |
| Should it be your legal name? | **Your choice.** A legal name makes ownership easier to prove. A handle keeps your name off every copy, though the public commit history already shows an author name. |
| Is a notice needed at all? | Not in the US since 1989 ([Circular 3](https://www.copyright.gov/circs/circ03.pdf)). MIT asks others to keep the one you have, so keep it steady. |
| `"author": "RunFex"` in `package.json` | Accurate as a project name, but RunFex is not a person or a company, so it can't own copyright. Using `Ayaan-M-Khan` there would match `LICENSE`. It also feeds the publisher name in the installer, so test the installer if you change it. |
| Does AI use change the line? | It stands for your part. See [provenance.md](provenance.md). |

## Contributions

[CONTRIBUTING.md](../CONTRIBUTING.md) already says contributions come in under MIT. GitHub's [terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#6-contributions-under-repository-license) say the same by default. That is enough for a project this size.

**Optional: a Developer Certificate of Origin (DCO).** Contributors add a `Signed-off-by` line with `git commit -s`, which states that they have the right to give the work ([text](https://docs.gitlab.com/legal/developer_certificate_of_origin/)). It costs little and leaves a record. It is not a copyright transfer and doesn't let you relicense. Only a person can make that statement, so an AI tool should not sign off. Worth adding if outside pull requests become regular.

A contributor licence agreement is only worth its trouble if you plan to sell licences.

## The name and logo

MIT is about the software. It doesn't mention names or logos, and the OSI's [FAQ](https://opensource.org/faq) says open source is "not about identity". Someone may fork the code; that doesn't give them the right to call it RunFex in a way that suggests it is yours. How strong your right to the name is depends on use and on earlier users: see [trademark-review.md](trademark-review.md).

A README line can make this clear without adding a condition to MIT: "The MIT License covers the code. It doesn't grant rights to the RunFex name or logo. If you publish a changed version, please give it another name."

## Your decisions

| Decision | Suggested |
| --- | --- |
| Licence | Keep MIT |
| Name in the copyright line | Your choice. The handle is fine for now |
| Cover versions before v1.5.10 | Optional; one sentence |
| `author` in `package.json` | Match `LICENSE` |
| DCO | Later, if others start contributing |
| Note about the name and logo | Add it to the README |

## Needs professional legal review

1. Any move to a dual licence, source-available or paid terms.
2. GPLv3 or AGPLv3 with the Microsoft and WinShell files in the installer.
3. How enforceable any licence is for AI-generated code.
4. Whether anyone else could own part of the work, such as an employer or a school. No sign of that was found, but the repository can't show it.

## Sources

Read on 26 December 2026. Pages marked * were read through a tool that summarises, some from stored copies. The others were read as raw text from the publishers' repositories.

- choosealicense.com [MIT, Apache-2.0, GPLv3 and AGPLv3](https://choosealicense.com/licenses/), and [no licence](https://choosealicense.com/no-permission/)
- [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) and [AGPLv3](https://www.gnu.org/licenses/agpl-3.0.html) texts, from the SPDX copy
- [GitHub Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service), D.5 and D.6
- Open Source Initiative: [Open Source Definition](https://opensource.org/osd)*, [FAQ](https://opensource.org/faq)*, [statement on source-available licences](https://opensource.org/?p=19727)* (19 January 2021). The [MIT page](https://opensource.org/license/mit) was found by search, not opened
- Free Software Foundation: [licence list](https://www.gnu.org/licenses/license-list.html)*, [GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html)*
- US Copyright Office [Circular 3](https://www.copyright.gov/circs/circ03.pdf)*, [17 USC 401](https://uscode.house.gov/us/usc/119-120/t17/s401/)*
