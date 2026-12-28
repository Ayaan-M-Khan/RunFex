# Contributing

RunFex is open source under the [MIT License](LICENSE). Bug reports, fixes and
ideas are welcome. For anything large, open an
[issue](https://github.com/Ayaan-M-Khan/RunFex/issues) first. Issues are public,
so leave out keys, logs and private data. Report security problems as
[SECURITY.md](SECURITY.md) says.

## Run it

Use Node.js 24.15 or later in the 24.x line (or 22.22.2+ or 26+).

```bash
npm install
npm start      # the server, at http://127.0.0.1:4317
npm run app    # the desktop app
npm test       # the tests; provider APIs are mocked
```

Run `npm test` before you open a pull request, and add a test for a behaviour
you change. Follow the style of the code around it, and
[docs/design.md](docs/design.md) for the interface.

## License of contributions

What you contribute comes in under the same license the project goes out under:
MIT. You keep your copyright. There is no separate agreement to sign.

Contribute only what you have the right to. If your employer may own your work,
check with them first.

## Say where it came from

In the pull request, disclose:

- **copied or adapted material**: code, text, images, icons or fonts, with a
  link and its license. Keep the original copyright and license notices;
- **AI-generated material**: which tool you used and for what. You're
  responsible for reviewing it and for its rights and correctness.

## Dependencies

Each new or updated dependency gets a license review. Say why it's needed and
what its license is, then run:

```bash
npm run licenses:check
```

## Sharing your own build

Keep [LICENSE](LICENSE), `THIRD_PARTY_NOTICES.md` and the Electron and Chromium
notices with it; `npm run licenses:verify-package -- <unpacked app folder>` checks.
If you publish a fork, give it its own name, logo, app ID, data folder, update
address and Google client (if you want one) first, so it can't replace someone's RunFex or be replaced by it. See
[Windows compatibility](docs/runfex-compatibility.md).

## Accounts and Google sign-in

You don't need a Google client: a build from source has local accounts only, and
the tests use a stand-in for Google (`test/fixtures/fake-google.mjs`). To try the
real thing, make your own client with the
[setup guide](docs/google-oauth-setup.md). Read
[the rules that must hold](docs/authentication.md#rules-that-must-hold) before you
change sign-in, and test with accounts made for testing.

## Never commit

Keys, tokens, passwords, `.env` files, `server/google-client.json`, RunFex's `data` folder, backups or other
people's data. If a secret gets in, revoke it straight away: deleting it from
the latest commit doesn't remove it from the history.

## If you change what is stored or sent

Update [docs/data-flow.md](docs/data-flow.md), [PRIVACY.md](PRIVACY.md) and
`DATA_FLOWS` in `server/privacy.js` in the same pull request.
