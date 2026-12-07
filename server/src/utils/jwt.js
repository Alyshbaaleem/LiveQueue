import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/**
 * Signs a staff/owner access token pinned to HS256.
 */
export function signAccessToken({ userId, businessId, role }) {
  return jwt.sign(
    {
      sub: String(userId),
      businessId: String(businessId),
      role
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: env.JWT_EXPIRES_IN
    }
  );
}

/**
 * Verifies an access token strictly allowing HS256.
 */
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256']
  });
}
