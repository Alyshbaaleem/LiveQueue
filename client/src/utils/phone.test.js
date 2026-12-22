import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it('normalizes 03001234567, 03215678960, and 03451234567 to +92...', () => {
    expect(normalizePhone('03001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
    expect(normalizePhone('03215678960')).toEqual({
      valid: true,
      normalized: '+923215678960',
      error: null,
    });
    expect(normalizePhone('03451234567')).toEqual({
      valid: true,
      normalized: '+923451234567',
      error: null,
    });
  });

  it('keeps +923001234567 and +923215678960 as +92...', () => {
    expect(normalizePhone('+923001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
    expect(normalizePhone('+923215678960')).toEqual({
      valid: true,
      normalized: '+923215678960',
      error: null,
    });
  });

  it('normalizes 923001234567 and 923215678960 to +92...', () => {
    expect(normalizePhone('923001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
    expect(normalizePhone('923215678960')).toEqual({
      valid: true,
      normalized: '+923215678960',
      error: null,
    });
  });

  it('strips spaces and dashes from 0300-123 4567', () => {
    expect(normalizePhone('0300-123 4567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
  });

  it('treats empty or whitespace-only input as optional null', () => {
    expect(normalizePhone('')).toEqual({
      valid: true,
      normalized: null,
      error: null,
    });
    expect(normalizePhone('   ')).toEqual({
      valid: true,
      normalized: null,
      error: null,
    });
  });

  it('counts digits for 0-prefixed numbers with wrong digit count (e.g. 0321567896)', () => {
    const res10 = normalizePhone('0321567896');
    expect(res10).toEqual({
      valid: false,
      normalized: null,
      error:
        'Pakistani mobile numbers have 11 digits (03XX XXXXXXX). You entered 10.',
    });

    const res12 = normalizePhone('032156789601');
    expect(res12).toEqual({
      valid: false,
      normalized: null,
      error:
        'Pakistani mobile numbers have 11 digits (03XX XXXXXXX). You entered 12.',
    });
  });

  it('rejects garbage input with a friendly error message', () => {
    const result = normalizePhone('garbage');
    expect(result.valid).toBe(false);
    expect(result.normalized).toBeNull();
    expect(result.error).toBe(
      'Enter a valid phone number (e.g. 0300 1234567 or +923001234567).',
    );
  });

  it('rejects non-0/non-92 digit strings', () => {
    expect(normalizePhone('1234567890').valid).toBe(false);
  });
});
