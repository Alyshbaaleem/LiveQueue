import { z } from 'zod';

const PHONE_DIGITS_REGEX = /^[1-9]\d{6,14}$/;

/**
 * Normalizes a phone string to canonical '+<digits>' E.164-like form, or returns null if invalid.
 * Rejects local numbers starting with '0' (e.g. '03xx').
 */
export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const digits = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
  if (!PHONE_DIGITS_REGEX.test(digits)) {
    return null;
  }
  return `+${digits}`;
}

export const requiredPhoneSchema = z
  .string({ error: 'Phone number is required' })
  .refine((val) => normalizePhone(val) !== null, { error: 'Invalid phone number' })
  .transform((val) => normalizePhone(val));

export const optionalPhoneSchema = requiredPhoneSchema.optional();
