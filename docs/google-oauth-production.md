# Google sign-in in production

For whoever publishes RunFex. The first-time steps are in the [setup guide](google-oauth-setup.md).

## How a build gets its client

`npm run dist` runs `scripts/google-client.mjs` first. It writes `server/google-client.json`, which git ignores, from two variables:

| Variable | Where it comes from | |
| --- | --- | --- |
| `RUNFEX_GOOGLE_CLIENT_ID` | `.env.release`, or the build's environment | Public |
| `RUNFEX_GOOGLE_CLIENT_SECRET` | The same | Google asked for it when we tried. **Not confidential** in a desktop app |
| `RUNFEX_REQUIRE_GOOGLE_CLIENT=1` | The same | Stops a build without a client |

With neither set, the file is removed and the build has local accounts only. That is what forks and pull requests get. The values are never printed.

Anyone can read the client out of an installed app. That is how desktop apps work, and Google treats them so: PKCE, the return address on this computer and the one-time values protect a sign-in, not the secret. Someone who copies the client can show a sign-in page with RunFex's name, but gets only the answer of people who agree to it on their own computer. It gives no access to anyone's RunFex.

Development uses `.env` and another Google Cloud project. `npm run dist` doesn't read `.env`.

## A release without Google sign-in

This is safe to publish while the list below isn't done, and is what every release up to 1.35.0 was.

- **Nobody is locked out.** Without a client the first run offers a local account only, so every account made there has a password. Accounts, sessions and two-step codes carry on.
- **Your own client carries on.** People who added one and linked Google keep both, and a later release with a client doesn't replace theirs.
- **The one exception** is an account made in a test build with Google and no password. It needs a build with Google sign-in, so set a password there first. Its data stays.

Tests cover this (`test/google-accounts.test.js`). For the release: have no `.env.release` and neither variable set, check that the build prints `no client set, so this build has local accounts only`, and say in the release notes that Google sign-in isn't in it.

Before the next release with a client, do the whole list.

## Before a release with Google sign-in

Don't publish a build that carries a Google client until every line is done. A build without one (local accounts only) needs none of this. Keep the evidence named in each line, such as a dated screenshot, somewhere private: it can show addresses and project names.

What [Google's OAuth policies](https://developers.google.com/identity/protocols/oauth2/policies) require (read 28 December 2026):

- [ ] **Separate projects** for development and production. *Evidence: both project IDs, and the client ID in `.env.release` is from the production one.*
- [ ] Production project: **External**, **In production**, only the three basic scopes. *Evidence: the Audience and Data access pages.*
- [ ] **A public home page on a domain you own and have verified**, with links to the privacy policy and terms. *Evidence: Search Console shows the domain as verified, and the pages open in a private window.*
- [ ] **The brand is verified.** Google requires this for production apps; it isn't only about which name people see. *Evidence: the Branding page says so, with the date.*
- [ ] The name, logo and support address there are RunFex's own and right. The support address is a Google Group, or a personal one its owner agreed to show. *Evidence: the Branding page.*
- [ ] The contact addresses for Google's notices are current, and someone reads them.

What the pages say:

- [ ] The privacy policy and terms are final: no draft note, an effective date, and a contact.
- [ ] The published pages come from the commit being released. *Evidence: build the site from that commit and compare.*
- [ ] The privacy policy matches [data-flow.md](data-flow.md), and `node --test test/private-records.test.js` passes on that commit.

The build:

- [ ] `package.json` has a version that was never published. A build of `main` can behave differently from the release with the same number.
- [ ] The rights to pass on every file in the installer are settled: [installer-sources.md](installer-sources.md).
- [ ] `.env.release` has the production client and `RUNFEX_REQUIRE_GOOGLE_CLIENT=1`.
- [ ] The build prints `Google sign-in: this build carries a Google client.`
- [ ] `git status` shows no `.env` or `google-client.json`.
- [ ] On a Windows account without RunFex: install, register with Google, quit, reopen, sign out, sign in.
- [ ] On a copy of an older profile: the old account signs in, links Google and unlinks it.

Write down who checked each line and when. If one can't be done, publish without a Google client.

## Changing the client

A desktop client's secret isn't confidential, so it needs changing only if Google asks or it is abused.

**A new secret, same client.** Google allows two at a time. Add the second, put it in `.env.release`, publish a release, wait until most people have updated, disable the old one, watch for a week, then delete it. Copies with the old secret can't use Google after that and say to update.

**A new client.** Existing links keep working: Google's account ID is the same for every client. Release with the new one, then delete the old one later.

**A new Google Cloud project** works the same way, but the branding has to be verified again.

Accounts made with Google may have no password. If the old client stops before people update, those people can't sign in until they do. The updater checks for a new version from inside the app, so they'd have to download it by hand. Give notice, and never delete a client in a hurry.

## If something goes wrong

| Problem | First step |
| --- | --- |
| Google turned the client off | Read the email it sent to the contacts. Say on the website that passwords still work, and how to add your own client |
| The client is abused by another app | Tell Google through the console. Make a new client and release it |
| A **Web application** secret leaked | That one is confidential. Add a new secret, change the server, delete the old one the same day. Taking it out of git's latest commit isn't enough |
| Google's sign-in is down | Nothing to do: RunFex says so, and passwords keep working |
| Sign-in has to be turned off in one copy | Start it with `ACC_GOOGLE_SIGNIN=off`. Don't do this for an account without a password |

## Every six months

- Check that both owners of the project can still sign in, and that the contact address works.
- Compare the privacy policy with [data-flow.md](data-flow.md).
- Read [Google's OAuth policies](https://developers.google.com/identity/protocols/oauth2/policies) again for changes.
- Sign in once with the development client. Google can delete clients unused for six months.
