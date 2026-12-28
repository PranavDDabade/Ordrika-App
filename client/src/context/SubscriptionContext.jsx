import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext.jsx';
import { useStaffSocket } from '../hooks/useStaffSocket.js';
import { configureApiAuth } from '../services/apiClient.js';
import { getSubscriptionAccess } from '../services/subscriptionService.js';

const CAFE_ROLES = ['owner', 'manager', 'kitchen', 'waiter'];
const SOCKET_EVENTS = ['subscription:updated'];
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;

const SubscriptionContext = createContext(null);

/**
 * What the server says about the signed-in cafe's subscription. It only decides which screen to
 * show; every API request is checked again on the server.
 */
export function SubscriptionProvider({ children }) {
  const { user, token, isAuthenticated } = useAuth();
  const enabled = isAuthenticated && CAFE_ROLES.includes(user?.role);
  const sessionKey = enabled ? token : '';

  const [state, setState] = useState({ key: '', access: null, error: '' });
  const keyRef = useRef(sessionKey);
  keyRef.current = sessionKey;
  const inFlight = useRef(null);

  const refresh = useCallback(async () => {
    const key = keyRef.current;
    if (!key) return null;
    // Several blocked requests at once share one refresh
    if (inFlight.current?.key === key) return inFlight.current.promise;
    const promise = getSubscriptionAccess()
      .then((access) => {
        if (keyRef.current === key) setState({ key, access, error: '' });
        return access;
      })
      .catch((err) => {
        if (keyRef.current === key) {
          setState((prev) => ({
            key,
            access: prev.key === key ? prev.access : null,
            error: err?.message || 'Unable to check your subscription.',
          }));
        }
        return null;
      })
      .finally(() => {
        if (inFlight.current?.promise === promise) inFlight.current = null;
      });
    inFlight.current = { key, promise };
    return promise;
  }, []);

  useEffect(() => {
    if (sessionKey) refresh();
  }, [sessionKey, refresh]);

  useEffect(() => {
    configureApiAuth({ onSubscriptionRequired: refresh });
    return () => configureApiAuth({ onSubscriptionRequired: null });
  }, [refresh]);

  useStaffSocket({ events: SOCKET_EVENTS, enabled, onEvent: refresh, onReconnect: refresh });

  useEffect(() => {
    if (!sessionKey) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [sessionKey, refresh]);

  // A session from another sign-in must never show here
  const access = state.key === sessionKey ? state.access : null;
  const error = state.key === sessionKey ? state.error : '';

  // Ask again when the period or its extra days end, measured on the server's clock
  useEffect(() => {
    const nextChange = access?.graceEndsAt || access?.endsAt;
    if (!access?.hasAccess || !nextChange) return undefined;
    const left = new Date(nextChange).getTime() - new Date(access.serverTime).getTime();
    const timer = window.setTimeout(refresh, Math.min(Math.max(left, 0) + 1500, MAX_TIMER_MS));
    return () => window.clearTimeout(timer);
  }, [access, refresh]);

  const value = useMemo(
    () => ({ access, error, isLoading: enabled && !access && !error, refresh }),
    [access, error, enabled, refresh]
  );
  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

export function useSubscription() {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error('useSubscription must be used within a SubscriptionProvider');
  return ctx;
}
