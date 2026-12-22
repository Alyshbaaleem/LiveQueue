import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext';

export function ProtectedRoute({ children }) {
  const { isAuthenticated, isInitializing, user } = useAuth();
  const location = useLocation();

  if (isInitializing) {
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

  const isAllowedRole = user && (user.role === 'staff' || user.role === 'owner');
  if (!isAuthenticated || !isAllowedRole) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children;
}
