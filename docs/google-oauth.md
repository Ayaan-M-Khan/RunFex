# Sign in with Google

**Last reviewed: 26 December 2026**, against RunFex 1.34.0 and the corrections below. This is an engineering review, not legal advice. Google's pages were read through a tool that fetches and summarises them, some from stored copies, so check the live wording before relying on it.

**Status: Supported with conditions.** The status words are explained in [provider-compliance.md](provider-compliance.md).

RunFex ships **no** Google client. To use Sign in with Google you register your own in Google Cloud, so the duties Google puts on the owner of an app fall on you, for a client only you use.

## What RunFex does

| Item | How it works |
| --- | --- |
| Client | You paste a client ID and secret. The secret is encrypted on your computer. |
| What it asks for | `openid email` only. |
| Flow | Authorization code with PKCE (S256) and one-time state and nonce values. |
| Return address | This computer's own address, or the HTTPS address you set for a server. |
| Browser | Your normal browser, never a window inside RunFex. |
| Checks | The ID token's signature, issuer, audience, expiry and nonce, and that the email is verified. |
| Matching | By Google's own account ID, not the email. It never creates an account. |
| Google's tokens | None are kept. |
| What is kept | The client ID, the encrypted secret, and your Google account's ID and email. |
| Unlinking | Needs your password. Clears the account's ID and email. Google may still list the app in your Google Account, where you can remove it. |
| Delete everything | Removes all of it from RunFex. The client in your Google Cloud project stays until you delete it there. |

## Against Google's rules

| Rule | Status |
| --- | --- |
| Always use PKCE | Supported |
| Return to a loopback address for desktop apps | Supported with conditions: `localhost` is accepted too, and Google's page names only the two IP forms |
| No sign-in inside an embedded window | Supported |
| Desktop apps can't keep a secret | Supported: it is your own, encrypted, and not shipped |
| Don't publish client credentials | Supported: none found in the files reviewed |
| Ask for the least | Supported |
| Button wording: "Sign in with Google", "Sign up with Google" or "Continue with Google" | Supported, after the corrections below |
| Don't use the "G" without the button and its text | Supported, after the corrections below |

## Whose duties

| Case | Who | What applies |
| --- | --- | --- |
| Your own client | You | Google exempts apps that ask only for name, email and profile from the test user list, the warning and the seven-day expiry. RunFex asks for less, so it appears to qualify. |
| RunFex as a server with a public address | Whoever runs it | A client of type Web application, with an HTTPS return address. If others sign in, it is an app for other people and more of Google's rules can apply. |
| One shared client for every RunFex user | Its owner | Not the case today. It would need a home page and privacy policy on a verified domain, brand verification, and separate projects for testing. |
| The Cloud Runner's Google sign-in | The runner's owner | A separate sign-in on the runner's own page. RunFex gets a key from the runner, never a Google token. |

Keeping the client yours avoids the third row, and nobody's sign-in depends on one person's Google project.

## Corrected in this review

- The button that goes to Google says "Continue with Google".
- **Link a Google account** opens a password form, not Google, so it is an ordinary button.
- The Cloud Runner's button opens your runner, not Google, so it says "Sign in to your runner" and has no Google logo.
- Google's "G" is no longer used as a decoration on a card.

## Open questions

- Google's API Services User Data Policy applies whether or not an app is verified. How it works for an app with one user needs clarification.
- Does Google mind many private clients sharing the name of a public product?
- Google offers a "Personal" audience for apps only their owner uses. Whether a new project with a desktop client can choose it was not checked.
- Google's advice on unlinking and revoking was not read.

## Sources

All reviewed on 26 December 2026, all through a summarising tool.

| Page | Date on the page |
| --- | --- |
| [OAuth 2.0 policies](https://developers.google.com/identity/protocols/oauth2/policies) | 5 August 2026 |
| [OAuth 2.0 for desktop apps](https://developers.google.com/accounts/docs/OAuth2InstalledApp) | 10 December 2026 |
| [Branding guidelines](https://developers.google.com/identity/branding-guidelines) | 7 July 2026 |
| [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) | 15 February 2024 |
| Google Cloud help: [audience](https://support.google.com/cloud/answer/15549945), [when verification isn't needed](https://support.google.com/cloud/answer/13464323), [verification requirements](https://support.google.com/cloud/answer/13464321), [publishing status](https://support.google.com/cloud/answer/10311615) | Not shown |
