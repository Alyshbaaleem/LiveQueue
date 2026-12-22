import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { mapApiError } from '../utils/errors';

export function LoginPage() {
  useDocumentTitle('Sign in — QueueFlow');
  const { isAuthenticated, isInitializing, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isInitializing && isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setFormError('Please enter both your email and password.');
      return;
    }

    setIsSubmitting(true);
    try {
      await login({ email: trimmedEmail, password });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setFormError(mapApiError(err, 'login'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-dvh bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 text-center">
          <h1 className="text-[24px] font-bold text-text">QueueFlow</h1>
          <p className="text-[14px] text-text-secondary mt-1">
            Staff sign in
          </p>
        </div>

        <Card>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            {formError ? (
              <div
                role="alert"
                className="rounded-[8px] border border-error bg-surface p-3 text-[14px] font-semibold text-error"
              >
                {formError}
              </div>
            ) : null}

            <FormField
              id="login-email"
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              enterKeyHint="next"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (formError) setFormError('');
              }}
            />

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="text-[14px] font-semibold text-text"
                >
                  Password <span className="text-text-secondary font-normal">*</span>
                </label>
                <button
                  type="button"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="inline-flex items-center min-h-[44px] text-[13px] font-semibold text-accent hover:text-accent-dark px-2 rounded-[4px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {showPassword ? 'Hide password' : 'Show password'}
                </button>
              </div>
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (formError) setFormError('');
                }}
                className="w-full rounded-[8px] border border-input-border p-[12px] bg-surface text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>

            <Button type="submit" fullWidth disabled={isSubmitting}>
              {isSubmitting ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>

          <p className="mt-5 pt-4 border-t border-border text-[14px] text-text-secondary text-center">
            New clinic or salon?{' '}
            <Link
              to="/register"
              className="inline-flex items-center min-h-[44px] px-1 font-semibold text-accent hover:text-accent-dark underline underline-offset-2 rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Register your business
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
