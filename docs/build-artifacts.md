# Installers made by the checks

Every pull request and every push to `main` builds a Windows installer to test it. This is about who can get those files. It isn't legal advice.

## The rule

**An installer reaches people only as a published release.** Test builds stay on GitHub's runners.

Until 28 December 2026 each run uploaded its installer as an artifact named `RunFex-Windows-x64-check`, kept for 90 days. In a public repository anyone signed in to GitHub can [download an artifact](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts), so those were a second way of handing out RunFex, without release notes, source packages or, for older ones, notices.

| What | Where it goes | How long |
| --- | --- | --- |
| Test installer | A cache only later jobs of the workflow read | Until a week after its last use |
| Older versions for the upgrade checks | The same | The same |
| `build-report`: commit, file names, sizes, SHA-256, and the result of the installer check | Artifact | 90 days |
| `license-report`, `package-report` | Artifact | 90 days |
| Files for a release | A draft release, made by hand | Until published or deleted |

A cache isn't a hidden place: [GitHub says](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching) that someone who opens a pull request can write a workflow that reads the caches of the branch it targets. It has no download link, though, and goes by itself. Don't put a secret or anything unpublishable in one. New builds hold no WinShell and do hold their notices.

`test/older-version.test.js` fails if a workflow uploads an installer again.

## Getting the checked files for a release

1. Merge the release's pull request into `main`.
2. On GitHub: **Actions → Windows verification → Run workflow**, on `main`, with **Put the checked files in a draft release** ticked.
3. When every check has passed, the last job makes a draft release with the installer, its blockmap and `latest.yml`. Only people with write access see a draft, and the updater doesn't. The job stops if the version already has a release or a draft.
4. Attach the source package and notices ([installer sources](installer-sources.md)), write the notes, and publish by hand.

Without the box ticked, the run only repeats the checks.
