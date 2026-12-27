import { useCallback, useEffect, useRef, useState } from 'react';
import { getWaiterOrderDetails } from '../../../services/waiterService.js';

const STORAGE_KEY = 'cafeflow_waiter_order_watch';
const FINISHED = ['completed', 'cancelled', 'rejected'];

function readStored(userId) {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY));
    if (stored?.userId === userId) return stored;
  } catch {
    // Start with nothing to watch
  }
  return { watched: [], alerts: [] };
}

/**
 * Tells the waiter when the kitchen rejects an order that staff took, because those guests are not
 * following it on a phone. It looks up every staff order that left the open orders instead of
 * relying on the live message, so a rejection during a lost connection is still shown.
 */
export function useRejectedOrderAlerts({ userId, tables, onAlert }) {
  const [alerts, setAlerts] = useState(() => readStored(userId).alerts);
  const watchedRef = useRef(null);
  if (!watchedRef.current) watchedRef.current = new Set(readStored(userId).watched);
  const checkingRef = useRef(new Set());
  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const save = useCallback(
    (nextAlerts) => {
      try {
        window.sessionStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ userId, watched: [...watchedRef.current], alerts: nextAlerts })
        );
      } catch {
        // Alerts still work until the page is closed
      }
    },
    [userId]
  );
  useEffect(() => save(alerts), [alerts, save]);

  const watchOrder = useCallback(
    (orderNumber) => {
      watchedRef.current.add(Number(orderNumber));
      save(readStored(userId).alerts);
    },
    [save, userId]
  );

  useEffect(() => {
    const open = new Set();
    for (const table of tables) {
      for (const order of table.openOrders) {
        if (order.source === 'staff') open.add(Number(order.orderNumber));
      }
    }
    open.forEach((n) => watchedRef.current.add(n));

    for (const orderNumber of watchedRef.current) {
      if (open.has(orderNumber) || checkingRef.current.has(orderNumber)) continue;
      checkingRef.current.add(orderNumber);
      getWaiterOrderDetails(orderNumber)
        .then((order) => {
          if (!FINISHED.includes(order?.status)) return;
          watchedRef.current.delete(orderNumber);
          if (order.status === 'rejected') {
            setAlerts((prev) => [
              ...prev.filter((a) => a.orderNumber !== orderNumber),
              {
                orderNumber,
                table: order.table,
                reason: order.statusReason,
                placedByName: order.placedByName,
              },
            ]);
            onAlertRef.current?.();
          }
        })
        .catch((err) => {
          // Removed, or the table now belongs to another waiter; otherwise try again next time
          if (err?.status === 403 || err?.status === 404) watchedRef.current.delete(orderNumber);
        })
        .finally(() => checkingRef.current.delete(orderNumber));
    }
    save(readStored(userId).alerts);
  }, [tables, save, userId]);

  const dismissAlert = useCallback(
    (orderNumber) => setAlerts((prev) => prev.filter((a) => a.orderNumber !== orderNumber)),
    []
  );

  return { alerts, dismissAlert, watchOrder };
}
