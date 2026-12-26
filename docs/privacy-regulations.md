# Privacy rules that might apply

Research notes for the owner and a lawyer, reviewed on 26 December 2026. **This
isn't legal advice.** It doesn't say that RunFex complies with these rules, or
that they all apply. Links go to official sources unless marked.

## The facts these questions turn on

- RunFex is free, open-source software run by one person. No company, revenue or
  sales are recorded in this repository.
- The project has no server that receives users' data, and no analytics or ads
  ([data-flow.md](data-flow.md)).
- Data goes from the user's computer to providers the user chose, under the
  user's own accounts, and to the user's own Cloud Runner.
- The project can see what people post on GitHub, and GitHub's statistics such as
  download counts.
- RunFex has no feature that collects biometrics.

The answers could change if the project earned money, ran a server, added
analytics, offered support that receives user data, or targeted children.

## Rules in the United States

| Rule | What it depends on | Notes for RunFex | Source |
| --- | --- | --- | --- |
| FTC Act, section 5 | Unfair or deceptive acts or practices in or affecting commerce. Covers persons, partnerships and corporations, with some exceptions | There is no size threshold in the section. Whether a free project is "in or affecting commerce" is a legal question. Privacy and security statements should be true either way, including in the README and the app | [15 U.S.C. 45](https://uscode.house.gov/us/usc/t15/s45/) |
| California: CCPA, as amended by CPRA | A for-profit business that does business in California and meets one of: gross annual revenue over the adjusted amount ($26,625,000 for 2025–2026; $28,488,750 from 1 January 2027); buying, selling or sharing the personal information of 100,000 or more California residents or households; or 50% or more of annual revenue from selling or sharing it | No fact here suggests a threshold is met. The Attorney General's page still gives the original $25 million figure; the agency's page has the adjusted ones | [Attorney General](https://oag.ca.gov/ccpa), [adjusted amounts](https://www.cppa.ca.gov/regulations/cpi_adjustment.html) |
| Other states' privacy laws | Each has its own test. Texas, for example, covers those who do business there or whose products its residents use and who process personal data, but generally exempts small businesses as federal rules define them, apart from needing consent to sell sensitive data | Check state by state if the project starts to receive personal data. This isn't a full survey | [Texas Attorney General](https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/enforcing-privacy-and-data-security-laws-protect-texans/texas-data-privacy-and-security-act) |
| Illinois BIPA | A private entity, which can be an individual, that collects or otherwise obtains fingerprints, voiceprints, or scans of the retina, iris, hand or face geometry | RunFex has no such feature. A user could give an AI a file that contains such data; that goes to the provider, not the project | [740 ILCS 14](https://ilga.gov/legislation/ilcs/ilcs3.asp?ActID=3004) |
| Illinois PIPA | A data collector that handles nonpublic personal information, as the Act defines it. Duties include reasonable security and notice of a breach | The project doesn't hold users' databases. A lawyer should confirm that supplying software doesn't make it a data collector. A user or business running RunFex may have duties of its own | [815 ILCS 530](https://ilga.gov/legislation/ilcs/ilcs3.asp?ActID=2702) |
| COPPA | Operators of commercial websites or online services that are directed to children under 13, or that actually know they collect personal information from them. Some nonprofits are excluded | RunFex is a general tool and the project receives no account data. Whether a desktop app like this is an "online service" run for commercial purposes is a legal question | [15 U.S.C. 6501](https://uscode.house.gov/us/usc/t15/s6501/), [16 CFR part 312](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312) |
| COPPA, current rule | The 2025 amendments took effect on 23 June 2025. The general date to comply was 22 April 2026, except for parts of section 312.11, which have their own dates | Use the amended rule, not older summaries | [90 FR 16918](https://www.govinfo.gov/content/pkg/FR-2025-04-22/html/2025-05904.htm) |

## Rules in the EU and UK

| Question | What it depends on | Notes for RunFex | Source |
| --- | --- | --- | --- |
| Does the GDPR or UK GDPR reach someone outside the EU or UK? | Offering goods or services to people there, paid or not, or monitoring their behaviour there (Article 3(2)) | A public download alone may or may not count as an offer. Needs a lawyer | [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng), [UK GDPR, chapter I](https://www.legislation.gov.uk/eur/2016/679/chapter/I) |
| The household exemption | Processing by a natural person in a purely personal or household activity is outside the GDPR (Article 2(2)(c), recital 18). The UK text has an equivalent in Article 2(2)(a) | This can cover a person using RunFex for private purposes. It doesn't cover work use, and it exempts that person, not a provider who processes the data | As above |
| Who is the controller? | Whoever decides, alone or with others, the purposes and means of the processing (Article 4(7)) | For data on a user's computer, the user or their employer looks like the likelier controller, since the project never has the data. Defaults the project picks, such as the daily summary, usage stats and the dictionary download, are a point to raise. Providers may be controllers or processors under their own terms | As above |
| Issues and other contact on GitHub | Names and messages people post are personal data | The project does see these. Ask whether anything is needed beyond GitHub's own policy | [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) |

A business that uses RunFex for work must look at its own duties, including its
agreements with each AI provider.

## Needs professional legal review

1. Does distributing free, open-source software make the owner subject to
   section 5 of the FTC Act for statements in the README and the app?
2. Is the owner a controller for anything, given that the project receives no app
   data but chooses defaults that send data to third parties?
3. Does offering a download worldwide count as offering a service to people in the
   EU or UK? If so, what follows, such as naming a representative?
4. Should usage stats and the AI-written daily summary be off until the user
   agrees?
5. Is RunFex an "online service" under COPPA, and is a minimum age useful?
6. California's Digital Age Assurance Act (AB 1043) is due to take effect on
   1 January 2027, and is reported to have been amended in 2026. Does it reach an
   app downloaded from GitHub, and is open-source software excluded? The official
   text couldn't be read for this review, so this comes from a
   [secondary source](https://en.wikipedia.org/wiki/California_Digital_Age_Assurance_Act)
   and must be checked.
7. Do consumer protection laws where users live limit what the drafts of
   [PRIVACY.md](../PRIVACY.md) and [TERMS.md](../TERMS.md) can say?

## How this was checked

Official pages were read through a page-reading tool, some from stored copies.
EUR-Lex showed only recital 18; the adopted wording of Articles 2, 3 and 4 was
read on
[legislation.gov.uk](https://www.legislation.gov.uk/eur/2016/679/chapter/I/adopted/data.htm).
Check the current text before relying on any of it.
