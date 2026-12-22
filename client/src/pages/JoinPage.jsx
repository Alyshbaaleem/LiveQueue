import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { apiRequest } from '../api/client';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { mapApiError } from '../utils/errors';
import { parseJoinCodeFromHash } from '../utils/joinHash';
import { normalizePhone } from '../utils/phone';
import { getStoredPublicTicket, savePublicTicket } from '../utils/storage';

export function JoinPage() {
  const { slug } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const joinCode = parseJoinCodeFromHash(location.hash);
  const existingTicket = getStoredPublicTicket(slug);

  const [queueInfo, setQueueInfo] = useState(null);
  useDocumentTitle(
    queueInfo?.business?.name
      ? `Join ${queueInfo.business.name} — QueueFlow`
      : 'Join Queue — QueueFlow',
  );
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);

  const fetchQueueInfo = useCallback(
    async ({ background = false } = {}) => {
      if (!slug) {
        setInitialLoading(false);
        setLoadError('This queue was not found');
        return;
      }

      const seq = ++fetchSeqRef.current;
      if (hasLoadedOnceRef.current || background) {
        setRefreshing(true);
      } else {
        setInitialLoading(true);
      }

      try {
        const data = await apiRequest(
          `/api/public/businesses/${encodeURIComponent(slug)}/queue`,
          { auth: false },
        );
        if (seq !== fetchSeqRef.current) return;

        hasLoadedOnceRef.current = true;
        setQueueInfo(data);
        setLoadError('');
      } catch (err) {
        if (seq !== fetchSeqRef.current || err?.name === 'AbortError') return;
        hasLoadedOnceRef.current = true;
        setLoadError(mapApiError(err, 'publicQueue'));
      } finally {
        if (seq === fetchSeqRef.current) {
          setInitialLoading(false);
          setRefreshing(false);
        }
      }
    },
    [slug],
  );

  useEffect(() => {
    hasLoadedOnceRef.current = false;
    setQueueInfo(null);
    setLoadError('');
    fetchQueueInfo({ background: false });

    return () => {
      fetchSeqRef.current += 1;
    };
  }, [fetchQueueInfo]);

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitError('');

    const trimmedName = customerName.trim();
    const errors = {};

    if (!trimmedName) {
      errors.customerName = 'Enter your name.';
    } else if (trimmedName.length > 80) {
      errors.customerName = 'Name must be 80 characters or fewer.';
    }

    const phoneCheck = normalizePhone(customerPhone);
    if (!phoneCheck.valid) {
      errors.customerPhone = phoneCheck.error;
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const body = phoneCheck.normalized
        ? {
            joinCode,
            customerName: trimmedName,
            customerPhone: phoneCheck.normalized,
          }
        : {
            joinCode,
            customerName: trimmedName,
          };

      const data = await apiRequest(
        `/api/public/businesses/${encodeURIComponent(slug)}/tickets`,
        {
          method: 'POST',
          auth: false,
          body,
        },
      );

      if (data?.ticket?.publicToken) {
        savePublicTicket({
          slug,
          publicToken: data.ticket.publicToken,
        });
      }

      navigate(`/t/${encodeURIComponent(slug)}`, { replace: true });
    } catch (err) {
      setSubmitError(mapApiError(err, 'publicJoin'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-text flex flex-col">
      <header className="bg-surface border-b border-border">
        <div className="max-w-md mx-auto w-full px-4 py-4">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
            QueueFlow
          </p>
          <h1 className="text-[18px] font-bold text-text mt-0.5 truncate">
            {queueInfo?.business?.name || 'Join queue'}
          </h1>
        </div>
      </header>

      <main className="max-w-md mx-auto w-full px-4 py-6 flex-1 flex flex-col gap-4">
        {initialLoading ? (
          <Card>
            <p role="status" className="text-[15px] text-text-secondary">
              Loading queue...
            </p>
          </Card>
        ) : loadError && !queueInfo ? (
          <Card className="border-error">
            <p role="alert" className="text-[15px] font-semibold text-error">
              {loadError}
            </p>
            <div className="mt-4">
              <Button
                variant="secondary"
                size="sm"
                disabled={refreshing}
                onClick={() => fetchQueueInfo({ background: false })}
              >
                {refreshing ? 'Retrying...' : 'Retry'}
              </Button>
            </div>
          </Card>
        ) : !joinCode ? (
          <Card>
            <p className="text-[16px] font-semibold text-text">
              Please scan the QR code at the reception
            </p>
            <p className="text-[14px] text-text-secondary mt-2">
              A valid check-in code is required to join{' '}
              {queueInfo?.business?.name || 'this queue'}.
            </p>
            {existingTicket ? (
              <div className="mt-5 pt-4 border-t border-border">
                <Link
                  to={`/t/${encodeURIComponent(slug)}`}
                  className="inline-flex items-center justify-center w-full min-h-[44px] px-4 py-2 rounded-[8px] bg-surface text-accent border border-accent text-[15px] font-semibold hover:bg-accent-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  View your current ticket
                </Link>
              </div>
            ) : null}
          </Card>
        ) : (
          <>
            <Card>
              <div className="mb-4 pb-3 border-b border-border flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                  Join walk-in queue
                </span>
                <span className="text-[13px] font-semibold text-text-secondary">
                  Waiting: {queueInfo?.waitingCount ?? 0}
                </span>
              </div>

              <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
                {submitError ? (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-error bg-surface p-3 text-[14px] font-semibold text-error"
                  >
                    {submitError}
                  </div>
                ) : null}

                <FormField
                  id="join-name"
                  name="customerName"
                  label="Name"
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  required
                  value={customerName}
                  error={fieldErrors.customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (fieldErrors.customerName) {
                      setFieldErrors((prev) => ({ ...prev, customerName: '' }));
                    }
                    if (submitError) setSubmitError('');
                  }}
                />

                <FormField
                  id="join-phone"
                  name="customerPhone"
                  label="Phone (optional)"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  hint="e.g. 0300 1234567"
                  value={customerPhone}
                  error={fieldErrors.customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    if (fieldErrors.customerPhone) {
                      setFieldErrors((prev) => ({ ...prev, customerPhone: '' }));
                    }
                    if (submitError) setSubmitError('');
                  }}
                />

                <Button type="submit" variant="primary" fullWidth disabled={isSubmitting}>
                  {isSubmitting ? 'Getting token...' : 'Get my token'}
                </Button>
              </form>

              {existingTicket ? (
                <p className="mt-4 pt-3 border-t border-border text-[13px] text-text-secondary text-center">
                  Already have a ticket?{' '}
                  <Link
                    to={`/t/${encodeURIComponent(slug)}`}
                    className="font-semibold text-accent hover:text-accent-dark underline underline-offset-2 rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    View live ticket
                  </Link>
                </p>
              ) : null}
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
