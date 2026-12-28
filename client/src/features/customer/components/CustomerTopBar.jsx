import { guestLabel } from '../../../i18n/guestText.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, ChevronLeft, PauseCircle, ReceiptText, Users } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import AssistanceSheet from './AssistanceSheet.jsx';
import BillingPartyModal from './BillingPartyModal.jsx';
import CafeLogo from './CafeLogo.jsx';
import LanguageSwitch from './LanguageSwitch.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

/**
 * Sticky top bar: back link or cafe/table identity, plus quick actions for
 * calling a waiter and jumping to this table's orders. Gains a hairline once scrolled.
 */
export default function CustomerTopBar({ backTo, backLabel, showActions = true }) {
  const { cafe, table, openOrderSessions, assistanceByType, tableSession } = useCustomerSession();
  const t = useT();
  const [scrolled, setScrolled] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [partyModalOpen, setPartyModalOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const cafeName = cafe?.name || 'CafeFlow';
  const tableText = table?.number ? t('common.table', { n: table.number }) : null;
  const openCount = openOrderSessions?.length || 0;
  // Who this phone is at the table, and how many phones joined the table's session
  const sessionActive = tableSession?.status === 'active' && tableSession.participant;
  const party = tableSession?.billingParty;
  const sessionText = sessionActive
    ? [
        guestLabel(party?.name, t) || t('session.you', { label: guestLabel(tableSession.participant.label, t) }),
        party?.joinCode ? `${t('group.code')}: ${party.joinCode}` : null,
        tableSession.participantCount > 1
          ? t('session.people', { n: tableSession.participantCount })
          : t('session.onePerson'),
      ]
        .filter(Boolean)
        .join(' · ')
    : null;
  const sessionNotice =
    tableSession?.status === 'closing'
      ? t('session.closingNote')
      : tableSession?.status === 'closed'
        ? t('session.closedNote')
        : null;
  const hasPendingAssistance = Object.values(assistanceByType || {}).some(
    (s) => s === 'pending' || s === 'submitting'
  );

  return (
    <>
      <header
        className={`sticky top-0 z-30 w-full px-5 pt-4 pb-3 flex items-center justify-between gap-3 transition-[background-color,box-shadow] duration-300 ${
          scrolled ? 'bg-background/90 backdrop-blur-md shadow-[0_1px_0_rgba(42,30,23,0.08)]' : 'bg-background'
        }`}
      >
        {backTo ? (
          <Link
            to={backTo}
            className="group inline-flex items-center gap-1 -ml-2 pl-1 pr-3 py-2 rounded-full font-sans font-medium text-[14px] text-text hover:bg-secondary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronLeft className="w-5 h-5 transition-transform group-hover:-translate-x-0.5" />
            {backLabel || t('common.back')}
          </Link>
        ) : (
          <div className="min-w-0 flex items-center gap-2.5">
            <CafeLogo cafe={cafe} size={38} />
            <div className="min-w-0 flex flex-col">
              <span className="font-display font-semibold text-[18px] leading-[24px] text-text truncate">
                {cafeName}
              </span>
              {tableText && (
                <span className="font-sans text-[12px] leading-[16px] text-muted truncate">
                  {tableText}
                  {table?.area ? ` · ${table.area}` : ''}
                </span>
              )}
              {sessionText && (
                <button
                  type="button"
                  onClick={() => setPartyModalOpen(true)}
                  data-testid="table-session-chip"
                  className="mt-0.5 inline-flex items-start gap-1 text-left font-sans text-[11px] leading-[14px] text-primary hover:underline focus:outline-none"
                >
                  <Users className="w-3 h-3 mt-px shrink-0" aria-hidden="true" />
                  <span>{sessionText}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {showActions && (
          <div className="flex items-center gap-2 shrink-0">
            {!backTo && <LanguageSwitch />}
            {backTo && tableText && (
              <span className="hidden min-[360px]:inline-flex px-2.5 py-1 rounded-full bg-secondary font-sans font-medium text-[12px] text-primary">
                {tableText}
              </span>
            )}
            <AnimatePresence>
              {openCount > 0 && (
                <motion.div
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                >
                  <Link
                    to="/customer/order-tracking"
                    aria-label={t('assist.yourOrders', { n: openCount })}
                    className="relative w-10 h-10 rounded-full bg-surface shadow-card flex items-center justify-center text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <ReceiptText className="w-[18px] h-[18px]" />
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-mocha-deep text-surface font-sans font-bold text-[10px] leading-[18px] text-center">
                      {openCount}
                    </span>
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => setSheetOpen(true)}
              aria-label={t('assist.callAria')}
              className="relative w-10 h-10 rounded-full bg-primary text-surface shadow-card flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
            >
              {hasPendingAssistance && (
                <span className="absolute inset-0 rounded-full bg-primary animate-pulse-ring" aria-hidden="true" />
              )}
              <BellRing className="w-[18px] h-[18px] relative" />
            </motion.button>
          </div>
        )}
      </header>
      <AnimatePresence>
        {sessionNotice && (
          <motion.div
            key={tableSession?.status}
            role="status"
            data-testid="table-session-notice"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mx-5 mb-2 px-3.5 py-2.5 rounded-2xl bg-secondary flex items-start gap-2 font-sans text-[13px] leading-[18px] text-text"
          >
            <PauseCircle className="w-4 h-4 mt-px shrink-0 text-primary" aria-hidden="true" />
            <span>{sessionNotice}</span>
          </motion.div>
        )}
      </AnimatePresence>
      <AssistanceSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
      <BillingPartyModal open={partyModalOpen} onClose={() => setPartyModalOpen(false)} />
    </>
  );
}
