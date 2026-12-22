/**
 * Resolves access for protected routes without coupling to DOM or React Router internals.
 */
export function resolveRouteAccess({
  isInitializing,
  isAuthenticated,
  user,
  allowedRoles = ['staff', 'owner'],
}) {
  if (isInitializing) {
    return { status: 'loading' };
  }

  if (!isAuthenticated || !user) {
    return { status: 'redirect', to: '/login' };
  }

  if (user.role !== 'staff' && user.role !== 'owner') {
    return { status: 'redirect', to: '/login' };
  }

  if (!allowedRoles.includes(user.role)) {
    return { status: 'redirect', to: '/dashboard' };
  }

  return { status: 'allow' };
}
