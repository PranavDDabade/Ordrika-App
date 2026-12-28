import SubscriptionBanner from '../../subscription/components/SubscriptionBanner';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useMatch } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useRejectedOrderAlerts } from '../hooks/useRejectedOrderAlerts.js';
import WaiterBottomNav from '../components/WaiterBottomNav';
import { useStaffSocket } from '../../../hooks/useStaffSocket.js';
import * as waiterService from '../../../services/waiterService.js';
import { useBackOnline } from '../../../utils/connection.js';
import { playNotificationSound } from '../../../utils/notificationSound.js';

const WAITER_SOCKET_EVENTS = [
  'waiter:ready_order_created',
  'waiter:order_served',
  'waiter:assistance_created',
  'waiter:assistance_acknowledged',
  'waiter:assistance_resolved',
  'order:waiter_notified',
  'order:status_updated',
  'order:completed',
  'order:cancelled',
  'table:status_updated',
  'table:session_updated',
  'table:participant_joined',
  'table:session_closed',
  'upi:claimed',
  'upi:decided',
];
const MENU_SOCKET_EVENTS = ['menu:updated', 'categories:updated'];
const ALL_SOCKET_EVENTS = [...WAITER_SOCKET_EVENTS, ...MENU_SOCKET_EVENTS];

export default function WaiterLayout() {
  const { user } = useAuth();
  // The order screen has its own bottom bar
  const isTakingOrder = Boolean(useMatch('/waiter/tables/:tableId/order'));
  const [tables, setTables] = useState([]);
  const [readyOrders, setReadyOrders] = useState([]);
  const [assistanceRequests, setAssistanceRequests] = useState([]);
  const [stats, setStats] = useState({
    totalTables: 0,
    occupiedTables: 0,
    availableTables: 0,
    readyOrdersCount: 0,
    ordersServedTodayCount: 0,
    pendingAssistanceCount: 0,
    timezone: '',
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  // A live update that could not be loaded is not announced again, so keep trying
  const [loadFailed, setLoadFailed] = useState(false);

  const [acknowledgingRequestId, setAcknowledgingRequestId] = useState(null);
  const [servingOrderNumber, setServingOrderNumber] = useState(null);
  const [clearingTableId, setClearingTableId] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  // Bumped on every realtime event so panels with their own data (UPI checks) reload
  const [realtimeTick, setRealtimeTick] = useState(0);
  // Bumped when the menu changed, for the order screen
  const [menuTick, setMenuTick] = useState(0);
  const knownAlertsRef = useRef(null);

  const loadWaiterWorkspace = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsRefreshing(true);
    }

    try {
      const [tablesRes, readyRes, assistanceRes, statsRes] = await Promise.all([
        waiterService.getWaiterTables({ limit: 50 }),
        waiterService.getWaiterReadyOrders({ limit: 50 }),
        waiterService.getWaiterAssistance({ limit: 50 }),
        waiterService.getWaiterStats(),
      ]);

      setTables(tablesRes.tables);
      setReadyOrders(readyRes.orders);
      setAssistanceRequests(assistanceRes.requests);
      setStats(statsRes);
      setErrorMessage('');
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      setErrorMessage(err?.message || 'Unable to load floor updates right now.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadWaiterWorkspace({ silent: false });
  }, [loadWaiterWorkspace]);

  // Chime and vibrate for each new waiter call or ready order, but not for what was already there
  useEffect(() => {
    if (isLoading) return;
    const alerts = [
      ...assistanceRequests.filter((r) => !r.acknowledged).map((r) => `call-${r.id}`),
      ...readyOrders.map((o) => `ready-${o.orderNumber}`),
    ];
    const known = knownAlertsRef.current;
    knownAlertsRef.current = new Set(alerts);
    if (known && soundEnabled && alerts.some((id) => !known.has(id))) {
      playNotificationSound();
      navigator.vibrate?.([200, 100, 200]);
    }
  }, [assistanceRequests, readyOrders, isLoading, soundEnabled]);

  const { alerts: rejectedOrders, dismissAlert, watchOrder } = useRejectedOrderAlerts({
    userId: String(user?.id || user?._id || ''),
    tables,
    onAlert: () => {
      if (!soundEnabled) return;
      playNotificationSound();
      navigator.vibrate?.([200, 100, 200]);
    },
  });

  const { connectionState } = useStaffSocket({
    events: ALL_SOCKET_EVENTS,
    onEvent: (batch) => {
      if (batch.some((e) => MENU_SOCKET_EVENTS.includes(e.event))) setMenuTick((t) => t + 1);
      if (batch.every((e) => MENU_SOCKET_EVENTS.includes(e.event))) return;
      if (soundEnabled && batch?.some?.((e) => e.event === 'upi:claimed')) playNotificationSound();
      setRealtimeTick((t) => t + 1);
      loadWaiterWorkspace({ silent: true });
    },
    onReconnect: () => {
      setMenuTick((t) => t + 1);
      setRealtimeTick((t) => t + 1);
      loadWaiterWorkspace({ silent: true });
    },
  });

  // Fallback polling only while disconnected or the last load failed
  useEffect(() => {
    if (connectionState === 'connected' && !loadFailed) return undefined;
    const timer = window.setInterval(() => {
      loadWaiterWorkspace({ silent: true });
    }, 20000);
    return () => window.clearInterval(timer);
  }, [connectionState, loadFailed, loadWaiterWorkspace]);

  useBackOnline(() => loadWaiterWorkspace({ silent: true }));

  const acknowledgeAssistance = useCallback(
    async (requestId) => {
      if (!requestId || acknowledgingRequestId === requestId) return;
      setAcknowledgingRequestId(requestId);
      setErrorMessage('');

      try {
        await waiterService.acknowledgeWaiterAssistance(requestId);
        await loadWaiterWorkspace({ silent: true });
      } catch (err) {
        setErrorMessage(err?.message || 'Could not acknowledge assistance request.');
        if (err?.status === 409 || err?.status === 404) {
          await loadWaiterWorkspace({ silent: true });
        }
      } finally {
        setAcknowledgingRequestId((cur) => (cur === requestId ? null : cur));
      }
    },
    [acknowledgingRequestId, loadWaiterWorkspace]
  );

  const resolveAssistance = useCallback(
    async (requestId) => {
      setAcknowledgingRequestId(requestId);
      setErrorMessage('');
      try {
        await waiterService.resolveWaiterAssistance(requestId);
        await loadWaiterWorkspace({ silent: true });
      } catch (err) {
        setErrorMessage(err?.message || 'Could not close this request.');
      } finally {
        setAcknowledgingRequestId(null);
      }
    },
    [loadWaiterWorkspace]
  );

  const clearTable = useCallback(
    async (tableId, options) => {
      setClearingTableId(tableId);
      try {
        await waiterService.clearWaiterTable(tableId, options);
        await loadWaiterWorkspace({ silent: true });
        return { ok: true };
      } catch (err) {
        await loadWaiterWorkspace({ silent: true });
        return { ok: false, error: err?.message };
      } finally {
        setClearingTableId(null);
      }
    },
    [loadWaiterWorkspace]
  );

  const serveOrder = useCallback(
    async (orderNumber) => {
      const normalized = String(orderNumber || '').trim();
      if (!normalized || servingOrderNumber === normalized) return;
      setServingOrderNumber(normalized);
      setErrorMessage('');

      try {
        await waiterService.serveWaiterOrder(normalized);
        await loadWaiterWorkspace({ silent: true });
      } catch (err) {
        setErrorMessage(err?.message || `Could not mark order #${normalized} as served.`);
        if (err?.status === 409 || err?.status === 404) {
          await loadWaiterWorkspace({ silent: true });
        }
      } finally {
        setServingOrderNumber((cur) => (cur === normalized ? null : cur));
      }
    },
    [servingOrderNumber, loadWaiterWorkspace]
  );

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <SubscriptionBanner className="mx-6 my-3 w-auto" />
        {errorMessage && (
          <div
            role="alert"
            className="mx-6 mt-3 rounded-md bg-warning border border-danger/25 px-3.5 py-2.5 flex items-center justify-between gap-2 text-danger"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <p className="font-sans text-[12px] leading-[17px] text-danger">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => loadWaiterWorkspace({ silent: false })}
              className="font-sans font-semibold text-[12px] text-primary underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {rejectedOrders.map((order) => (
          <div
            key={order.orderNumber}
            role="alert"
            className="sticky top-0 z-30 w-full bg-danger text-surface px-5 py-3 flex items-start justify-between gap-3"
          >
            <div className="min-w-0 font-sans text-[13px] leading-[19px]">
              <p className="font-semibold text-[14px]">
                Kitchen rejected order #{order.orderNumber} · Table {order.table}
              </p>
              <p className="break-words">
                {[order.reason, order.placedByName && `Taken by ${order.placedByName}`, 'Please tell the guests.']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissAlert(order.orderNumber)}
              className="shrink-0 rounded-md bg-surface/15 px-3 py-2 font-sans font-semibold text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-surface"
            >
              OK
            </button>
          </div>
        ))}

        <Outlet
          context={{
            tables,
            readyOrders,
            assistanceRequests,
            stats,
            isLoading,
            isRefreshing,
            connectionState,
            acknowledgingRequestId,
            servingOrderNumber,
            refreshWorkspace: () => loadWaiterWorkspace({ silent: false }),
            acknowledgeAssistance,
            resolveAssistance,
            clearingTableId,
            clearTable,
            soundEnabled,
            toggleSound: () => {
              // Playing it here also lets the browser allow sound for later alerts
              if (!soundEnabled) playNotificationSound();
              setSoundEnabled(!soundEnabled);
            },
            serveOrder,
            realtimeTick,
            menuTick,
            watchOrder,
            rejectedOrders,
          }}
        />

        {!isTakingOrder && (
          <WaiterBottomNav readyCount={stats.readyOrdersCount ?? readyOrders.length} />
        )}
      </div>
    </div>
  );
}
