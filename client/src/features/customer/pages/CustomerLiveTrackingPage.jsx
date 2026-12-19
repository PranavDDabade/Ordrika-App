import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, RefreshCw } from 'lucide-react';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useCustomerSocket } from '../../../hooks/useCustomerSocket.js';
import * as customerService from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';

const ORDER_STATUS_ORDER = ['new', 'accepted', 'preparing', 'ready', 'served', 'completed'];

function formatTime(isoValue) {
  if (!isoValue) return '';
  try {
    return new Date(isoValue).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function buildOrderJourneySteps(order) {
  if (!order) return [];
  const ts = order.timestampsByStatus || {};
  const currentIdx = ORDER_STATUS_ORDER.indexOf(order.status);

  return [
    {
      id: '01',
      statusKey: 'new',
      title: '01 Order received',
      subtitle: `${formatTime(ts.receivedAt || order.createdAt) || 'Received'} · ${
        order.paymentMethod === 'pay_at_counter'
          ? 'Pay at counter'
          : `Payment: ${order.paymentStatus}`
      }`,
      completed: currentIdx >= 0,
    },
    {
      id: '02',
      statusKey: 'accepted',
      title: '02 Accepted by kitchen',
      subtitle: ts.acceptedAt
        ? `${formatTime(ts.acceptedAt)} · Kitchen confirmed`
        : 'Waiting for kitchen confirmation',
      completed: currentIdx >= 1,
    },
    {
      id: '03',
      statusKey: 'preparing',
      title: '03 Preparing your food',
      subtitle: ts.preparingAt
        ? `${formatTime(ts.preparingAt)} · Freshly in progress`
        : 'Queued for preparation',
      completed: currentIdx >= 2,
    },
    {
      id: '04',
      statusKey: 'ready',
      title: '04 Ready to serve',
      subtitle: ts.readyAt
        ? `${formatTime(ts.readyAt)} · Ready at the pass`
        : 'Your waiter will bring it over',
      completed: currentIdx >= 3,
    },
    {
      id: '05',
      statusKey: 'served',
      title: '05 Served at your table',
      subtitle: ts.servedAt ? `${formatTime(ts.servedAt)} · Enjoy your meal` : 'On its way soon',
      completed: currentIdx >= 4,
    },
  ];
}

export default function CustomerLiveTrackingPage() {
  const navigate = useNavigate();
  const {
    qrCredentials,
    activeOrderSession,
    updateActiveOrderSnapshot,
    clearOrderSession,
  } = useCustomerSession();

  const cafeSlug = activeOrderSession?.cafeSlug || qrCredentials?.cafeSlug;
  const orderNumber = activeOrderSession?.orderNumber;
  const trackingToken = activeOrderSession?.trackingToken;

  const [order, setOrder] = useState(activeOrderSession?.order || null);
  const [loading, setLoading] = useState(Boolean(orderNumber && trackingToken && !activeOrderSession?.order));
  const [errorMessage, setErrorMessage] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [assistanceStatus, setAssistanceStatus] = useState('idle'); // 'idle' | 'submitting' | 'pending' | 'acknowledged'
  const [assistanceMessage, setAssistanceMessage] = useState('');

  const fetchLatestOrder = useCallback(
    async ({ silent = false } = {}) => {
      if (!cafeSlug || !orderNumber || !trackingToken) return;
      if (!silent) setIsRefreshing(true);

      try {
        const freshOrder = await customerService.trackPublicOrder({
          cafeSlug,
          orderNumber,
          trackingToken,
        });
        if (freshOrder) {
          setOrder(freshOrder);
          updateActiveOrderSnapshot(freshOrder);
          setErrorMessage('');
        }
      } catch (err) {
        setErrorMessage(err?.message || 'Unable to load latest order status.');
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [cafeSlug, orderNumber, trackingToken, updateActiveOrderSnapshot]
  );

  useEffect(() => {
    if (activeOrderSession?.order) {
      setOrder(activeOrderSession.order);
    }
  }, [activeOrderSession?.order]);

  useEffect(() => {
    fetchLatestOrder({ silent: Boolean(order) });
  }, [fetchLatestOrder]); // eslint-disable-line react-hooks/exhaustive-deps

  const { connectionState } = useCustomerSocket({
    cafeSlug,
    qrToken: qrCredentials?.qrToken,
    orderNumber,
    trackingToken,
    enabled: Boolean(cafeSlug && orderNumber && trackingToken),
    onOrderEvent: () => {
      fetchLatestOrder({ silent: true });
    },
    onPaymentEvent: () => {
      fetchLatestOrder({ silent: true });
    },
    onAssistanceAcknowledged: () => {
      setAssistanceStatus('acknowledged');
      setAssistanceMessage('Waiter acknowledged · On the way to your table');
    },
    onReconnect: () => {
      fetchLatestOrder({ silent: true });
    },
  });

  const isTerminal =
    order && ['completed', 'cancelled', 'rejected'].includes(order.status);

  // Fallback poll only while realtime socket is disconnected and order is still active
  useEffect(() => {
    if (!cafeSlug || !orderNumber || !trackingToken || isTerminal) return undefined;
    if (connectionState === 'connected') return undefined;

    const timer = window.setInterval(() => {
      fetchLatestOrder({ silent: true });
    }, 20000);

    return () => window.clearInterval(timer);
  }, [cafeSlug, orderNumber, trackingToken, isTerminal, connectionState, fetchLatestOrder]);

  const handleCallWaiter = async () => {
    if (assistanceStatus === 'submitting' || assistanceStatus === 'pending') return;
    if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
      setAssistanceMessage('Scan your table QR code to call a waiter.');
      return;
    }

    setAssistanceStatus('submitting');
    setAssistanceMessage('');

    try {
      const result = await customerService.requestWaiterAssistance({
        cafeSlug: qrCredentials.cafeSlug,
        qrToken: qrCredentials.qrToken,
        tableNumber: order?.tableNumber || qrCredentials.tableNumber,
      });
      setAssistanceStatus('pending');
      setAssistanceMessage(result.message || 'Waiter notified · Request pending');
    } catch (err) {
      if (err?.status === 409) {
        setAssistanceStatus('pending');
        setAssistanceMessage('A waiter assistance request is already pending for your table.');
      } else {
        setAssistanceStatus('idle');
        setAssistanceMessage(err?.message || 'Unable to notify waiter right now.');
      }
    }
  };

  const journeySteps = useMemo(() => buildOrderJourneySteps(order), [order]);

  if (!orderNumber || !trackingToken) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
          <DeviceStatusBar />
          <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
            <p className="font-sans text-[12px] leading-[18px] text-primary">CAFEFLOW</p>
            <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
              Track your order
            </h1>
          </header>
          <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
            <div className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3">
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                Place an order from your table menu to see live kitchen updates here.
              </p>
              <Link
                to="/customer/menu"
                className="bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
              >
                Browse the menu
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const cafeUpper = (order?.cafeName || cafeSlug || 'CafeFlow').toUpperCase();
  const tableUpper = order?.tableNumber ? `TABLE ${order.tableNumber}` : 'TABLE';
  const tableLabel = order?.tableNumber ? `Table ${order.tableNumber}` : 'Table';

  const statusHeadline =
    order?.status === 'completed'
      ? 'Order completed'
      : order?.status === 'served'
        ? 'Served at your table'
        : order?.status === 'ready'
          ? 'Ready at the pass'
          : order?.status === 'preparing'
            ? 'Preparing your order'
            : order?.status === 'accepted'
              ? 'Accepted by kitchen'
              : order?.status === 'cancelled'
                ? 'Order cancelled'
                : order?.status === 'rejected'
                  ? 'Order could not be fulfilled'
                  : 'Order received';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
          <div className="w-full flex items-center justify-between gap-2">
            <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
              {`${cafeUpper}  /  ${tableUpper}`}
            </p>
            <button
              type="button"
              onClick={() => fetchLatestOrder()}
              disabled={isRefreshing}
              aria-label="Refresh order status"
              className="inline-flex items-center gap-1 font-sans text-[12px] text-primary hover:underline disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {order?.status === 'rejected'
              ? 'Order rejected.'
              : order?.status === 'cancelled'
                ? 'Order cancelled.'
                : 'Made with care.'}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
              Order #{orderNumber} · {tableLabel}
            </span>
            {order && (
              <span className="px-3 py-1 rounded-sm bg-surface text-text font-sans font-normal text-[12px] leading-[18px]">
                {order.paymentMethod === 'pay_at_counter' ? 'Counter pay' : 'Razorpay'} ·{' '}
                {order.paymentStatus} · {formatPaise(order.totalPaise)}
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          {errorMessage && (
            <div
              role="alert"
              className="w-full rounded-md bg-warning border border-danger/25 p-3 flex items-start gap-2 text-danger"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="font-sans text-[13px] leading-[18px] text-danger">{errorMessage}</p>
            </div>
          )}

          {loading ? (
            <div className="w-full bg-surface rounded-lg p-5 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border-2 border-secondary border-t-primary animate-spin" />
              <p className="font-sans text-[14px] text-muted">Loading live order status…</p>
            </div>
          ) : order ? (
            <>
              <motion.section
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24 }}
                aria-label="Current order status"
                className={`w-full rounded-lg p-5 flex flex-col gap-1.5 ${
                  order.status === 'cancelled' || order.status === 'rejected'
                    ? 'bg-warning border border-danger/25'
                    : 'bg-primary'
                }`}
              >
                <div className="flex items-center gap-2">
                  {(order.status === 'cancelled' || order.status === 'rejected') && (
                    <AlertCircle className="w-4 h-4 text-danger shrink-0" />
                  )}
                  <p
                    className={`font-sans text-[12px] leading-[18px] ${
                      order.status === 'cancelled' || order.status === 'rejected'
                        ? 'text-danger font-semibold uppercase tracking-wide'
                        : 'text-secondary font-normal'
                    }`}
                  >
                    {order.status === 'rejected'
                      ? `Order #${order.orderNumber} · Rejected`
                      : order.status === 'cancelled'
                        ? `Order #${order.orderNumber} · Cancelled`
                        : 'Current status'}
                  </p>
                </div>
                <p
                  className={`font-heading font-bold text-[24px] leading-[32px] ${
                    order.status === 'cancelled' || order.status === 'rejected'
                      ? 'text-text'
                      : 'text-surface'
                  }`}
                >
                  {statusHeadline}
                </p>
                <p
                  className={`font-sans font-normal leading-[20px] ${
                    order.status === 'cancelled' || order.status === 'rejected'
                      ? 'text-[14px] text-text'
                      : 'text-[12px] text-secondary'
                  }`}
                >
                  {order.status === 'cancelled' || order.status === 'rejected'
                    ? order.statusReason
                      ? `Reason: ${order.statusReason}`
                      : 'The cafe was unable to fulfill this order. Please speak with your waiter or place a new order.'
                    : order.statusReason
                      ? order.statusReason
                      : order.paymentMethod === 'razorpay' && order.paymentStatus !== 'Paid'
                        ? 'Awaiting Razorpay payment confirmation before kitchen preparation.'
                        : 'Real-time updates synced directly from the cafe.'}
                </p>
              </motion.section>

              {order.paymentMethod === 'razorpay' &&
                order.paymentStatus !== 'Paid' &&
                !isTerminal && (
                  <button
                    type="button"
                    onClick={() => navigate('/customer/checkout?retryPayment=1')}
                    className="w-full bg-accent text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center"
                  >
                    Complete Razorpay payment · {formatPaise(order.totalPaise)}
                  </button>
                )}

              {order.status !== 'cancelled' && order.status !== 'rejected' && (
                <section className="flex flex-col gap-2.5" aria-label="Your order journey">
                  <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Your order journey
                  </h2>

                  {journeySteps.map((step, index) =>
                    step.completed ? (
                      <motion.div
                        key={step.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: index * 0.04 }}
                        className="w-full bg-surface rounded-lg p-4 flex flex-col gap-0.5"
                      >
                        <p className="font-heading font-semibold text-[14px] leading-[20px] text-text">
                          {step.title}
                        </p>
                        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                          {step.subtitle}
                        </p>
                      </motion.div>
                    ) : (
                      <div key={step.id} className="px-4 py-2 flex flex-col gap-0.5">
                        <p className="font-heading font-semibold text-[14px] leading-[20px] text-muted">
                          {step.title}
                        </p>
                        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                          {step.subtitle}
                        </p>
                      </div>
                    )
                  )}
                </section>
              )}
            </>
          ) : null}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            {assistanceMessage
              ? assistanceMessage
              : connectionState === 'connected'
                ? 'Live updates connected'
                : 'Auto-syncing status · Tap Refresh anytime'}
          </p>

          {isTerminal && (
            <motion.button
              type="button"
              onClick={() => {
                clearOrderSession();
                navigate('/customer/menu');
              }}
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              className="w-full bg-accent text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Back to menu · Order again
            </motion.button>
          )}

          <motion.button
            type="button"
            disabled={assistanceStatus === 'submitting' || assistanceStatus === 'pending'}
            onClick={handleCallWaiter}
            whileHover={{ scale: assistanceStatus === 'pending' ? 1 : 1.01 }}
            whileTap={{ scale: assistanceStatus === 'pending' ? 1 : 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {assistanceStatus === 'submitting'
              ? 'Calling waiter…'
              : assistanceStatus === 'pending'
                ? 'Waiter requested'
                : assistanceStatus === 'acknowledged'
                  ? 'Waiter on the way'
                  : 'Call a waiter'}
          </motion.button>
        </footer>
      </div>
    </div>
  );
}
