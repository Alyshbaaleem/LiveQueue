import { QRCodeSVG } from 'qrcode.react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function PrintQrPage() {
  const { business } = useAuth();
  useDocumentTitle(
    business?.name ? `${business.name} — Print QR — QueueFlow` : 'Print QR — QueueFlow',
  );

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const joinUrl =
    business?.slug && business?.joinCode
      ? `${origin}/join/${business.slug}#c=${business.joinCode}`
      : '';

  return (
    <div className="min-h-dvh bg-bg text-text print:bg-surface print:min-h-0">
      <header className="bg-surface border-b border-border print:hidden">
        <div className="max-w-3xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/dashboard"
              className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Back to dashboard
            </Link>
            <Link
              to="/settings"
              className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Settings
            </Link>
          </div>

          <Button variant="primary" size="sm" onClick={() => window.print()}>
            Print
          </Button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 print:max-w-none print:p-0 print:m-0">
        <section
          aria-label="Printable queue QR poster"
          className="bg-surface border border-border rounded-[12px] p-5 sm:p-12 text-center flex flex-col items-center gap-6 print:border-0 print:rounded-none print:p-8"
        >
          <div>
            <h1 className="text-[28px] sm:text-[36px] font-bold text-text leading-tight break-words">
              {business?.name || 'QueueFlow'}
            </h1>
            <p className="text-[18px] sm:text-[22px] font-semibold text-text-secondary mt-2">
              Scan to join the queue
            </p>
          </div>

          {joinUrl ? (
            <>
              <div className="rounded-[12px] border border-border bg-surface p-3 sm:p-5 max-w-full print:border-border">
                <QRCodeSVG
                  value={joinUrl}
                  size={280}
                  bgColor="#FFFFFF"
                  fgColor="#18181B"
                  marginSize={4}
                  title="QR code to join queue"
                  className="w-full max-w-[260px] h-auto print:max-w-[280px]"
                />
              </div>

              <p className="text-[14px] text-text-secondary bg-bg border border-border rounded-[8px] px-4 py-3 break-all max-w-full print:bg-surface">
                {joinUrl}
              </p>
            </>
          ) : (
            <p className="text-[15px] text-text-secondary">
              Join link is unavailable. Check your business settings.
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
