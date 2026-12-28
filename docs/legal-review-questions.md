# Open questions for a lawyer, the providers and the owner

Gathered on 26 December 2026 from every document in this review, with repeats
merged. The most important come first in each list. **This isn't legal advice.**
A question here is not a finding that something is wrong. Nobody has been asked
yet.

## For a lawyer

### Before anyone distributes RunFex more widely, free or paid

1. **Anthropic's Commercial Terms.** Does distributing RunFex count as "running
   Claude Code in your products or services"? If so, what does accepting those
   terms mean for one person who maintains a free, open-source app?
   ([provider-compliance.md](provider-compliance.md))
2. **Plan sign-ins.** Is starting the user's own app, signed in with their plan,
   "routing requests on behalf of" them? Do the rules on automated access cover
   scheduled `claude -p` runs? The same question applies to Codex and Gemini CLI.
3. **LGPL source code.** Is a link to the authors' own source enough for StdUtils
   under sections 4 and 6 of LGPL 2.1, or should the source sit beside each
   RunFex release? The same for `ffmpeg.dll`.
   ([licensing-audit.md](licensing-audit.md))
4. **Nsis7z.** Its source is in two files, the plug-in's and 7-Zip 19.00's. Is
   offering both, beside each release, enough?
5. **WinShell.** Does "Freeware", with no licence text, let RunFex pass on
   `WinShell.dll` in the installers of 1.35.0 and earlier? Newer builds don't hold it.
6. **`d3dcompiler_47.dll`.** It is the Windows SDK's redistributable copy, and
   arrives with Electron. Does RunFex take on the SDK's "Distributable Code"
   terms, and is a notice enough for the clause on end users?
   ([installer-sources.md](installer-sources.md#microsofts-d3dcompiler_47dll))
7. **Claims about privacy.** Does section 5 of the US FTC Act apply to statements
   made by a free, open-source project in its README and app?
   ([privacy-regulations.md](privacy-regulations.md))

### Before selling RunFex or hosting it for others

8. What each provider requires for a paid RunFex, or for running it with other
   people's accounts.
9. Could RunFex be a competing product under Anthropic's, OpenAI's or SpaceXSI's
   terms?
10. A full trademark clearance search for RunFex in classes 9 and 42, and the risk
    from **runx**, **RUNFABER**, RUNX, RUNFLEX, Runflow and runfix, and whoever
    holds `runfex.com`.
    ([trademark-review.md](trademark-review.md))
11. Should the name or logo be registered, where, and in whose name?
12. A Cloud Runner offered to other people, above all in the EEA, Switzerland or
    the UK.
13. Any move to a dual licence, source-available or paid terms; and GPLv3 or
    AGPLv3 with the Microsoft file in the installer.
    ([licensing-strategy.md](licensing-strategy.md))
14. Do FFmpeg's video and audio decoders need patent licences?

### Privacy and terms

15. Is the owner a controller for anything? The project receives no app data, but
    it chooses defaults that send data elsewhere: usage stats to the user's own
    runner, the spelling dictionary and update checks.
16. Does a worldwide download count as offering a service to people in the EU or
    UK? If so, what follows, such as naming a representative?
17. The daily summary now waits until the user presses OK on a notice. Is that
    notice enough, and should usage stats to the user's own runner also wait?
18. Recovery points keep deleted work, password hashes and encrypted keys on the
    user's computer until they delete them. Is telling users enough?
19. Is RunFex an "online service" under COPPA, and is a minimum age useful?
20. **Urgent: applies from 1 January 2027.** California's Digital Age Assurance
    Act, Civil Code sections 1798.500 to 1798.505:
    [AB 1043](https://leginfo.legislature.ca.gov/faces/billTextClient.xhtml?bill_id=202520260AB1043)
    as amended by
    [AB 1856](https://leginfo.legislature.ca.gov/faces/billTextClient.xhtml?bill_id=202520260AB1856)
    (Chapter 184, approved 10 September 2026). For California counsel:
    - Is GitHub Releases a "covered application store" for a stand-alone Windows
      installer? The definition speaks of a public site or service that
      "distributes and facilitates the download of applications from third-party
      developers to users".
    - A developer is "a person that owns an application, or maintains or controls
      the hosting of the application, in a covered application store". Does the
      last part limit all of it?
    - The exclusion for software whose licence lets people "copy, redistribute,
      and modify" it is in the definition of an **operating system provider**.
      It doesn't settle the question for a developer.
    - Would downloads from a website of the project's own change the answer?
    - What must a developer do when neither Windows nor GitHub can give a signal?
      Does the good-faith clause, section 1798.503(c), reach that?
    - Section 1798.502(b) sets 1 July 2027 for some apps downloaded before 2027.
      How do later automatic updates count, and copies that never update?

    Until there is an answer, RunFex asks for no birth date, has no age gate and
    requests no age signal: section 1798.501(e) forbids requests that the law
    doesn't require. RunFex doesn't claim to be exempt. The words quoted are from
    the Legislature's own
    [data files](https://downloads.leginfo.legislature.ca.gov/), read on
    28 December 2026.
21. Should [TERMS.md](../TERMS.md) stay as notes, or become terms people accept?
    Terms for the software itself could conflict with keeping it simply MIT.
22. Do consumer laws where users live need other wording in the drafts of
    [PRIVACY.md](../PRIVACY.md) and TERMS.md? Should a governing law be named?
    None is now.
23. Does supplying the software make the project a data collector under Illinois
    PIPA, or need anything for messages people post on GitHub beyond GitHub's own
    policy?

### Clauses to check before the policy and terms take effect

- **PRIVACY.md and TERMS.md:** they name a person, not a company, as responsible,
  and give no postal address. Is that enough? The private contact is a placeholder
  until its address has been tested. The effective date is the day they are
  published.
- **PRIVACY.md, "How long it is kept":** it tells people that older copies may
  hold folder paths and how to delete them. Is that enough notice?
- **PRIVACY.md, "Signing in with Google":** the statement on Google's Limited Use
  rules is a promise to Google and to users.
- **PRIVACY.md, "Children":** "It isn't directed to children under 13" is the
  project's view of COPPA, not a ruling. Compare questions 19 and 20.
- **PRIVACY.md, "How long it is kept":** the Cloud Runner's own clean-up runs in
  code that isn't in this repository.
- **PRIVACY.md as a whole:** it names no legal bases, rights or supervisory
  authority, which GDPR would ask for if it applies (questions 15 and 16).
- **TERMS.md, "Warranty and liability":** it only points to the MIT License. Is
  that enough where consumer law limits such clauses?
- **TERMS.md, "Age":** it reports other companies' limits and sets none.
- **TERMS.md, "The MIT License comes first":** does any line below it still read
  as a condition on using the software?

### Ownership and branding

24. How far does the owner's copyright reach, given how much of the code was
    written with AI, and how enforceable is any licence for that code?
    ([provenance.md](provenance.md))
25. Could anyone else own part of the work, such as an employer or a school? No
    sign of that was found, but the repository can't show it.
26. How does naming the providers fit their trademark rules? Does plain
    identification of Claude need Anthropic's approval under its guidelines?
27. Does the look of the app, its colours and type, come too close to another
    company's?
28. Two base32 functions resemble an MIT package, and its notice is now included as
    a precaution. Is anything more needed?
29. Are the statements on their authors' pages enough for `UAC.dll` (zlib) and
    `elevate.exe` (MIT), which came with no licence file?

## For the providers

RunFex no longer uses unclear plan sign-ins for schedules, chains, AI teams or Ask
all ([what it uses each for](provider-compliance.md#what-runfex-uses-each-sign-in-for)).
The questions about those ask whether it could.

**Anthropic**

1. May a free, open-source desktop app start a user's own unmodified Claude Code
   with `claude -p` when they are signed in with a plan? Is that "routing requests
   through plan credentials on behalf of users" if the app never sees them?
2. Does the answer change for runs the user scheduled, chained runs, or one goal
   split over several?
3. Does distributing such an app count as "running Claude Code in your products"?
   How would one maintainer accept the Commercial Terms?
4. Is reading a user's own local logs for token counts acceptable, and is there a
   stable way to do it?

**OpenAI**

1. May such an app start a user's own Codex signed in with ChatGPT, or must it use
   Sign in with ChatGPT?
2. Are runs the user scheduled in that app allowed on a ChatGPT plan?
3. Is reading a user's own session files for usage acceptable?
4. Does pasting an Admin key into an app on the user's own computer count as
   transferring it to a third party?

**Google**

1. May a third-party app start the unmodified Gemini CLI signed in with a Code
   Assist licence, and on a schedule? Which Workspace editions still work?
2. Is text-only chat through Antigravity a "raw model proxy"?
3. Are schedules a user sets on their own computer allowed with Antigravity on a
   personal plan? Is there a limit on parallel runs?
4. The Gemini API terms describe the service as for professional or business
   purposes. May a person use their own Cloud Runner for personal projects?
5. Sign in with Google: official builds are to carry one client for everyone. Is a
   person, not a company, a suitable owner and data contact for it? Does the draft
   privacy policy meet the API Services User Data Policy? Is a `github.io` address
   accepted as an authorised domain? For people who add their own client: may many
   private clients share the name of a public product?
   ([google-oauth.md](google-oauth.md))

**GitHub**

1. Is `copilot -p` from a third-party app treated the same as the Agent Client
   Protocol?
2. Is there a limit on hourly schedules on individual plans?

**Cursor and SpaceXSI**

1. Which terms apply to an older Cursor account using `agent`?
2. May a third-party app run it, and on a schedule?
3. How long will the original CLI be served?

## For the owner to decide

1. How to settle the installer's LGPL parts, WinShell and earlier downloads. The
   choices and the files are in [installer-sources.md](installer-sources.md).
2. The private contact. The responsible person is decided and named in the drafts.
3. An effective date for PRIVACY.md and TERMS.md, once reviewed.
4. Whether to change the background colour that equals Anthropic's (`#faf9f5`).
5. Whether to switch on private vulnerability reporting on GitHub, which
   [SECURITY.md](../SECURITY.md) tells people to look for.
6. How the logo was made. The repository doesn't record it.
7. The choices listed in [licensing-strategy.md](licensing-strategy.md#your-decisions).
