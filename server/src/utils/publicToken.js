import crypto from 'node:crypto';

/**
 * Generates an unguessable 32-byte base64url public ticket token.
 */
export function generatePublicToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Hashes a raw publicToken with SHA-256 for storage and lookup.
 */
export function hashPublicToken(publicToken) {
  return crypto.createHash('sha256').update(publicToken).digest('hex');
}
