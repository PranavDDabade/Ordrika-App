import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getAdminOrders } from '../../../services/adminService.js';
import OrderNotice from '../../../components/staff/ordering/OrderNotice.jsx';
import CounterNewOrder from './CounterNewOrder.jsx';
import CounterOpenOrders from './CounterOpenOrders.jsx';
import PageHeader from './PageHeader';

const COUNTER_TYPES = 'takeaway,counter';
const SEEN_KEY = 'cafeflow_counter_seen_rejections';
const ALERT_WINDOW_MS = 12 * 60 * 60 * 1000;

function readSeen() {
  try {
    const seen = JSON.parse(window.localStorage.getItem(SEEN_KEY));
    return Array.isArray(seen) ? seen : [];
  } catch {
    return [];
  }
}

/** Open counter orders, refunds still to give, and today's rejections, from the server each time. */
function useCounterOrders(realtimeTick) {
  const [data, setData] = useState({ open: [], refundsDue: [], rejected: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latestRequest.current;
    const list = (filters) =>
      getAdminOrders({ orderType: COUNTER_TYPES, limit: 100, ...filters }).then((res) => res.orders);
    try {
      const [open, rejected, ...paid] = await Promise.all([
        list({ status: 'active', sort: 'oldest' }),
        list({ status: 'rejected', limit: 30 }),
        // Still "Paid" after it was closed: the money has not gone back yet
        list({ status: 'cancelled', paymentStatus: 'Paid' }),
        list({ status: 'rejected', paymentStatus: 'Paid' }),
      ]);
      if (request !== latestRequest.current) return;
      setData({ open, rejected, refundsDue: paid.flat() });
      setError('');
    } catch (err) {
      if (request === latestRequest.current) setError(err?.message || 'Could not load the open orders.');
    } finally {
      if (request === latestRequest.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload, realtimeTick]);

  return { ...data, isLoading, error, reload };
}

export default function AdminCounterSection({ realtimeTick = 0, menuTick = 0 }) {
  const { user } = useAuth();
  const userId = String(user?.id || user?._id || '');
  const [tab, setTab] = useState('new');
  const [seen, setSeen] = useState(readSeen);
  const { open, refundsDue, rejected, isLoading, error, reload } = useCounterOrders(realtimeTick);

  const rejectedNumbers = useMemo(() => rejected.map((order) => order.orderNumber), [rejected]);
  const alerts = rejected.filter(
    (order) => Date.now() - new Date(order.createdAt) < ALERT_WINDOW_MS && !seen.includes(order.id)
  );
  const readyCount = open.filter((order) => ['ready', 'served'].includes(order.status)).length;
  const attention = [
    readyCount > 0 && `${readyCount} ready`,
    refundsDue.length > 0 && `${refundsDue.length} to refund`,
  ].filter(Boolean);

  const dismiss = (orderId) => {
    const next = [...seen, orderId].slice(-100);
    setSeen(next);
    try {
      window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    } catch {
      // It stays away until the page is loaded again
    }
  };

  const tabs = [
    { id: 'new', label: 'New order' },
    { id: 'open', label: [`Open orders (${open.length})`, ...attention].join(' · ') },
  ];

  return (
    <>
      <PageHeader
        title="Counter"
        subtitle="Takeaway and counter orders, from the first dish to handing over."
        actionLabel=""
      />

      {alerts.map((order) => (
        <div
          key={order.id}
          role="alert"
          className="w-full rounded-lg bg-danger text-surface px-5 py-3 flex items-start justify-between gap-3"
        >
          <div className="min-w-0 font-sans text-[13px] leading-[19px]">
            <p className="font-semibold text-[14px]">Order #{order.orderNumber} was rejected</p>
            <p className="break-words">
              {[
                order.customerDetails?.name !== 'Guest' && order.customerDetails?.name,
                order.statusReason,
                order.paymentStatus === 'Paid' ? 'Already paid: give the money back.' : 'Please tell the customer.',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismiss(order.id)}
            aria-label={`Dismiss the alert for order ${order.orderNumber}`}
            className="shrink-0 rounded-md bg-surface/15 px-3 py-2 font-sans font-semibold text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-surface"
          >
            OK
          </button>
        </div>
      ))}

      {error && (
        <OrderNotice tone="danger">
          {error}{' '}
          <button type="button" onClick={reload} className="font-semibold underline">
            Try again
          </button>
        </OrderNotice>
      )}

      <div role="tablist" aria-label="Counter" className="flex flex-wrap gap-2">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`min-h-[44px] rounded-full px-5 py-2 font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              tab === id ? 'bg-primary text-surface' : 'bg-surface text-text'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Stays mounted, so an order being sent is never interrupted by a look at the other tab */}
      <div hidden={tab !== 'new'} className="w-full">
        <CounterNewOrder
          key={userId}
          userId={userId}
          menuTick={menuTick}
          rejectedNumbers={rejectedNumbers}
          onPlaced={reload}
          onShowOpen={() => setTab('open')}
        />
      </div>
      {tab === 'open' && (
        <CounterOpenOrders orders={open} refundsDue={refundsDue} isLoading={isLoading} reload={reload} />
      )}
    </>
  );
}
