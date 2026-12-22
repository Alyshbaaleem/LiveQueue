import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { mapApiError } from '../utils/errors';

export function RegisterPage() {
  useDocumentTitle('Register — QueueFlow');
  const { isAuthenticated, isInitializing, register } = useAuth();
  const navigate = useNavigate();

  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState('clinic');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [avgServiceMinutes, setAvgServiceMinutes] = useState('10');
  const [timezone, setTimezone] = useState('Asia/Karachi');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isInitializing && isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  function clearFieldError(field) {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: '' }));
    }
    if (formError) {
      setFormError('');
    }
  }

  function validateForm() {
    const errors = {};
    const trimmedBiz = businessName.trim();
    const trimmedOwner = ownerName.trim();
    const trimmedEmail = email.trim();
    const trimmedTz = timezone.trim() || 'Asia/Karachi';
    const parsedMinutes = Number(avgServiceMinutes);

    if (!trimmedBiz) {
      errors.businessName = 'Enter your business name.';
    } else if (trimmedBiz.length > 100) {
      errors.businessName = 'Business name must be 100 characters or fewer.';
    }

    if (!trimmedOwner) {
      errors.ownerName = 'Enter your name.';
    } else if (trimmedOwner.length > 80) {
      errors.ownerName = 'Name must be 80 characters or fewer.';
    }

    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      errors.email = 'Enter a valid email address.';
    }

    const passwordBytes = new TextEncoder().encode(password).length;
    if (password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    } else if (passwordBytes > 72) {
      errors.password = 'Password must be 72 bytes or fewer.';
    }

    if (
      !Number.isInteger(parsedMinutes) ||
      parsedMinutes < 1 ||
      parsedMinutes > 240
    ) {
      errors.avgServiceMinutes = 'Enter a whole number between 1 and 240.';
    }

    try {
      Intl.DateTimeFormat(undefined, { timeZone: trimmedTz });
    } catch {
      errors.timezone = 'Enter a valid IANA timezone (e.g. Asia/Karachi).';
    }

    return {
      errors,
      payload: {
        businessName: trimmedBiz,
        businessType,
        ownerName: trimmedOwner,
        email: trimmedEmail,
        password,
        avgServiceMinutes: parsedMinutes,
        timezone: trimmedTz,
      },
    };
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    const { errors, payload } = validateForm();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    try {
      await register(payload);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setFormError(mapApiError(err, 'register'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-dvh bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-[460px]">
        <div className="mb-6 text-center">
          <h1 className="text-[24px] font-bold text-text">QueueFlow</h1>
          <p className="text-[14px] text-text-secondary mt-1">
            Register your clinic or salon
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
              id="reg-business-name"
              name="businessName"
              label="Business name"
              type="text"
              autoComplete="organization"
              maxLength={100}
              required
              value={businessName}
              error={fieldErrors.businessName}
              onChange={(e) => {
                setBusinessName(e.target.value);
                clearFieldError('businessName');
              }}
            />

            <fieldset className="flex flex-col gap-2">
              <legend className="text-[14px] font-semibold text-text mb-1">
                Business type <span className="text-text-secondary font-normal">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center gap-2.5 min-h-[44px] rounded-[8px] border border-input-border p-3 bg-surface cursor-pointer has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
                  <input
                    type="radio"
                    name="businessType"
                    value="clinic"
                    checked={businessType === 'clinic'}
                    onChange={() => setBusinessType('clinic')}
                    className="accent-accent w-4 h-4"
                  />
                  <span className="text-[15px] font-semibold text-text">
                    Clinic
                  </span>
                </label>
                <label className="flex items-center gap-2.5 min-h-[44px] rounded-[8px] border border-input-border p-3 bg-surface cursor-pointer has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
                  <input
                    type="radio"
                    name="businessType"
                    value="salon"
                    checked={businessType === 'salon'}
                    onChange={() => setBusinessType('salon')}
                    className="accent-accent w-4 h-4"
                  />
                  <span className="text-[15px] font-semibold text-text">
                    Salon
                  </span>
                </label>
              </div>
            </fieldset>

            <FormField
              id="reg-owner-name"
              name="ownerName"
              label="Your name"
              type="text"
              autoComplete="name"
              maxLength={80}
              required
              value={ownerName}
              error={fieldErrors.ownerName}
              onChange={(e) => {
                setOwnerName(e.target.value);
                clearFieldError('ownerName');
              }}
            />

            <FormField
              id="reg-email"
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              required
              value={email}
              error={fieldErrors.email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError('email');
              }}
            />

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="reg-password"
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
              <span id="reg-password-hint" className="text-[13px] text-text-secondary">
                At least 8 characters.
              </span>
              <input
                id="reg-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                required
                aria-invalid={fieldErrors.password ? 'true' : 'false'}
                aria-describedby={
                  fieldErrors.password
                    ? 'reg-password-hint reg-password-error'
                    : 'reg-password-hint'
                }
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearFieldError('password');
                }}
                className={`w-full rounded-[8px] border p-[12px] bg-surface text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  fieldErrors.password ? 'border-error' : 'border-input-border'
                }`}
              />
              {fieldErrors.password ? (
                <p
                  id="reg-password-error"
                  className="text-[13px] font-semibold text-error mt-0.5"
                >
                  {fieldErrors.password}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                id="reg-avg-minutes"
                name="avgServiceMinutes"
                label="Avg. service (min)"
                type="text"
                inputMode="numeric"
                hint="1 to 240 minutes"
                value={avgServiceMinutes}
                error={fieldErrors.avgServiceMinutes}
                onChange={(e) => {
                  setAvgServiceMinutes(e.target.value);
                  clearFieldError('avgServiceMinutes');
                }}
              />

              <FormField
                id="reg-timezone"
                name="timezone"
                label="Timezone"
                type="text"
                hint="e.g. Asia/Karachi"
                value={timezone}
                error={fieldErrors.timezone}
                onChange={(e) => {
                  setTimezone(e.target.value);
                  clearFieldError('timezone');
                }}
              />
            </div>

            <Button type="submit" fullWidth disabled={isSubmitting}>
              {isSubmitting ? 'Creating account...' : 'Create account'}
            </Button>
          </form>

          <p className="mt-5 pt-4 border-t border-border text-[14px] text-text-secondary text-center">
            Already registered?{' '}
            <Link
              to="/login"
              className="inline-flex items-center min-h-[44px] px-1 font-semibold text-accent hover:text-accent-dark underline underline-offset-2 rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
