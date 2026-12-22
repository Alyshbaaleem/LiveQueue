import bcrypt from 'bcryptjs';
import { Business } from '../models/Business.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { generateJoinCode } from '../utils/joinCode.js';
import { signAccessToken } from '../utils/jwt.js';
import { appendSlugSuffix, slugifyBusinessName } from '../utils/slug.js';

const BCRYPT_ROUNDS = 12;

export function formatUserDto(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    businessId: String(user.businessId)
  };
}

export function formatBusinessDto(business, role) {
  const dto = {
    id: String(business._id),
    name: business.name,
    slug: business.slug,
    type: business.type,
    timezone: business.timezone,
    avgServiceMinutes: business.avgServiceMinutes,
    publicJoinEnabled: business.publicJoinEnabled
  };

  if (role === 'owner' && business.joinCode) {
    dto.joinCode = business.joinCode;
  }

  return dto;
}

async function createBusinessWithUniqueSlug({ businessName, businessType, timezone, avgServiceMinutes, joinCode }, BusinessModel) {
  const baseSlug = slugifyBusinessName(businessName);
  let candidateSlug = baseSlug;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await BusinessModel.create({
        name: businessName,
        slug: candidateSlug,
        type: businessType,
        timezone,
        avgServiceMinutes,
        joinCode
      });
    } catch (err) {
      if (err?.code === 11000 && err?.keyPattern?.slug) {
        candidateSlug = appendSlugSuffix(baseSlug);
        continue;
      }
      throw err;
    }
  }

  throw new AppError(409, 'CONFLICT', 'Could not allocate unique business slug');
}

/**
 * Registers a business and initial owner user using compensating delete instead of transactions.
 */
export async function registerBusinessAndOwner(
  { businessName, businessType, timezone, avgServiceMinutes, ownerName, email, password },
  deps = {}
) {
  const BusinessModel = deps.BusinessModel || Business;
  const UserModel = deps.UserModel || User;
  const hashPassword = deps.hashPassword || bcrypt.hash;

  const normalizedEmail = email.trim().toLowerCase();
  const existingUser = await UserModel.findOne({ email: normalizedEmail }).lean();
  if (existingUser) {
    throw new AppError(409, 'CONFLICT', 'Email is already registered');
  }

  const passwordHash = await hashPassword(password, BCRYPT_ROUNDS);

  const joinCode = generateJoinCode(6);
  const business = await createBusinessWithUniqueSlug(
    {
      businessName,
      businessType,
      timezone,
      avgServiceMinutes,
      joinCode
    },
    BusinessModel
  );

  let user;
  try {
    user = await UserModel.create({
      businessId: business._id,
      name: ownerName,
      email: normalizedEmail,
      passwordHash,
      role: 'owner'
    });
  } catch (err) {
    await BusinessModel.deleteOne({ _id: business._id }).catch(() => {});
    if (err?.code === 11000 && err?.keyPattern?.email) {
      throw new AppError(409, 'CONFLICT', 'Email is already registered');
    }
    throw err;
  }

  const token = signAccessToken({
    userId: user._id,
    businessId: business._id,
    role: user.role
  });

  return {
    token,
    user: formatUserDto(user),
    business: formatBusinessDto(business, user.role)
  };
}

/**
 * Authenticates user by email/password with a generic 401 on any auth or active-state failure.
 */
export async function loginUser({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
  }

  const matches = await bcrypt.compare(password, user.passwordHash);
  if (!matches) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
  }

  const businessQuery = Business.findById(user.businessId);
  if (user.role === 'owner') {
    businessQuery.select('+joinCode');
  }
  const business = await businessQuery;

  if (!business || !user.isActive || !business.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
  }

  const token = signAccessToken({
    userId: user._id,
    businessId: business._id,
    role: user.role
  });

  return {
    token,
    user: formatUserDto(user),
    business: formatBusinessDto(business, user.role)
  };
}

/**
 * Returns authenticated user and business summary (including joinCode for owners only).
 */
export async function getCurrentSession({ user, business }) {
  let hydratedBusiness = business;
  if (user.role === 'owner') {
    hydratedBusiness = await Business.findById(business._id).select('+joinCode');
  }

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      businessId: String(user.businessId)
    },
    business: formatBusinessDto(hydratedBusiness, user.role)
  };
}
