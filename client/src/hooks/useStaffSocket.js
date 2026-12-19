import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { connectStaffSocket } from '../services/socketClient.js';

/**
 * Shared staff Socket.IO lifecycle hook for Kitchen and Waiter (and future Admin/Platform).
 * Connects only after staff auth is validated, passes JWT strictly in handshake auth,
 * coalesces rapid event bursts, cleans up listeners cleanly, and resyncs on reconnect.
 */
export function useStaffSocket({
  events = [],
  enabled = true,
  onEvent,
  onReconnect,
}) {
  const { token, isAuthenticated, user } = useAuth();
  const [connectionState, setConnectionState] = useState('disconnected'); // 'connected' | 'connecting' | 'disconnected' | 'error'
  const [socketError, setSocketError] = useState('');

  const handlersRef = useRef({ onEvent, onReconnect });
  handlersRef.current = { onEvent, onReconnect };

  const eventsKey = [...events].sort().join(',');

  useEffect(() => {
    if (!enabled || !isAuthenticated || !token || !user) {
      setConnectionState('disconnected');
      return undefined;
    }

    const socket = connectStaffSocket(token);
    if (!socket) {
      setConnectionState('disconnected');
      return undefined;
    }

    setConnectionState(socket.connected ? 'connected' : 'connecting');
    setSocketError('');
    let hasConnectedOnce = socket.connected;

    let burstTimer = null;
    let pendingEvents = [];

    const flushEvents = () => {
      const batch = pendingEvents;
      pendingEvents = [];
      burstTimer = null;
      if (batch.length > 0) {
        handlersRef.current.onEvent?.(batch);
      }
    };

    const handleConnect = () => {
      setConnectionState('connected');
      setSocketError('');
      if (hasConnectedOnce) {
        handlersRef.current.onReconnect?.();
      }
      hasConnectedOnce = true;
    };

    const handleDisconnect = () => {
      setConnectionState('disconnected');
    };

    const handleConnectError = (err) => {
      setConnectionState('error');
      setSocketError(err?.message || 'Realtime connection unavailable');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);

    const attachedListeners = [];
    for (const evtName of events) {
      const listener = (payload) => {
        pendingEvents.push({ event: evtName, payload });
        if (!burstTimer) {
          burstTimer = window.setTimeout(flushEvents, 120);
        }
      };
      socket.on(evtName, listener);
      attachedListeners.push([evtName, listener]);
    }

    return () => {
      if (burstTimer) {
        window.clearTimeout(burstTimer);
      }
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);

      for (const [evtName, listener] of attachedListeners) {
        socket.off(evtName, listener);
      }
    };
  }, [enabled, isAuthenticated, token, user?.id, eventsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    connectionState,
    socketError,
  };
}
