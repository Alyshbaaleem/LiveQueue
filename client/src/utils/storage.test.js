import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearStoredPublicTicket,
  clearStoredToken,
  getStoredPublicTicket,
  getStoredToken,
  savePublicTicket,
  setStoredToken,
} from './storage';

describe('storage with in-memory fallback', () => {
  afterEach(() => {
    clearStoredToken();
    clearStoredPublicTicket('demo-clinic');
    vi.unstubAllGlobals();
  });

  it('falls back to in-memory storage when localStorage throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });

    setStoredToken('staff-jwt-123');
    expect(getStoredToken()).toBe('staff-jwt-123');

    savePublicTicket({ slug: 'demo-clinic', publicToken: 'pub-tok-1' });
    expect(getStoredPublicTicket('demo-clinic')).toEqual({
      slug: 'demo-clinic',
      publicToken: 'pub-tok-1',
    });

    // Different slug returns null
    expect(getStoredPublicTicket('other-clinic')).toBeNull();

    clearStoredPublicTicket('demo-clinic');
    expect(getStoredPublicTicket('demo-clinic')).toBeNull();
  });

  it('returns null when stored public ticket JSON is malformed or slug mismatches', () => {
    const store = new Map([
      ['queueflow_public_ticket:demo-clinic', '{bad-json'],
      [
        'queueflow_public_ticket:wrong-slug',
        JSON.stringify({ slug: 'other', publicToken: 'tok' }),
      ],
    ]);

    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, v),
        removeItem: (k) => store.delete(k),
      },
    });

    expect(getStoredPublicTicket('demo-clinic')).toBeNull();
    expect(getStoredPublicTicket('wrong-slug')).toBeNull();
  });
});
