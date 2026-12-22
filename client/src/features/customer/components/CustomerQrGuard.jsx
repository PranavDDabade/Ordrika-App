import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { QrCode, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';

export default function CustomerQrGuard({ children }) {
  const { qrStatus, qrError, revalidateQrSession, orderSessions } = useCustomerSession();
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    if (qrStatus !== 'loading') return undefined;
    setIsSlow(false);
    const timer = window.setTimeout(() => setIsSlow(true), 4000);
    return () => window.clearTimeout(timer);
  }, [qrStatus]);

  if (qrStatus === 'valid') {
    return children;
  }

  if (qrStatus === 'loading') {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
          <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
            <p className="font-sans font-normal text-[12px] leading-[18px] text-primary">
              CAFEFLOW
            </p>
            <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
              Checking your table…
            </h1>
          </header>
          <main className="flex-1 px-6 pb-6 flex flex-col gap-3">
            <div className="w-full bg-surface rounded-lg p-5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full border-2 border-secondary border-t-primary animate-spin shrink-0" />
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                {isSlow
                  ? 'The menu is starting up. This can take up to a minute the first time…'
                  : 'Connecting you to your table’s live menu…'}
              </p>
            </div>
            <div className="w-full bg-surface rounded-lg p-3 flex items-center gap-3">
              <div className="w-16 h-16 rounded-md bg-border/80 animate-pulse shrink-0" />
              <div className="flex-1 h-16 rounded-md bg-border/80 animate-pulse" />
            </div>
          </main>
        </div>
      </div>
    );
  }

  const isOffline = qrStatus === 'offline';
  const isSuspendedOrRevoked = qrStatus === 'suspended' || qrStatus === 'revoked';

  const title =
    qrStatus === 'missing'
      ? 'Scan your table QR'
      : isOffline
        ? 'Connection unavailable'
        : qrStatus === 'suspended'
          ? 'Cafe unavailable'
          : qrStatus === 'revoked'
            ? 'QR code updated'
            : qrStatus === 'table_mismatch'
              ? 'Table mismatch'
              : 'Invalid QR code';

  const message =
    qrStatus === 'missing'
      ? 'Please scan the QR code on your table to start ordering.'
      : qrError || 'Please scan the QR code on your table to start ordering.';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-primary">
            CAFEFLOW
          </p>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {title}
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className={`w-full rounded-lg p-5 flex flex-col items-start gap-3 ${
              isOffline || isSuspendedOrRevoked ? 'bg-warning' : 'bg-surface'
            }`}
          >
            <div className="w-11 h-11 rounded-md bg-secondary/70 flex items-center justify-center text-primary">
              {isOffline ? (
                <RefreshCw className="w-5 h-5" />
              ) : isSuspendedOrRevoked ? (
                <ShieldAlert className="w-5 h-5 text-danger" />
              ) : (
                <QrCode className="w-5 h-5" />
              )}
            </div>

            <p className="font-sans font-normal text-[14px] leading-[22px] text-text">
              {message}
            </p>

            {isOffline && (
              <button
                type="button"
                onClick={() => revalidateQrSession()}
                className="bg-primary text-surface rounded-md px-5 py-2.5 font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Try again
              </button>
            )}
          </motion.section>

          {orderSessions.length > 0 && (
            <Link
              to="/customer/order-tracking"
              className="w-full bg-secondary text-primary rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center"
            >
              Track your recent order
            </Link>
          )}
        </main>
      </div>
    </div>
  );
}
