import crypto from 'node:crypto';

const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'business',
  'businesses',
  'health',
  'help',
  'join',
  'login',
  'logout',
  'me',
  'public',
  'queue',
  'register',
  'root',
  'socket',
  'sockets',
  'staff',
  'support',
  'system',
  'ticket',
  'tickets',
  'www'
]);

function randomAlphaNum(length = 4) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHANUMERIC[crypto.randomInt(0, ALPHANUMERIC.length)];
  }
  return out;
}

/**
 * Converts a business name into a URL-safe slug with reserved/empty fallback.
 */
export function slugifyBusinessName(name) {
  const cleaned = String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

  if (!cleaned || RESERVED_SLUGS.has(cleaned)) {
    return `biz-${randomAlphaNum(4)}`;
  }
  return cleaned;
}

/**
 * Appends a short cryptographic random suffix on slug collision (11000).
 */
export function appendSlugSuffix(baseSlug) {
  const trimmed = baseSlug.slice(0, 55).replace(/-+$/g, '') || 'biz';
  return `${trimmed}-${randomAlphaNum(4)}`;
}
