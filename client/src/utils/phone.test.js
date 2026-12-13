import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it('normalizes 03001234567 to +923001234567', () => {
    expect(normalizePhone('03001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
  });

  it('keeps +923001234567 as +923001234567', () => {
    expect(normalizePhone('+923001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
      error: null,
    });
  });

  it('normalizes 923001234567 to +923001234567', () => {
    expect(normalizePhone('923001234567')).toEqual({
      valid: true,
      normalized: '+923001234567',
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

  it('rejects garbage input with a friendly error message', () => {
    const result = normalizePhone('garbage');
    expect(result.valid).toBe(false);
    expect(result.normalized).toBeNull();
    expect(result.error).toBe(
      'Enter a valid phone number (e.g. 0300 1234567 or +923001234567).',
    );
  });

  it('rejects incomplete or invalid digit lengths', () => {
    expect(normalizePhone('0300123').valid).toBe(false);
    expect(normalizePhone('030012345678').valid).toBe(false);
    expect(normalizePhone('1234567890').valid).toBe(false);
  });
});
