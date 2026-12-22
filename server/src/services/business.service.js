import { Business } from '../models/Business.js';
import { AppError } from '../utils/AppError.js';
import { generateJoinCode } from '../utils/joinCode.js';

/**
 * Rotates the business join code immediately.
 */
export async function rotateBusinessJoinCode({ businessId }) {
  const joinCode = generateJoinCode(6);
  const updated = await Business.findByIdAndUpdate(
    businessId,
    { $set: { joinCode } },
    { returnDocument: 'after' }
  ).select('+joinCode');

  if (!updated) {
    throw new AppError(404, 'NOT_FOUND', 'Business not found');
  }

  return { joinCode: updated.joinCode };
}

/**
 * Enables or disables public queue joins for the business.
 */
export async function setBusinessPublicJoin({ businessId, enabled }) {
  const updated = await Business.findByIdAndUpdate(
    businessId,
    { $set: { publicJoinEnabled: enabled } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new AppError(404, 'NOT_FOUND', 'Business not found');
  }

  return { publicJoinEnabled: updated.publicJoinEnabled };
}
