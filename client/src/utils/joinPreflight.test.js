import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { resolveExistingPublicTicket } from './joinPreflight';

describe('resolveExistingPublicTicket', () => {
  it('shows form immediately when no stored token exists', async () => {
    const request = vi.fn();
    const storage = {
      getStoredPublicTicket: vi.fn(() => null),
      clearStoredPublicTicket: vi.fn(),
    };

    const result = await resolveExistingPublicTicket({
      slug: 'city-clinic',
      request,
      storage,
    });

    expect(result).toEqual({ action: 'show_form' });
    expect(request).not.toHaveBeenCalled();
  });

  it('redirects to /t/:slug when stored ticket is waiting or serving', async () => {
    for (const status of ['waiting', 'serving']) {
      const request = vi.fn(async () => ({ ticket: { status } }));
      const storage = {
        getStoredPublicTicket: vi.fn(() => ({
          slug: 'city-clinic',
          publicToken: 'pub-tok',
        })),
        clearStoredPublicTicket: vi.fn(),
      };

      const result = await resolveExistingPublicTicket({
        slug: 'city-clinic',
        request,
        storage,
      });

      expect(result).toEqual({ action: 'redirect', to: '/t/city-clinic' });
      expect(storage.clearStoredPublicTicket).not.toHaveBeenCalled();
    }
  });

  it('clears stored token and shows form when ticket is terminal', async () => {
    for (const status of ['completed', 'cancelled', 'no_show']) {
      const request = vi.fn(async () => ({ ticket: { status } }));
      const storage = {
        getStoredPublicTicket: vi.fn(() => ({
          slug: 'city-clinic',
          publicToken: 'pub-tok',
        })),
        clearStoredPublicTicket: vi.fn(),
      };

      const result = await resolveExistingPublicTicket({
        slug: 'city-clinic',
        request,
        storage,
      });

      expect(result).toEqual({ action: 'show_form' });
      expect(storage.clearStoredPublicTicket).toHaveBeenCalledWith('city-clinic');
    }
  });

  it('clears stored token and shows form when token is invalid (401 or 404)', async () => {
    for (const status of [401, 404]) {
      const request = vi.fn(async () => {
        throw new ApiError('Not found', { status, code: 'NOT_FOUND' });
      });
      const storage = {
        getStoredPublicTicket: vi.fn(() => ({
          slug: 'city-clinic',
          publicToken: 'bad-tok',
        })),
        clearStoredPublicTicket: vi.fn(),
      };

      const result = await resolveExistingPublicTicket({
        slug: 'city-clinic',
        request,
        storage,
      });

      expect(result).toEqual({ action: 'show_form' });
      expect(storage.clearStoredPublicTicket).toHaveBeenCalledWith('city-clinic');
    }
  });
});
