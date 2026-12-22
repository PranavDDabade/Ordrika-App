import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import {
  AlertCircle,
  BellRing,
  CreditCard,
  Download,
  Printer,
  RefreshCw,
  Utensils,
} from 'lucide-react';
import {
  isOrderTerminal,
  useCustomerSession,
} from '../../../context/CustomerSessionContext.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { describeRefund, describeWait } from '../../../utils/orderDisplay.js';
import { downloadReceipt } from '../../../utils/receipt.js';
import OrderActions from '../components/OrderActions.jsx';
import BillLink from '../components/BillLink.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import OrderProgress from '../components/OrderProgress.jsx';
import FeedbackCard from '../components/FeedbackCard.jsx';
import AssistanceSheet from '../components/AssistanceSheet.jsx';
import SteamingCup from '../components/SteamingCup.jsx';
import { EASE_OUT } from '../components/motion.js';

const STATUS_COPY = {
  new: { title: 'Order received', body: 'The kitchen will confirm it in a moment.' },
  accepted: { title: 'Kitchen accepted', body: 'Your order is next in line.' },
  preparing: { title: 'Cooking now', body: 'Freshly made, just for you.' },
  ready: { title: 'Ready at the pass', body: 'Your waiter is bringing it over.' },
  served: { title: 'Enjoy your meal', body: 'Served at your table. Bon appétit!' },
  completed: { title: 'All done', body: 'Thanks for dining with us.' },
  rejected: { title: 'Order rejected', body: '' },
  cancelled: { title: 'Order cancelled', body: '' },
};

export default function CustomerLiveTrackingPage() {
  const navigate = useNavigate();
  const {
    activeOrderSession,
    orderSessions,
    focusOrder,
    refreshActiveOrder,
    clearOrderSession,
    socketConnectionState,
    assistanceNotice,
    qrStatus,
  } = useCustomerSession();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);

  const order = activeOrderSession?.order || null;
  const orderNumber = activeOrderSession?.orderNumber;

  const doRefresh = async () => {
    setIsRefreshing(true);
    const fresh = await refreshActiveOrder();
    setLoadError(fresh ? '' : 'Couldn’t reach the cafe. Showing the last known status.');
    setIsRefreshing(false);
  };

  useEffect(() => {
    if (orderNumber) doRefresh();
  }, [orderNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!activeOrderSession) {
    return (
      <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel="Menu" />}>
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-16">
          <div className="w-20 h-20 rounded-full bg-secondary flex items-center justify-center">
            <Utensils className="w-8 h-8 text-primary" strokeWidth={1.6} />
          </div>
          <h1 className="font-display font-semibold text-[26px] text-text">No orders yet</h1>
          <p className="font-sans text-[14px] text-muted max-w-[260px]">
            Once you order, you can follow it live from kitchen to table right here.
          </p>
          <Link to="/customer/menu" className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]">
            Browse the menu
          </Link>
        </div>
      </CustomerShell>
    );
  }

  const isDeclined = order && ['rejected', 'cancelled'].includes(order.status);
  const isTerminal = isOrderTerminal(order);
  const awaitingPayment =
    order?.paymentMethod === 'razorpay' && order?.paymentStatus !== 'Paid' && !isTerminal;
  const copy = STATUS_COPY[order?.status] || STATUS_COPY.new;
  const isCooking = ['accepted', 'preparing'].includes(order?.status);
  const extraLine = order ? describeRefund(order) || describeWait(order) : '';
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
          Need help?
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
        {isTerminal ? 'Order again' : 'Add more items'}
      </motion.button>
    </div>
  );

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel="Menu" />} footer={footer}>
      <div className="flex items-end justify-between gap-3 print:hidden">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">Your order</h1>
          <p className="font-sans text-[12px] text-muted inline-flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${socketConnectionState === 'connected' ? 'bg-success' : 'bg-mocha'}`}
              aria-hidden="true"
            />
            {socketConnectionState === 'connected' ? 'Live updates on' : 'Auto-refreshing'}
          </p>
        </div>
        <button
          type="button"
          onClick={doRefresh}
          disabled={isRefreshing}
          aria-label="Refresh order status"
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
            aria-label="Current order status"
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
                  Order #{orderNumber}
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
                    {awaitingPayment ? 'Waiting for payment' : copy.title}
                  </motion.h2>
                </AnimatePresence>
                <p className={`font-sans text-[13px] leading-[19px] ${isDeclined ? 'text-text' : 'text-secondary'}`}>
                  {isDeclined
                    ? order?.statusReason
                      ? `Reason: ${order.statusReason}`
                      : 'The cafe couldn’t fulfil this order. Please speak with your waiter or order again.'
                    : awaitingPayment
                      ? 'The kitchen starts once your online payment is confirmed.'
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
              Complete payment · {formatPaise(order.totalPaise)}
            </motion.button>
          )}

          <div className="print:hidden">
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

          {order && (
            <section aria-label="Receipt" className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3 shadow-card print:shadow-none">
              <div className="flex items-center justify-between">
                <div className="flex flex-col">
                  <h2 className="font-display font-semibold text-[17px] text-text">{order.cafeName || 'Receipt'}</h2>
                  <span className="font-sans text-[12px] text-muted">
                    Order #{order.orderNumber} · Table {order.tableNumber}
                    {order.createdAt ? ` · ${new Date(order.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 print:hidden">
                  <button
                    type="button"
                    onClick={() => downloadReceipt(order)}
                    aria-label="Download order summary"
                    className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    aria-label="Print receipt"
                    className="w-9 h-9 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <ul className="flex flex-col gap-2.5">
                {(order.items || []).map((item, idx) => (
                  <li key={`${item.name}-${idx}`} className="flex items-start justify-between gap-3 font-sans text-[13px] leading-[19px]">
                    <div className="min-w-0">
                      <p className="text-text">
                        <span className="font-semibold tabular">{item.quantity}×</span> {item.name}
                      </p>
                      {item.selectedAddOns?.length > 0 && (
                        <p className="text-muted text-[12px]">+ {item.selectedAddOns.map((a) => a.label).join(', ')}</p>
                      )}
                      {item.specialInstructions && (
                        <p className="text-muted text-[12px] italic">“{item.specialInstructions}”</p>
                      )}
                    </div>
                    <span className="text-text whitespace-nowrap tabular">{formatPaise(item.lineTotalPaise)}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-3 border-t border-dashed border-border flex flex-col gap-1.5 font-sans text-[13px]">
                <div className="flex justify-between text-muted">
                  <span>Item total</span>
                  <span className="tabular">{formatPaise(order.subtotalPaise)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>Taxes</span>
                  <span className="tabular">{formatPaise(order.taxPaise)}</span>
                </div>
                <div className="flex justify-between font-semibold text-[15px] text-text pt-1">
                  <span>Total</span>
                  <span className="tabular">{formatPaise(order.totalPaise)}</span>
                </div>
                <p className="text-[12px] text-muted">
                  {order.paymentMethod === 'pay_at_counter' ? 'Pay at counter' : 'Online · Razorpay'} · {order.paymentStatus}
                </p>
              </div>
            </section>
          )}
        </motion.div>
      </AnimatePresence>

      <AssistanceSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </CustomerShell>
  );
}
