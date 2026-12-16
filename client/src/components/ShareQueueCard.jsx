import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Link } from 'react-router';
import { Button } from './Button';
import { Card } from './Card';

export function ShareQueueCard({ slug, joinCode }) {
  const [copyStatus, setCopyStatus] = useState(null);
  const timerRef = useRef(null);
  const lastMsgRef = useRef('');

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!slug || !joinCode) {
    return null;
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const joinUrl = `${origin}/join/${slug}#c=${joinCode}`;

  async function handleCopy() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    let ok = false;
    try {
      await navigator.clipboard.writeText(joinUrl);
      ok = true;
    } catch {
      ok = false;
    }

    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastMsgRef.current) {
      message += '\u00A0';
    }
    lastMsgRef.current = message;
    setCopyStatus({ ok, message });

    timerRef.current = setTimeout(() => {
      setCopyStatus(null);
    }, 2500);
  }

  return (
    <Card title="Share your queue" titleId="share-queue-heading">
      <div className="flex flex-col gap-3">
        <div className="flex justify-center rounded-[8px] border border-border bg-surface p-3">
          <QRCodeSVG
            value={joinUrl}
            size={144}
            bgColor="#FFFFFF"
            fgColor="#18181B"
            marginSize={2}
            title="QR code to join queue"
          />
        </div>

        <p className="text-[13px] text-text-secondary bg-bg border border-border rounded-[8px] p-2.5 break-all">
          {joinUrl}
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" onClick={handleCopy}>
            Copy
          </Button>
          <Link
            to="/print-qr"
            className="inline-flex items-center justify-center min-h-[36px] px-3 py-1.5 rounded-[8px] border border-border bg-surface text-[14px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Print QR
          </Link>
          <span
            role="status"
            className={`text-[13px] font-semibold ${
              copyStatus?.ok === false ? 'text-error' : 'text-accent-dark'
            }`}
          >
            {copyStatus?.message || ''}
          </span>
        </div>
      </div>
    </Card>
  );
}
