import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Card } from '../components/Card';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found — QueueFlow');
  const { isAuthenticated } = useAuth();
  const targetPath = isAuthenticated ? '/dashboard' : '/login';
  const targetLabel = isAuthenticated ? 'Go to dashboard' : 'Go to sign in';

  return (
    <main className="min-h-dvh bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-[420px]">
        <Card>
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
            404
          </p>
          <h1 className="text-[20px] font-bold text-text mt-1">Page not found</h1>
          <p className="text-[15px] text-text-secondary mt-2">
            The page you requested does not exist.
          </p>
          <div className="mt-5">
            <Link
              to={targetPath}
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-[8px] bg-accent text-surface text-[15px] font-semibold hover:bg-accent-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {targetLabel}
            </Link>
          </div>
        </Card>
      </div>
    </main>
  );
}
