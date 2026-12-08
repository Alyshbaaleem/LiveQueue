import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { formatUserDto } from './auth.service.js';

const BCRYPT_ROUNDS = 12;

/**
 * Lists all users belonging to the authenticated owner's business.
 */
export async function listBusinessStaff({ businessId }) {
  const users = await User.find({ businessId }).sort({ createdAt: 1 }).lean();
  return users.map((u) => ({
    id: String(u._id),
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    businessId: String(u.businessId),
    createdAt: u.createdAt
  }));
}

/**
 * Creates a staff member inside the authenticated owner's business.
 */
export async function createStaffMember({ businessId, name, email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  try {
    const user = await User.create({
      businessId,
      name,
      email: normalizedEmail,
      passwordHash,
      role: 'staff'
    });
    return formatUserDto(user);
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.email) {
      throw new AppError(409, 'CONFLICT', 'Email is already registered');
    }
    throw err;
  }
}

/**
 * Toggles isActive for a staff account strictly scoped by businessId.
 */
export async function setStaffActiveStatus({
  businessId,
  actorUserId,
  targetUserId,
  isActive,
  onDeactivate
}) {
  if (!mongoose.isValidObjectId(targetUserId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid staff id');
  }

  if (String(actorUserId) === String(targetUserId) && !isActive) {
    throw new AppError(409, 'CONFLICT', 'Cannot deactivate your own account');
  }

  const target = await User.findOne({ _id: targetUserId, businessId });
  if (!target) {
    throw new AppError(404, 'NOT_FOUND', 'Staff member not found');
  }

  if (target.role === 'owner' && !isActive) {
    throw new AppError(409, 'CONFLICT', 'Cannot deactivate business owner');
  }

  const updated = await User.findOneAndUpdate(
    { _id: targetUserId, businessId },
    { $set: { isActive } },
    { returnDocument: 'after' }
  );

  if (!isActive && typeof onDeactivate === 'function') {
    await onDeactivate(String(updated._id));
  }

  return formatUserDto(updated);
}
