import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import {
  AlertCircle,
  BellRing,
  CreditCard,
  Download,
  Gift,
  Printer,
  RefreshCw,
  SplitSquareHorizontal,
  Utensils,
} from 'lucide-react';
import {
  isOrderTerminal,
  useCustomerSession,
} from '../../../context/CustomerSessionContext.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { describeRefund, describeWait } from '../../../utils/orderDisplay.js';
import { computeGstSplit, documentKind, downloadReceipt } from '../../../utils/receipt.js';
import OrderActions from '../components/OrderActions.jsx';
import OrderUpiPayment from '../components/OrderUpiPayment.jsx';
import BillLink from '../components/BillLink.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import OrderProgress from '../components/OrderProgress.jsx';
import FeedbackCard from '../components/FeedbackCard.jsx';
import AssistanceSheet from '../components/AssistanceSheet.jsx';
import SteamingCup from '../components/SteamingCup.jsx';
import { EASE_OUT } from '../components/motion.js';
import SplitBillSheet from '../components/SplitBillSheet.jsx';
import { declineMessage } from '../components/orderText.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

const STATUS_KEYS = ['new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'rejected', 'cancelled'];

export default function CustomerLiveTrackingPage() {
  const navigate = useNavigate();
  const {
    cafe,
    activeOrderSession,
    orderSessions,
    focusOrder,
    refreshActiveOrder,
    clearOrderSession,
    socketConnectionState,
    assistanceNotice,
    qrStatus,
    tableSession,
  } = useCustomerSession();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const t = useT();

  const order = activeOrderSession?.order || null;
  const orderNumber = activeOrderSession?.orderNumber;

  const doRefresh = async () => {
    setIsRefreshing(true);
    const fresh = await refreshActiveOrder();
    setLoadError(fresh ? '' : t('track.unreachable'));
    setIsRefreshing(false);
  };

  useEffect(() => {
    if (orderNumber) doRefresh();
  }, [orderNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!activeOrderSession) {
    return (
      <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />}>
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-16">
          <div className="w-20 h-20 rounded-full bg-secondary flex items-center justify-center">
            <Utensils className="w-8 h-8 text-primary" strokeWidth={1.6} />
          </div>
          <h1 className="font-display font-semibold text-[26px] text-text">{t('track.noOrders')}</h1>
          <p className="font-sans text-[14px] text-muted max-w-[260px]">
            {t('track.noOrdersHint')}
          </p>
          <Link to="/customer/menu" className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]">
            {t('common.browseMenu')}
          </Link>
        </div>
      </CustomerShell>
    );
  }

  const isDeclined = order && ['rejected', 'cancelled'].includes(order.status);
  const isTerminal = isOrderTerminal(order);
  const awaitingPayment =
    order?.paymentMethod === 'razorpay' && order?.paymentStatus !== 'Paid' && !isTerminal;
  const statusKey = STATUS_KEYS.includes(order?.status) ? order.status : 'new';
  const copy = {
    title: t(`status.${statusKey}.title`),
    body: ['rejected', 'cancelled'].includes(statusKey) ? '' : t(`status.${statusKey}.body`),
  };
  const splittableOrders = orderSessions
    .filter((s) => s.cafeSlug === activeOrderSession.cafeSlug)
    .map((s) => s.order)
    .filter((o) => o && !['rejected', 'cancelled'].includes(o.status));
  const isCooking = ['accepted', 'preparing'].includes(order?.status);
  const extraLine = order ? describeRefund(order, t) || describeWait(order, t) : '';
  const canCallWaiter = qrStatus === 'valid';

  const footer = (
    <div className="flex items-center gap-2">
      {canCallWaiter && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={() => setSheetOpen(true)}
          className="flex-1 h-14 rounded-full bg-surface text-primary shadow-lift font-sans font-semibold text-[14px] inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <BellRing className="w-4 h-4" />
          {t('track.needHelp')}
        </motion.button>
      )}
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={() => {
          if (isTerminal) clearOrderSession(orderNumber);
          navigate('/customer/menu');
        }}
        className="flex-1 h-14 rounded-full bg-primary text-surface shadow-lift font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
      >
        {isTerminal ? t('track.orderAgain') : t('track.addMore')}
      </motion.button>
    </div>
  );

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />} footer={footer}>
      <div className="flex items-end justify-between gap-3 print:hidden">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">{t('track.title')}</h1>
          <p className="font-sans text-[12px] text-muted inline-flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${socketConnectionState === 'connected' ? 'bg-success' : 'bg-mocha'}`}
              aria-hidden="true"
            />
            {socketConnectionState === 'connected' ? t('track.live') : t('track.auto')}
          </p>
          {tableSession?.participantCount > 1 && (
            <p className="mt-1 font-sans text-[12px] leading-[16px] text-muted max-w-[34ch]">
              {t('session.ownOrders')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={doRefresh}
          disabled={isRefreshing}
          aria-label={t('track.refresh')}
          className="mb-1 w-10 h-10 rounded-full bg-surface shadow-card flex items-center justify-center text-primary disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {orderSessions.length > 1 && (
        <LayoutGroup id="order-tabs">
          <div className="-mx-5 px-5 overflow-x-auto scrollbar-none print:hidden">
            <div className="flex gap-2 w-max">
              {orderSessions.map((s) => {
                const active = Number(s.orderNumber) === Number(orderNumber);
                const terminal = isOrderTerminal(s.order);
                return (
                  <button
                    key={s.orderNumber}
                    type="button"
                    onClick={() => focusOrder(s.orderNumber)}
                    aria-pressed={active}
                    className={`relative px-4 py-2 rounded-full font-sans font-medium text-[13px] whitespace-nowrap ${
                      active ? 'text-surface' : 'bg-surface text-text shadow-card'
                    }`}
                  >
                    {active && (
                      <motion.span layoutId="order-tab-pill" className="absolute inset-0 rounded-full bg-primary" />
                    )}
                    <span className="relative inline-flex items-center gap-1.5">
                      {!terminal && <span className="w-1.5 h-1.5 rounded-full bg-mocha" aria-hidden="true" />}
                      #{s.orderNumber}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </LayoutGroup>
      )}

      {loadError && (
        <p role="status" className="rounded-lg bg-warning px-4 py-2.5 font-sans text-[12px] text-text print:hidden">
          {loadError}
        </p>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={orderNumber}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="flex flex-col gap-4"
        >
          <section
            aria-label={t('aria.orderStatus')}
            aria-live="polite"
            className={`relative overflow-hidden rounded-xl p-5 flex flex-col gap-4 print:hidden ${
              isDeclined ? 'bg-warning ring-1 ring-danger/25' : 'bg-primary'
            }`}
          >
            {!isDeclined && (
              <>
                <span aria-hidden="true" className="absolute -right-12 -top-14 w-44 h-44 rounded-full bg-mocha/25" />
                <span aria-hidden="true" className="absolute right-16 -bottom-20 w-32 h-32 rounded-full bg-mocha/15" />
              </>
            )}
            <div className="relative flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1 min-w-0">
                <span className={`font-sans font-semibold text-[12px] uppercase tracking-[0.12em] ${isDeclined ? 'text-danger' : 'text-secondary/80'}`}>
                  {t('common.order', { n: orderNumber })}
                </span>
                <AnimatePresence mode="wait">
                  <motion.h2
                    key={order?.status || 'loading'}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.3 }}
                    className={`font-display font-semibold text-[26px] leading-[32px] ${isDeclined ? 'text-text' : 'text-surface'}`}
                  >
                    {awaitingPayment ? t('track.waitingPay') : copy.title}
                  </motion.h2>
                </AnimatePresence>
                <p className={`font-sans text-[13px] leading-[19px] ${isDeclined ? 'text-text' : 'text-secondary'}`}>
                  {isDeclined
                    ? declineMessage(order, t)
                    : awaitingPayment
                      ? t('track.waitingPayBody')
                      : order?.statusReason || copy.body}
                </p>
                {extraLine && (
                  <p
                    className={`font-sans font-semibold text-[13px] leading-[19px] pt-1 ${
                      isDeclined ? 'text-text' : 'text-surface'
                    }`}
                  >
                    {extraLine}
                  </p>
                )}
              </div>
              {isDeclined ? (
                <AlertCircle className="w-8 h-8 text-danger shrink-0" />
              ) : isCooking ? (
                <SteamingCup size={60} className="relative shrink-0" />
              ) : null}
            </div>
            {!isDeclined && order && (
              <div className="relative rounded-lg bg-surface px-2 pt-4 pb-3">
                <OrderProgress order={order} />
              </div>
            )}
          </section>

          {awaitingPayment && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              onClick={() => navigate('/customer/checkout?retryPayment=1')}
              className="w-full h-12 rounded-full bg-secondary text-primary font-sans font-semibold text-[14px] inline-flex items-center justify-center gap-2 ring-1 ring-primary/20 print:hidden"
            >
              <CreditCard className="w-4 h-4" />
              {t('confirm.completePay', { amount: formatPaise(order.totalPaise) })}
            </motion.button>
          )}

          <div className="print:hidden flex flex-col gap-3">
            <OrderUpiPayment key={`upi-${order?.orderNumber}`} orderSession={activeOrderSession} />
            <OrderActions key={`actions-${order?.orderNumber}`} orderSession={activeOrderSession} />
          </div>

          <BillLink className="print:hidden" />

          {assistanceNotice && (
            <motion.p
              key={assistanceNotice}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-lg bg-secondary px-4 py-3 font-sans text-[13px] text-primary print:hidden"
              role="status"
            >
              {assistanceNotice}
            </motion.p>
          )}

          {order && (
            <div className="print:hidden empty:hidden">
              <FeedbackCard key={order.orderNumber} session={activeOrderSession} />
            </div>
          )}

          {order && (() => {
            const cafeAddress = order.cafeAddress || cafe?.address || cafe?.location || '';
            const cafePhone = order.cafePhone || cafe?.phone || '';
            const cafeGstin = order.cafeGstin || cafe?.gstin || '';
            const taxRateBps = Number.isInteger(order.taxRateBps)
              ? order.taxRateBps
              : cafe?.orderingPreferences?.taxRateBps || 0;
            const discountTotal =
              Number(order.discountPaise || 0) +
              Number(
                order.loyaltyPointsRedeemed > 0
                  ? order.loyaltyDiscountPaise || order.loyaltyPointsRedeemed * 100
                  : 0
              );
            const gst = computeGstSplit({
              taxPaise: order.taxPaise,
              taxRateBps,
              taxablePaise: Math.max(0, Number(order.subtotalPaise || 0) - discountTotal),
            });
            return (
             <section aria-label={t('track.receipt')} className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3 shadow-card print:shadow-none">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-dashed border-border">
                <div className="flex flex-col min-w-0">
                  <h2 className="font-display font-semibold text-[17px] text-text uppercase tracking-wide">
                    {order.cafeName || cafe?.name || t('track.receipt')}
                  </h2>
                  {cafeAddress && (
                    <span className="font-sans text-[12px] text-muted">{cafeAddress}</span>
                  )}
                  {cafePhone && (
                    <span className="font-sans text-[12px] text-muted">Ph: {cafePhone}</span>
                  )}
                  {cafeGstin && (
                    <span className="font-sans font-semibold text-[12px] text-text mt-0.5">
                      GSTIN: {cafeGstin}
                    </span>
                  )}
                  <span className="font-sans text-[12px] text-muted mt-1">
                    {t(`doc.${documentKind(order)}`, { n: order.invoiceNumber })} · {t('common.order', { n: order.orderNumber })} ·{' '}
                    {t('common.table', { n: order.tableNumber })}
                    {order.createdAt ? ` · ${new Date(order.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 print:hidden shrink-0">
                {splittableOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSplitOpen(true)}
                    aria-label={t('track.splitBill')}
                    title={t('track.splitBill')}
                    className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                  >
                    <SplitSquareHorizontal className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => downloadReceipt(order, cafe)}
                  aria-label={t('track.downloadReceipt')}
                  className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                >
                  <Download className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  aria-label={t('track.printReceipt')}
                  className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary print:hidden"
                >
                  <Printer className="w-4 h-4" />
                </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse font-sans text-[13px]">
                  <thead>
                    <tr className="border-b border-dashed border-border text-muted text-[11px] uppercase tracking-wider">
                      <th className="py-1.5 text-left font-semibold">{t('doc.item')}</th>
                      <th className="py-1.5 text-right font-semibold">{t('doc.price')}</th>
                      <th className="py-1.5 text-center font-semibold w-10">{t('doc.qty')}</th>
                      <th className="py-1.5 text-right font-semibold">{t('bill.total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(order.items || []).map((item, idx) => {
                      const qty = Math.max(1, Number(item.quantity || 1));
                      const unitPaise = Number.isInteger(item.unitPricePaise)
                        ? item.unitPricePaise
                        : Math.round((item.lineTotalPaise || 0) / qty);
                      return (
                        <tr key={`${item.name}-${idx}`} className="align-top border-b border-border/40 last:border-b-0">
                          <td className="py-2 pr-2">
                            <p className="text-text font-medium">{item.name}</p>
                            {item.selectedAddOns?.length > 0 && (
                              <p className="text-muted text-[11px]">+ {item.selectedAddOns.map((a) => a.label).join(', ')}</p>
                            )}
                            {item.specialInstructions && (
                              <p className="text-muted text-[11px] italic">“{item.specialInstructions}”</p>
                            )}
                          </td>
                          <td className="py-2 text-right whitespace-nowrap text-muted tabular">
                            {formatPaise(unitPaise)}
                          </td>
                          <td className="py-2 text-center whitespace-nowrap text-text tabular">
                            {qty}
                          </td>
                          <td className="py-2 text-right whitespace-nowrap text-text tabular">
                            {formatPaise(item.lineTotalPaise)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="pt-3 border-t border-dashed border-border flex flex-col gap-1.5 font-sans text-[13px]">
                <div className="flex justify-between text-muted">
                  <span>{t('doc.subtotal')}</span>
                  <span className="tabular text-text">{formatPaise(order.subtotalPaise)}</span>
                </div>
                {order.discountPaise > 0 && (
                  <div className="flex justify-between text-success">
                    <span>{t('bill.coupon', { code: order.couponCode })}</span>
                    <span className="tabular">−{formatPaise(order.discountPaise)}</span>
                  </div>
                )}
                {order.loyaltyPointsRedeemed > 0 && (
                  <div className="flex justify-between text-success">
                    <span>{t('bill.points', { n: order.loyaltyPointsRedeemed })}</span>
                    <span className="tabular">−{formatPaise(order.loyaltyDiscountPaise || order.loyaltyPointsRedeemed * 100)}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted">
                  <span>CGST ({gst.cgstRateLabel})</span>
                  <span className="tabular text-text">{formatPaise(gst.cgstPaise)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>SGST ({gst.sgstRateLabel})</span>
                  <span className="tabular text-text">{formatPaise(gst.sgstPaise)}</span>
                </div>
                <div className="flex justify-between items-baseline font-semibold text-[15px] text-text pt-2 border-t border-dashed border-border">
                  <span className="font-normal text-[12px] text-muted">
                    {order.upi?.chosen
                      ? 'UPI'
                      : t(order.paymentMethod === 'pay_at_counter' ? 'pay.methodCounter' : 'pay.methodOnline')}{' '}
                    · {t(`pay.status.${order.paymentStatus}`)}
                  </span>
                  <span className="tabular">{t('bill.total')}: {formatPaise(order.totalPaise)}</span>
                </div>
                {order.loyaltyPointsEarned > 0 && (
                  <p className="mt-1 self-start inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-[12px] font-semibold text-primary">
                    <Gift className="w-3.5 h-3.5" />
                    {t('loyalty.earned', { n: order.loyaltyPointsEarned })}
                  </p>
                )}
              </div>
            </section>
            );
          })()}
        </motion.div>
      </AnimatePresence>

      <AssistanceSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
      <SplitBillSheet
        open={splitOpen}
        onClose={() => setSplitOpen(false)}
        orders={splittableOrders}
        cafeName={order?.cafeName || ''}
      />
    </CustomerShell>
  );
}
