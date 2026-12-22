import { describe, expect, it } from 'vitest';
import { resolveRouteAccess } from './routeAccess';

describe('resolveRouteAccess', () => {
  it('returns loading while auth session is initializing', () => {
    expect(
      resolveRouteAccess({
        isInitializing: true,
        isAuthenticated: false,
        user: null,
        allowedRoles: ['owner'],
      }),
    ).toEqual({ status: 'loading' });
  });

  it('redirects unauthenticated visitors to /login', () => {
    expect(
      resolveRouteAccess({
        isInitializing: false,
        isAuthenticated: false,
        user: null,
        allowedRoles: ['owner'],
      }),
    ).toEqual({ status: 'redirect', to: '/login' });
  });

  it('allows staff and owner on staff routes (/dashboard)', () => {
    expect(
      resolveRouteAccess({
        isInitializing: false,
        isAuthenticated: true,
        user: { id: 'u1', role: 'staff' },
        allowedRoles: ['staff', 'owner'],
      }),
    ).toEqual({ status: 'allow' });

    expect(
      resolveRouteAccess({
        isInitializing: false,
        isAuthenticated: true,
        user: { id: 'u2', role: 'owner' },
        allowedRoles: ['staff', 'owner'],
      }),
    ).toEqual({ status: 'allow' });
  });

  it('blocks staff from owner-only routes (/settings, /print-qr) by redirecting to /dashboard', () => {
    expect(
      resolveRouteAccess({
        isInitializing: false,
        isAuthenticated: true,
        user: { id: 'u1', role: 'staff' },
        allowedRoles: ['owner'],
      }),
    ).toEqual({ status: 'redirect', to: '/dashboard' });
  });

  it('allows owner on owner-only routes (/settings, /print-qr)', () => {
    expect(
      resolveRouteAccess({
        isInitializing: false,
        isAuthenticated: true,
        user: { id: 'u2', role: 'owner' },
        allowedRoles: ['owner'],
      }),
    ).toEqual({ status: 'allow' });
  });
});
