import { Link, useParams } from 'react-router';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { StatusBadge } from '../components/StatusBadge';
import { TERMINAL_TICKET_STATUSES } from '../hooks/publicTicketStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePublicTicket } from '../hooks/usePublicTicket';

function getTerminalMessage(status) {
  if (status === 'cancelled') {
    return 'This ticket was cancelled.';
  }
  if (status === 'no_show') {
    return 'This ticket was marked as no-show.';
  }
  return 'This ticket is completed.';
}

export function TicketPage() {
  const { slug } = useParams();
  const {
    ticket,
    missingToken,
    initialLoading,
    refreshing,
    loadError,
    socketStatus,
    nearNotified,
    fetchTicket,
  } = usePublicTicket({ slug });

  useDocumentTitle(
    ticket?.tokenNumber ? `Ticket #${ticket.tokenNumber} — QueueFlow` : 'Live Ticket — QueueFlow',
  );

  const joinPath = `/join/${encodeURIComponent(slug || '')}`;
  const isTerminal = ticket && TERMINAL_TICKET_STATUSES.has(ticket.status);

  return (
    <div className="min-h-dvh bg-bg text-text flex flex-col">
      <header className="bg-surface border-b border-border">
        <div className="max-w-md mx-auto w-full px-4 py-4 flex items-center justify-between gap-4">
          <h1 className="text-[18px] font-bold text-text">QueueFlow</h1>

          {!missingToken && !initialLoading ? (
            <span
              role="status"
              aria-live="polite"
              className={`text-[14px] font-semibold ${
                socketStatus === 'live' ? 'text-accent' : 'text-text-secondary'
              }`}
            >
              {socketStatus === 'live' ? '● Live' : 'Reconnecting...'}
            </span>
          ) : null}
        </div>
      </header>

      <main className="max-w-md mx-auto w-full px-4 py-6 flex-1 flex flex-col gap-4">
        {initialLoading ? (
          <Card>
            <p role="status" className="text-[15px] text-text-secondary">
              Loading your ticket...
            </p>
          </Card>
        ) : missingToken ? (
          <Card>
            <h2 className="text-[18px] font-bold text-text">
              No active ticket found
            </h2>
            <p className="text-[14px] text-text-secondary mt-2">
              Your ticket may have finished or expired, or none was saved on this
              device.
            </p>
            <div className="mt-5">
              <Link
                to={joinPath}
                className="inline-flex items-center justify-center w-full min-h-[44px] px-4 py-2 rounded-[8px] bg-accent text-surface text-[15px] font-semibold hover:bg-accent-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Back to join page
              </Link>
            </div>
          </Card>
        ) : loadError && !ticket ? (
          <Card className="border-error">
            <p role="alert" className="text-[15px] font-semibold text-error">
              {loadError}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={refreshing}
                onClick={() => fetchTicket({ background: false })}
              >
                {refreshing ? 'Retrying...' : 'Retry'}
              </Button>
              <Link
                to={joinPath}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Back to join page
              </Link>
            </div>
          </Card>
        ) : ticket ? (
          <>
            {loadError ? (
              <Card className="border-error">
                <div className="flex items-center justify-between gap-3">
                  <p role="alert" className="text-[14px] font-semibold text-error">
                    {loadError}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={refreshing}
                    onClick={() => fetchTicket({ background: true })}
                  >
                    {refreshing ? 'Retrying...' : 'Retry'}
                  </Button>
                </div>
              </Card>
            ) : null}

            {nearNotified && ticket.status === 'waiting' ? (
              <div
                role="status"
                className="rounded-[12px] border border-accent bg-accent-tint p-4 text-[15px] font-semibold text-accent-dark"
              >
                You are almost up. Please come to reception
              </div>
            ) : null}

            {ticket.status === 'serving' ? (
              <div
                role="status"
                className="rounded-[12px] border border-accent bg-accent-tint p-4 text-[18px] font-bold text-accent-dark"
              >
                It is your turn
              </div>
            ) : null}

            <Card title="Your ticket" titleId="your-ticket-heading">
              <div
                aria-live="polite"
                aria-atomic="true"
                className="flex items-center justify-between gap-3"
              >
                <p className="text-[64px] font-bold leading-none text-text tracking-tight">
                  #{ticket.tokenNumber}
                </p>
                <StatusBadge status={ticket.status} />
              </div>

              {ticket.status === 'waiting' ? (
                <div className="mt-6 grid grid-cols-2 gap-3">
                  <div className="rounded-[8px] border border-border bg-bg p-3">
                    <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                      People ahead
                    </p>
                    <p className="text-[24px] font-bold text-text mt-1">
                      {ticket.positionAhead ?? 0}
                    </p>
                  </div>

                  <div className="rounded-[8px] border border-border bg-bg p-3">
                    <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                      Estimated wait
                    </p>
                    <p className="text-[24px] font-bold text-text mt-1">
                      ~{ticket.estimatedWaitMinutes ?? 0} min
                    </p>
                  </div>
                </div>
              ) : null}

              {isTerminal ? (
                <div className="mt-6 pt-4 border-t border-border">
                  <p className="text-[14px] text-text-secondary mb-4">
                    {getTerminalMessage(ticket.status)}
                  </p>
                  <Link
                    to={joinPath}
                    className="inline-flex items-center justify-center w-full min-h-[44px] px-4 py-2 rounded-[8px] bg-accent text-surface text-[15px] font-semibold hover:bg-accent-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Join again
                  </Link>
                </div>
              ) : null}
            </Card>
          </>
        ) : null}
      </main>
    </div>
  );
}
