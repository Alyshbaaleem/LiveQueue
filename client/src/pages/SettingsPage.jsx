import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useStaffSettings } from '../hooks/useStaffSettings';
import { canDeactivateStaffMember } from '../utils/staff';

export function SettingsPage() {
  const { token, user, business, logout, updateBusiness } = useAuth();
  useDocumentTitle(
    business?.name ? `${business.name} — Settings — QueueFlow` : 'Settings — QueueFlow',
  );
  const {
    staff,
    initialLoading,
    refreshing,
    loadError,
    isCreatingStaff,
    pendingStaffIds,
    staffActionError,
    isRotatingCode,
    rotateError,
    rotateSuccess,
    isTogglingPublicJoin,
    publicJoinError,
    fetchStaff,
    createStaff,
    toggleStaffActive,
    rotateJoinCode,
    togglePublicJoin,
  } = useStaffSettings({
    token,
    currentUserId: user?.id,
    onBusinessUpdated: updateBusiness,
  });

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [confirmingRotate, setConfirmingRotate] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const joinUrl =
    business?.slug && business?.joinCode
      ? `${origin}/join/${business.slug}#c=${business.joinCode}`
      : '';

  const publicJoinEnabled = Boolean(business?.publicJoinEnabled);

  async function handleAddStaff(event) {
    event.preventDefault();
    setFormError('');
    setFormSuccess('');

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const errors = {};

    if (!trimmedName) {
      errors.name = 'Enter staff member name.';
    } else if (trimmedName.length > 80) {
      errors.name = 'Name must be 80 characters or fewer.';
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

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    const result = await createStaff({
      name: trimmedName,
      email: trimmedEmail,
      password,
    });

    if (result.ok) {
      setName('');
      setEmail('');
      setPassword('');
      setFormSuccess('Staff member added.');
    } else if (result.message) {
      setFormError(result.message);
    }
  }

  async function handleConfirmRotate() {
    const result = await rotateJoinCode();
    if (result.ok) {
      setConfirmingRotate(false);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="bg-surface border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[18px] font-bold text-text truncate">
              {business?.name || 'QueueFlow'} — Settings
            </h1>
            <p className="text-[14px] text-text-secondary truncate">
              {user?.name || 'Owner'} · {user?.role || 'owner'}
            </p>
          </div>

          <nav aria-label="Settings navigation" className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/dashboard"
              className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Dashboard
            </Link>
            <Link
              to="/print-qr"
              className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Print QR
            </Link>
            <Button variant="secondary" size="sm" onClick={logout}>
              Log out
            </Button>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Card 1: Staff */}
          <Card title="Staff" titleId="staff-heading" className="lg:col-span-2">
            {staffActionError ? (
              <div
                role="alert"
                className="mb-4 rounded-[8px] border border-error bg-surface p-3 text-[14px] font-semibold text-error"
              >
                {staffActionError}
              </div>
            ) : null}

            {initialLoading ? (
              <p role="status" className="text-[15px] text-text-secondary py-4">
                Loading staff...
              </p>
            ) : loadError ? (
              <div className="mb-5 rounded-[8px] border border-error p-4 flex items-center justify-between gap-3">
                <p role="alert" className="text-[14px] font-semibold text-error">
                  {loadError}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={refreshing}
                  onClick={() => fetchStaff({ background: false })}
                >
                  {refreshing ? 'Retrying...' : 'Retry'}
                </Button>
              </div>
            ) : staff.length === 0 ? (
              <p className="text-[14px] text-text-secondary py-2">
                No staff accounts found.
              </p>
            ) : (
              <ul className="divide-y divide-border mb-6">
                {staff.map((member) => {
                  const isSelf = member.id === user?.id;
                  const canToggle =
                    !member.isActive || canDeactivateStaffMember(member, user?.id);
                  const isPending = pendingStaffIds.has(member.id);

                  return (
                    <li
                      key={member.id}
                      className="py-3 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-semibold text-text break-words">
                            {member.name}
                          </span>
                          <span className="inline-flex items-center rounded-[8px] border border-border bg-bg px-2 py-0.5 text-[12px] font-semibold text-text-secondary">
                            {member.role === 'owner' ? 'Owner' : 'Staff'}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-[8px] border px-2 py-0.5 text-[12px] font-semibold ${
                              member.isActive
                                ? 'bg-accent-tint text-accent-dark border-accent'
                                : 'bg-bg text-text-secondary border-border'
                            }`}
                          >
                            {member.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <p className="text-[13px] text-text-secondary mt-0.5 break-all">
                          {member.email}
                        </p>
                      </div>

                      {canToggle ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isPending}
                          onClick={() => toggleStaffActive(member)}
                          className="shrink-0"
                        >
                          {isPending
                            ? 'Updating...'
                            : member.isActive
                              ? 'Deactivate'
                              : 'Activate'}
                        </Button>
                      ) : (
                        <span className="text-[12px] font-semibold text-text-secondary shrink-0">
                          {isSelf ? 'You (cannot deactivate)' : 'Owner account'}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="pt-5 border-t border-border">
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary mb-4">
                Add staff member
              </h3>

              <form onSubmit={handleAddStaff} className="flex flex-col gap-4" noValidate>
                {formError ? (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-error bg-surface p-3 text-[14px] font-semibold text-error"
                  >
                    {formError}
                  </div>
                ) : null}

                {formSuccess ? (
                  <div
                    role="status"
                    className="rounded-[8px] border border-accent bg-accent-tint p-3 text-[14px] font-semibold text-accent-dark"
                  >
                    {formSuccess}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField
                    id="staff-name"
                    name="name"
                    label="Name"
                    type="text"
                    maxLength={80}
                    required
                    value={name}
                    error={fieldErrors.name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) {
                        setFieldErrors((prev) => ({ ...prev, name: '' }));
                      }
                      if (formError) setFormError('');
                      if (formSuccess) setFormSuccess('');
                    }}
                  />

                  <FormField
                    id="staff-email"
                    name="email"
                    label="Email"
                    type="email"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="none"
                    required
                    value={email}
                    error={fieldErrors.email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email) {
                        setFieldErrors((prev) => ({ ...prev, email: '' }));
                      }
                      if (formError) setFormError('');
                      if (formSuccess) setFormSuccess('');
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="staff-password"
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
                  <span id="staff-password-hint" className="text-[13px] text-text-secondary">
                    At least 8 characters.
                  </span>
                  <input
                    id="staff-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    required
                    aria-invalid={fieldErrors.password ? 'true' : 'false'}
                    aria-describedby={
                      fieldErrors.password
                        ? 'staff-password-hint staff-password-error'
                        : 'staff-password-hint'
                    }
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: '' }));
                      }
                      if (formError) setFormError('');
                      if (formSuccess) setFormSuccess('');
                    }}
                    className={`w-full rounded-[8px] border p-[12px] bg-surface text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                      fieldErrors.password ? 'border-error' : 'border-input-border'
                    }`}
                  />
                  {fieldErrors.password ? (
                    <p
                      id="staff-password-error"
                      className="text-[13px] font-semibold text-error mt-0.5"
                    >
                      {fieldErrors.password}
                    </p>
                  ) : null}
                </div>

                <div>
                  <Button type="submit" variant="primary" disabled={isCreatingStaff}>
                    {isCreatingStaff ? 'Adding staff...' : 'Add staff'}
                  </Button>
                </div>
              </form>
            </div>
          </Card>

          <div className="flex flex-col gap-5">
            {/* Card 2: Join code */}
            <Card title="Join code" titleId="join-code-heading">
              <div className="flex flex-col gap-3">
                <div>
                  <p className="text-[13px] text-text-secondary">Current code</p>
                  <p className="text-[24px] font-bold text-text tracking-wider mt-0.5">
                    {business?.joinCode || '—'}
                  </p>
                </div>

                {joinUrl ? (
                  <p className="text-[13px] text-text-secondary bg-bg border border-border rounded-[8px] p-2.5 break-all">
                    {joinUrl}
                  </p>
                ) : null}

                {rotateError ? (
                  <p role="alert" className="text-[13px] font-semibold text-error">
                    {rotateError}
                  </p>
                ) : null}

                {rotateSuccess ? (
                  <p
                    role="status"
                    className="text-[13px] font-semibold text-accent-dark"
                  >
                    {rotateSuccess}
                  </p>
                ) : null}

                {confirmingRotate ? (
                  <div className="rounded-[8px] border border-border bg-bg p-3 flex flex-col gap-3">
                    <p className="text-[13px] text-text font-semibold">
                      Rotating this code invalidates any previously printed QR
                      posters and join links. Continue?
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isRotatingCode}
                        onClick={handleConfirmRotate}
                      >
                        {isRotatingCode ? 'Rotating...' : 'Confirm rotate'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isRotatingCode}
                        onClick={() => setConfirmingRotate(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setConfirmingRotate(true)}
                    >
                      Rotate code
                    </Button>
                    <Link
                      to="/print-qr"
                      className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Print QR poster
                    </Link>
                  </div>
                )}
              </div>
            </Card>

            {/* Card 3: Public join */}
            <Card title="Public join" titleId="public-join-heading">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3 min-h-[44px]">
                  <label
                    htmlFor="public-join-switch"
                    className="text-[15px] font-semibold text-text cursor-pointer py-2"
                  >
                    Customers can join by QR
                  </label>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[13px] font-semibold text-text-secondary">
                      {publicJoinEnabled ? 'On' : 'Off'}
                    </span>
                    <button
                      id="public-join-switch"
                      type="button"
                      role="switch"
                      aria-checked={publicJoinEnabled}
                      disabled={isTogglingPublicJoin}
                      onClick={() => togglePublicJoin(!publicJoinEnabled)}
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[48px] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors ${
                          publicJoinEnabled
                            ? 'bg-accent border-accent'
                            : 'bg-bg border-input-border'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 rounded-full transition-transform ${
                            publicJoinEnabled
                              ? 'translate-x-6 bg-surface'
                              : 'translate-x-1 bg-text-secondary'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </div>

                <p className="text-[13px] text-text-secondary">
                  {publicJoinEnabled
                    ? 'Customers scanning your QR code can join the waiting list.'
                    : 'QR check-in is paused. Only staff can add walk-ins.'}
                </p>

                {publicJoinError ? (
                  <p role="alert" className="text-[13px] font-semibold text-error">
                    {publicJoinError}
                  </p>
                ) : null}
              </div>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
