/**
 * Writes server/google-client.json: the Google client that a build of RunFex carries, so "Continue with Google" works
 * for whoever installs it. The file is ignored by git and is made just before packaging (`npm run dist`).
 *
 * Values come from RUNFEX_GOOGLE_CLIENT_ID and, if Google asks for it, RUNFEX_GOOGLE_CLIENT_SECRET, from the environment
 * or from a file git ignores: .env for `npm run google:client` (running from source), .env.release for `npm run dist`, so
 * a development client never ends up in an installer. Without them the file is removed and the build has local accounts only, which is right for a fork.
 * RUNFEX_REQUIRE_GOOGLE_CLIENT=1 makes a missing client an error, for official releases.
 *
 * Use a client of type "Desktop app". Google treats those as public: anyone can read these values out of an installed
 * app, so they protect nothing, but Google's rules still say not to publish them in a repository.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CLIENT_FILE = fileURLToPath(new URL('../server/google-client.json', import.meta.url));

/** What to write for these variables: the client, or null for a build without one. Throws when a value looks wrong. */
export function clientFrom(env) {
  const id = (env.RUNFEX_GOOGLE_CLIENT_ID ?? '').trim();
  const secret = (env.RUNFEX_GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!id) {
    if (secret) throw new Error('RUNFEX_GOOGLE_CLIENT_SECRET is set without RUNFEX_GOOGLE_CLIENT_ID.');
    if (env.RUNFEX_REQUIRE_GOOGLE_CLIENT === '1') throw new Error('This build must carry a Google client, but RUNFEX_GOOGLE_CLIENT_ID isn’t set. See docs/google-oauth-setup.md.');
    return null;
  }
  if (!/^[\w-]{6,120}\.apps\.googleusercontent\.com$/.test(id)) throw new Error('RUNFEX_GOOGLE_CLIENT_ID should end with .apps.googleusercontent.com.');
  if (secret && !/^[\w-]{10,120}$/.test(secret)) throw new Error('RUNFEX_GOOGLE_CLIENT_SECRET doesn’t look like a Google client secret.');
  return { client_id: id, ...(secret ? { client_secret: secret } : {}) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  try {
    const client = clientFrom(process.env);
    if (client) {
      fs.writeFileSync(CLIENT_FILE, `${JSON.stringify(client)}\n`, { mode: 0o600 });
      console.log('Google sign-in: this build carries a Google client.'); // never the values: build logs are public
    } else {
      fs.rmSync(CLIENT_FILE, { force: true });
      console.log('Google sign-in: no client set, so this build has local accounts only.');
    }
  } catch (err) {
    console.error(`Google sign-in: ${err.message}`);
    process.exitCode = 1;
  }
}
