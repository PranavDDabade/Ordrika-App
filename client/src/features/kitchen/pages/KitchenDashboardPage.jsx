import SubscriptionBanner from '../../subscription/components/SubscriptionBanner';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ClipboardList, PackageCheck, Printer, X } from 'lucide-react';
import KitchenHeader from '../components/KitchenHeader';
import KitchenSubHeader from '../components/KitchenSubHeader';
import OrderColumn from '../components/OrderColumn';
import KitchenStatusBar from '../components/KitchenStatusBar';
import KitchenRejectDialog from '../components/KitchenRejectDialog';
import KitchenStockPanel from '../components/KitchenStockPanel';
import { printKitchenTicket } from '../utils/printKitchenTicket';
import { readHandledTickets, withoutTicket, writeHandledTickets } from '../utils/printedTickets.js';
import { useAuth } from '../../../context/AuthContext';
import { useStaffSocket } from '../../../hooks/useStaffSocket.js';
import * as kitchenService from '../../../services/kitchenService.js';
import {
  KITCHEN_COLUMNS,
  ORDER_STATUSES,
} from '../data/kitchenOrdersData';
import { useBackOnline } from '../../../utils/connection.js';
import { playNotificationSound } from '../../../utils/notificationSound.js';

const KITCHEN_SOCKET_EVENTS = [
  'kitchen:order_created',
  'kitchen:order_updated',
  'order:status_updated',
  'order:completed',
  'order:cancelled',
  'order:rejected',
  'menu:updated',
];

const AUTO_PRINT_KEY = 'cafeflow.kitchen.autoPrint';
// Time between tickets, so each print finishes before the next one starts
const PRINT_GAP_MS = 1500;

function formatSyncLabel() {
  return `All stations  /  Synced ${new Date().toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })}`;
}

export default function KitchenDashboardPage() {
  const { user } = useAuth();
  const cafeId = String(user?.cafe?.id || user?.cafe?._id || user?.cafeId || '');
  const [view, setView] = useState('orders');
  const [stockTick, setStockTick] = useState(0);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [notice, setNotice] = useState('');
  const [autoPrint, setAutoPrint] = useState(() => {
    try {
      return window.localStorage.getItem(AUTO_PRINT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [orders, setOrders] = useState([]);
  // Open orders beyond the most this screen loads
  const [hiddenCount, setHiddenCount] = useState(0);
  // False until the server has answered once: an empty board says nothing about earlier orders
  const [hasOrders, setHasOrders] = useState(false);
  // Order numbers that arrived while this page was closed; staff decide whether they still need a ticket
  const [missedIds, setMissedIds] = useState([]);
  const [stats, setStats] = useState({
    newOrdersCount: 0,
    acceptedOrdersCount: 0,
    preparingOrdersCount: 0,
    readyOrdersCount: 0,
    totalActiveOrders: 0,
    completedTodayCount: 0,
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  // A live update that could not be loaded is not announced again, so keep trying
  const [loadFailed, setLoadFailed] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [transitioningOrderId, setTransitioningOrderId] = useState(null);
  const [syncText, setSyncText] = useState('All stations  /  Loading…');

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyOrders, setHistoryOrders] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const prevNewIdsRef = useRef(new Set());
  const hasLoadedInitialRef = useRef(false);
  const handledTicketsRef = useRef(null);
  const queuedTicketsRef = useRef(new Set());

  const loadKitchenBoard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsRefreshing(true);
    }

    try {
      const [ordersResult, statsResult] = await Promise.all([
        kitchenService.getAllKitchenOrders(),
        kitchenService.getKitchenStats(),
      ]);

      setOrders(ordersResult.orders);
      setHiddenCount(ordersResult.hiddenCount);
      setHasOrders(true);
      setStats(statsResult);
      setErrorMessage('');
      setLoadFailed(false);
      setSyncText(formatSyncLabel());
    } catch (err) {
      setLoadFailed(true);
      setErrorMessage(err?.message || 'Unable to load kitchen orders. Please try again.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadKitchenBoard({ silent: false });
  }, [loadKitchenBoard]);

  const markTickets = useCallback(
    (ids) => {
      handledTicketsRef.current = new Set([...(handledTicketsRef.current || []), ...ids]);
      writeHandledTickets(cafeId, handledTicketsRef.current);
    },
    [cafeId]
  );

  /** Prints one ticket after the other. Each is remembered only once it goes to the printer. */
  const printTickets = (list) => {
    list.forEach((order, i) => {
      queuedTicketsRef.current.add(order.id);
      window.setTimeout(() => {
        printKitchenTicket(order, { cafeName: user?.cafe?.name });
        markTickets([order.id]);
      }, i * PRINT_GAP_MS);
    });
  };

  // Play chime only when genuinely new orders arrive after initial load
  useEffect(() => {
    if (!hasOrders) return;
    const currentNewIds = orders
      .filter((o) => o.status === ORDER_STATUSES.NEW)
      .map((o) => o.id);

    if (!hasLoadedInitialRef.current) {
      prevNewIdsRef.current = new Set(currentNewIds);
      hasLoadedInitialRef.current = true;
      return;
    }

    const arrivals = currentNewIds.filter((id) => !prevNewIdsRef.current.has(id));
    prevNewIdsRef.current = new Set(currentNewIds);

    if (arrivals.length > 0 && soundEnabled) {
      playNotificationSound();
    }
  }, [orders, hasOrders, soundEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-print: new orders print at once, also those that came in while the connection was down.
  // After a reload staff are asked first, because the cooks may already know about an order.
  useEffect(() => {
    if (!hasOrders || !autoPrint) return;
    if (!handledTicketsRef.current) {
      handledTicketsRef.current = readHandledTickets(cafeId);
      if (handledTicketsRef.current) {
        setMissedIds(withoutTicket(orders, handledTicketsRef.current).map((o) => o.id));
      } else {
        // Just switched on: what is on the board now is already known
        markTickets(orders.map((o) => o.id));
      }
      return;
    }
    printTickets(
      withoutTicket(orders, handledTicketsRef.current).filter(
        (o) => !missedIds.includes(o.id) && !queuedTicketsRef.current.has(o.id)
      )
    );
  }, [orders, hasOrders, autoPrint]); // eslint-disable-line react-hooks/exhaustive-deps

  const missedOrders = autoPrint
    ? withoutTicket(orders, handledTicketsRef.current || new Set()).filter((o) => missedIds.includes(o.id))
    : [];

  const settleMissed = (print) => {
    if (print) printTickets(missedOrders);
    else markTickets(missedOrders.map((o) => o.id));
    setMissedIds([]);
  };

  const { connectionState } = useStaffSocket({
    events: KITCHEN_SOCKET_EVENTS,
    onEvent: (batch) => {
      const names = (Array.isArray(batch) ? batch : [batch]).map((e) => (typeof e === 'string' ? e : e?.event || e?.name));
      if (names.includes('menu:updated')) setStockTick((t) => t + 1);
      if (names.some((n) => n !== 'menu:updated')) loadKitchenBoard({ silent: true });
    },
    onReconnect: () => {
      loadKitchenBoard({ silent: true });
    },
  });

  // Fallback polling only while Socket.IO is disconnected or the last load failed
  useEffect(() => {
    if (connectionState === 'connected' && !loadFailed) return undefined;
    const timer = window.setInterval(() => {
      loadKitchenBoard({ silent: true });
    }, 20000);
    return () => window.clearInterval(timer);
  }, [connectionState, loadFailed, loadKitchenBoard]);

  useBackOnline(() => loadKitchenBoard({ silent: true }));

  const ordersByStatus = useMemo(() => {
    const grouped = {
      [ORDER_STATUSES.NEW]: [],
      [ORDER_STATUSES.ACCEPTED]: [],
      [ORDER_STATUSES.PREPARING]: [],
      [ORDER_STATUSES.READY]: [],
    };
    for (const order of orders) {
      if (grouped[order.status]) {
        grouped[order.status].push(order);
      }
    }
    return grouped;
  }, [orders]);

  // Open orders per table across every column ("Table 05 · 3 orders")
  const tableOrderCounts = useMemo(() => {
    const counts = {};
    for (const order of orders) {
      if (order.status === 'served' || order.status === 'completed') continue;
      counts[order.table] = (counts[order.table] || 0) + 1;
    }
    return counts;
  }, [orders]);

  const handleAdvanceOrder = useCallback(
    async (orderId, targetStatus) => {
      if (transitioningOrderId === orderId) return;
      setTransitioningOrderId(orderId);
      setErrorMessage('');

      try {
        await kitchenService.updateKitchenOrderStatus(orderId, targetStatus);
        await loadKitchenBoard({ silent: true });
      } catch (err) {
        setErrorMessage(
          err?.message || `Could not update order #${orderId} status. Refreshing board…`
        );
        if (err?.status === 409 || err?.status === 404) {
          await loadKitchenBoard({ silent: true });
        }
      } finally {
        setTransitioningOrderId((current) => (current === orderId ? null : current));
      }
    },
    [transitioningOrderId, loadKitchenBoard]
  );

  const handleReject = useCallback(
    async (body) => {
      const target = rejectTarget;
      await kitchenService.rejectKitchenOrder(target.orderNumber, body);
      setRejectTarget(null);
      setNotice(
        body.reason === 'out_of_stock'
          ? `Order #${target.orderNumber} rejected. The item(s) are now Sold out on the menu.`
          : `Order #${target.orderNumber} rejected. The guest has been told why.`
      );
      window.setTimeout(() => setNotice(''), 5000);
      await loadKitchenBoard({ silent: true });
      setStockTick((t) => t + 1);
    },
    [rejectTarget, loadKitchenBoard]
  );

  const handlePrint = useCallback(
    (order) => {
      printKitchenTicket(order, { cafeName: user?.cafe?.name, reprint: true });
      if (handledTicketsRef.current) markTickets([order.id]);
      setMissedIds((ids) => ids.filter((id) => id !== order.id));
    },
    [user, markTickets]
  );

  const toggleAutoPrint = () => {
    // Starts afresh each time it is switched on
    handledTicketsRef.current = null;
    queuedTicketsRef.current = new Set();
    setMissedIds([]);
    writeHandledTickets(cafeId, null);
    setAutoPrint((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_PRINT_KEY, next ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  };

  const handleOpenHistory = async () => {
    setIsHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const res = await kitchenService.getKitchenOrderHistory({ limit: 30 });
      setHistoryOrders(res.orders);
    } catch (err) {
      setHistoryError(err?.message || 'Unable to load order history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-background flex flex-col overflow-x-hidden">
      <KitchenHeader
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((prev) => !prev)}
        connectionState={connectionState}
      />

      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-5 lg:py-6 flex flex-col gap-5">
        <SubscriptionBanner />
        <KitchenSubHeader
          activeOrderCount={stats.totalActiveOrders ?? orders.length}
          completedTodayCount={stats.completedTodayCount ?? 0}
          isRefreshing={isRefreshing}
          onRefresh={() => loadKitchenBoard({ silent: false })}
          onOpenHistory={handleOpenHistory}
        />

        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <div className="flex p-1 rounded-md bg-surface" role="tablist" aria-label="Kitchen view">
            {[
              ['orders', 'Orders', ClipboardList],
              ['stock', 'Stock', PackageCheck],
            ].map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => setView(id)}
                className={`relative h-9 px-4 rounded-sm font-sans font-semibold text-[13px] inline-flex items-center gap-2 ${
                  view === id ? 'text-surface' : 'text-text hover:text-primary'
                }`}
              >
                {view === id && (
                  <motion.span layoutId="kitchen-view-pill" className="absolute inset-0 rounded-sm bg-primary" />
                )}
                <Icon className="relative w-4 h-4" />
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
          {view === 'orders' && (
            <button
              type="button"
              onClick={toggleAutoPrint}
              aria-pressed={autoPrint}
              title="Prints a kitchen ticket automatically when a new order arrives"
              className={`h-9 px-3 rounded-sm font-sans text-[12px] font-semibold inline-flex items-center gap-2 transition-colors ${
                autoPrint ? 'bg-primary text-surface' : 'bg-surface text-text hover:bg-secondary/60'
              }`}
            >
              <Printer className="w-4 h-4" />
              Auto-print tickets: {autoPrint ? 'On' : 'Off'}
            </button>
          )}
        </div>

        {missedOrders.length > 0 && (
          <div
            role="alert"
            className="w-full rounded-md bg-warning px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="font-sans text-[14px] leading-[20px] text-text">
              <span className="font-semibold">
                {missedOrders.length === 1
                  ? '1 ticket may not have printed'
                  : `${missedOrders.length} tickets may not have printed`}
              </span>
              {` · ${missedOrders.map((o) => `#${o.orderNumber}`).join(', ')}`}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => settleMissed(true)}
                className="h-10 px-4 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                Print
              </button>
              <button
                type="button"
                onClick={() => settleMissed(false)}
                className="h-10 px-4 rounded-md bg-surface text-text font-sans font-semibold text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Already done
              </button>
            </div>
          </div>
        )}

        <AnimatePresence>
          {notice && (
            <motion.p
              role="status"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="w-full rounded-md bg-secondary px-4 py-2.5 font-sans text-[13px] text-primary"
            >
              {notice}
            </motion.p>
          )}
        </AnimatePresence>

        {errorMessage && (
          <div
            role="alert"
            className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-center justify-between gap-3 text-danger"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <p className="font-sans text-[13px] leading-[19px] text-danger">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => loadKitchenBoard({ silent: false })}
              className="font-sans font-semibold text-[12px] text-primary underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {view === 'orders' && hiddenCount > 0 && (
          <p
            role="status"
            className="w-full rounded-md bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
          >
            Showing the {orders.length} oldest open orders. {hiddenCount} newer{' '}
            {hiddenCount === 1 ? 'one appears' : 'ones appear'} as you finish these.
          </p>
        )}

        {view === 'stock' ? (
          <KitchenStockPanel refreshTick={stockTick} />
        ) : isLoading ? (
          <div className="w-full flex-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
            {KITCHEN_COLUMNS.map((col) => (
              <div
                key={col.id}
                className="rounded-lg bg-surface/60 p-4 flex flex-col gap-3 min-h-[260px]"
              >
                <div className="h-6 w-24 rounded-sm bg-border/80 animate-pulse" />
                <div className="h-32 w-full rounded-lg bg-border/60 animate-pulse" />
              </div>
            ))}
          </div>
        ) : (
          <div className="w-full flex-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
            {KITCHEN_COLUMNS.map((column) => (
              <OrderColumn
                key={column.id}
                column={column}
                orders={ordersByStatus[column.id] || []}
                tableOrderCounts={tableOrderCounts}
                transitioningOrderId={transitioningOrderId}
                onAdvanceOrder={handleAdvanceOrder}
                onRejectOrder={setRejectTarget}
                onPrintOrder={handlePrint}
              />
            ))}
          </div>
        )}
      </main>

      <KitchenStatusBar connectionState={connectionState} syncText={syncText} />

      <KitchenRejectDialog order={rejectTarget} onClose={() => setRejectTarget(null)} onConfirm={handleReject} />

      <AnimatePresence>
        {isHistoryOpen && (
          <div
            className="fixed inset-0 z-50 flex justify-end"
            role="dialog"
            aria-modal="true"
            aria-label="Kitchen order history"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsHistoryOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />

            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              className="relative z-10 w-full max-w-[440px] h-full bg-background border-l border-border p-6 flex flex-col gap-4 overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    Order history
                  </h2>
                  <p className="font-sans text-[12px] text-muted">
                    Completed, cancelled, and rejected orders
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsHistoryOpen(false)}
                  aria-label="Close history"
                  className="p-2 rounded-md bg-surface text-text hover:bg-secondary/60"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {historyLoading ? (
                <p className="font-sans text-[13px] text-muted">Loading order history…</p>
              ) : historyError ? (
                <p className="font-sans text-[13px] text-danger">{historyError}</p>
              ) : historyOrders.length === 0 ? (
                <div className="bg-surface rounded-lg p-5 font-sans text-[13px] text-muted">
                  No completed or closed orders found yet.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {historyOrders.map((hOrder) => (
                    <div
                      key={hOrder.id}
                      className="bg-surface rounded-lg p-4 flex flex-col gap-1.5 border border-border"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-heading font-semibold text-[15px] text-primary">
                          #{hOrder.orderNumber} · {hOrder.place}
                        </span>
                        <span className="px-2 py-0.5 rounded-sm bg-secondary text-primary font-sans text-[11px] uppercase">
                          {hOrder.status}
                        </span>
                      </div>
                      <ul className="font-sans text-[13px] text-text">
                        {hOrder.items.map((it) => (
                          <li key={it.id}>
                            {it.quantity} × {it.name}
                          </li>
                        ))}
                      </ul>
                      <p className="font-sans text-[11px] text-muted">{hOrder.timeLabel}</p>
                    </div>
                  ))}
                </div>
              )}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
