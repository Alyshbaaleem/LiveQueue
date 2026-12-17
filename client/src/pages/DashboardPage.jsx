import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { ShareQueueCard } from '../components/ShareQueueCard';
import { StatusBadge } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useStaffQueue } from '../hooks/useStaffQueue';
import { normalizePhone } from '../utils/phone';
import { partitionQueueTickets } from '../utils/queue';

export function DashboardPage() {
  const { token, user, business, logout } = useAuth();
  useDocumentTitle(
    business?.name ? `${business.name} — Dashboard — QueueFlow` : 'Dashboard — QueueFlow',
  );
  const {
    tickets,
    initialLoading,
    refreshing,
    loadError,
    actionFeedback,
    socketStatus,
    isCallingNext,
    isAddingWalkIn,
    pendingTicketIds,
    fetchQueue,
    callNext,
    updateTicketStatus,
    addWalkIn,
    dismissFeedback,
  } = useStaffQueue({ token, onUnauthorized: logout });

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [walkInFieldErrors, setWalkInFieldErrors] = useState({});
  const [walkInError, setWalkInError] = useState('');
  const [showFinished, setShowFinished] = useState(false);

  const { serving, waiting, finished } = useMemo(
    () => partitionQueueTickets(tickets),
    [tickets],
  );

  const avgServiceMinutes = Number(business?.avgServiceMinutes) || 10;
  const primaryServing = serving[0] ?? null;
  const extraServing = serving.slice(1);

  async function handleWalkInSubmit(event) {
    event.preventDefault();
    setWalkInError('');

    const trimmedName = customerName.trim();
    const errors = {};

    if (!trimmedName) {
      errors.customerName = 'Enter the customer name.';
    } else if (trimmedName.length > 80) {
      errors.customerName = 'Customer name must be 80 characters or fewer.';
    }

    const phoneCheck = normalizePhone(customerPhone);
    if (!phoneCheck.valid) {
      errors.customerPhone = phoneCheck.error;
    }

    if (Object.keys(errors).length > 0) {
      setWalkInFieldErrors(errors);
      return;
    }

    setWalkInFieldErrors({});
    const result = await addWalkIn({
      customerName: trimmedName,
      customerPhone: phoneCheck.normalized,
    });

    if (result.ok) {
      setCustomerName('');
      setCustomerPhone('');
    } else if (result.message) {
      setWalkInError(result.message);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="bg-surface border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[18px] font-bold text-text truncate">
              {business?.name || 'QueueFlow'}
            </h1>
            <p className="text-[14px] text-text-secondary truncate">
              {user?.name || 'Staff'} · {user?.role || 'staff'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <span
              role="status"
              aria-live="polite"
              className={`text-[14px] font-semibold ${
                socketStatus === 'live' ? 'text-accent' : 'text-text-secondary'
              }`}
            >
              {socketStatus === 'live' ? '● Live' : 'Reconnecting...'}
            </span>
            {user?.role === 'owner' ? (
              <Link
                to="/settings"
                className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Settings
              </Link>
            ) : null}
            <Button variant="secondary" size="sm" onClick={logout}>
              Log out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {actionFeedback ? (
          <div
            role={actionFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`mb-5 rounded-[12px] border p-4 flex items-center justify-between gap-4 ${
              actionFeedback.tone === 'error'
                ? 'border-error text-error bg-surface'
                : 'border-accent text-accent-dark bg-accent-tint'
            }`}
          >
            <p className="text-[15px] font-semibold">{actionFeedback.text}</p>
            <button
              type="button"
              onClick={dismissFeedback}
              className="inline-flex items-center min-h-[44px] text-[13px] font-semibold underline underline-offset-2 shrink-0 cursor-pointer rounded-[4px] px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {loadError ? (
          <Card className="mb-5 border-error">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p role="alert" className="text-[15px] font-semibold text-error">
                {loadError}
              </p>
              <Button
                variant="secondary"
                size="sm"
                disabled={refreshing}
                onClick={() => fetchQueue({ background: false })}
              >
                {refreshing ? 'Retrying...' : 'Retry'}
              </Button>
            </div>
          </Card>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Column 1: Now serving + Call next */}
          <div className="flex flex-col gap-4">
            <Card title="Now serving" titleId="now-serving-heading">
              {initialLoading ? (
                <p className="text-[15px] text-text-secondary py-6">
                  Loading queue...
                </p>
              ) : primaryServing ? (
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[64px] font-bold leading-none text-text tracking-tight">
                      #{primaryServing.tokenNumber}
                    </p>
                    <StatusBadge status={primaryServing.status} />
                  </div>

                  <p className="text-[18px] font-semibold text-text mt-3 break-words">
                    {primaryServing.customerName}
                  </p>

                  {primaryServing.customerPhone ? (
                    <p className="text-[13px] text-text-secondary mt-1">
                      {primaryServing.customerPhone}
                    </p>
                  ) : null}

                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <Button
                      variant="primary"
                      disabled={pendingTicketIds.has(primaryServing.id)}
                      onClick={() =>
                        updateTicketStatus(primaryServing.id, 'completed')
                      }
                    >
                      {pendingTicketIds.has(primaryServing.id)
                        ? 'Updating...'
                        : 'Complete'}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={pendingTicketIds.has(primaryServing.id)}
                      onClick={() =>
                        updateTicketStatus(primaryServing.id, 'no_show')
                      }
                    >
                      No-show
                    </Button>
                  </div>

                  {extraServing.length > 0 ? (
                    <div className="mt-5 pt-4 border-t border-border">
                      <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary mb-3">
                        Also serving
                      </p>
                      <ul className="flex flex-col gap-3">
                        {extraServing.map((ticket) => {
                          const isPending = pendingTicketIds.has(ticket.id);
                          return (
                            <li
                              key={ticket.id}
                              className="flex flex-col gap-2 rounded-[8px] border border-border p-3 bg-bg"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[15px] font-bold text-text">
                                  #{ticket.tokenNumber} · {ticket.customerName}
                                </span>
                                <StatusBadge status={ticket.status} />
                              </div>
                              {ticket.customerPhone ? (
                                <p className="text-[13px] text-text-secondary">
                                  {ticket.customerPhone}
                                </p>
                              ) : null}
                              <div className="flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="primary"
                                  disabled={isPending}
                                  onClick={() =>
                                    updateTicketStatus(ticket.id, 'completed')
                                  }
                                >
                                  Complete
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={isPending}
                                  onClick={() =>
                                    updateTicketStatus(ticket.id, 'no_show')
                                  }
                                >
                                  No-show
                                </Button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="py-4">
                  <p className="text-[16px] font-semibold text-text">
                    No one is being served
                  </p>
                  <p className="text-[14px] text-text-secondary mt-1">
                    Press Call next when you are ready for the next customer.
                  </p>
                </div>
              )}
            </Card>

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={initialLoading || isCallingNext}
              onClick={callNext}
            >
              {isCallingNext ? 'Calling next...' : 'Call next'}
            </Button>
          </div>

          {/* Column 2: Waiting */}
          <Card
            title={`Waiting · ${waiting.length}`}
            titleId="waiting-heading"
          >
            {initialLoading ? (
              <p className="text-[15px] text-text-secondary py-4">
                Loading waiting list...
              </p>
            ) : waiting.length === 0 ? (
              <p className="text-[15px] text-text-secondary py-4">
                No one is waiting right now.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {waiting.map((ticket, index) => {
                  const isPending = pendingTicketIds.has(ticket.id);
                  const estimatedMinutes = index * avgServiceMinutes;
                  return (
                    <li
                      key={ticket.id}
                      className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[16px] font-bold text-text">
                            #{ticket.tokenNumber}
                          </span>
                          <span className="text-[15px] font-semibold text-text break-words">
                            {ticket.customerName}
                          </span>
                          <StatusBadge status={ticket.status} />
                        </div>
                        <p className="text-[13px] text-text-secondary mt-1">
                          ~{estimatedMinutes} min
                        </p>
                        {ticket.customerPhone ? (
                          <p className="text-[13px] text-text-secondary">
                            {ticket.customerPhone}
                          </p>
                        ) : null}
                      </div>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isPending}
                        aria-label={`Cancel ticket #${ticket.tokenNumber} for ${ticket.customerName}`}
                        onClick={() => updateTicketStatus(ticket.id, 'cancelled')}
                        className="shrink-0"
                      >
                        {isPending ? 'Cancelling...' : 'Cancel'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {/* Column 3: Add walk-in + Finished today */}
          <div className="flex flex-col gap-4">
            <Card title="Add walk-in" titleId="add-walkin-heading">
              <form
                onSubmit={handleWalkInSubmit}
                className="flex flex-col gap-4"
                noValidate
              >
                {walkInError ? (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-error bg-surface p-3 text-[14px] font-semibold text-error"
                  >
                    {walkInError}
                  </div>
                ) : null}

                <FormField
                  id="walkin-name"
                  name="customerName"
                  label="Name"
                  type="text"
                  maxLength={80}
                  required
                  value={customerName}
                  error={walkInFieldErrors.customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (walkInFieldErrors.customerName) {
                      setWalkInFieldErrors((prev) => ({
                        ...prev,
                        customerName: '',
                      }));
                    }
                    if (walkInError) setWalkInError('');
                  }}
                />

                <FormField
                  id="walkin-phone"
                  name="customerPhone"
                  label="Phone (optional)"
                  type="tel"
                  inputMode="tel"
                  hint="e.g. 0300 1234567"
                  value={customerPhone}
                  error={walkInFieldErrors.customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    if (walkInFieldErrors.customerPhone) {
                      setWalkInFieldErrors((prev) => ({
                        ...prev,
                        customerPhone: '',
                      }));
                    }
                    if (walkInError) setWalkInError('');
                  }}
                />

                <Button
                  type="submit"
                  variant="primary"
                  fullWidth
                  disabled={isAddingWalkIn}
                >
                  {isAddingWalkIn ? 'Adding...' : 'Add to queue'}
                </Button>
              </form>

              <div className="mt-5 pt-4 border-t border-border">
                <button
                  type="button"
                  aria-expanded={showFinished}
                  aria-controls="finished-today-panel"
                  onClick={() => setShowFinished((prev) => !prev)}
                  className="w-full min-h-[44px] flex items-center justify-between text-[14px] font-semibold text-text-secondary hover:text-text py-2 rounded-[4px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>Finished today: {finished.length}</span>
                  <span>{showFinished ? 'Hide' : 'Show'}</span>
                </button>

                {showFinished ? (
                  <div id="finished-today-panel" className="mt-3">
                    {finished.length === 0 ? (
                      <p className="text-[14px] text-text-secondary">
                        No finished tickets today.
                      </p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {finished.map((ticket) => (
                          <li
                            key={ticket.id}
                            className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-[14px] text-text break-words">
                                <span className="font-bold">
                                  #{ticket.tokenNumber}
                                </span>{' '}
                                {ticket.customerName}
                              </p>
                              {ticket.customerPhone ? (
                                <p className="text-[12px] text-text-secondary">
                                  {ticket.customerPhone}
                                </p>
                              ) : null}
                            </div>
                            <StatusBadge status={ticket.status} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            </Card>

            {user?.role === 'owner' && business?.slug && business?.joinCode ? (
              <ShareQueueCard
                slug={business.slug}
                joinCode={business.joinCode}
              />
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
