import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError } from '../services/apiClient.js';
import * as customerService from '../services/customerService.js';
import {
  clearCustomerSessionStorage,
  readCustomerSession,
  readOrderSessions,
  writeCustomerSession,
  writeOrderSessions,
} from '../utils/customerStorage.js';
import { useCustomerSocket } from '../hooks/useCustomerSocket.js';
import { isOrderClosed } from '../utils/orderDisplay.js';

const ORDER_STATUSES = [
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'completed',
  'cancelled',
  'rejected',
];
const IDLE_ASSISTANCE = Object.freeze({ status: 'idle', message: '' });

const isSameOrder = (a, b) =>
  Boolean(a && b) &&
  Number(a.orderNumber) === Number(b.orderNumber) &&
  (!a.cafeSlug || !b.cafeSlug || a.cafeSlug === b.cafeSlug);

const CustomerSessionContext = createContext(null);

const CUSTOMER_ROUTE_PREFIXES = [
  '/',
  '/customer',
  '/welcome',
  '/food-details',
  '/menu',
  '/cart',
  '/checkout',
  '/order-confirmation',
  '/order-tracking',
  '/states',
  '/empty',
];

function isCustomerPath(pathname) {
  if (pathname === '/') return true;
  return CUSTOMER_ROUTE_PREFIXES.some(
    (prefix) => prefix !== '/' && (pathname === prefix || pathname.startsWith(`${prefix}/`))
  );
}

function classifyQrError(err) {
  const status = err?.status || 0;
  const msg = String(err?.message || '').toLowerCase();

  if (err instanceof ApiError && (err.isNetworkError || status === 0 || status >= 500)) {
    return {
      qrStatus: 'offline',
      qrError: err.message || 'Unable to connect to CafeFlow right now.',
      shouldClearStorage: false,
    };
  }
  if (status === 403 && msg.includes('suspended')) {
    return {
      qrStatus: 'suspended',
      qrError: 'This cafe is currently suspended and unavailable for ordering.',
      shouldClearStorage: true,
    };
  }
  if (status === 403 && msg.includes('revoked')) {
    return {
      qrStatus: 'revoked',
      qrError: 'This table QR code has been revoked. Please scan the new QR code on your table.',
      shouldClearStorage: true,
    };
  }
  if (status === 403 && msg.includes('mismatch')) {
    return {
      qrStatus: 'table_mismatch',
      qrError: 'This QR code does not match the requested table number.',
      shouldClearStorage: true,
    };
  }
  if (status === 401 || status === 404 || status === 403) {
    return {
      qrStatus: 'invalid',
      qrError: err.message || 'Invalid or expired table QR code. Please scan your table QR code again.',
      shouldClearStorage: true,
    };
  }
  return {
    qrStatus: 'invalid',
    qrError: err?.message || 'Unable to verify your table QR code.',
    shouldClearStorage: false,
  };
}

export function CustomerSessionProvider({ children }) {
  const location = useLocation();
  const isCustomerRoute = isCustomerPath(location.pathname);

  const [qrCredentials, setQrCredentials] = useState(() => readCustomerSession());
  const [qrStatus, setQrStatus] = useState(() => (readCustomerSession() ? 'loading' : 'missing'));
  const [qrError, setQrError] = useState('');

  const [cafe, setCafe] = useState(null);
  const [table, setTable] = useState(null);

  const [menuCategories, setMenuCategories] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [seasonalPromo, setSeasonalPromo] = useState(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState('');

  // Every order placed from this phone, newest first. One of them is shown at a time.
  const [orderSessions, setOrderSessions] = useState(() => readOrderSessions());
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [assistance, setAssistance] = useState(IDLE_ASSISTANCE);

  const activeOrderSession = useMemo(
    () =>
      orderSessions.find((s) => isSameOrder(s, selectedOrder)) ||
      orderSessions.find((s) => !isOrderClosed(s.order)) ||
      orderSessions[0] ||
      null,
    [orderSessions, selectedOrder]
  );

  useEffect(() => {
    writeOrderSessions(orderSessions);
  }, [orderSessions]);

  const validatingRef = useRef(false);

  const refreshMenu = useCallback(async (targetSlug) => {
    const slug = targetSlug || qrCredentials?.cafeSlug;
    if (!slug) return null;

    setMenuLoading(true);
    setMenuError('');
    try {
      const data = await customerService.getPublicMenu({ cafeSlug: slug });
      setMenuCategories(data.categories);
      setMenuItems(data.items);
      setSeasonalPromo(data.seasonalPromo);
      if (data.cafe) {
        setCafe((prev) => ({
          ...(prev || {}),
          ...data.cafe,
          orderingPreferences: {
            ...(prev?.orderingPreferences || {}),
            ...(Number.isInteger(data.cafe.taxRateBps)
              ? { taxRateBps: data.cafe.taxRateBps }
              : {}),
          },
        }));
      }
      return data;
    } catch (err) {
      setMenuError(err?.message || 'Unable to load menu right now.');
      return null;
    } finally {
      setMenuLoading(false);
    }
  }, [qrCredentials?.cafeSlug]);

  const validateAndStoreQr = useCallback(async ({ cafeSlug, qrToken, tableNumber }) => {
    if (!cafeSlug || !qrToken) {
      clearCustomerSessionStorage();
      setQrCredentials(null);
      setCafe(null);
      setTable(null);
      setQrStatus('missing');
      setQrError('Please scan the QR code on your table to start ordering.');
      return { ok: false, qrStatus: 'missing' };
    }

    if (validatingRef.current) {
      return { ok: false, qrStatus: 'loading' };
    }

    validatingRef.current = true;
    setQrStatus('loading');
    setQrError('');

    try {
      const data = await customerService.getPublicWelcome({
        cafeSlug,
        qrToken,
        table: tableNumber,
      });

      const normalizedCreds = {
        cafeSlug: data.cafe.slug,
        qrToken: String(qrToken).trim(),
        tableNumber: data.table.number,
      };

      writeCustomerSession(normalizedCreds);
      setQrCredentials(normalizedCreds);
      setCafe(data.cafe);
      setTable(data.table);
      setSeasonalPromo(data.cafe?.seasonalPromo || null);
      setQrStatus('valid');
      setQrError('');

      return { ok: true, cafe: data.cafe, table: data.table, qrCredentials: normalizedCreds };
    } catch (err) {
      const classified = classifyQrError(err);
      if (classified.shouldClearStorage) {
        clearCustomerSessionStorage();
        setQrCredentials(null);
        setCafe(null);
        setTable(null);
      }
      setQrStatus(classified.qrStatus);
      setQrError(classified.qrError);
      return { ok: false, qrStatus: classified.qrStatus, error: classified.qrError };
    } finally {
      validatingRef.current = false;
    }
  }, []);

  // Capture QR params from URL or restore & revalidate sessionStorage on customer routes
  useEffect(() => {
    if (!isCustomerRoute) return;

    const params = new URLSearchParams(location.search);
    const urlSlug = (params.get('cafeSlug') || params.get('cafe') || '').trim().toLowerCase();
    const urlToken = (params.get('token') || params.get('qrToken') || '').trim();
    const urlTable = (params.get('table') || '').trim();

    if (urlToken) {
      // Strip sensitive QR token from browser address bar immediately
      params.delete('token');
      params.delete('qrToken');
      const remaining = params.toString();
      const nextUrl = `${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash || ''}`;
      window.history.replaceState(null, '', nextUrl);

      if (!urlSlug) {
        clearCustomerSessionStorage();
        setQrCredentials(null);
        setCafe(null);
        setTable(null);
        setQrStatus('invalid');
        setQrError('Cafe identifier missing from QR link. Please scan your table QR code again.');
        return;
      }

      validateAndStoreQr({
        cafeSlug: urlSlug,
        qrToken: urlToken,
        tableNumber: urlTable || undefined,
      }).then((res) => {
        if (res.ok) {
          refreshMenu(res.cafe.slug);
        }
      });
      return;
    }

    const stored = readCustomerSession();
    if (stored?.cafeSlug && stored?.qrToken) {
      // Revalidate restored QR session with backend if cafe/table not yet verified in memory
      if (!cafe || qrStatus !== 'valid') {
        validateAndStoreQr({
          cafeSlug: stored.cafeSlug,
          qrToken: stored.qrToken,
        }).then((res) => {
          if (res.ok) {
            refreshMenu(res.cafe.slug);
          }
        });
      }
    } else {
      setQrStatus('missing');
      setQrError('Please scan the QR code on your table to start ordering.');
    }
  }, [isCustomerRoute, location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  const revalidateQrSession = useCallback(async () => {
    const active = qrCredentials || readCustomerSession();
    if (!active?.cafeSlug || !active?.qrToken) {
      setQrStatus('missing');
      setQrError('Please scan the QR code on your table to start ordering.');
      return { ok: false, qrStatus: 'missing' };
    }
    const res = await validateAndStoreQr({
      cafeSlug: active.cafeSlug,
      qrToken: active.qrToken,
    });
    if (res.ok) {
      await refreshMenu(res.cafe.slug);
    }
    return res;
  }, [qrCredentials, refreshMenu, validateAndStoreQr]);

  /** Adds a placed order (or updates it) and shows it. */
  const setActiveOrderSession = useCallback((session) => {
    if (!session?.orderNumber || !session.trackingToken) return;
    setOrderSessions((prev) => {
      const existing = prev.find((s) => isSameOrder(s, session));
      return [
        { ...session, savedAt: existing?.savedAt || Date.now() },
        ...prev.filter((s) => !isSameOrder(s, session)),
      ];
    });
    setSelectedOrder({ cafeSlug: session.cafeSlug, orderNumber: session.orderNumber });
  }, []);

  /** Merges fresh server data into whichever stored order it belongs to. */
  const updateActiveOrderSnapshot = useCallback((orderDoc) => {
    if (!orderDoc) return;
    setOrderSessions((prev) =>
      prev.map((s) =>
        isSameOrder(s, orderDoc) ? { ...s, order: { ...s.order, ...orderDoc } } : s
      )
    );
  }, []);

  /** Removes an order from this phone; the shown one by default. */
  const clearOrderSession = useCallback(
    (session) => {
      const target = session?.orderNumber ? session : activeOrderSession;
      setOrderSessions((prev) => prev.filter((s) => !isSameOrder(s, target)));
      setSelectedOrder(null);
    },
    [activeOrderSession]
  );

  // Read through a ref so that polling timers are not restarted by every update
  const orderSessionsRef = useRef(orderSessions);
  orderSessionsRef.current = orderSessions;

  const refreshOrder = useCallback(
    async (session) => {
      const freshOrder = await customerService.trackPublicOrder(session);
      updateActiveOrderSnapshot(freshOrder);
      return freshOrder;
    },
    [updateActiveOrderSnapshot]
  );

  const refreshOpenOrders = useCallback(
    () =>
      Promise.allSettled(
        orderSessionsRef.current.filter((s) => !isOrderClosed(s.order)).map(refreshOrder)
      ),
    [refreshOrder]
  );

  const activeCafeSlug = activeOrderSession?.cafeSlug;
  const activeOrderNumber = activeOrderSession?.orderNumber;
  const activeTrackingToken = activeOrderSession?.trackingToken;

  /** Throws when the order cannot be loaded, so pages can show why. */
  const refreshActiveOrder = useCallback(async () => {
    if (!activeOrderNumber) return null;
    return refreshOrder({
      cafeSlug: activeCafeSlug,
      orderNumber: activeOrderNumber,
      trackingToken: activeTrackingToken,
    });
  }, [activeCafeSlug, activeOrderNumber, activeTrackingToken, refreshOrder]);

  const callWaiter = useCallback(async () => {
    if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
      setAssistance({ status: 'idle', message: 'Scan your table QR code to call a waiter.' });
      return;
    }
    setAssistance({ status: 'submitting', message: '' });
    try {
      await customerService.requestWaiterAssistance(qrCredentials);
      setAssistance({ status: 'pending', message: 'A waiter has been notified.' });
    } catch (err) {
      if (err?.status === 409) {
        setAssistance({ status: 'pending', message: 'A waiter has already been called.' });
      } else {
        setAssistance({
          status: 'idle',
          message: err?.message || 'Unable to notify a waiter right now.',
        });
      }
    }
  }, [qrCredentials]);

  const handleCustomerOrderSocketEvent = useCallback(
    (payload) => {
      if (payload && Number(payload.orderNumber) === Number(activeOrderNumber)) {
        updateActiveOrderSnapshot({
          cafeSlug: activeCafeSlug,
          orderNumber: activeOrderNumber,
          // Payment events carry a payment status ("captured") in the same field
          ...(ORDER_STATUSES.includes(payload.status) ? { status: payload.status } : {}),
          ...(payload.statusReason !== undefined ? { statusReason: payload.statusReason } : {}),
          ...(payload.paymentStatus ? { paymentStatus: payload.paymentStatus } : {}),
          ...(payload.refundStatus ? { refundStatus: payload.refundStatus } : {}),
        });
      }
      refreshActiveOrder().catch(() => {});
    },
    [activeCafeSlug, activeOrderNumber, refreshActiveOrder, updateActiveOrderSnapshot]
  );

  const customerSocket = useCustomerSocket({
    cafeSlug: qrCredentials?.cafeSlug || activeOrderSession?.cafeSlug,
    qrToken: qrStatus === 'valid' ? qrCredentials?.qrToken : null,
    orderNumber: activeOrderSession?.orderNumber,
    trackingToken: activeOrderSession?.trackingToken,
    enabled:
      isCustomerRoute &&
      Boolean(
        (qrStatus === 'valid' && qrCredentials?.qrToken) ||
          (activeOrderSession?.orderNumber && activeOrderSession?.trackingToken)
      ),
    onMenuUpdated: () => {
      refreshMenu();
    },
    onCategoriesUpdated: () => {
      refreshMenu();
    },
    onOrderEvent: handleCustomerOrderSocketEvent,
    onPaymentEvent: handleCustomerOrderSocketEvent,
    onAssistanceAcknowledged: () =>
      setAssistance({ status: 'acknowledged', message: 'A waiter is on the way to your table.' }),
    onAssistanceResolved: () => setAssistance(IDLE_ASSISTANCE),
    onReconnect: () => {
      // An answer may have been missed while offline, so let the customer call again
      setAssistance((prev) => (prev.status === 'pending' ? IDLE_ASSISTANCE : prev));
      if (qrStatus === 'valid' && qrCredentials?.cafeSlug) {
        refreshMenu(qrCredentials.cafeSlug);
      }
      refreshOpenOrders();
    },
  });

  const openOrderCount = orderSessions.filter((s) => !isOrderClosed(s.order)).length;
  // Live updates cover the order on screen; the others are checked now and then
  const pollMs = customerSocket.connectionState === 'connected' ? 30000 : 10000;
  const needsPolling =
    openOrderCount > (customerSocket.connectionState === 'connected' ? 1 : 0) ||
    (openOrderCount === 1 && isOrderClosed(activeOrderSession?.order));

  // Saved orders may be hours old when the page is opened again
  useEffect(() => {
    if (isCustomerRoute) refreshOpenOrders();
  }, [isCustomerRoute, refreshOpenOrders]);

  useEffect(() => {
    if (!isCustomerRoute || !needsPolling) return undefined;
    const timer = window.setInterval(refreshOpenOrders, pollMs);
    return () => window.clearInterval(timer);
  }, [isCustomerRoute, needsPolling, pollMs, refreshOpenOrders]);

  const taxRateBps = useMemo(() => {
    const raw = cafe?.orderingPreferences?.taxRateBps ?? cafe?.taxRateBps ?? 0;
    return Number.isInteger(raw) && raw >= 0 ? raw : 0;
  }, [cafe]);

  const value = useMemo(
    () => ({
      qrCredentials,
      qrStatus,
      qrError,
      cafe,
      table,
      taxRateBps,
      menuCategories,
      menuItems,
      seasonalPromo,
      menuLoading,
      menuError,
      orderSessions,
      selectOrderSession: setSelectedOrder,
      activeOrderSession,
      assistance,
      callWaiter,
      socketConnectionState: customerSocket.connectionState,
      socketError: customerSocket.socketError,
      refreshMenu,
      revalidateQrSession,
      setActiveOrderSession,
      updateActiveOrderSnapshot,
      clearOrderSession,
      refreshActiveOrder,
    }),
    [
      qrCredentials,
      qrStatus,
      qrError,
      cafe,
      table,
      taxRateBps,
      menuCategories,
      menuItems,
      seasonalPromo,
      menuLoading,
      menuError,
      orderSessions,
      activeOrderSession,
      assistance,
      callWaiter,
      customerSocket.connectionState,
      customerSocket.socketError,
      refreshMenu,
      revalidateQrSession,
      setActiveOrderSession,
      updateActiveOrderSnapshot,
      clearOrderSession,
      refreshActiveOrder,
    ]
  );

  return (
    <CustomerSessionContext.Provider value={value}>
      {children}
    </CustomerSessionContext.Provider>
  );
}

export function useCustomerSession() {
  const ctx = useContext(CustomerSessionContext);
  if (!ctx) {
    throw new Error('useCustomerSession must be used within a CustomerSessionProvider');
  }
  return ctx;
}
