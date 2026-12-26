# Contributing to RunFex

Start with the [source build](README.md#build-from-source). Use a separate test profile or disposable Windows VM for installer changes. Running the desktop app can use an existing profile. For server work, point `ACC_DATA_DIR` at an empty test directory before starting the server.

1. Create a branch from current main. Keep changes focused and include a regression test for bug fixes.
2. Use sample data or mocks. Never include API keys, setup codes, account details, private prompts, local databases or screenshots of real tasks in a report.
3. Run `npm ci` and `npm test`. Describe the operating system, Node version, expected result, observed result and checks you ran in the pull request. Mention any checks you could not run.
4. For a suspected security issue, use GitHub’s private vulnerability reporting option if available or contact the maintainer privately. Keep sensitive details out of public issues.

## Copyright and dependencies

Submit only material you can contribute under the [project license](LICENSE). Identify outside code, fonts, icons and images in your PR and give the source, version, license and required attribution. Retain third-party notices. Provider names identify integrations and do not imply endorsement.

## Building a distribution

Run `npm run dist -- --publish never` on Windows. The build collects original license and notice files from installed runtime npm packages and Electron using the lockfile. If an upstream package omits its license file, verify that exact version’s terms and include its original notices before shipping. Review embedded assets and any additional attribution separately. Automated checks cannot determine ownership.

The npm package for [standardwebhooks 1.3.0](https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/javascript/package.json) omits its license text. The version-specific copy in `vendor/notices` comes from the [shared license for libraries](https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/LICENSE) at that same revision. Recheck it when updating the dependency.

Check the installed resources folder for the RunFex license and third-party notices. Preserve the Electron and Chromium notices. If you distribute a fork, review the installer identity, profile paths, shortcuts, update source and verification rules so it cannot overwrite an official install or replace itself with an upstream release. See [Windows compatibility](docs/runfex-compatibility.md).
