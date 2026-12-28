import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError } from '../services/apiClient.js';
import * as customerService from '../services/customerService.js';
import {
  clearCustomerSessionStorage,
  readCustomerSession,
  readOrderSessions,
  readTableParticipant,
  readTableSitting,
  writeCustomerSession,
  writeTableParticipant,
  writeGuestDetails,
  writeOrderSessions,
  writeTableSitting,
} from '../utils/customerStorage.js';
import { useBackOnline } from '../utils/connection.js';
import { useCustomerSocket } from '../hooks/useCustomerSocket.js';
import { subscribeBrandingBroadcast, useCafeTheme } from '../theme/useCafeTheme.js';
import { useI18n } from '../i18n/I18nProvider.jsx';

const CustomerSessionContext = createContext(null);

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

export const TERMINAL_ORDER_STATUSES = ['completed', 'cancelled', 'rejected'];

export function isOrderTerminal(order) {
  return Boolean(order && TERMINAL_ORDER_STATUSES.includes(order.status));
}

export const ASSISTANCE_OPTIONS = [
  { type: 'waiter_assistance', label: 'Call a waiter', hint: 'Someone will come right over' },
  { type: 'water', label: 'Water, please', hint: 'Still water for the table' },
  { type: 'cutlery', label: 'Cutlery & napkins', hint: 'Extra spoons, forks or tissues' },
  { type: 'bill', label: 'Bring the bill', hint: 'Settle up at your table' },
];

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
  const [offers, setOffers] = useState([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState('');

  // All orders placed from this browser tab (multi-round dining), newest first
  const [orderSessions, setOrderSessionsState] = useState(() => readOrderSessions());
  const [focusedOrderNumber, setFocusedOrderNumber] = useState(
    () => readOrderSessions()[0]?.orderNumber || null
  );

  // Waiter assistance state keyed by request type: 'idle' | 'submitting' | 'pending' | 'acknowledged'
  const [assistanceByType, setAssistanceByType] = useState({});
  // Latest table-level UPI payment event (sent / confirmed / rejected) for the bill screen
  const [lastUpiUpdate, setLastUpiUpdate] = useState(null);
  const [assistanceNotice, setAssistanceNotice] = useState('');
  // This phone's place in the table session: { number, status, tableNumber, participantCount,
  // participant: { label } }, or { status: 'closed' } after staff closed it
  const [tableSession, setTableSession] = useState(null);
  const [participantToken, setParticipantToken] = useState('');
  const joiningRef = useRef(null);
  const pendingGroupCodeRef = useRef('');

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
      setOffers(data.offers || []);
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

  /**
   * A table's visit starts again each time staff free it. When this phone sees a new visit
   * (on scanning the QR code, or live when the table is cleared), it forgets the previous
   * guests' orders, saved name/email and waiter requests, so a shared phone or the next
   * person at the table never sees them.
   */
  const applyTableSitting = useCallback(({ cafeSlug, tableNumber, sittingStartedAt }) => {
    if (!cafeSlug || !tableNumber) return;
    const current = {
      cafeSlug,
      tableNumber: String(tableNumber),
      sittingStartedAt: sittingStartedAt ? new Date(sittingStartedAt).toISOString() : null,
    };
    const previous = readTableSitting();
    writeTableSitting(current);

    const isNewVisit =
      Boolean(previous) &&
      (previous.cafeSlug !== current.cafeSlug ||
        previous.tableNumber !== current.tableNumber ||
        previous.sittingStartedAt !== current.sittingStartedAt);
    if (isNewVisit) {
      writeGuestDetails({});
      setAssistanceByType({});
      setAssistanceNotice('');
    }

    // Orders placed at this table before the visit began always belong to earlier guests
    if (!current.sittingStartedAt) return;
    const startedAt = new Date(current.sittingStartedAt).getTime();
    setOrderSessionsState((prev) => {
      const next = prev.filter((s) => {
        const sameTable =
          s.cafeSlug === cafeSlug && String(s.order?.tableNumber ?? '') === current.tableNumber;
        if (!sameTable) return true;
        const placedAt = new Date(s.order?.createdAt || s.savedAt || 0).getTime();
        return placedAt >= startedAt;
      });
      if (next.length === prev.length) return prev;
      writeOrderSessions(next);
      return next;
    });
  }, []);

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
      applyTableSitting({
        cafeSlug: data.cafe.slug,
        tableNumber: data.table.number,
        sittingStartedAt: data.table.sittingStartedAt,
      });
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
  }, [applyTableSitting]);

  // Capture QR params from URL or restore & revalidate sessionStorage on customer routes
  useEffect(() => {
    if (!isCustomerRoute) return;

    const params = new URLSearchParams(location.search);
    const urlSlug = (params.get('cafeSlug') || params.get('cafe') || '').trim().toLowerCase();
    const urlToken = (params.get('token') || params.get('qrToken') || '').trim();
    const urlTable = (params.get('table') || '').trim();
    const urlGroup = (params.get('group') || params.get('joinCode') || '').trim();

    if (urlGroup) {
      pendingGroupCodeRef.current = urlGroup;
      params.delete('group');
      params.delete('joinCode');
      if (!urlToken) {
        const remaining = params.toString();
        const nextUrl = `${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash || ''}`;
        window.history.replaceState(null, '', nextUrl);
      }
    }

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

  // Quietly re-reads how this cafe takes orders and payments (no loading screen). The owner may
  // have changed them since this page opened, e.g. switched on UPI or counter payment.
  const refreshCafeSettings = useCallback(async () => {
    const active = qrCredentials || readCustomerSession();
    if (!active?.cafeSlug || !active?.qrToken) return null;
    try {
      const data = await customerService.getPublicWelcome({
        cafeSlug: active.cafeSlug,
        qrToken: active.qrToken,
      });
      if (data?.cafe) {
        setCafe((prev) => ({
          ...(prev || {}),
          ...data.cafe,
          orderingPreferences: {
            ...(prev?.orderingPreferences || {}),
            ...(data.cafe.orderingPreferences || {}),
          },
        }));
      }
      return data?.cafe || null;
    } catch {
      return null;
    }
  }, [qrCredentials]);

  const commitOrderSessions = useCallback((updater) => {
    setOrderSessionsState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      writeOrderSessions(next);
      return next;
    });
  }, []);

  /** Adds this guest's (or billing party's) orders from the server that this phone no longer remembers. */
  const recoverSessionOrders = useCallback(
    async (creds, token, { replaceForCafe = false } = {}) => {
      try {
        const data = await customerService.getTableSession({
          cafeSlug: creds.cafeSlug,
          qrToken: creds.qrToken,
          participantToken: token,
        });
        if (data?.session) setTableSession(data.session);
        const recovered = (data?.orders || []).filter((o) => o?.order && o.trackingToken);
        commitOrderSessions((prev) => {
          const base = replaceForCafe
            ? prev.filter((s) => s.cafeSlug !== creds.cafeSlug)
            : prev;
          const known = new Set(base.map((s) => `${s.cafeSlug}:${Number(s.orderNumber)}`));
          const additions = recovered
            .filter((o) => !known.has(`${creds.cafeSlug}:${Number(o.order.orderNumber)}`))
            .map((o) => ({
              cafeSlug: creds.cafeSlug,
              orderNumber: o.order.orderNumber,
              trackingToken: o.trackingToken,
              participantToken: token,
              order: o.order,
              savedAt: Date.now(),
            }));
          return [...additions, ...base];
        });
      } catch {
        // Recovery is a convenience: orders placed on this phone are still stored locally
      }
    },
    [commitOrderSessions]
  );

  /**
   * Joins the table session as this phone's guest (the same guest again after a reload).
   * forceNew starts over without the stored credential, e.g. after the last session closed.
   * Returns the participant token, or '' when the session could not be joined.
   */
  const joinTableSession = useCallback(
    (creds, { forceNew = false, joinCode = '', mode = '', partyName = '', kind = '' } = {}) => {
      if (!creds?.cafeSlug || !creds?.qrToken || !creds?.tableNumber) return Promise.resolve('');
      if (joiningRef.current) return joiningRef.current;
      const stored = forceNew ? '' : readTableParticipant(creds.cafeSlug, creds.tableNumber);
      const effectiveJoinCode = joinCode || pendingGroupCodeRef.current || '';
      if (effectiveJoinCode) pendingGroupCodeRef.current = '';
      const run = (async () => {
        try {
          const data = await customerService.joinTableSession({
            cafeSlug: creds.cafeSlug,
            qrToken: creds.qrToken,
            participantToken: stored,
            ...(effectiveJoinCode ? { joinCode: effectiveJoinCode } : {}),
            ...(mode ? { mode } : {}),
            ...(partyName ? { partyName } : {}),
            ...(kind ? { kind } : {}),
          });
          const token = data?.participantToken || stored;
          writeTableParticipant(creds.cafeSlug, creds.tableNumber, token);
          setParticipantToken(token);
          setTableSession(data?.session || null);
          if (data?.rejoined || effectiveJoinCode) {
            void recoverSessionOrders(creds, token, { replaceForCafe: Boolean(effectiveJoinCode) });
          }
          return token;
        } catch (err) {
          if (err?.data?.error?.code === 'TABLE_SESSION_CLOSING') {
            setTableSession((prev) => ({ ...(prev || {}), status: 'closing' }));
          }
          return '';
        } finally {
          joiningRef.current = null;
        }
      })();
      joiningRef.current = run;
      return run;
    },
    [recoverSessionOrders]
  );

  /** Switches this phone to a new individual/group bill or joins a friend's group by code. */
  const switchBillingParty = useCallback(
    async ({ joinCode = '', partyName = '', kind = 'group', displayName = '', mode = '' } = {}) => {
      if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
        return { ok: false, error: 'Scan your table QR code first.' };
      }
      const stored =
        participantToken ||
        readTableParticipant(qrCredentials.cafeSlug, qrCredentials.tableNumber);
      try {
        const data = await customerService.manageBillingParty({
          cafeSlug: qrCredentials.cafeSlug,
          qrToken: qrCredentials.qrToken,
          participantToken: stored,
          displayName,
          mode: mode || (joinCode ? 'join_group' : 'new_bill'),
          joinCode,
          partyName,
          kind,
        });
        const nextToken = data?.participantToken || stored;
        if (nextToken) {
          writeTableParticipant(qrCredentials.cafeSlug, qrCredentials.tableNumber, nextToken);
          setParticipantToken(nextToken);
        }
        if (data?.session) setTableSession(data.session);
        // Waiter calls belong to the group this phone just left
        setAssistanceByType({});
        setAssistanceNotice('');
        await recoverSessionOrders(qrCredentials, nextToken, { replaceForCafe: true });
        return { ok: true, session: data?.session || null };
      } catch (err) {
        return { ok: false, error: err?.message || 'Unable to switch billing group.' };
      }
    },
    [qrCredentials, participantToken, recoverSessionOrders]
  );

  /** The credential to send with an order: joins first if this phone has none yet. */
  const ensureTableParticipant = useCallback(
    async ({ forceNew = false } = {}) => {
      if (!forceNew && participantToken) return participantToken;
      if (forceNew) {
        writeTableParticipant(qrCredentials?.cafeSlug, qrCredentials?.tableNumber, '');
        setParticipantToken('');
      }
      return joinTableSession(qrCredentials, { forceNew });
    },
    [participantToken, qrCredentials, joinTableSession]
  );

  /** Staff closed the session: this phone forgets its credential and joins anew on its next order. */
  const handleTableSessionEnded = useCallback(() => {
    writeTableParticipant(qrCredentials?.cafeSlug, qrCredentials?.tableNumber, '');
    setParticipantToken('');
    setTableSession((prev) => (prev ? { ...prev, status: 'closed' } : null));
  }, [qrCredentials?.cafeSlug, qrCredentials?.tableNumber]);

  // Join the table session as soon as the table QR code checks out
  useEffect(() => {
    if (!isCustomerRoute || qrStatus !== 'valid' || !qrCredentials?.qrToken) return;
    void joinTableSession(qrCredentials);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCustomerRoute, qrStatus, qrCredentials?.cafeSlug, qrCredentials?.qrToken, qrCredentials?.tableNumber]);

  // Orders visible for the current cafe (or all, when no QR session is active)
  const scopedOrderSessions = useMemo(() => {
    const slug = qrCredentials?.cafeSlug;
    return slug ? orderSessions.filter((s) => s.cafeSlug === slug) : orderSessions;
  }, [orderSessions, qrCredentials?.cafeSlug]);

  const activeOrderSession = useMemo(() => {
    if (scopedOrderSessions.length === 0) return null;
    return (
      scopedOrderSessions.find((s) => Number(s.orderNumber) === Number(focusedOrderNumber)) ||
      scopedOrderSessions[0]
    );
  }, [scopedOrderSessions, focusedOrderNumber]);

  const openOrderSessions = useMemo(
    () => scopedOrderSessions.filter((s) => !isOrderTerminal(s.order)),
    [scopedOrderSessions]
  );

  /** Adds (or replaces) an order session and focuses it. Passing null dismisses the focused order. */
  const setActiveOrderSession = useCallback(
    (nextSession) => {
      if (!nextSession) {
        const target = focusedOrderNumber;
        commitOrderSessions((prev) =>
          prev.filter((s) => Number(s.orderNumber) !== Number(target))
        );
        setFocusedOrderNumber(null);
        return;
      }
      commitOrderSessions((prev) => {
        const isSame = (s) =>
          s.cafeSlug === nextSession.cafeSlug &&
          Number(s.orderNumber) === Number(nextSession.orderNumber);
        const existing = prev.find(isSame);
        // savedAt drives the 12-hour expiry of orders kept on this phone
        return [
          {
            ...nextSession,
            // Kept with the order: this phone's credential is dropped when the session closes
            participantToken:
              nextSession.participantToken || existing?.participantToken || participantToken,
            savedAt: existing?.savedAt || Date.now(),
          },
          ...prev.filter((s) => !isSame(s)),
        ];
      });
      setFocusedOrderNumber(nextSession.orderNumber);
    },
    [commitOrderSessions, focusedOrderNumber, participantToken]
  );

  const focusOrder = useCallback((orderNumber) => {
    setFocusedOrderNumber(orderNumber);
  }, []);

  /** Replaces the stored snapshot for whichever session matches orderDoc.orderNumber. */
  const updateActiveOrderSnapshot = useCallback(
    (orderDoc) => {
      if (!orderDoc?.orderNumber) return;
      commitOrderSessions((prev) =>
        prev.map((s) =>
          Number(s.orderNumber) === Number(orderDoc.orderNumber) &&
          (!orderDoc.cafeSlug || orderDoc.cafeSlug === s.cafeSlug)
            ? { ...s, order: { ...s.order, ...orderDoc } }
            : s
        )
      );
    },
    [commitOrderSessions]
  );

  /** Removes the focused order from this device (e.g. "Dismiss" on a finished order). */
  const clearOrderSession = useCallback(
    (orderNumber) => {
      const target =
        typeof orderNumber === 'number' || typeof orderNumber === 'string'
          ? orderNumber
          : activeOrderSession?.orderNumber;
      commitOrderSessions((prev) =>
        prev.filter((s) => Number(s.orderNumber) !== Number(target))
      );
      setFocusedOrderNumber(null);
    },
    [activeOrderSession?.orderNumber, commitOrderSessions]
  );

  const refreshOrder = useCallback(
    async (session) => {
      if (!session?.cafeSlug || !session?.orderNumber || !session?.trackingToken) return null;
      try {
        const fresh = await customerService.trackPublicOrder({
          cafeSlug: session.cafeSlug,
          orderNumber: session.orderNumber,
          trackingToken: session.trackingToken,
          participantToken: session.participantToken || participantToken,
        });
        if (fresh) updateActiveOrderSnapshot(fresh);
        return fresh;
      } catch {
        return null;
      }
    },
    [updateActiveOrderSnapshot, participantToken]
  );

  const refreshActiveOrder = useCallback(
    () => refreshOrder(activeOrderSession),
    [activeOrderSession, refreshOrder]
  );

  const refreshOpenOrders = useCallback(
    () => Promise.all(openOrderSessions.map((s) => refreshOrder(s))),
    [openOrderSessions, refreshOrder]
  );

  const handleCustomerOrderSocketEvent = useCallback(
    (payload) => {
      const target = orderSessions.find(
        (s) => payload && Number(s.orderNumber) === Number(payload.orderNumber)
      );
      if (!target) {
        // A friend on the same bill ordered: this phone follows and can rate that order too
        if (payload?.orderNumber && qrCredentials && participantToken) {
          void recoverSessionOrders(qrCredentials, participantToken);
        }
        return;
      }
      // Optimistic patch from the socket payload, then fetch the authoritative snapshot
      if (target.order) {
        updateActiveOrderSnapshot({
          ...target.order,
          // Payment events carry a payment status ("captured") in the same field
          ...(ORDER_STATUSES.includes(payload.status) ? { status: payload.status } : {}),
          ...(payload.statusReason !== undefined ? { statusReason: payload.statusReason } : {}),
          ...(payload.paymentStatus ? { paymentStatus: payload.paymentStatus } : {}),
          ...(payload.refundStatus ? { refundStatus: payload.refundStatus } : {}),
        });
      }
      refreshOrder(target);
    },
    [
      orderSessions,
      refreshOrder,
      updateActiveOrderSnapshot,
      qrCredentials,
      participantToken,
      recoverSessionOrders,
    ]
  );

  const requestAssistance = useCallback(
    async (requestType = 'waiter_assistance', message = '') => {
      const current = assistanceByType[requestType];
      if (current === 'submitting' || current === 'pending') {
        return { ok: false, reason: 'pending' };
      }
      if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
        setAssistanceNotice('Scan your table QR code to reach a waiter.');
        return { ok: false, reason: 'missing_qr' };
      }

      setAssistanceByType((prev) => ({ ...prev, [requestType]: 'submitting' }));
      setAssistanceNotice('');
      try {
        const result = await customerService.requestWaiterAssistance({
          cafeSlug: qrCredentials.cafeSlug,
          qrToken: qrCredentials.qrToken,
          tableNumber: table?.number || qrCredentials.tableNumber,
          participantToken,
          requestType,
          message,
        });
        setAssistanceByType((prev) => ({ ...prev, [requestType]: 'pending' }));
        setAssistanceNotice(result.message || 'A waiter has been notified.');
        return { ok: true };
      } catch (err) {
        if (err?.status === 409) {
          setAssistanceByType((prev) => ({ ...prev, [requestType]: 'pending' }));
          setAssistanceNotice('Already requested — a waiter will be with you shortly.');
          return { ok: true, reason: 'already_pending' };
        }
        setAssistanceByType((prev) => ({ ...prev, [requestType]: 'idle' }));
        setAssistanceNotice(err?.message || 'Unable to reach a waiter right now.');
        return { ok: false, reason: 'error' };
      }
    },
    [assistanceByType, participantToken, qrCredentials, table?.number]
  );

  // A call without a group is answered to the whole table: only the phone that is waiting shows it
  const isOwnCall = (payload) =>
    Boolean(payload?.billingPartyId) ||
    assistanceByType[payload?.requestType || 'waiter_assistance'] === 'pending';

  const handleAssistanceAcknowledged = useCallback((payload) => {
    const type = payload?.requestType || 'waiter_assistance';
    setAssistanceByType((prev) => ({ ...prev, [type]: 'acknowledged' }));
    setAssistanceNotice('A waiter is on the way to your table.');
    // Allow a fresh request of the same type after a short while
    window.setTimeout(() => {
      setAssistanceByType((prev) =>
        prev[type] === 'acknowledged' ? { ...prev, [type]: 'idle' } : prev
      );
    }, 60000);
  }, []);

  const customerSocket = useCustomerSocket({
    cafeSlug: qrCredentials?.cafeSlug || activeOrderSession?.cafeSlug,
    qrToken: qrStatus === 'valid' ? qrCredentials?.qrToken : null,
    orderNumber: activeOrderSession?.orderNumber,
    trackingToken: activeOrderSession?.trackingToken,
    extraOrders: openOrderSessions,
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
    // A UPI payment for this table was sent or checked by staff: the bill screen reloads
    onUpiUpdated: (payload) => setLastUpiUpdate({ ...payload, receivedAt: Date.now() }),
    onCafeSettingsUpdated: (payload) => {
      if (payload?.branding) {
        setCafe((prev) => (prev ? { ...prev, branding: payload.branding } : prev));
      }
      refreshCafeSettings();
    },
    participantToken: qrStatus === 'valid' ? participantToken : '',
    billingPartyId: tableSession?.billingParty?.id || '',
    onTableSessionJoined: (ack) => {
      if (ack?.ok && ack.session) {
        setTableSession(ack.session);
      } else if (ack?.code === 'TABLE_SESSION_ENDED') {
        handleTableSessionEnded();
      }
    },
    onTableSessionEvent: ({ event, payload }) => {
      if (event === 'table:session_closed') {
        handleTableSessionEnded();
        return;
      }
      setTableSession((prev) =>
        prev
          ? {
              ...prev,
              status: event === 'table:close_requested' ? 'closing' : payload?.status || prev.status,
              participantCount: payload?.participantCount ?? prev.participantCount,
            }
          : prev
      );
    },
    onAssistanceAcknowledged: (payload) => {
      if (isOwnCall(payload)) handleAssistanceAcknowledged(payload);
    },
    onTableStatus: (payload) => {
      // The table was freed while this phone was open: the next guests start a new visit
      if (payload?.status === 'Available' && payload.sittingStartedAt) {
        applyTableSitting({
          cafeSlug: qrCredentials?.cafeSlug,
          tableNumber: payload.tableNumber,
          sittingStartedAt: payload.sittingStartedAt,
        });
      }
    },
    onAssistanceResolved: (payload) => {
      const type = payload?.requestType || 'waiter_assistance';
      setAssistanceByType((prev) => ({ ...prev, [type]: 'idle' }));
    },
    onReconnect: () => {
      // An answer may have been missed while offline, so let the guest ask again
      setAssistanceByType((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([type, state]) => [type, state === 'pending' ? 'idle' : state])
        )
      );
      if (qrStatus === 'valid' && qrCredentials?.cafeSlug) {
        refreshMenu(qrCredentials.cafeSlug);
        refreshCafeSettings();
      }
      refreshOpenOrders();
    },
  });

  // Phones suspend background tabs: resync open orders when the guest comes back
  useEffect(() => {
    if (!isCustomerRoute) return undefined;
    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshOpenOrders();
      }
    };
    document.addEventListener('visibilitychange', handleVisible);
    return () => document.removeEventListener('visibilitychange', handleVisible);
  }, [isCustomerRoute, refreshOpenOrders]);

  useBackOnline(refreshOpenOrders);

  const hasOpenOrders = openOrderSessions.length > 0;

  // Fallback polling only while the realtime socket is unavailable
  useEffect(() => {
    if (!isCustomerRoute || !hasOpenOrders || customerSocket.connectionState === 'connected') {
      return undefined;
    }
    const timer = window.setInterval(() => {
      refreshOpenOrders();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [isCustomerRoute, hasOpenOrders, customerSocket.connectionState, refreshOpenOrders]);

  // Live cross-tab sync in case the owner updates theme/branding in another browser tab
  useEffect(() => {
    if (!isCustomerRoute) return undefined;
    return subscribeBrandingBroadcast((msg) => {
      const matchesCafe =
        (msg.cafeId && cafe?.id && String(msg.cafeId) === String(cafe.id)) ||
        (msg.cafeSlug && (cafe?.slug || qrCredentials?.cafeSlug) && String(msg.cafeSlug) === String(cafe?.slug || qrCredentials?.cafeSlug));
      if (!matchesCafe) return;
      setCafe((prev) => (prev ? { ...prev, branding: msg.branding } : prev));
    });
  }, [isCustomerRoute, cafe?.id, cafe?.slug, qrCredentials?.cafeSlug]);

  // Guest pages wear the cafe's own colours (including root QR landing `/?token=...`); staff screens keep their own
  const isGuestThemeRoute =
    location.pathname.startsWith('/customer') ||
    (location.pathname !== '/' && isCustomerRoute) ||
    (location.pathname === '/' && Boolean(qrCredentials?.qrToken));
  useCafeTheme(cafe?.branding || null, isGuestThemeRoute);

  const { setDefaultLang } = useI18n();
  const cafeDefaultLanguage = cafe?.branding?.defaultLanguage;
  useEffect(() => {
    if (cafeDefaultLanguage) setDefaultLang(cafeDefaultLanguage);
  }, [cafeDefaultLanguage, setDefaultLang]);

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
      offers,
      menuLoading,
      menuError,
      activeOrderSession,
      orderSessions: scopedOrderSessions,
      openOrderSessions,
      socketConnectionState: customerSocket.connectionState,
      socketError: customerSocket.socketError,
      assistanceByType,
      assistanceNotice,
      lastUpiUpdate,
      tableSession,
      participantToken,
      ensureTableParticipant,
      switchBillingParty,
      refreshMenu,
      refreshCafeSettings,
      revalidateQrSession,
      setActiveOrderSession,
      updateActiveOrderSnapshot,
      clearOrderSession,
      refreshActiveOrder,
      refreshOrder,
      focusOrder,
      requestAssistance,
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
      offers,
      menuLoading,
      menuError,
      activeOrderSession,
      scopedOrderSessions,
      openOrderSessions,
      customerSocket.connectionState,
      customerSocket.socketError,
      assistanceByType,
      assistanceNotice,
      lastUpiUpdate,
      tableSession,
      participantToken,
      ensureTableParticipant,
      switchBillingParty,
      refreshMenu,
      refreshCafeSettings,
      revalidateQrSession,
      setActiveOrderSession,
      updateActiveOrderSnapshot,
      clearOrderSession,
      refreshActiveOrder,
      refreshOrder,
      focusOrder,
      requestAssistance,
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
