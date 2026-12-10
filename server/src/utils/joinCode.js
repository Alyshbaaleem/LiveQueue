import crypto from 'node:crypto';

const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates an unambiguous uppercase join code using crypto.randomInt.
 */
export function generateJoinCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += JOIN_CODE_ALPHABET[crypto.randomInt(0, JOIN_CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Compares two join codes in constant time via SHA-256 digests so lengths are fixed.
 */
export function compareJoinCode(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = crypto.createHash('sha256').update(provided.trim().toUpperCase()).digest();
  const b = crypto.createHash('sha256').update(expected.trim().toUpperCase()).digest();
  return crypto.timingSafeEqual(a, b);
}
