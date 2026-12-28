import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import {
  addCartLine,
  cartQuantityByItem,
  cartTotals,
  checkCartBeforeOrder,
  createCartLine,
  decrementCartLine,
  incrementCartLine,
  priceCartLines,
  syncCartWithMenu,
} from '../../../utils/cartLines.js';
import { readCustomerCart, writeCustomerCart } from '../../../utils/customerStorage.js';
import { FALLBACK_DISH_IMAGE } from '../../../utils/menuImageResolver.js';

const CustomerCartContext = createContext(null);

export function CustomerCartProvider({ children }) {
  const {
    qrCredentials,
    guestNumber,
    table,
    menuItems,
    taxRateBps,
    refreshMenu,
  } = useCustomerSession();

  const cafeSlug = qrCredentials?.cafeSlug || '';
  const tableNumber = table?.number || qrCredentials?.tableNumber || '';
  const scopeKey = cafeSlug && tableNumber ? `${cafeSlug}::${tableNumber}` : null;

  const [entries, setEntries] = useState([]);
  const [cartReviewNotice, setCartReviewNotice] = useState('');

  // Load cafe+table-scoped cart from sessionStorage (starts empty; never crosses cafes)
  useEffect(() => {
    if (!scopeKey) {
      setEntries([]);
      setCartReviewNotice('');
      return;
    }
    setEntries(readCustomerCart(scopeKey));
    setCartReviewNotice('');
  }, [scopeKey, guestNumber]);

  // Persist cart changes for the active cafe+table scope
  useEffect(() => {
    if (!scopeKey) return;
    writeCustomerCart(scopeKey, entries);
  }, [scopeKey, entries]);

  // Reconcile cart snapshots when live menu updates arrive
  useEffect(() => {
    if (!Array.isArray(menuItems) || menuItems.length === 0 || entries.length === 0) return;

    const { entries: nextEntries, messages } = syncCartWithMenu(entries, menuItems);
    if (nextEntries !== entries) setEntries(nextEntries);
    if (messages.length > 0) {
      setCartReviewNotice(
        `Menu updated (${messages.join('; ')}). Please review your cart before checkout.`
      );
    }
  }, [menuItems]); // eslint-disable-line react-hooks/exhaustive-deps

  const cartItems = useMemo(
    () => priceCartLines(entries, menuItems, FALLBACK_DISH_IMAGE),
    [entries, menuItems]
  );

  const quantityByItemId = useMemo(() => cartQuantityByItem(entries), [entries]);

  const { totalItems, subtotalPaise, taxPaise, totalPaise } = useMemo(
    () => cartTotals(cartItems, taxRateBps),
    [cartItems, taxRateBps]
  );

  const hasUnavailableItems = useMemo(
    () => cartItems.some((entry) => !entry.isAvailable),
    [cartItems]
  );

  const addItem = useCallback(
    (itemOrId, options) => {
      const resolvedItem =
        typeof itemOrId === 'string'
          ? (menuItems || []).find((m) => m.id === itemOrId)
          : itemOrId;
      const line = createCartLine(resolvedItem, options);
      if (!line) return false;

      setEntries((prev) => addCartLine(prev, line));
      setCartReviewNotice('');
      return true;
    },
    [menuItems]
  );

  const incrementLine = useCallback((lineId) => {
    setEntries((prev) => incrementCartLine(prev, lineId));
  }, []);

  const decrementLine = useCallback((lineId) => {
    setEntries((prev) => decrementCartLine(prev, lineId));
  }, []);

  const removeLine = useCallback((lineId) => {
    setEntries((prev) => prev.filter((e) => e.lineId !== lineId));
  }, []);

  const clearCart = useCallback(() => {
    setEntries([]);
    setCartReviewNotice('');
  }, []);

  const dismissCartReviewNotice = useCallback(() => {
    setCartReviewNotice('');
  }, []);

  /**
   * Refetches authoritative menu before order submission and checks for price/availability changes.
   */
  const revalidateCartForCheckout = useCallback(async () => {
    if (entries.length === 0) {
      return { ok: false, reason: 'empty', message: 'Your cart is empty.' };
    }

    const latestMenu = await refreshMenu();
    if (!latestMenu) {
      return {
        ok: false,
        reason: 'network',
        message: 'Could not verify latest menu prices. Check your connection and try again.',
      };
    }

    const check = checkCartBeforeOrder(entries, latestMenu.items);
    if (!check.ok) {
      setEntries(check.entries);
      const message = `Your cart needs review before placing the order (${check.details}).`;
      setCartReviewNotice(message);
      return { ok: false, reason: check.reason, message };
    }

    return { ok: true, reason: 'ok' };
  }, [entries, refreshMenu]);

  return (
    <CustomerCartContext.Provider
      value={{
        cartItems,
        quantityByItemId,
        totalItems,
        subtotalPaise,
        taxRateBps,
        taxPaise,
        totalPaise,
        hasUnavailableItems,
        cartReviewNotice,
        addItem,
        incrementLine,
        decrementLine,
        removeLine,
        clearCart,
        dismissCartReviewNotice,
        revalidateCartForCheckout,
      }}
    >
      {children}
    </CustomerCartContext.Provider>
  );
}

export function useCustomerCart() {
  const ctx = useContext(CustomerCartContext);
  if (!ctx) {
    throw new Error('useCustomerCart must be used within a CustomerCartProvider');
  }
  return ctx;
}
