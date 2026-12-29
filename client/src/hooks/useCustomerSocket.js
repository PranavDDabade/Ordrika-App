import { useEffect, useRef, useState } from 'react';
import {
  connectCustomerSocket,
  disconnectCustomerSocket,
  getCustomerSocket,
} from '../services/socketClient.js';

const REFUSED_RETRY_MS = 10000;

/**
 * Manages the customer Socket.IO lifecycle (QR table + order tracking rooms),
 * ensuring no duplicate sockets/listeners and automatic resync on reconnect.
 */
export function useCustomerSocket({
  cafeSlug,
  qrToken,
  orderNumber,
  trackingToken,
  extraOrders = [],
  enabled = true,
  onMenuUpdated,
  onCategoriesUpdated,
  onOrderEvent,
  onPaymentEvent,
  onAssistanceAcknowledged,
  onAssistanceResolved,
  onTableStatus,
  onUpiUpdated,
  onCafeSettingsUpdated,
  onReconnect,
  participantToken = '',
  billingPartyId = '',
  onTableSessionJoined,
  onTableSessionEvent,
}) {
  const [connectionState, setConnectionState] = useState('disconnected'); // 'connected' | 'connecting' | 'disconnected' | 'error'
  const [socketError, setSocketError] = useState('');
  const extraOrdersRef = useRef(extraOrders);
  extraOrdersRef.current = extraOrders;
  const participantTokenRef = useRef(participantToken);
  participantTokenRef.current = participantToken;

  const handlersRef = useRef({});

  handlersRef.current = {
    onMenuUpdated,
    onCategoriesUpdated,
    onOrderEvent,
    onPaymentEvent,
    onAssistanceAcknowledged,
    onAssistanceResolved,
    onTableStatus,
    onUpiUpdated,
    onCafeSettingsUpdated,
    onReconnect,
    onTableSessionJoined,
    onTableSessionEvent,
  };

  /**
   * The server works out the session, the guest and their orders from the QR token and this
   * phone's credential, and puts the socket in those rooms (again after every reconnect).
   */
  const joinTableSessionRooms = (socket) => {
    const token = participantTokenRef.current;
    if (!socket?.connected || !cafeSlug || !qrToken || !token) return;
    socket.emit(
      'customer:join_table_session',
      { cafeSlug, qrToken, participantToken: token },
      (ack) => handlersRef.current.onTableSessionJoined?.(ack || { ok: false })
    );
  };

  useEffect(() => {
    const hasCreds = Boolean(cafeSlug && (qrToken || (orderNumber && trackingToken)));
    if (!enabled || !hasCreds) {
      setConnectionState('disconnected');
      return undefined;
    }

    const socket = connectCustomerSocket({
      cafeSlug,
      qrToken,
      orderNumber,
      trackingToken,
    });

    if (!socket) {
      setConnectionState('disconnected');
      return undefined;
    }

    setConnectionState(socket.connected ? 'connected' : 'connecting');
    setSocketError('');
    let hasConnectedOnce = socket.connected;
    let retryTimer = null;

    // The server closed or refused the connection, so Socket.IO will not try again by itself
    const retryIfRefused = () => {
      if (socket.active) return;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => socket.connect(), REFUSED_RETRY_MS);
    };

    const ensureSubscribed = () => {
      if (cafeSlug && orderNumber && trackingToken) {
        socket.emit('customer:subscribe_order', {
          cafeSlug,
          orderNumber: Number(orderNumber),
          trackingToken,
        });
      }
      for (const extra of extraOrdersRef.current || []) {
        if (
          extra?.cafeSlug === cafeSlug &&
          extra?.orderNumber &&
          extra?.trackingToken &&
          Number(extra.orderNumber) !== Number(orderNumber)
        ) {
          socket.emit('customer:subscribe_order', {
            cafeSlug,
            orderNumber: Number(extra.orderNumber),
            trackingToken: extra.trackingToken,
          });
        }
      }
      if (cafeSlug && qrToken) {
        socket.emit('customer:subscribe_table', {
          cafeSlug,
          qrToken,
        });
      }
      joinTableSessionRooms(socket);
    };

    const handleConnect = () => {
      setConnectionState('connected');
      setSocketError('');
      ensureSubscribed();
      if (hasConnectedOnce) {
        handlersRef.current.onReconnect?.();
      }
      hasConnectedOnce = true;
    };

    const handleDisconnect = () => {
      setConnectionState('disconnected');
      retryIfRefused();
    };

    const handleConnectError = (err) => {
      setConnectionState('error');
      setSocketError(err?.message || 'Realtime connection unavailable');
      // Changes may be missed from here on, so the next connect catches up like a reconnect
      hasConnectedOnce = true;
      retryIfRefused();
    };

    const handleMenuUpdated = (payload) => handlersRef.current.onMenuUpdated?.(payload);
    const handleCategoriesUpdated = (payload) => handlersRef.current.onCategoriesUpdated?.(payload);
    const handleOrderEvent = (payload) => handlersRef.current.onOrderEvent?.(payload);
    const handlePaymentEvent = (payload) => handlersRef.current.onPaymentEvent?.(payload);
    const handleAssistanceAck = (payload) =>
      handlersRef.current.onAssistanceAcknowledged?.(payload);
    const handleAssistanceResolved = (payload) =>
      handlersRef.current.onAssistanceResolved?.(payload);
    const handleTableStatus = (payload) => handlersRef.current.onTableStatus?.(payload);
    const handleUpiUpdated = (payload) => handlersRef.current.onUpiUpdated?.(payload);
    const handleSettingsUpdated = (payload) => handlersRef.current.onCafeSettingsUpdated?.(payload);
    const sessionEvents = [
      'table:session_updated',
      'table:participant_joined',
      'table:close_requested',
      'table:session_closed',
    ];
    const sessionHandlers = sessionEvents.map((event) => [
      event,
      (payload) => handlersRef.current.onTableSessionEvent?.({ event, payload }),
    ]);

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);

    socket.on('menu:updated', handleMenuUpdated);
    socket.on('categories:updated', handleCategoriesUpdated);

    socket.on('order:created', handleOrderEvent);
    socket.on('order:status_updated', handleOrderEvent);
    socket.on('order:completed', handleOrderEvent);
    socket.on('order:cancelled', handleOrderEvent);
    socket.on('order:rejected', handleOrderEvent);

    socket.on('payment:captured', handlePaymentEvent);
    socket.on('payment:failed', handlePaymentEvent);
    socket.on('payment:refund_updated', handlePaymentEvent);

    socket.on('waiter:assistance_acknowledged', handleAssistanceAck);
    socket.on('waiter:assistance_resolved', handleAssistanceResolved);
    socket.on('table:status_updated', handleTableStatus);
    socket.on('upi:updated', handleUpiUpdated);
    socket.on('cafe:settings_updated', handleSettingsUpdated);
    for (const [event, handler] of sessionHandlers) socket.on(event, handler);

    if (socket.connected) {
      ensureSubscribed();
    }

    return () => {
      window.clearTimeout(retryTimer);
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);

      socket.off('menu:updated', handleMenuUpdated);
      socket.off('categories:updated', handleCategoriesUpdated);

      socket.off('order:created', handleOrderEvent);
      socket.off('order:status_updated', handleOrderEvent);
      socket.off('order:completed', handleOrderEvent);
      socket.off('order:cancelled', handleOrderEvent);
      socket.off('order:rejected', handleOrderEvent);

      socket.off('payment:captured', handlePaymentEvent);
      socket.off('payment:failed', handlePaymentEvent);
      socket.off('payment:refund_updated', handlePaymentEvent);

      socket.off('waiter:assistance_acknowledged', handleAssistanceAck);
      socket.off('waiter:assistance_resolved', handleAssistanceResolved);
      socket.off('table:status_updated', handleTableStatus);
      socket.off('upi:updated', handleUpiUpdated);
      socket.off('cafe:settings_updated', handleSettingsUpdated);
      for (const [event, handler] of sessionHandlers) socket.off(event, handler);
    };
  }, [cafeSlug, qrToken, orderNumber, trackingToken, enabled]);

  // Join rooms for additional open orders (multi-round dining) on the shared socket
  const extraKey = (extraOrders || [])
    .map((o) => `${o?.cafeSlug}:${o?.orderNumber}`)
    .sort()
    .join('|');

  useEffect(() => {
    if (!enabled || connectionState !== 'connected') return;
    const socket = getCustomerSocket();
    if (!socket?.connected) return;
    for (const extra of extraOrdersRef.current || []) {
      if (extra?.cafeSlug && extra?.orderNumber && extra?.trackingToken) {
        socket.emit('customer:subscribe_order', {
          cafeSlug: extra.cafeSlug,
          orderNumber: Number(extra.orderNumber),
          trackingToken: extra.trackingToken,
        });
      }
    }
  }, [extraKey, enabled, connectionState]);

  // A new credential (first join, or a fresh session after the last one closed) or another group's
  // bill: the server moves this phone to that group's live updates
  useEffect(() => {
    if (!enabled || connectionState !== 'connected' || !participantToken) return;
    joinTableSessionRooms(getCustomerSocket());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantToken, billingPartyId, enabled, connectionState, cafeSlug, qrToken]);

  return {
    connectionState,
    socketError,
    disconnect: disconnectCustomerSocket,
  };
}
