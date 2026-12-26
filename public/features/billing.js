/**
 * How an AI app on this computer is signed in, in words, and whether its use comes out of a plan or is billed per use.
 * The methods are the ones the apps report themselves (statusCheck in server/adapters/local.js).
 */
const NAMES = {
  api_key: 'an API key', api_key_helper: 'an API key', 'API key': 'an API key', 'gemini-api-key': 'an API key',
  third_party: 'a cloud provider', 'Vertex AI': 'Vertex AI', 'vertex-ai': 'Vertex AI', oauth_token: 'a sign-in token',
};
const PER_USE = new Set(['api_key', 'api_key_helper', 'API key', 'gemini-api-key', 'third_party', 'Vertex AI', 'vertex-ai']);

export const methodName = (method) => (Object.hasOwn(NAMES, method ?? '') ? NAMES[method] : method);

/** 'plan', 'use' (billed to an API key or cloud account), or null when that isn't known: not signed in, a sign-in
 *  that could be either, or not an app on this computer. */
export function billing(tool) {
  if (tool?.kind !== 'local' || !tool.account) return null;
  const { method } = tool.account;
  if (PER_USE.has(method)) return 'use';
  return method === 'oauth_token' ? null : 'plan'; // Claude Code says this for a plan's token and for a gateway's
}
