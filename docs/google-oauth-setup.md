# Setting up Google sign-in

For the owner of a RunFex build. It takes about 30 minutes for the development part. Google's pages change, so a button may have moved.

People who install RunFex need none of this. If you only want your own copy to use a Google client you control, do parts 1 to 3 and paste the client into **Sign-in & security** instead of a file.

**Never paste a client secret into a chat, an issue, a pull request or a screenshot.** Type it into the file on your computer or into GitHub's settings page yourself.

## What is done and what is yours

| Done in the code | Only you can do |
| --- | --- |
| The whole sign-in flow and its tests, with a stand-in for Google | Create the Google Cloud projects and clients (parts 1 to 3 and 5) |
| Build scripts, ignore rules, example settings | Put the values in `.env`, `.env.release` or GitHub (parts 3 and 6) |
| The website, privacy policy and terms, as drafts | Approve them, choose a domain and publish (part 4) |
| The logo file to upload | Ask Google to verify the branding (part 7) |
| | Try it with a real Google account (part 3) |

## Before you start

- A Google account to own the projects. Use one you'll keep: losing it means losing control of sign-in. Turn on two-step verification for it, and add a second owner you trust if you can.
- A support address **everyone** may see: Google shows it on the sign-in page. It has to be your own Google address or a Google Group you manage. A [Google Group](https://groups.google.com/) made for RunFex is free and keeps your own address off that page. Let people outside the group write to it, and nobody but you read it.
- No payment is needed. If Google offers a trial or asks for billing, skip it: these pages work without.

## Part 1. The development project

Any project you already have can be the development one if it's a normal project, has no billing you'd mind and isn't used for production. Pick it, look at the pages in part 2 and go on with part 3. The project Google AI Studio makes for an app doesn't work: those **Starter Tier** projects don't let you add a client.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and sign in.
2. [Create a project](https://console.cloud.google.com/projectcreate). Name it `RunFex Dev`. Leave the organisation as it is and press **Create**.
3. Pick `RunFex Dev` in the project list at the top. Check that name before each step below.

## Part 2. Google Auth Platform

4. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and press **Get started**.
5. **App name:** `RunFex Dev`. The production project gets plain `RunFex`, so you can tell them apart. Don't use "Google" in the name.
6. **User support email:** the public one you chose.
7. **Audience: External.** Internal is only for people in one Google Workspace organisation; with it, nobody else could sign in.
8. **Contact information:** an address you read. Google writes there about problems, and about deleting clients nobody has used for six months.
9. Read and agree to Google's user data policy if you're happy with it, then **Create**.
10. **Logo:** on the [Branding page](https://console.cloud.google.com/auth/branding). Leave it empty for development. For production use `site/logo-120.png` from this repository (a 120 × 120 PNG). Adding a logo means the brand has to be verified.
11. **Home page, privacy policy, terms and authorised domains** are on that page too. Leave them empty for development. Part 4 is about them.
12. **Scopes:** open [Data access](https://console.cloud.google.com/auth/scopes), press **Add or remove scopes**, and tick only `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. Save. Add nothing else: anything more can bring a security review.
13. **Test users:** on the [Audience page](https://console.cloud.google.com/auth/audience). Keep the publishing status **Testing** for this project. Google says apps that ask only for these three scopes don't need the list, but adding the account you'll test with does no harm.

## Part 3. The desktop client, and trying it

14. Open [Clients](https://console.cloud.google.com/auth/clients) and press **Create client**.
15. **Application type: Desktop app.** Name it `RunFex Dev desktop`. Press **Create**. There is no redirect address to fill in.
16. Copy the **client ID** (it ends with `.apps.googleusercontent.com`) and the **client secret**. Google shows the whole secret only now.
17. In the RunFex folder, copy `.env.example` to `.env` and fill in:

    ```
    RUNFEX_GOOGLE_CLIENT_ID=the client ID
    RUNFEX_GOOGLE_CLIENT_SECRET=the client secret
    ```

    Git ignores `.env`. Google's pages call the secret optional for desktop apps, but its server refused a sign-in without one on 28 December 2026 (`client_secret is missing`), so fill in both. It still isn't confidential in a desktop app.
18. Run it with a separate data folder, so your real RunFex isn't touched. In PowerShell:

    ```powershell
    npm ci
    npm run google:client
    $env:ACC_DATA_DIR = "$env:TEMP\runfex-google-test"
    npm run app
    ```

19. Go through this list. Use a Google account made for testing if you can.

    - [ ] The welcome screen offers **Continue with Google**, and your browser opens Google's page.
    - [ ] Google's page names your app or a domain, and asks only for name, email and picture.
    - [ ] After you agree, RunFex comes to the front with your name filled in. Finish without a password.
    - [ ] Close RunFex and open it again. Sign out, then sign in with Google.
    - [ ] Start again and press **Cancel** in RunFex; then once more and press cancel on Google's page. RunFex says so and lets you retry.
    - [ ] **Sign-in & security** shows the account. Set a password, unlink Google, link it again.
    - [ ] Turn on two-step verification. Signing in with Google now asks for the code.
    - [ ] A different Google account is refused.

    Then close RunFex and delete that test folder.

**A server at an HTTPS address** needs another client, because a desktop client can't return to a public address. **Create client → Web application**, and under **Authorised redirect URIs** add your address followed by `/api/auth/google/callback`, such as `https://runfex.example.com/api/auth/google/callback`. Set `ACC_PUBLIC_URL`, `ACC_GOOGLE_CLIENT_ID` and `ACC_GOOGLE_CLIENT_SECRET` on the server. This secret is confidential. Most people don't need this.

## Part 4. The public pages

Google wants a home page and a privacy policy on a domain you own and have verified, on the same domain.

| Choice | Cost | Notes |
| --- | --- | --- |
| **A domain of your own (recommended)** | About $10 to $15 a year | Meets Google's rule as written. GitHub Pages can serve it for free |
| `ayaan-m-khan.github.io` | Free | **May be refused.** Google asks for a domain you own, and one forum report says a github.io address wasn't accepted. It needs a repository named `Ayaan-M-Khan.github.io` to verify the root address |
| No public pages yet | Free | Sign-in with these scopes should work, but Google shows a domain or a plain notice instead of RunFex's name, and the app doesn't meet Google's rules for a public app |

20. Read the drafts: [PRIVACY.md](../PRIVACY.md), [TERMS.md](../TERMS.md) and the site in `site/`. Have a lawyer look at the first two if you can.
21. In GitHub: **Settings → Pages → Source: GitHub Actions**, and your domain under **Custom domain** if you have one, with **Enforce HTTPS** on. Then **Actions → Website → Run workflow**. Nothing is published until you press that.
22. Add the domain in [Search Console](https://search.google.com/search-console) and verify it, signed in with the Google account that owns the production project. For your own domain that means adding a DNS record where you bought it.

## Part 5. The production project

23. Do parts 1 and 2 again with a new project named `RunFex`, app name `RunFex`, audience **External**, and:
    - the logo, the home page address, the privacy policy address (`…/privacy.html`) and the terms address (`…/terms.html`);
    - your domain under **Authorised domains** (only `example.com`, no `https://`).

    Then create a client: **Desktop app**, named `RunFex desktop`. On the [Audience page](https://console.cloud.google.com/auth/audience) press **Publish app**, so its status is **In production**.

## Part 6. The values for builds

24. **Releases built on your PC:** make a file named `.env.release` in the RunFex folder. Git ignores it.

    ```
    RUNFEX_GOOGLE_CLIENT_ID=the production client ID
    RUNFEX_GOOGLE_CLIENT_SECRET=the production client secret
    RUNFEX_REQUIRE_GOOGLE_CLIENT=1
    ```

    `npm run dist` reads it. The last line stops a release that would go out without Google sign-in.

    **Builds on GitHub** (optional, only for test installers made from `main`): in the repository, **Settings → Secrets and variables → Actions**. Under **Variables** add `RUNFEX_GOOGLE_CLIENT_ID`. Under **Secrets** add `RUNFEX_GOOGLE_CLIENT_SECRET`. Pull requests never get them. The installers from `main` can be downloaded by anyone signed in to GitHub, which is fine for a desktop client and for nothing else: **never put a Web application secret there.**

## Part 7. Verification, release and rotation

25. On the production project's [Branding page](https://console.cloud.google.com/auth/branding) press **Verify branding**. Google's help says it can take a few minutes, or two to three business days when a person looks. When it passes, press **Publish branding** within seven days. Until then Google doesn't show RunFex's name and logo. RunFex must not say Google verified it before that, and never that Google endorses it.

[Going to production](google-oauth-production.md) has the release checklist, how to change a client later, and what to do if something goes wrong.

## If something doesn't work

| What you see | What to do |
| --- | --- |
| No **Continue with Google** on the welcome screen | The build has no client. Run `npm run google:client` and start again |
| Google's page shows another name | It's the **App name** on the [Branding page](https://console.cloud.google.com/auth/branding), for the whole project. A change can take from minutes to a few hours |
| Google: `redirect_uri_mismatch` | The client's type isn't **Desktop app**, or a server's address differs from the one in the client |
| Google: `invalid_client`, or RunFex says Google didn't accept this copy | The ID is mistyped, the secret is missing or was disabled, or the client was deleted (it can be restored for 30 days) |
| Google: access blocked, `org_internal` | The audience is **Internal**. Change it to **External** |
| Google: `access_denied` with a note about testers | Add the account under test users, or publish the app |
| The browser says it can't reach 127.0.0.1 | The sign-in ended or timed out. Start again from RunFex. Some security programs block it |
