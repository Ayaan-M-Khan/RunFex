/**
 * For the workflow's check of the published update only: GitHub counts requests without a sign-in per IP address, and
 * its shared runners often use that up. The app itself never sends a token, so this isn't part of it.
 */
const RELEASE = /^https:\/\/api\.github\.com\/repos\/[\w.-]+\/[\w.-]+\/releases\/latest$/;
const limited = (status) => status === 403 || status === 429;

/**
 * A fetch that asks as the app does, without a sign-in. Only when GitHub refuses the release lookup because of the
 * limit, that one request is made again with `token`. No other address ever gets it, and redirects aren't followed.
 */
export function releaseFetch({ token = null, fetchImpl = fetch } = {}) {
  return async (url, options = {}) => {
    const res = await fetchImpl(url, options);
    if (!token || !limited(res.status) || !RELEASE.test(String(url))) return res;
    await res.body?.cancel();
    return fetchImpl(url, { ...options, redirect: 'error', headers: { ...options.headers, authorization: `Bearer ${token}` } });
  };
}

/** Runs a check again while its answer says it may pass: { error } is null when it worked. Resolves the last answer. */
export async function patiently(check, { waits = [5, 15, 30, 60], sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)), log = console.log } = {}) {
  for (const wait of [...waits, null]) {
    const out = await check();
    if (!out.error || wait === null) return out;
    log(`${out.error} Trying again in ${wait} seconds.`);
    await sleep(wait);
  }
}
