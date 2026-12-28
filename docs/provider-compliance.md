# AI provider terms

**Last reviewed: 26 December 2026**, against RunFex 1.34.0 and the corrections listed at the end. The Anthropic, OpenAI, Google and Cursor pages that decide scheduled, plan and team use were [read again on 28 December](#second-look-on-28-december-2026). What RunFex does about the unclear ones is in [What RunFex uses each sign-in for](#what-runfex-uses-each-sign-in-for).

This is an engineering review of the providers' published terms and documentation. It is not legal advice, and it does not promise that RunFex, or your use of it, meets anyone's terms. No provider was contacted, and none has reviewed or approved RunFex. Your own agreement with each provider decides what you may do.

## How to read it

| Status | Meaning |
| --- | --- |
| **Supported** | The provider's own text describes this use, with nothing further attached. |
| **Supported with conditions** | The text allows it if you keep to the conditions given. |
| **Unsupported** | The provider says it doesn't allow or serve it. |
| **Requires clarification** | No page we read settles it, or pages disagree. |
| **Requires legal review** | It turns on how a contract is read. A lawyer should answer it. |

That something works is never counted as support for it.

**Exact or summarised.** Pages marked † were read only through a tool that fetches a page and summarises it, often from a stored copy. Check their wording on the live page before relying on it. The others were read as raw text.

## Summary

| Use | Claude Code, plan | Claude Code, API key or cloud | Codex, ChatGPT plan | Codex, API key | Claude API, Anthropic and OpenAI usage APIs |
| --- | --- | --- | --- | --- | --- |
| Opening the app itself to sign in or resume | Supported | Supported | Supported | Supported | Doesn't apply |
| Interactive chat | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Supported with conditions |
| Background task you start | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Supported with conditions |
| Scheduled run | Requires clarification | Supported with conditions | Requires clarification | Supported with conditions | Supported with conditions |
| AI team, Ask all | Requires clarification | Supported with conditions | Requires clarification | Supported with conditions | Supported with conditions (Claude API only) |
| Distributing RunFex | Requires legal review | Requires legal review | Requires legal review | Requires legal review | Supported with conditions |

| Use | Gemini CLI, Google sign-in | Gemini CLI, API or Vertex key | Antigravity CLI | GitHub Copilot CLI | Cursor CLI |
| --- | --- | --- | --- | --- | --- |
| Interactive chat | Requires clarification | Supported with conditions | Supported with conditions, but see text-only use below | Supported with conditions | Requires clarification |
| Background task you start | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Requires clarification |
| Scheduled run | Requires clarification | Supported with conditions | Requires clarification | Supported with conditions | Requires clarification |
| AI team, Ask all | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Requires clarification |
| Automatic routing | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Requires clarification |
| Free, open-source distribution of RunFex | Requires clarification | Supported with conditions | Supported with conditions | Supported with conditions | Requires clarification |
| Selling RunFex, or hosting it for others | Requires legal review | Requires legal review | Requires legal review | Requires legal review | Requires legal review |
| Personal, Google AI Pro or Ultra account | **Unsupported** by Google since 18 June 2026 | Doesn't apply | Supported with conditions | Doesn't apply | Doesn't apply |

Each chat turn through an app on your computer is a run of that app's non-interactive mode, so the rules for that mode apply to chat too. The daily summary, when an AI writes it, is an unattended run: read it as a scheduled one.

## Safer ways to run each one

A row marked "requires clarification" or "unsupported" above has an official route here. This is a recommendation, not a finding that the current way breaks a rule.

| Provider | Least settled in RunFex | Official alternative | Works in RunFex today? |
| --- | --- | --- | --- |
| Anthropic | Scheduled, chained and team runs on a plan | An API key from the Console, in Claude Code or as RunFex's Claude API key. Max, Ultra and Team plans have included monthly API credits since 7 October 2026† | Yes |
| OpenAI | Scheduled and team runs on a ChatGPT plan | Codex signed in with an API key, "the recommended default for automation".† Access tokens for schedulers exist for Enterprise workspaces† | API key: yes. Access tokens: accepted for schedules, not tested with a real one |
| Google, Gemini CLI | Google sign-in of any kind; personal accounts are unsupported | A Gemini API key or Vertex AI | Yes |
| Google, Antigravity | Scheduled runs and text-only chat | Gemini CLI with a Gemini API key | Yes |
| GitHub Copilot | Nothing marked unclear | Copilot's Agent Client Protocol is the clearest permission for another app | No, RunFex uses `copilot -p` |
| Cursor, now Grok Build | Every use of the original CLI | The new `grok -p`, documented for "scripts, bots, and CI",† with `XAI_API_KEY`; or the official `@cursor/sdk` with `CURSOR_API_KEY`† | No, it would need new work |
| Perplexity | Nothing is connected | | |

**Recommended for RunFex itself**

1. Keep unclear plan sign-ins out of schedules and AI teams. Done after 1.35.0: see the next section.
2. Add Grok Build's own CLI or SDK, which has a documented way to run in scripts. Until then no Cursor sign-in is used for schedules or AI teams.
3. Don't add ways round a provider's sign-in, limits or automation rules.
4. Ask the providers. Letters are drafted; sending them is the owner's choice.

Commercial use: people using RunFex at work need an account that allows it. Selling RunFex or hosting it for others still **requires legal review** for every provider.

## What RunFex uses each sign-in for

The owner decided on 28 December 2026 that schedules and AI teams need an API key or another sign-in meant for automation wherever a plan's terms are unclear. The rules are in `server/provider-rules.js`. They are RunFex's own caution. "Used" doesn't mean a provider approved it, and "not used" doesn't mean a provider forbids it.

| Sign-in | Work you start, one AI | Runs by itself: schedules, chains, the daily summary | AI team, Ask all |
| --- | --- | --- | --- |
| Claude Code with an API key, key helper, cloud provider or gateway | Used | Used | Used |
| Claude Code with a plan, or a token from `claude setup-token` | Used | Not used | Not used |
| Codex with an API key or Amazon Bedrock | Used | Used | Used |
| Codex with an access token, described by OpenAI for "trusted scripts, schedulers, and private CI runners"† | Used | Used | Not used |
| Codex with a ChatGPT plan | Used | Not used | Not used |
| Gemini CLI with a Gemini API key or Vertex AI | Used | Used | Used |
| Gemini CLI with a Google account | Used | Not used | Not used |
| Antigravity | Used | Not used | Used |
| GitHub Copilot | Used | Used | Used |
| Cursor's original CLI | Used | Not used | Not used |
| Claude API key | Used | Used | Used |

- A sign-in RunFex can't recognise counts as a plan. **Run now** on an automation is work you start.
- `claude setup-token` makes a token for scripts, but it draws on the plan and the legal page's limits still apply, so it isn't treated as an API key.
- The sign-in is checked when work starts and again just before each scheduled or team run. The app's answer can be up to a minute old.
- A scheduled run that no sign-in covers is skipped. The automation stays on as you set it, raises one alert, and its History says why.
- **Work you start with one AI on a plan still works.** Several of those uses are marked "requires clarification" above. They have the stronger case, and RunFex doesn't claim they are settled.

**Before a run that may cost money.** API keys, cloud accounts and gateways are billed for each use.

- RunFex asks before it uses one for something you start. You can choose not to be asked again for that AI. AI teams and Ask all ask every time.
- Each automation has its own switch for it, and so has the daily summary. Both are off until you turn them on.
- Work is never handed from a plan to an AI billed per use unless you agreed to that AI for that work. If an app has become billed per use since the work was started, the run stops before it begins.
- RunFex can't tell the price beforehand, and it can't see extra charges a provider adds to a plan.

**When you update.** Tools, sign-ins, automations and their schedules stay as they were. If you had picked an AI billed per use for everything, you aren't asked about it again. An automation whose last run used only AIs billed per use may go on using them.

**How each app reports its sign-in.** Checked with the real apps on 28 December 2026, without an account: Claude Code 2.1.358 (`claude auth status --json`) and Codex 0.180.0 (`codex login status`), and Gemini CLI's source. Claude Code reports an API key when one is set, even next to a plan sign-in. `codex login status` leaves out `CODEX_API_KEY`, which `codex exec` uses first, so RunFex looks for that itself.

## What RunFex does with every app

- It starts the provider's own command-line app, which you installed, and reads its output. It doesn't call a provider's service with your plan's sign-in itself.
- It doesn't ship or modify those apps. **Install** runs the provider's own command in a window you can see.
- You sign in inside the provider's app and finish on the provider's page. RunFex never sees that password.
- It doesn't switch between accounts of one provider.
- For its own runs it turns off automatic updates in Claude Code and Copilot CLI, with settings those makers document.
- It uses names in plain text and coloured initials, not logos.

## Anthropic: Claude Code

| Field | Finding |
| --- | --- |
| Supported authentication | Claude plan sign-in, Console sign-in, API key, key helper, long-lived token, Amazon Bedrock, Google Cloud, Microsoft Foundry, gateway. |
| Official integration | Running the CLI as a subprocess with `-p`. For products, Anthropic says developers "should use API key authentication". |
| RunFex's mechanism | `claude -p` with documented options, only your own user settings, and RunFex's functions for that run. |
| Interactive | Opening Claude Code to sign in or resume: **Supported**. Chat on an API key or cloud provider: **Supported with conditions**. Chat on a plan: **Requires clarification**. |
| Background, scheduled, AI team | API key or cloud provider: **Supported with conditions**. Plan: **Requires clarification**. |
| Distributing RunFex | **Requires legal review.** See below. |
| Third-party interface | **Requires clarification.** No page we read names a local desktop interface that starts the user's own CLI. |
| Credentials | **Supported with conditions.** RunFex doesn't open Claude Code's credentials file or collect a token. It asks `claude auth status` for your sign-in state, email, plan and method. |
| Branding | **Supported with conditions.** A product may say in plain text that it runs Claude Code. It may not use the names in its own name or suggest endorsement. |
| Usage restrictions | Usage Policy. Plan limits "assume ordinary, individual usage of Claude Code and the Agent SDK". No reselling or paying on behalf of users. No competing product. |
| Status | Plan: **Requires clarification**. API key or cloud provider: **Supported with conditions**. Commercial Terms: **Requires legal review**. |

**Why a plan isn't settled.** For it: the legal page says its limits do not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription"; the documentation describes scripts and scheduled work; and a support article† says `claude -p` and third-party app usage draw from plan limits. That last one describes billing, not permission. Against it: Anthropic does not permit developers "to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users", and doesn't say whether an app like RunFex does that. Plan sign-in is "designed to support ordinary use of Claude Code and other native Anthropic applications", which RunFex isn't. The Consumer Terms bar automated access except with an API key or where Anthropic "otherwise explicitly permit[s] it". Anthropic may enforce this "without prior notice". Work you start yourself has the stronger case. Schedules, chains and teams have the weaker one.

**Does RunFex "run Claude Code in a product"?** Anthropic says that "preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms". RunFex does run it, and the page gives no exception for free or open-source software. RunFex doesn't preinstall, include or host it, and both examples are hosted. The careful reading is that it may apply.

## Anthropic: Claude API and usage reports

| Field | Finding |
| --- | --- |
| Supported authentication | A Claude API key. Usage reports need an Admin API key, which an individual Console account can't create. |
| Official integration | Anthropic's SDK, and the Usage and Cost Analytics API. |
| RunFex's mechanism | The official SDK, with keys you paste. Usage requests carry RunFex's name and version, as the documentation asks. Checking a key in Diagnostics lists the models it can use. |
| Interactive, background, scheduled, AI team | **Supported with conditions:** your own key, the Commercial Terms and the Usage Policy. |
| Distributing RunFex | **Supported with conditions.** The terms allow products built on the API and ask that users are told output can be wrong. |
| Third-party interface | **Supported with conditions.** API keys are the route Anthropic gives developers. |
| Credentials | Encrypted on your computer. |
| Branding | Plain identification: **Supported with conditions**. The Trademark Guidelines ask for approval more generally, so anything further: **Requires clarification**. |
| Usage restrictions | Commercial Terms and Usage Policy. Admin API: not for claude.ai Team plans or individual Console accounts. |
| Status | **Supported with conditions** |

## OpenAI: Codex

| Field | Finding |
| --- | --- |
| Supported authentication | ChatGPT sign-in, API key, or an access token for trusted automation.† |
| Official integration | `codex exec` for scripts, the Codex SDK and the app server. Separately, **Sign in with ChatGPT** lets approved apps use a plan.† RunFex doesn't use that. |
| RunFex's mechanism | `codex exec` in Codex's own sandbox, with RunFex's functions for that run. |
| Interactive | Opening Codex to sign in or resume: **Supported**. Chat on a ChatGPT plan: **Supported with conditions**; being started by another app isn't addressed. |
| Background | **Supported with conditions** when you start it on your own computer. |
| Scheduled | API key: **Supported with conditions**. ChatGPT plan: **Requires clarification**. OpenAI says API keys are "the recommended default for automation".† |
| AI team | API key: **Supported with conditions**. ChatGPT plan: **Requires clarification**, for volume and because another app directs the work. |
| Distributing RunFex | **Requires legal review.** No page we read sets a rule for starting a Codex the user installed. |
| Third-party interface | **Requires clarification.** |
| Credentials | **Supported with conditions.** RunFex doesn't open `auth.json`. It reads Codex's session logs for usage. |
| Branding | **Supported with conditions.** Factual descriptions are allowed, suggesting affiliation isn't. How the Services Agreement's stricter marketing clause applies: **Requires legal review**. |
| Usage restrictions | No account sharing or getting round rate limits. A clause against extracting output automatically† probably isn't aimed at a documented scripting mode, but nothing says so. |
| Status | Runs you start: **Supported with conditions**. Scheduled and team runs on a ChatGPT plan: **Requires clarification**. |

## OpenAI: usage reports

| Field | Finding |
| --- | --- |
| Supported authentication | An Admin key. OpenAI's API reference was not read in this review. |
| Official integration | The organization usage and costs API. |
| RunFex's mechanism | Read-only requests with the key you paste, straight to OpenAI. |
| Interactive, background, scheduled | **Supported with conditions**, subject to checking the reference. |
| AI team | Not used. |
| Distributing RunFex | **Supported with conditions.** |
| Third-party interface | **Requires clarification.** The Services Agreement† bars transferring keys to a third party. The key stays on your computer and RunFex's maker never receives it, but no page addresses this case. |
| Credentials | Encrypted on your computer and sent only to OpenAI. |
| Branding, usage restrictions | As for Codex. |
| Status | **Supported with conditions** |

## Google: Gemini CLI

| Field | Finding |
| --- | --- |
| Supported authentication | Gemini Code Assist Standard or Enterprise, Code Assist for GitHub, a Gemini API key or Vertex AI. Free, Google AI Pro and Ultra accounts moved to Antigravity on 18 June 2026. |
| Official integration | Headless mode, documented for automation. |
| RunFex's mechanism | `gemini --output-format json`, with file edits only when you allow them. |
| Interactive, background, scheduled, AI team, routing | API or Vertex key: **Supported with conditions**. Google sign-in: **Requires clarification**. |
| Distributing RunFex | Free: as above. Sold or hosted: **Requires legal review**. |
| Third-party interface | No express permission found. Google says "Directly accessing the services powering Gemini CLI … using third-party software, tools, or services" is a violation, and its FAQ bars tools that "piggyback" on its sign-in. RunFex starts the official program and never takes the token. Whether that counts isn't answered. |
| Credentials | RunFex checks that the sign-in file exists, without opening it, and reads the sign-in type and account email from Gemini's settings. |
| Branding | Name in text only. |
| Usage restrictions | Gemini API: 18 or over, and for professional or business purposes rather than consumer use; unpaid use can improve Google's products.† The CLI's README calls API and Vertex keys "legacy" access. An administrator may turn access off. |
| Status | API or Vertex key: **Supported with conditions**. Google sign-in: **Requires clarification**. Personal, Pro and Ultra: **Unsupported**. |

Plain Google Workspace accounts aren't on Google's current list, and Google's own pages disagree about them.

## Google: Antigravity CLI

| Field | Finding |
| --- | --- |
| Supported authentication | Google sign-in in Antigravity.† |
| Official integration | Headless mode, for scripts.† |
| RunFex's mechanism | `agy -p`, in plan mode unless you allow edits. |
| Interactive, background, AI team, routing | **Supported with conditions.** The terms list "using the Antigravity CLI in headless mode" among permitted uses.† |
| Scheduled | **Requires clarification.** Neither the terms nor the headless page mentions schedules. |
| Distributing RunFex | Free: **Supported with conditions**. Sold or hosted: **Requires legal review**. |
| Third-party interface | **Supported with conditions.** The terms allow "wrapping it with a third-party user interface".† Conditions: the unmodified program, no use of its sign-in tokens outside it, and not using it as a raw model proxy. |
| Credentials | RunFex never reads the token. It checks whether a stored sign-in exists. |
| Branding | "Gemini (Antigravity)" in text only. |
| Usage restrictions | Not available to under-18s. Google may use what you send to improve its products and people may review it, and it asks you not to submit confidential information. Its FAQ says there is an opt-out in Settings, and different defaults for organisations' plans.† |
| Status | **Supported with conditions**, except scheduled runs and text-only answers: **Requires clarification** |

**Text-only use.** RunFex's chat and summary use Antigravity for plain text answers. Whether that is an interface, which is allowed, or a "raw model proxy", which isn't, is not settled.

## Google: your own Cloud Runner in AI Studio

| Field | Finding |
| --- | --- |
| Supported authentication | Google sign-in on the runner's own page. RunFex gets a key the runner makes, not a Google token. |
| Official integration | An app in your own Google AI Studio. |
| RunFex's mechanism | Reads your jobs; sends usage stats while they're on and encrypted backups if you turn on cloud sync. |
| Interactive | **Supported with conditions** for one person using their own app. |
| Background, scheduled | **Requires clarification.** The build page doesn't mention background jobs.† |
| AI team | Doesn't apply. |
| Distributing it | Sharing a runner, or publishing one for RunFex users: **Requires legal review**. |
| Third-party interface | It is your own app; RunFex reads its feed. |
| Credentials | The runner's key is encrypted on your computer and can be revoked in the runner. |
| Branding | Name in text only. |
| Usage restrictions | 18 or over, for professional or business purposes rather than consumer use. No sensitive, confidential or personal information on unpaid services. Only paid services if you make it available to users in the EEA, Switzerland or the UK.† |
| Status | Your own use: **Supported with conditions**. Sharing: **Requires legal review**. The runner's code isn't in this repository and wasn't reviewed. |

## GitHub: Copilot CLI

| Field | Finding |
| --- | --- |
| Supported authentication | Browser or device sign-in, a GitHub token, or the GitHub CLI's sign-in. |
| Official integration | `copilot -p`, documented for "scripts, CI/CD pipelines, and automation workflows", and the Agent Client Protocol for third-party tools. |
| RunFex's mechanism | `copilot -p` with explicit lists of what is allowed and refused. |
| Interactive, background, scheduled, AI team, routing | **Supported with conditions:** an active plan, an organisation policy that allows the CLI, and no excessive use. |
| Distributing RunFex | Free: **Supported with conditions**. Sold or hosted: **Requires legal review**. |
| Third-party interface | **Supported with conditions.** The protocol is the clearest permission; `-p` is documented for automation in general. |
| Credentials | RunFex checks that a sign-in exists. It reads the account name from the CLI's and GitHub CLI's settings files. Those files can hold a token when there is no keychain; it isn't kept, logged or sent. |
| Branding | **Supported with conditions.** Names only as needed to identify the software. |
| Usage restrictions | AI credits by tokens and model, or premium requests on older annual Pro and Pro+ plans. No resale. On individual plans GitHub may train on your input and output unless you opt out. |
| Status | **Supported with conditions**. Resale or hosting: **Requires legal review**. |

## Cursor, now Grok Build

Cursor was renamed Grok Build on 30 November 2026.† RunFex works with the original Cursor CLI (`cursor-agent` or `agent`) and hasn't been tested with the new one (`grok`).

| Field | Finding |
| --- | --- |
| Supported authentication | `agent login` in the original CLI.† |
| Official integration | The original CLI's headless documentation could no longer be read. The new CLI documents one.† |
| RunFex's mechanism | `cursor-agent -p`, read-only unless you allow edits. |
| Interactive, background, scheduled, AI team, routing | **Requires clarification.** Cursor's terms have no clause on the CLI or automation, the new owner's policy bars "unauthorized automated or non-human means",† and it isn't clear which applies to an older account. |
| Distributing RunFex | Free: **Requires clarification**. Sold or hosted: **Requires legal review**. |
| Third-party interface | **Requires clarification.** None found for the original CLI. |
| Credentials | RunFex never reads a token. It asks the CLI for your sign-in state, email and plan. |
| Branding | Name in text only. |
| Usage restrictions | No resale. Limits on competing models and products.† |
| Status | **Requires clarification** for every use |

## Perplexity

| Field | Finding |
| --- | --- |
| Supported authentication, official integration | Perplexity has an API. RunFex doesn't use it. |
| RunFex's mechanism | None. You type the figures in, or your own scripts report them. |
| Interactive, background, scheduled, AI team | Doesn't apply. |
| Distributing RunFex, third-party interface | Nothing of Perplexity's is used or shipped. |
| Credentials | None. |
| Branding | **Supported with conditions:** the name, to identify it. |
| Usage restrictions | The terms bar scrapers and bots.† RunFex has none. |
| Status | **Supported with conditions** |

## Open questions

The questions for each provider, and those for a lawyer, are in
[legal-review-questions.md](legal-review-questions.md). No provider has been asked yet.

## Corrected in this review

- RunFex's README said that going through the providers' apps was "the supported way" to use an account. No provider says that about RunFex, so it is gone.
- The sign-in settings you give Claude Code are kept however RunFex is started.
- An app signed in with an API key or cloud account is shown as billed per use, not as included in a plan.
- Sign-in buttons say they open the provider's own sign-in.
- Token counts are no longer called exact, because the log formats aren't published interfaces.
- Who Google still serves through Gemini CLI, how Copilot is billed, and Cursor's new name are up to date.
- The app says what Google may do with work sent through Antigravity, and the README gives the conditions for a Cloud Runner.
- The app and README say that some plans limit use through other apps or on a schedule, and point to API keys for automations.
- Usage requests to Anthropic name RunFex, as its documentation asks.

## Second look on 28 December 2026

| Provider | What was read again | Result |
| --- | --- | --- |
| Anthropic | Claude Code legal page (raw text), Consumer and Commercial Terms, plan and Agent SDK article† | No change to the statuses. The article still describes how plan use is counted and says nothing on schedules. It adds the monthly API credits above |
| OpenAI | Codex authentication†, Terms of Use† | No change. API keys are named for "programmatic Codex CLI workflows" |
| Google | Antigravity terms†, Gemini API terms† | No change. Headless mode and third-party interfaces are allowed; schedules aren't mentioned |
| Cursor | Terms of Service†, SpaceXSI policy and terms†, Grok Build's [headless](https://docs.grok.com/build/cli/headless-scripting.md)† and [SDK](https://docs.grok.com/build/agents-window/sdk/typescript)† pages | Cursor's own headless page now leads to Grok Build's, which doesn't mention the original CLI. Every use of it stays unclear |
| GitHub Copilot | Running the CLI programmatically† | No change. `copilot -p` is documented for "scripts, CI/CD pipelines, and automation workflows" |
| Perplexity | Not read again | As on 26 December |

## Sources

All reviewed on 26 December 2026, and some again on 28 December. "Not shown" means the page gave no date.

| Provider | Page | Date on the page |
| --- | --- | --- |
| Anthropic | [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) | Not shown |
| | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | 8 October 2025 |
| | [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) | 17 June 2025 |
| | [Service Specific Terms](https://www.anthropic.com/legal/service-specific-terms) | 31 August 2026 |
| | [Usage Policy](https://www.anthropic.com/legal/aup) | 8 December 2026 |
| | [Trademark Guidelines](https://www.anthropic.com/legal/trademark-guidelines) | 1 August 2024 |
| | Claude Code: [authentication](https://code.claude.com/docs/en/authentication), [headless](https://code.claude.com/docs/en/headless), [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), [environment variables](https://code.claude.com/docs/en/env-vars), [sessions](https://code.claude.com/docs/en/sessions), [setup](https://code.claude.com/docs/en/setup) | Not shown |
| | [Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api) | Not shown |
| | [Agent SDK with a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)† | 30 October 2026 |
| OpenAI | [Terms of Use](https://openai.com/policies/row-terms-of-use/)†, outside the EEA, UK and Switzerland | 1 January 2026 |
| | [Services Agreement](https://openai.com/policies/services-agreement/)† | 1 January 2026 |
| | [Usage Policies](https://openai.com/policies/usage-policies/)† | 17 December 2026 |
| | [Sign in with ChatGPT terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)† | 4 November 2026 |
| | [Brand guidelines](https://openai.com/brand/)† | Not shown |
| | [Codex authentication](https://learn.chatgpt.com/docs/auth)† and [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)† | Not shown |
| Google | [Gemini CLI repository](https://github.com/google-gemini/gemini-cli): README, terms and privacy, FAQ, quota, headless | Not shown |
| | [Terms of Service](https://policies.google.com/terms)† | 30 July 2026 |
| | [Gemini API terms](https://ai.google.dev/gemini-api/terms)† | 23 March 2026 |
| | [AI Studio build mode](https://ai.google.dev/gemini-api/docs/aistudio-build-mode)† | Not seen |
| | [Antigravity terms](https://antigravity.google/terms/)†, [FAQ](https://antigravity.google/docs/faq)† and [headless mode](https://antigravity.google/docs/cli/headless.md)† | Not shown |
| GitHub | [Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) | 27 April 2026 |
| | [Additional product terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features), acceptable use, trademark and logo policies | Not shown |
| | [Running Copilot CLI programmatically](https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically), and billing for [individuals](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing), [organisations](https://docs.github.com/en/copilot/concepts/billing-and-usage/organizations-and-enterprises/billing) and [older annual plans](https://docs.github.com/en/copilot/reference/copilot-billing/request-based-billing-legacy/what-changed-with-billing) | Not shown |
| | [Copilot CLI repository](https://github.com/github/copilot-cli): licence and README | Not shown |
| Cursor | [Terms of Service](https://cursor.com/terms-of-service)† (copy from before the rename) | 3 September 2026 |
| | [Privacy policy](https://cursor.com/privacy)† | 11 October 2026 |
| | [Cursor is now Grok Build](https://forum.cursor.com/t/cursor-is-now-grok-build/179623)†, and several news reports | 30 November 2026 |
| | [Grok Build documentation](https://docs.grok.com/build/whats-new)† | Not shown |
| | [SpaceXSI acceptable use policy](https://spacexsi.com/legal/acceptable-use-policy)† | 14 August 2026 |
| | [SpaceXSI terms](https://spacexsi.com/legal/terms-of-service)† | 27 October 2026 |
| Perplexity | [Terms of Service](https://perplexity.ai/hub/legal/terms-of-service)†. This version takes effect later; the one in force was not read. | 1 January 2027 |

GitHub's documentation was read as raw text from its public repository.

**Not read:** OpenAI's usage API reference, Perplexity's API terms, GitHub's Generative AI Services Terms, Microsoft's Product Terms, Google Cloud's terms, the Gemini Code Assist privacy notices, Google's trademark guidelines, and Cursor's business agreement.
