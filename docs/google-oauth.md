# Sign in with Google

**Last reviewed: 27 December 2026**, against the source of the version after 1.35.0. This is an engineering review, not legal advice. Google's pages were read through a tool that fetches and summarises them, some from stored copies, so check the live wording before relying on it.

**Status: Supported with conditions.** The status words are explained in [provider-compliance.md](provider-compliance.md). Google hasn't reviewed, verified or approved RunFex.

Related: [setting up Google Cloud](google-oauth-setup.md), [going to production](google-oauth-production.md), [how accounts work](authentication.md), [getting back in](account-recovery.md).

## What RunFex does

| Item | How it works |
| --- | --- |
| Is it needed? | No. A local account with a password does everything, offline too. |
| Whose Google client | The first of these that is set: one you added in **Sign-in & security**; one a server is started with (`ACC_GOOGLE_CLIENT_ID`); the one an official build carries. A build from source has none. |
| What it asks for | `openid email profile`: your account's ID, email, name and picture address. No Drive, Gmail or other data. |
| Flow | Authorization code with PKCE (S256), one-time state and nonce values, and a 10-minute limit. |
| Return address, desktop | `http://127.0.0.1` on a free port that is open only for that sign-in. A client you added yourself returns to RunFex's own address on this computer. |
| Return address, server | The HTTPS address you set, followed by `/api/auth/google/callback`. |
| Browser | Your default browser, never a window inside RunFex. |
| Checks | The ID token's signature, issuer, audience, authorised party, expiry and nonce, by the `jose` library, and that the email is verified. |
| Matching | By issuer and Google's own account ID, never by email. |
| Making an account | Only on the first run, when RunFex has no account yet. Later, an unlinked Google account is refused. |
| Google's tokens | None are kept. RunFex can't act in your Google account. |
| What is kept | Your Google account's ID, email and picture address, and the picture if you choose to use it. Your own client's ID, and its secret encrypted, if you added one. |
| Unlinking | Needs your password. Clears all of the above except your own client. Google may still list the app at [myaccount.google.com/connections](https://myaccount.google.com/connections), where you can remove it. |
| Delete everything | Removes all of it from RunFex. |
| Data in the cloud | None. Signing in with Google doesn't copy your work anywhere, and signing in on a second computer starts an empty workspace there. |

## Against Google's rules

"Confirmed" means the rule was found on Google's page. "Recommended" is Google's advice or ours. "Unresolved" needs an answer from Google or a lawyer.

| Rule | | Status |
| --- | --- | --- |
| Always use PKCE | Confirmed | Supported |
| Desktop apps return to `127.0.0.1` or `[::1]`, on any port | Confirmed | Supported. A client you added yourself may also return to `localhost`, if that is how you opened RunFex |
| No sign-in inside an embedded window | Confirmed | Supported |
| Desktop apps can't keep a secret | Confirmed | Supported: the built-in client is treated as public, and nothing relies on its secret |
| Never commit client credentials to a public repository | Confirmed | Supported: added when a build is made, from a file or variable outside git |
| A separate client for each platform | Confirmed | Supported: Desktop for the app, Web application for a server |
| Separate projects for testing and production | Confirmed | Owner's step, in the setup guide |
| Ask for the least | Confirmed | Supported: the three basic scopes |
| Use `sub`, not email, as the key | Confirmed | Supported |
| Button wording and colours | Confirmed | Supported: "Continue with Google", Google's light and dark colours, the unchanged "G" |
| A public home page and privacy policy | Confirmed | Written, **not published**. Owner's step |
| A verified domain you own for those pages | Confirmed | **Not done.** Owner's step |
| Brand verification before Google shows the name and logo | Confirmed | **Not done.** Until then Google shows a domain instead |
| Privacy policy says how Google data is used | Confirmed | Supported in the [draft policy](../PRIVACY.md) |
| Basic scopes are exempt from the test-user list, the warning screen and the 7-day expiry | Confirmed | Applies, as RunFex asks for nothing else |
| Google's font on the button | Recommended | RunFex uses its own interface font and downloads none from Google |
| Whether a `github.io` address is accepted as an authorised domain | **Unresolved** | Google's page asks for a domain you own and can verify. One forum report says a `github.io` address was refused. A domain of your own is the sure way |

## Whose duties

| Case | Who | What applies |
| --- | --- | --- |
| The client in official builds | The project's owner | It signs in every user, so the owner keeps the home page, privacy policy, contacts and verification up to date |
| Your own client | You | You are the only user. RunFex asks for basic scopes only, so it appears to qualify for Google's exemptions |
| RunFex as a server with a public address | Whoever runs it | A Web application client with an HTTPS return address. If others sign in, it is an app for other people and more of Google's rules can apply |
| A fork | Whoever publishes it | Its own project, client, name and policy. Don't take the client out of an official build |
| The Cloud Runner's Google sign-in | The runner's owner | A separate sign-in on the runner's own page. RunFex gets a key from the runner, never a Google token |

If the shared client were ever turned off, local accounts, passwords and your own client would keep working.

## Open questions

See [legal-review-questions.md](legal-review-questions.md), which gathers them from every document.

## Sources

Reviewed on 26 and 27 December 2026, all through a summarising tool.

| Page | Date on the page |
| --- | --- |
| [OAuth 2.0 policies](https://developers.google.com/identity/protocols/oauth2/policies) | 5 August 2026 |
| [OAuth 2.0 for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app) | 10 December 2026 |
| [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) | Not shown |
| [Production readiness](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) | Not shown |
| [Branding guidelines](https://developers.google.com/identity/branding-guidelines) | 7 July 2026 |
| [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) | 15 February 2024 |
| Google Cloud help: [branding](https://support.google.com/cloud/answer/15549049), [audience](https://support.google.com/cloud/answer/15549945), [clients](https://support.google.com/cloud/answer/15549257), [home page](https://support.google.com/cloud/answer/13807376), [when verification isn't needed](https://support.google.com/cloud/answer/13464323), [verification requirements](https://support.google.com/cloud/answer/13464321) | Not shown |
