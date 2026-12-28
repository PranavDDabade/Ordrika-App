import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Whether this device can reach the CafeFlow server right now. One failed request is not enough to
 * say it can't: a quick check follows first. While there is no connection the check repeats, so
 * the warning goes away by itself.
 */
const CHECK_TIMEOUT_MS = 5000;
const RECHECK_MS = 5000;

let healthUrl = '';
let online = true;
let checking = null;
let recheckTimer = null;
const listeners = new Set();

function setOnline(next) {
  globalThis.clearTimeout(recheckTimer);
  if (!next) recheckTimer = globalThis.setTimeout(checkConnection, RECHECK_MS);
  if (online === next) return;
  online = next;
  for (const listener of [...listeners]) listener();
}

export const isOnline = () => online;

export function subscribeConnection(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The address that answers when the server is up. */
export function setHealthUrl(url) {
  healthUrl = url;
}

/** The server answered something, so there is a connection. */
export function reportReached() {
  setOnline(true);
}

/** Asks the server for a sign of life. Resolves to true when any answer comes back. */
export function checkConnection() {
  if (!healthUrl) return Promise.resolve(online);
  if (!checking) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    checking = globalThis
      .fetch(healthUrl, { cache: 'no-store', signal: controller.signal })
      .then(
        () => true,
        () => false
      )
      .then((reached) => {
        globalThis.clearTimeout(timer);
        checking = null;
        setOnline(reached);
        return reached;
      });
  }
  return checking;
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => setOnline(false));
  window.addEventListener('online', () => checkConnection());
}

/** Runs `refresh` each time the connection comes back. */
export function useBackOnline(refresh) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(
    () =>
      subscribeConnection(() => {
        if (isOnline()) refreshRef.current();
      }),
    []
  );
}

export function useOnline() {
  return useSyncExternalStore(subscribeConnection, isOnline, () => true);
}
