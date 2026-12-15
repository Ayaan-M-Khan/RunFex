# Build-only compatibility patch for temp 0.9.4

This is the MIT-licensed `temp` 0.9.4 source by Bruce Williams, retained for
electron-winstaller's callback-based `track()` / `mkdir()` API. The original
license is included unchanged. This package is private and is not published.

Upstream temp 0.9.4 still requires rimraf 2, which pulls an affected glob 7.
Forcing rimraf 6 underneath temp would break the callable callback and `.sync`
contracts. This derivative removes both rimraf and mkdirp dependencies:

- Cleanup uses Node's `fs.rm` / `fs.rmSync` with literal paths, recursive and
  forced removal, six retries, and a 100 ms retry delay.
- Creation uses Node's recursive `fs.mkdir` / `fs.mkdirSync` with mode 0700.
- Upstream temp's callback, Promise, tracking and synchronous exit-cleanup
  behavior is otherwise preserved.

The build requires modern Node, already required by the patched archive tools.
`test/temp-compat.test.js` exercises the real consumer's resolved package,
callback/Promise and synchronous cleanup, literal bracket/brace names, symlink
containment, creation failures and exit cleanup. No advisory is suppressed and
the vulnerable glob dependency is absent rather than renamed or hidden.

This remains a maintenance obligation until the upstream Squirrel toolchain
replaces its legacy temp dependency. RunFex's configured Windows target stays
NSIS; this patch is not packaged in the production app.
