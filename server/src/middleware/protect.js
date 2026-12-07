import mongoose from 'mongoose';
import { Business } from '../models/Business.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/jwt.js';

/**
 * Verifies HS256 Bearer JWT, loads User and Business, and enforces active status and tenant binding.
 */
export async function protect(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  let decoded;
  try {
    decoded = verifyAccessToken(token);
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired token');
  }

  if (
    !decoded?.sub ||
    !decoded?.businessId ||
    !mongoose.isValidObjectId(decoded.sub) ||
    !mongoose.isValidObjectId(decoded.businessId)
  ) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid token payload');
  }

  const [user, business] = await Promise.all([
    User.findById(decoded.sub),
    Business.findById(decoded.businessId)
  ]);

  if (!user || !business || !user.businessId.equals(business._id)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication session');
  }

  if (!user.isActive || !business.isActive) {
    throw new AppError(403, 'FORBIDDEN', 'Account or business is inactive');
  }

  req.user = {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    businessId: user.businessId
  };
  req.business = business;

  next();
}
