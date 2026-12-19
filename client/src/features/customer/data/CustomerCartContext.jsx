import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { calculateTaxPaise } from '../../../utils/currency.js';
import { readCustomerCart, writeCustomerCart } from '../../../utils/customerStorage.js';
import { FALLBACK_DISH_IMAGE } from '../../../utils/menuImageResolver.js';

const CustomerCartContext = createContext(null);

export function CustomerCartProvider({ children }) {
  const {
    qrCredentials,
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
  }, [scopeKey]);

  // Persist cart changes for the active cafe+table scope
  useEffect(() => {
    if (!scopeKey) return;
    writeCustomerCart(scopeKey, entries);
  }, [scopeKey, entries]);

  // Reconcile cart snapshots when live menu updates arrive
  useEffect(() => {
    if (!Array.isArray(menuItems) || menuItems.length === 0 || entries.length === 0) return;

    const itemMap = new Map(menuItems.map((m) => [m.id, m]));
    const changedMessages = [];
    let didUpdate = false;

    const nextEntries = entries.map((entry) => {
      const live = itemMap.get(entry.itemId);
      if (!live) {
        if (!entry.unavailable) {
          didUpdate = true;
        }
        changedMessages.push(`${entry.nameSnapshot || 'An item'} is no longer on the menu`);
        return { ...entry, unavailable: true };
      }

      if (live.availability !== 'Available') {
        changedMessages.push(`${live.name} is sold out`);
      }

      const addOnMap = new Map((live.addOns || []).map((a) => [a.id, a]));
      const resolvedAddOns = (entry.selectedAddOns || [])
        .map((id) => addOnMap.get(id))
        .filter(Boolean);

      const newAddOnPaise = resolvedAddOns.reduce((sum, a) => sum + a.pricePaise, 0);
      const oldAddOnPaise = (entry.addOnsSnapshot || []).reduce(
        (sum, a) => sum + (a.pricePaise || 0),
        0
      );

      if (live.pricePaise !== entry.unitPricePaise || newAddOnPaise !== oldAddOnPaise) {
        changedMessages.push(`${live.name} pricing updated`);
      }

      const nextUnavailable = live.availability !== 'Available';
      if (
        live.name !== entry.nameSnapshot ||
        live.pricePaise !== entry.unitPricePaise ||
        newAddOnPaise !== oldAddOnPaise ||
        nextUnavailable !== Boolean(entry.unavailable)
      ) {
        didUpdate = true;
        return {
          ...entry,
          nameSnapshot: live.name,
          unitPricePaise: live.pricePaise,
          imageSnapshot: live.image,
          addOnsSnapshot: resolvedAddOns,
          unavailable: nextUnavailable,
        };
      }
      return entry;
    });

    if (didUpdate) {
      setEntries(nextEntries);
    }
    if (changedMessages.length > 0) {
      setCartReviewNotice(
        `Menu updated (${[...new Set(changedMessages)].join('; ')}). Please review your cart before checkout.`
      );
    }
  }, [menuItems]); // eslint-disable-line react-hooks/exhaustive-deps

  const cartItems = useMemo(() => {
    const itemMap = new Map((menuItems || []).map((m) => [m.id, m]));

    return entries
      .filter((entry) => entry.quantity > 0)
      .map((entry) => {
        const live = itemMap.get(entry.itemId);
        const addOnObjects = live
          ? (entry.selectedAddOns || [])
              .map((addOnId) => live.addOns?.find((a) => a.id === addOnId))
              .filter(Boolean)
          : entry.addOnsSnapshot || [];

        const basePricePaise = live ? live.pricePaise : entry.unitPricePaise || 0;
        const addOnTotalPaise = addOnObjects.reduce(
          (sum, a) => sum + (a.pricePaise || 0),
          0
        );
        const unitPricePaise = basePricePaise + addOnTotalPaise;
        const isAvailable = live
          ? live.availability === 'Available'
          : !entry.unavailable;

        return {
          ...entry,
          item: live || {
            id: entry.itemId,
            name: entry.nameSnapshot || 'Menu item',
            image: entry.imageSnapshot || FALLBACK_DISH_IMAGE,
            pricePaise: basePricePaise,
            availability: isAvailable ? 'Available' : 'Sold out',
          },
          addOnObjects,
          unitPricePaise,
          lineTotalPaise: unitPricePaise * entry.quantity,
          isAvailable,
        };
      });
  }, [entries, menuItems]);

  const quantityByItemId = useMemo(() => {
    const map = {};
    for (const entry of entries) {
      if (entry.quantity > 0) {
        map[entry.itemId] = (map[entry.itemId] || 0) + entry.quantity;
      }
    }
    return map;
  }, [entries]);

  const totalItems = useMemo(
    () => cartItems.reduce((sum, entry) => sum + entry.quantity, 0),
    [cartItems]
  );

  const subtotalPaise = useMemo(
    () => cartItems.reduce((sum, entry) => sum + entry.lineTotalPaise, 0),
    [cartItems]
  );

  const taxPaise = useMemo(
    () => calculateTaxPaise(subtotalPaise, taxRateBps),
    [subtotalPaise, taxRateBps]
  );

  const totalPaise = subtotalPaise + taxPaise;

  const hasUnavailableItems = useMemo(
    () => cartItems.some((entry) => !entry.isAvailable),
    [cartItems]
  );

  const addItem = useCallback(
    (itemOrId, { quantity = 1, selectedAddOns = [], specialInstructions = '' } = {}) => {
      const targetId = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
      const resolvedItem =
        typeof itemOrId === 'object' && itemOrId
          ? itemOrId
          : (menuItems || []).find((m) => m.id === targetId);

      if (!targetId || !resolvedItem || resolvedItem.availability !== 'Available') {
        return false;
      }

      const normalizedNote = String(specialInstructions || '').trim().slice(0, 250);
      const validAddOnIds = new Set((resolvedItem.addOns || []).map((a) => a.id));
      const sortedAddOns = [...new Set(selectedAddOns)]
        .filter((id) => validAddOnIds.has(id))
        .sort();
      const addOnsSnapshot = sortedAddOns
        .map((id) => resolvedItem.addOns.find((a) => a.id === id))
        .filter(Boolean);

      const lineId =
        sortedAddOns.length === 0 && !normalizedNote
          ? targetId
          : `${targetId}::${sortedAddOns.join(',')}::${normalizedNote}`;

      const qtyToAdd = Math.max(1, Math.min(50, Number(quantity) || 1));

      setEntries((prev) => {
        const existing = prev.find((e) => e.lineId === lineId);
        if (existing) {
          return prev.map((e) =>
            e.lineId === lineId
              ? { ...e, quantity: Math.min(50, e.quantity + qtyToAdd) }
              : e
          );
        }
        return [
          ...prev,
          {
            lineId,
            itemId: targetId,
            quantity: qtyToAdd,
            selectedAddOns: sortedAddOns,
            specialInstructions: normalizedNote,
            nameSnapshot: resolvedItem.name,
            unitPricePaise: resolvedItem.pricePaise,
            imageSnapshot: resolvedItem.image,
            addOnsSnapshot,
            unavailable: false,
          },
        ];
      });
      setCartReviewNotice('');
      return true;
    },
    [menuItems]
  );

  const incrementLine = useCallback((lineId) => {
    setEntries((prev) =>
      prev.map((e) =>
        e.lineId === lineId ? { ...e, quantity: Math.min(50, e.quantity + 1) } : e
      )
    );
  }, []);

  const decrementLine = useCallback((lineId) => {
    setEntries((prev) =>
      prev.flatMap((e) => {
        if (e.lineId !== lineId) return [e];
        if (e.quantity <= 1) return [];
        return [{ ...e, quantity: e.quantity - 1 }];
      })
    );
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

    const freshMap = new Map(latestMenu.items.map((m) => [m.id, m]));
    const unavailableNames = [];
    const priceChangedNames = [];

    const refreshedEntries = entries.map((entry) => {
      const fresh = freshMap.get(entry.itemId);
      if (!fresh || fresh.availability !== 'Available') {
        unavailableNames.push(fresh?.name || entry.nameSnapshot || 'Item');
        return { ...entry, unavailable: true };
      }

      const freshAddOnMap = new Map((fresh.addOns || []).map((a) => [a.id, a]));
      const validAddOns = [];
      let addOnMismatch = false;
      for (const id of entry.selectedAddOns || []) {
        const found = freshAddOnMap.get(id);
        if (!found) {
          addOnMismatch = true;
        } else {
          validAddOns.push(found);
        }
      }

      const oldAddOnPaise = (entry.addOnsSnapshot || []).reduce(
        (sum, a) => sum + (a.pricePaise || 0),
        0
      );
      const newAddOnPaise = validAddOns.reduce((sum, a) => sum + a.pricePaise, 0);

      if (fresh.pricePaise !== entry.unitPricePaise || newAddOnPaise !== oldAddOnPaise || addOnMismatch) {
        priceChangedNames.push(fresh.name);
      }

      return {
        ...entry,
        selectedAddOns: validAddOns.map((a) => a.id),
        nameSnapshot: fresh.name,
        unitPricePaise: fresh.pricePaise,
        imageSnapshot: fresh.image,
        addOnsSnapshot: validAddOns,
        unavailable: false,
      };
    });

    if (unavailableNames.length > 0 || priceChangedNames.length > 0) {
      setEntries(refreshedEntries);
      const parts = [];
      if (unavailableNames.length > 0) {
        parts.push(`Unavailable: ${unavailableNames.join(', ')}`);
      }
      if (priceChangedNames.length > 0) {
        parts.push(`Updated pricing: ${priceChangedNames.join(', ')}`);
      }
      const message = `Your cart needs review before placing the order (${parts.join(' · ')}).`;
      setCartReviewNotice(message);
      return {
        ok: false,
        reason: unavailableNames.length > 0 ? 'unavailable' : 'price_changed',
        message,
      };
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
