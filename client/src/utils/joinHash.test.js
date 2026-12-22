import { describe, expect, it } from 'vitest';
import { parseJoinCodeFromHash } from './joinHash';

describe('parseJoinCodeFromHash', () => {
  it('extracts code from #c=CODE', () => {
    expect(parseJoinCodeFromHash('#c=ABC123')).toBe('ABC123');
  });

  it('extracts code when multiple fragment params are present', () => {
    expect(parseJoinCodeFromHash('#foo=1&c=XYZ789&bar=2')).toBe('XYZ789');
  });

  it('handles URL-encoded characters and whitespace', () => {
    expect(parseJoinCodeFromHash('#c=%20Q1W2E3%20')).toBe('Q1W2E3');
  });

  it('returns null when hash or code is missing or blank', () => {
    expect(parseJoinCodeFromHash('')).toBeNull();
    expect(parseJoinCodeFromHash('#')).toBeNull();
    expect(parseJoinCodeFromHash('#c=')).toBeNull();
    expect(parseJoinCodeFromHash('#other=123')).toBeNull();
    expect(parseJoinCodeFromHash(null)).toBeNull();
  });
});
