import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, Check, CreditCard, Download, Loader2, PlusCircle, Printer, Receipt, RefreshCw, Users } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import {
  claimBillUpi,
  getTableBill,
  refreshBillPayment,
  startBillPayment,
  verifyBillPayment,
} from '../../../services/customerService.js';
import { openRazorpayCheckout } from '../../../services/paymentService.js';
import { cafeUpi, paymentMethodsSetting } from '../utils/paymentOptions.js';
import UpiPayPanel from '../components/UpiPayPanel.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { computeGstSplit, documentKind, downloadTableBill, printTableBill } from '../../../utils/receipt.js';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import { guestLabel } from '../../../i18n/guestText.js';
import BillingPartyModal from '../components/BillingPartyModal.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';


const BILL_BUTTON_KEYS = {
  idle: 'billPage.bring',
  submitting: 'billPage.calling',
  pending: 'billPage.bringing',
  acknowledged: 'billPage.onTheWay',
};

function BillContent() {
  const {
    cafe,
    qrCredentials,
    table,
    tableSession,
    participantToken,
    openOrderSessions,
    socketConnectionState,
    assistanceByType,
    assistanceNotice,
    lastUpiUpdate,
    requestAssistance,
    refreshCafeSettings,
    switchBillingParty,
    ensureTableParticipant,
  } = useCustomerSession();

  const t = useT();
  const [bill, setBill] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // idle | opening | verifying | paid
  const [payState, setPayState] = useState('idle');
  const [payNotice, setPayNotice] = useState('');
  const [partyModalOpen, setPartyModalOpen] = useState(false);
  const [creatingBill, setCreatingBill] = useState(false);
  const methods = paymentMethodsSetting(cafe);
  const onlineAllowed = methods !== 'counter';
  const counterAllowed = methods !== 'online';
  // The cafe's own UPI ID replaces the platform's Razorpay checkout: money goes straight to the cafe
  const upi = cafeUpi(cafe);
  const razorpayOnline = onlineAllowed && !upi;
  const activePartyId = tableSession?.billingParty?.id || bill?.billingParty?.id || '';
  const billCreds = qrCredentials
    ? { ...qrCredentials, participantToken: participantToken || '' }
    : null;

  // How the bill can be paid comes from the owner's settings, which may have changed since the scan
  useEffect(() => {
    refreshCafeSettings?.();
  }, [refreshCafeSettings]);

  const loadBill = useCallback(async () => {
    if (!billCreds?.cafeSlug || !billCreds?.qrToken) return;
    setLoading(true);
    // The bill is the group's, so this phone needs its place in the group first
    if (!billCreds.participantToken && tableSession?.status !== 'closed') {
      const token = await ensureTableParticipant();
      if (!token) {
        setError(t('billPage.loadError'));
        setLoading(false);
      }
      return;
    }
    try {
      const next = await getTableBill(billCreds);
      setBill(next);
      if (next?.billingParty?.isPaidLocked) setPayState('paid');
      else if (payState === 'paid' && (next?.orders || []).length > 0) setPayState('idle');
      setError('');
    } catch (err) {
      setError(err?.message || t('billPage.loadError'));
    } finally {
      setLoading(false);
    }
  }, [billCreds?.cafeSlug, billCreds?.qrToken, billCreds?.participantToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload when this billing party's orders or party membership change
  const ordersKey = `${activePartyId}|${openOrderSessions
    .map((s) => `${s.orderNumber}:${s.order?.status}:${s.order?.paymentStatus}`)
    .join('|')}`;
  useEffect(() => {
    loadBill();
  }, [loadBill, ordersKey]);

  // A payment made just before the page was closed shows up here when the guest comes back
  useEffect(() => {
    if (!razorpayOnline || !billCreds?.qrToken || !billCreds.participantToken) return;
    refreshBillPayment(billCreds)
      .then((result) => {
        if (result?.changed) {
          setBill(result.bill);
          setPayState('paid');
        }
      })
      .catch(() => {});
  }, [razorpayOnline, billCreds?.qrToken, billCreds?.participantToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Staff checked a UPI payment for THIS billing party: show the new state
  useEffect(() => {
    if (!lastUpiUpdate) return;
    if (lastUpiUpdate.billingPartyId && activePartyId && String(lastUpiUpdate.billingPartyId) !== String(activePartyId)) {
      return;
    }
    if (lastUpiUpdate.status === 'confirmed') setPayState('paid');
    loadBill();
  }, [lastUpiUpdate, activePartyId, loadBill]);

  const submitUpi = async (reference) => {
    const result = await claimBillUpi(billCreds, reference);
    if (result?.bill) setBill(result.bill);
  };

  const payOnline = async () => {
    if (payState === 'opening' || payState === 'verifying') return;
    setPayNotice('');
    setPayState('opening');
    let checkout;
    try {
      checkout = await startBillPayment(billCreds);
    } catch (err) {
      setPayState('idle');
      setPayNotice(err?.message || t('billPage.notCompleted'));
      loadBill();
      if (err?.status === 409) refreshCafeSettings?.();
      return;
    }
    let response;
    try {
      response = await openRazorpayCheckout({
        ...checkout,
        description: t('common.table', { n: checkout.tableNumber }),
      });
    } catch (modalErr) {
      // The window can be closed after a UPI app has already taken the money
      const result = await refreshBillPayment(billCreds).catch(() => null);
      if (result?.changed) {
        setBill(result.bill);
        setPayState('paid');
        return;
      }
      setPayState('idle');
      setPayNotice(modalErr?.code === 'MODAL_DISMISSED' ? t('billPage.notCompleted') : modalErr?.message || t('billPage.notCompleted'));
      return;
    }
    setPayState('verifying');
    try {
      const result = await verifyBillPayment(billCreds, response);
      if (result?.bill) setBill(result.bill);
      setPayState('paid');
    } catch (err) {
      setPayState('idle');
      setPayNotice(err?.status === 409 ? t('billPage.stillConfirming') : err?.message || t('billPage.notCompleted'));
    }
  };

  // Other guests at the table may order too; their orders only show up on a refresh
  useEffect(() => {
    const timer = window.setInterval(loadBill, socketConnectionState === 'connected' ? 30000 : 15000);
    return () => window.clearInterval(timer);
  }, [loadBill, socketConnectionState]);

  const billState = assistanceByType?.bill || 'idle';
  const orders = bill?.orders || [];
  const tableLabel = table?.number ? t('common.table', { n: table.number }) : t('checkout.yourTable');

  const paying = payState === 'opening' || payState === 'verifying';
  const callButton = (primary) => (
    <motion.button
      type="button"
      whileTap={{ scale: 0.98 }}
      disabled={billState === 'submitting' || billState === 'pending' || paying}
      onClick={() => requestAssistance('bill')}
      className={`w-full rounded-full px-6 flex items-center justify-center gap-2 font-sans font-semibold disabled:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2 ${
        primary
          ? 'h-14 bg-primary text-surface shadow-lift text-[15px]'
          : 'h-12 bg-surface text-primary border border-border text-[14px]'
      }`}
    >
      {billState === 'pending' || billState === 'acknowledged' ? (
        <Check className="w-4 h-4" />
      ) : (
        <BellRing className="w-4 h-4" />
      )}
      {counterAllowed
        ? t(BILL_BUTTON_KEYS[billState] || BILL_BUTTON_KEYS.idle)
        : billState === 'idle'
          ? t('billPage.callWaiter')
          : t(BILL_BUTTON_KEYS[billState])}
    </motion.button>
  );

  const footer =
    orders.length > 0 ? (
      <div className="flex flex-col gap-2">
        {razorpayOnline && (
          <motion.button
            type="button"
            whileTap={{ scale: paying ? 1 : 0.98 }}
            disabled={paying}
            onClick={payOnline}
            className="w-full h-14 rounded-full bg-primary text-surface shadow-lift px-6 flex items-center justify-center gap-2 font-sans font-semibold text-[15px] disabled:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
          >
            {paying ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
            {payState === 'opening'
              ? t('billPage.opening')
              : payState === 'verifying'
                ? t('billPage.verifying')
                : t('billPage.payOnline', { amount: formatPaise(bill.totalPaise) })}
          </motion.button>
        )}
        {callButton(!razorpayOnline && !upi)}
        <p className="text-center font-sans text-[11px] leading-[16px] text-muted">
          {counterAllowed ? t('billPage.orCounter', { table: tableLabel }) : t('billPage.onlineOnly')}
        </p>
      </div>
    ) : null;

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />} footer={footer}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">{t('billPage.title')}</h1>
          <p className="font-sans text-[13px] text-muted">
            {bill?.billingParty?.name || tableSession?.billingParty?.name
              ? `${guestLabel(bill?.billingParty?.name || tableSession?.billingParty?.name, t)} · ${tableLabel}`
              : t('billPage.subtitle', { table: tableLabel })}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {tableSession?.status === 'active' && (
            <button
              type="button"
              onClick={() => setPartyModalOpen(true)}
              className="h-10 px-3 rounded-full bg-surface text-primary shadow-card font-sans font-semibold text-[12px] inline-flex items-center gap-1.5"
            >
              <Users className="w-3.5 h-3.5" />
              {t('party.group')}
            </button>
          )}
          <button
            type="button"
            onClick={loadBill}
            aria-label={t('billPage.refresh')}
            className="w-10 h-10 shrink-0 rounded-full bg-surface text-primary shadow-card flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <BillingPartyModal open={partyModalOpen} onClose={() => setPartyModalOpen(false)} />

      <AnimatePresence>
        {error && (
          <motion.p
            role="alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
          >
            {error}
          </motion.p>
        )}
        {payNotice && (
          <motion.p
            key={`pay-${payNotice}`}
            role="alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
          >
            {payNotice}
          </motion.p>
        )}
        {(payState === 'paid' || bill?.billingParty?.isPaidLocked) && orders.length === 0 && (
          <motion.div
            key="paid"
            role="status"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-lg bg-secondary px-4 py-3 flex flex-col gap-2.5"
          >
            <p className="font-sans font-semibold text-[14px] text-primary flex items-center gap-2">
              <Check className="w-4 h-4" /> {t('billPage.paid')}
            </p>
            {bill?.billingParty?.isPaidLocked && <button
              type="button"
              disabled={creatingBill}
              onClick={async () => {
                setCreatingBill(true);
                await switchBillingParty({ mode: 'new_bill', kind: 'group' });
                setCreatingBill(false);
                setPayState('idle');
              }}
              className="self-start h-9 px-4 rounded-full bg-primary text-surface font-sans font-semibold text-[12px] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              {creatingBill ? t('party.starting') : t('party.startNewToOrder')}
            </button>}
          </motion.div>
        )}
        {assistanceNotice && billState !== 'idle' && (
          <motion.p
            key={assistanceNotice}
            role="status"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-lg bg-secondary px-4 py-3 font-sans text-[13px] text-primary"
          >
            {assistanceNotice}
          </motion.p>
        )}
      </AnimatePresence>

      {loading && !bill ? (
        <div className="flex flex-col gap-3" aria-hidden="true">
          {[0, 1].map((n) => (
            <div key={n} className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2 shadow-card">
              <div className="h-4 w-1/3 rounded-sm skeleton" />
              <div className="h-3 w-full rounded-sm skeleton" />
              <div className="h-3 w-2/3 rounded-sm skeleton" />
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-12">
          <div className="w-20 h-20 rounded-full bg-secondary flex items-center justify-center">
            <Receipt className="w-8 h-8 text-primary" strokeWidth={1.6} />
          </div>
          <h2 className="font-display font-semibold text-[22px] text-text">{t('billPage.emptyTitle')}</h2>
          <p className="font-sans text-[14px] text-muted max-w-[260px]">
            {t('billPage.emptyBody')}
          </p>
          <Link
            to="/customer/menu"
            className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]"
          >
            {t('common.browseMenu')}
          </Link>
        </div>
      ) : (
        <>
          <motion.ul
            variants={listContainer}
            initial="initial"
            animate="animate"
            className="flex flex-col gap-3"
            aria-label={t('billPage.ordersAria')}
          >
            {orders.map((order) => (
              <motion.li
                key={order.orderNumber}
                variants={listItem}
                className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2.5 shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans font-semibold text-[14px] text-text tabular">
                    {t('common.order', { n: order.orderNumber })}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-secondary font-sans font-semibold text-[11px] text-primary">
                    {t(`stage.${order.status}`)}
                  </span>
                </div>
                <ul className="flex flex-col gap-1.5">
                  {order.items.map((item, idx) => (
                    <li
                      key={`${order.orderNumber}-${idx}`}
                      className="flex items-start justify-between gap-3 font-sans text-[13px] leading-[19px]"
                    >
                      <div className="min-w-0">
                        <p className="text-text">
                          <span className="font-semibold tabular">{item.quantity}×</span> {item.name}
                        </p>
                        {item.selectedAddOns?.length > 0 && (
                          <p className="text-muted text-[12px]">
                            + {item.selectedAddOns.map((a) => a.label).join(', ')}
                          </p>
                        )}
                      </div>
                      <span className="text-text whitespace-nowrap tabular">
                        {formatPaise(item.lineTotalPaise)}
                      </span>
                    </li>
                  ))}
                </ul>
              </motion.li>
            ))}
          </motion.ul>

          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.15, ease: EASE_OUT }}
            aria-label={t('bill.total')}
            className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3 shadow-card"
          >
            {(() => {
              const cafeName = bill?.cafeName || cafe?.name || 'CafeFlow';
              const cafeAddress = bill?.cafeAddress || cafe?.address || cafe?.location || '';
              const cafePhone = bill?.cafePhone || cafe?.phone || '';
              const cafeGstin = bill?.cafeGstin || cafe?.gstin || '';
              const taxRateBps = Number.isInteger(bill?.taxRateBps)
                ? bill.taxRateBps
                : cafe?.orderingPreferences?.taxRateBps || 0;
              const taxablePaise = Math.max(
                0,
                Number(bill.subtotalPaise || 0) - Number(bill.discountPaise || 0)
              );
              const gst = computeGstSplit({
                taxPaise: bill.taxPaise,
                taxRateBps,
                taxablePaise,
              });
              return (
                <>
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-dashed border-border">
                    <div className="min-w-0">
                      <p className="font-display font-semibold text-[16px] text-text uppercase tracking-wide">
                        {cafeName}
                      </p>
                      {cafeAddress && (
                        <p className="font-sans text-[12px] text-muted">{cafeAddress}</p>
                      )}
                      {cafePhone && (
                        <p className="font-sans text-[12px] text-muted">Ph: {cafePhone}</p>
                      )}
                      {cafeGstin && (
                        <p className="font-sans font-semibold text-[12px] text-text mt-0.5">
                          GSTIN: {cafeGstin}
                        </p>
                      )}
                      <p className="font-sans text-[11px] text-muted mt-1">
                        {t(`doc.${documentKind({ paymentStatus: bill.upiPayment?.status === 'confirmed' ? 'Paid' : 'Pending' })}`)} ·{' '}
                        {orders.map((o) => `#${o.orderNumber}`).join(', ')} · {tableLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => downloadTableBill(bill, cafe)}
                        aria-label={t('track.downloadReceipt')}
                        title={t('track.downloadReceipt')}
                        className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => printTableBill(bill, cafe)}
                        aria-label={t('track.printReceipt')}
                        title={t('track.printReceipt')}
                        className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 font-sans text-[13px]">
                    <div className="flex items-center justify-between text-muted">
                      <span>{t('doc.subtotal')}</span>
                      <span className="text-text tabular">{formatPaise(bill.subtotalPaise)}</span>
                    </div>
                    {bill.discountPaise > 0 && (
                      <div className="flex items-center justify-between text-success">
                        <span>{t('billPage.discounts')}</span>
                        <span className="tabular">−{formatPaise(bill.discountPaise)}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-muted">
                      <span>CGST ({gst.cgstRateLabel})</span>
                      <span className="text-text tabular">{formatPaise(gst.cgstPaise)}</span>
                    </div>
                    <div className="flex items-center justify-between text-muted">
                      <span>SGST ({gst.sgstRateLabel})</span>
                      <span className="text-text tabular">{formatPaise(gst.sgstPaise)}</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-dashed border-border flex items-center justify-between">
                    <span className="font-sans font-semibold text-[15px] text-text">
                      {orders.length === 1
                        ? t('billPage.totalOne')
                        : t('billPage.totalMany', { n: orders.length })}
                    </span>
                    <span className="font-display font-semibold text-[22px] text-text tabular">
                      {formatPaise(bill.totalPaise)}
                    </span>
                  </div>
                </>
              );
            })()}
          </motion.section>

          {upi && (
            <UpiPayPanel
              upi={upi}
              amountPaise={bill.totalPaise}
              note={`${cafe?.name ? `${cafe.name} ` : ''}${tableLabel}`}
              claim={bill.upiPayment}
              onSubmit={submitUpi}
            />
          )}
        </>
      )}
    </CustomerShell>
  );
}

export default function CustomerBillPage() {
  return (
    <CustomerQrGuard>
      <BillContent />
    </CustomerQrGuard>
  );
}
