import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { resolveRouteAccess } from '../utils/routeAccess';

export function ProtectedRoute({
  children,
  allowedRoles = ['staff', 'owner'],
}) {
  const { isAuthenticated, isInitializing, user } = useAuth();
  const location = useLocation();

  const decision = resolveRouteAccess({
    isInitializing,
    isAuthenticated,
    user,
    allowedRoles,
  });

  if (decision.status === 'loading') {
    return (
      <main className="min-h-dvh flex items-center justify-center p-6 bg-bg">
        <div
          role="status"
          className="bg-surface border border-border rounded-[12px] p-[20px] text-[15px] text-text-secondary"
        >
          Restoring your session...
        </div>
      </main>
    );
  }

  if (decision.status === 'redirect') {
    return (
      <Navigate
        to={decision.to}
        replace
        state={decision.to === '/login' ? { from: location } : undefined}
      />
    );
  }

  return children;
}
