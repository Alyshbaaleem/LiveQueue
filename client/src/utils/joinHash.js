/**
 * Extracts the join code from a URL hash fragment (e.g. "#c=ABC123").
 * Never reads from query string or path so the code stays out of server logs/Referer.
 */
export function parseJoinCodeFromHash(hash) {
  if (typeof hash !== 'string' || !hash) {
    return null;
  }

  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) {
    return null;
  }

  const params = new URLSearchParams(raw);
  const code = params.get('c')?.trim();
  return code || null;
}
