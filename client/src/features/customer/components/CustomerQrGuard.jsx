import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { QrCode, ReceiptText, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import CustomerShell from './CustomerShell.jsx';
import GroupChoiceScreen from './GroupChoiceScreen.jsx';
import SteamingCup from './SteamingCup.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

export default function CustomerQrGuard({ children }) {
  const {
    qrStatus,
    revalidateQrSession,
    orderSessions,
    guestCheck,
    earlierGroup,
  } = useCustomerSession();
  const isAskReady = guestCheck !== 'ask' || earlierGroup !== undefined;
  const isLoading =
    qrStatus === 'loading' || (qrStatus === 'valid' && (guestCheck === 'checking' || !isAskReady));
  const t = useT();
  const [isSlow, setIsSlow] = useState(false);

  // A sleeping server can take a while to wake up, so say so instead of looking stuck
  useEffect(() => {
    if (!isLoading) return undefined;
    setIsSlow(false);
    const timer = window.setTimeout(() => setIsSlow(true), 4000);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  if (qrStatus === 'valid' && guestCheck === 'known') {
    return children;
  }

  if (qrStatus === 'valid' && !isLoading) return <GroupChoiceScreen />;

  if (isLoading) {
    return (
      <CustomerShell>
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 py-16">
          <div className="w-24 h-24 rounded-full bg-primary flex items-center justify-center shadow-lift">
            <SteamingCup size={60} />
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="font-display font-semibold text-[26px] leading-[32px] text-text">
              {t('qr.loadingTitle')}
            </h1>
            <p className="font-sans text-[14px] leading-[22px] text-muted">
              {isSlow ? t('qr.loadingSlow') : t('qr.loadingBody')}
            </p>
          </div>
          <div className="w-full flex flex-col gap-3 mt-4" aria-hidden="true">
            {[0, 1].map((n) => (
              <div key={n} className="w-full bg-surface rounded-lg p-3 flex gap-3 shadow-card">
                <div className="w-[96px] h-[96px] rounded-md skeleton" />
                <div className="flex-1 flex flex-col gap-2 py-1">
                  <div className="h-4 w-2/3 rounded-sm skeleton" />
                  <div className="h-3 w-full rounded-sm skeleton" />
                  <div className="h-3 w-1/2 rounded-sm skeleton" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </CustomerShell>
    );
  }

  const isOffline = qrStatus === 'offline';
  const isSuspendedOrRevoked = qrStatus === 'suspended' || qrStatus === 'revoked';

  const title =
    qrStatus === 'missing'
      ? t('qr.scanTitle')
      : isOffline
        ? t('qr.offline')
        : qrStatus === 'suspended'
          ? t('qr.suspended')
          : qrStatus === 'revoked'
            ? t('qr.revoked')
            : qrStatus === 'table_mismatch'
              ? t('qr.mismatch')
              : t('qr.invalid');

  // Why exactly a code was refused is for the server's log, not for whoever holds the phone
  const message = t(
    qrStatus === 'missing'
      ? 'qr.scanBody'
      : isOffline
        ? 'qr.offlineBody'
        : qrStatus === 'suspended'
          ? 'qr.suspendedBody'
          : qrStatus === 'revoked'
            ? 'qr.revokedBody'
            : 'qr.invalidBody'
  );

  const Icon = isOffline ? RefreshCw : isSuspendedOrRevoked ? ShieldAlert : QrCode;

  return (
    <CustomerShell>
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-5 py-16">
        <motion.div
          initial={{ scale: 0.6, opacity: 0, rotate: -8 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 16 }}
          className={`relative w-24 h-24 rounded-xl flex items-center justify-center shadow-lift ${
            isSuspendedOrRevoked ? 'bg-warning text-danger' : 'bg-primary text-surface'
          }`}
        >
          {qrStatus === 'missing' && (
            <motion.span
              aria-hidden="true"
              className="absolute left-3 right-3 h-0.5 rounded-full bg-mocha"
              animate={{ top: ['22%', '78%', '22%'] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
            />
          )}
          <Icon className="w-11 h-11" strokeWidth={1.6} />
        </motion.div>
        <div className="flex flex-col gap-2 max-w-[320px]">
          <p className="font-sans font-semibold text-[12px] uppercase tracking-[0.14em] text-mocha-deep">
            CafeFlow
          </p>
          <h1 className="font-display font-semibold text-[28px] leading-[34px] text-text">{title}</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted">{message}</p>
        </div>
        {isOffline && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => revalidateQrSession()}
            className="h-12 px-6 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] inline-flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
          >
            <RefreshCw className="w-4 h-4" />
            {t('common.tryAgain')}
          </motion.button>
        )}
        {orderSessions.length > 0 && (
          <Link
            to="/customer/order-tracking"
            className="h-12 px-6 rounded-full bg-secondary text-primary font-sans font-semibold text-[14px] inline-flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
          >
            <ReceiptText className="w-4 h-4" />
            {t('qr.trackRecent')}
          </Link>
        )}
      </div>
    </CustomerShell>
  );
}
