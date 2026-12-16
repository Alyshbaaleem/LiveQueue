const FRIENDLY_PHONE_ERROR =
  'Enter a valid phone number (e.g. 0300 1234567 or +923001234567).';

/**
 * Normalizes optional customer phone input to international +<digits> format.
 * - Strips spaces and dashes
 * - Leading 0 followed by 10 digits -> +92 + those 10 digits
 * - Leading +92 or 92 followed by 10 digits -> +92 + those 10 digits
 * - Blank input -> { valid: true, normalized: null, error: null }
 * - Anything else -> { valid: false, normalized: null, error }
 */
export function normalizePhone(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return { valid: true, normalized: null, error: null };
  }

  const cleaned = String(rawValue).trim().replace(/[\s-]+/g, '');
  if (!cleaned) {
    return { valid: true, normalized: null, error: null };
  }

  if (/^0\d{10}$/.test(cleaned)) {
    return {
      valid: true,
      normalized: `+92${cleaned.slice(1)}`,
      error: null,
    };
  }

  if (/^0\d+$/.test(cleaned)) {
    return {
      valid: false,
      normalized: null,
      error: `Pakistani mobile numbers have 11 digits (03XX XXXXXXX). You entered ${cleaned.length}.`,
    };
  }

  if (/^\+?92\d{10}$/.test(cleaned)) {
    const digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
    return {
      valid: true,
      normalized: `+${digits}`,
      error: null,
    };
  }

  return {
    valid: false,
    normalized: null,
    error: FRIENDLY_PHONE_ERROR,
  };
}
