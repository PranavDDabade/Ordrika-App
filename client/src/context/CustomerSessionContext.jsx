import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError } from '../services/apiClient.js';
import * as customerService from '../services/customerService.js';
import {
  clearActiveOrderSession,
  clearCustomerSessionStorage,
  readActiveOrderSession,
  readCustomerSession,
  writeActiveOrderSession,
  writeCustomerSession,
} from '../utils/customerStorage.js';
import { useCustomerSocket } from '../hooks/useCustomerSocket.js';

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

  const [activeOrderSession, setActiveOrderSessionState] = useState(() =>
    readActiveOrderSession()
  );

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

  const setActiveOrderSession = useCallback((nextSession) => {
    if (!nextSession) {
      clearActiveOrderSession();
      setActiveOrderSessionState(null);
      return;
    }
    writeActiveOrderSession(nextSession);
    setActiveOrderSessionState(nextSession);
  }, []);

  const updateActiveOrderSnapshot = useCallback((orderDoc) => {
    if (!orderDoc) return;
    setActiveOrderSessionState((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, order: orderDoc };
      writeActiveOrderSession(updated);
      return updated;
    });
  }, []);

  const clearOrderSession = useCallback(() => {
    clearActiveOrderSession();
    setActiveOrderSessionState(null);
  }, []);

  const refreshActiveOrder = useCallback(async () => {
    const current = activeOrderSession;
    if (!current?.cafeSlug || !current?.orderNumber || !current?.trackingToken) {
      return null;
    }
    try {
      const freshOrder = await customerService.trackPublicOrder({
        cafeSlug: current.cafeSlug,
        orderNumber: current.orderNumber,
        trackingToken: current.trackingToken,
      });
      if (freshOrder) {
        updateActiveOrderSnapshot(freshOrder);
      }
      return freshOrder;
    } catch {
      return null;
    }
  }, [activeOrderSession, updateActiveOrderSnapshot]);

  const handleCustomerOrderSocketEvent = useCallback(
    (payload) => {
      if (payload && Number(payload.orderNumber) === Number(activeOrderSession?.orderNumber)) {
        setActiveOrderSessionState((prev) => {
          if (!prev?.order) return prev;
          const patched = {
            ...prev,
            order: {
              ...prev.order,
              ...(payload.status ? { status: payload.status } : {}),
              ...(payload.statusReason !== undefined ? { statusReason: payload.statusReason } : {}),
              ...(payload.paymentStatus ? { paymentStatus: payload.paymentStatus } : {}),
            },
          };
          writeActiveOrderSession(patched);
          return patched;
        });
      }
      refreshActiveOrder();
    },
    [activeOrderSession?.orderNumber, refreshActiveOrder]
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
    onReconnect: () => {
      if (qrStatus === 'valid' && qrCredentials?.cafeSlug) {
        refreshMenu(qrCredentials.cafeSlug);
      }
      if (activeOrderSession?.orderNumber && activeOrderSession?.trackingToken) {
        refreshActiveOrder();
      }
    },
  });

  const isActiveOrderTerminal = Boolean(
    activeOrderSession?.order &&
      ['completed', 'cancelled', 'rejected'].includes(activeOrderSession.order.status)
  );

  useEffect(() => {
    if (
      !isCustomerRoute ||
      !activeOrderSession?.cafeSlug ||
      !activeOrderSession?.orderNumber ||
      !activeOrderSession?.trackingToken ||
      isActiveOrderTerminal ||
      customerSocket.connectionState === 'connected'
    ) {
      return undefined;
    }

    const timer = window.setInterval(() => {
      refreshActiveOrder();
    }, 10000);

    return () => window.clearInterval(timer);
  }, [
    isCustomerRoute,
    activeOrderSession?.cafeSlug,
    activeOrderSession?.orderNumber,
    activeOrderSession?.trackingToken,
    isActiveOrderTerminal,
    customerSocket.connectionState,
    refreshActiveOrder,
  ]);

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
      activeOrderSession,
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
      activeOrderSession,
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
