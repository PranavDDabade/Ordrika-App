import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import WaiterBottomNav from '../components/WaiterBottomNav';
import { useStaffSocket } from '../../../hooks/useStaffSocket.js';
import * as waiterService from '../../../services/waiterService.js';
import { playNotificationSound } from '../../../utils/notificationSound.js';

const WAITER_SOCKET_EVENTS = [
  'waiter:ready_order_created',
  'waiter:order_served',
  'waiter:assistance_created',
  'waiter:assistance_acknowledged',
  'waiter:assistance_resolved',
  'order:waiter_notified',
  'order:completed',
  'order:cancelled',
  'table:status_updated',
  'table:session_updated',
  'table:participant_joined',
  'table:session_closed',
  'upi:claimed',
  'upi:decided',
];

export default function WaiterLayout() {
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

  const [acknowledgingRequestId, setAcknowledgingRequestId] = useState(null);
  const [servingOrderNumber, setServingOrderNumber] = useState(null);
  const [clearingTableId, setClearingTableId] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  // Bumped on every realtime event so panels with their own data (UPI checks) reload
  const [realtimeTick, setRealtimeTick] = useState(0);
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
    } catch (err) {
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

  const { connectionState } = useStaffSocket({
    events: WAITER_SOCKET_EVENTS,
    onEvent: (batch) => {
      if (soundEnabled && batch?.some?.((e) => e.event === 'upi:claimed')) playNotificationSound();
      setRealtimeTick((t) => t + 1);
      loadWaiterWorkspace({ silent: true });
    },
    onReconnect: () => {
      setRealtimeTick((t) => t + 1);
      loadWaiterWorkspace({ silent: true });
    },
  });

  // Fallback polling only while disconnected
  useEffect(() => {
    if (connectionState === 'connected') return undefined;
    const timer = window.setInterval(() => {
      loadWaiterWorkspace({ silent: true });
    }, 20000);
    return () => window.clearInterval(timer);
  }, [connectionState, loadWaiterWorkspace]);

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
      } catch (err) {
        await loadWaiterWorkspace({ silent: true });
        setErrorMessage(err?.message || 'Could not clear this table.');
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
          }}
        />

        <WaiterBottomNav readyCount={stats.readyOrdersCount ?? readyOrders.length} />
      </div>
    </div>
  );
}
