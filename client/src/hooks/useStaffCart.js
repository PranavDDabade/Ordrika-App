import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addCartLine,
  cartQuantityByItem,
  cartTotals,
  createCartLine,
  decrementCartLine,
  incrementCartLine,
  priceCartLines,
  syncCartWithMenu,
} from '../utils/cartLines.js';

const STORAGE_KEY = 'cafeflow_staff_carts';
const LIFETIME_MS = 12 * 60 * 60 * 1000;

const EMPTY_CART = Object.freeze({
  entries: [],
  noteText: '',
  hasAllergy: false,
  customerName: '',
  couponCode: '',
  // The order being sent: { idempotencyKey, body, uncertain }. Kept until its outcome is known.
  pending: null,
});

function readCarts() {
  try {
    const all = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY)) || {};
    return Object.fromEntries(
      Object.entries(all).filter(([, cart]) => Date.now() - cart.savedAt < LIFETIME_MS)
    );
  } catch {
    return {};
  }
}

function loadCart(scopeKey) {
  const stored = readCarts()[scopeKey];
  if (!stored || !Array.isArray(stored.entries)) return EMPTY_CART;
  // The page was closed while sending, so nobody saw whether the order arrived
  const pending = stored.pending ? { ...stored.pending, uncertain: true } : null;
  return { ...EMPTY_CART, ...stored, pending };
}

function saveCart(scopeKey, cart) {
  try {
    const all = readCarts();
    if (cart === EMPTY_CART) delete all[scopeKey];
    else all[scopeKey] = { ...cart, savedAt: Date.now() };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Without storage the cart still works until the page is closed
  }
}

/** A new key for one order; sending the same key again can never place a second order. */
export function createOrderKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cf-${crypto.randomUUID()}`;
  }
  return `cf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * The order a staff member is putting together. Every change is saved at once under `scopeKey`
 * (who and which table), so a refresh loses nothing. Mount the screen again for another scope.
 */
export function useStaffCart({ scopeKey, menuItems, taxRateBps }) {
  const [cart, setCart] = useState(() => loadCart(scopeKey));
  const [menuNotice, setMenuNotice] = useState('');
  const latest = useRef(cart);

  const update = useCallback(
    (change) => {
      const patch = typeof change === 'function' ? change(latest.current) : change;
      latest.current = { ...latest.current, ...patch };
      saveCart(scopeKey, latest.current);
      setCart(latest.current);
    },
    [scopeKey]
  );

  const clear = useCallback(() => {
    latest.current = EMPTY_CART;
    saveCart(scopeKey, EMPTY_CART);
    setCart(EMPTY_CART);
    setMenuNotice('');
  }, [scopeKey]);

  // Follow live menu changes, but never touch an order that is already on its way
  useEffect(() => {
    const { entries, pending } = latest.current;
    if (menuItems.length === 0 || entries.length === 0 || pending) return;
    const synced = syncCartWithMenu(entries, menuItems);
    if (synced.entries !== entries) update({ entries: synced.entries });
    setMenuNotice(synced.messages.join('. '));
  }, [menuItems, update]);

  const lines = useMemo(() => priceCartLines(cart.entries, menuItems), [cart.entries, menuItems]);
  const totals = useMemo(() => cartTotals(lines, taxRateBps), [lines, taxRateBps]);
  const quantityByItemId = useMemo(() => cartQuantityByItem(cart.entries), [cart.entries]);

  const addItem = useCallback(
    (item, options) => {
      const line = createCartLine(item, options);
      if (line) update((c) => ({ entries: addCartLine(c.entries, line) }));
    },
    [update]
  );
  const increment = useCallback(
    (lineId) => update((c) => ({ entries: incrementCartLine(c.entries, lineId) })),
    [update]
  );
  const decrement = useCallback(
    (lineId) => update((c) => ({ entries: decrementCartLine(c.entries, lineId) })),
    [update]
  );

  return { ...cart, lines, totals, quantityByItemId, menuNotice, update, clear, addItem, increment, decrement };
}
