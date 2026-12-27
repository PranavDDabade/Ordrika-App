import { calculateTaxPaise } from './currency.js';

/**
 * Cart rules shared by the guest's cart and the waiter's order screen. A cart is a list of lines:
 * the same dish with the same add-ons and note is one line. Nothing here changes its input.
 */
export const MAX_LINE_QUANTITY = 50;
const MAX_LINE_NOTE = 250;

const sumPaise = (addOns) => (addOns || []).reduce((sum, a) => sum + (a.pricePaise || 0), 0);

/** The line for a dish, or null when the dish cannot be ordered. */
export function createCartLine(
  item,
  { quantity = 1, selectedAddOns = [], specialInstructions = '' } = {}
) {
  if (!item?.id || item.availability !== 'Available') return null;

  const note = String(specialInstructions || '').trim().slice(0, MAX_LINE_NOTE);
  const addOnById = new Map((item.addOns || []).map((a) => [a.id, a]));
  const addOnIds = [...new Set(selectedAddOns)].filter((id) => addOnById.has(id)).sort();

  return {
    lineId: addOnIds.length === 0 && !note ? item.id : `${item.id}::${addOnIds.join(',')}::${note}`,
    itemId: item.id,
    quantity: Math.max(1, Math.min(MAX_LINE_QUANTITY, Number(quantity) || 1)),
    selectedAddOns: addOnIds,
    specialInstructions: note,
    nameSnapshot: item.name,
    unitPricePaise: item.pricePaise,
    imageSnapshot: item.image,
    addOnsSnapshot: addOnIds.map((id) => addOnById.get(id)),
    unavailable: false,
  };
}

export function addCartLine(entries, line) {
  if (!entries.some((e) => e.lineId === line.lineId)) return [...entries, line];
  return entries.map((e) =>
    e.lineId === line.lineId
      ? { ...e, quantity: Math.min(MAX_LINE_QUANTITY, e.quantity + line.quantity) }
      : e
  );
}

export function incrementCartLine(entries, lineId) {
  return entries.map((e) =>
    e.lineId === lineId ? { ...e, quantity: Math.min(MAX_LINE_QUANTITY, e.quantity + 1) } : e
  );
}

/** One less; the last one takes the line out of the cart. */
export function decrementCartLine(entries, lineId) {
  return entries.flatMap((e) => {
    if (e.lineId !== lineId) return [e];
    return e.quantity <= 1 ? [] : [{ ...e, quantity: e.quantity - 1 }];
  });
}

export function cartQuantityByItem(entries) {
  const map = {};
  for (const entry of entries) {
    if (entry.quantity > 0) map[entry.itemId] = (map[entry.itemId] || 0) + entry.quantity;
  }
  return map;
}

/** Lines with today's prices from the menu, or the remembered ones for a dish that left it. */
export function priceCartLines(entries, menuItems, fallbackImage = '') {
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
      const unitPricePaise = basePricePaise + sumPaise(addOnObjects);
      const isAvailable = live ? live.availability === 'Available' : !entry.unavailable;

      return {
        ...entry,
        item: live || {
          id: entry.itemId,
          name: entry.nameSnapshot || 'Menu item',
          image: entry.imageSnapshot || fallbackImage,
          pricePaise: basePricePaise,
          availability: isAvailable ? 'Available' : 'Sold out',
        },
        addOnObjects,
        unitPricePaise,
        lineTotalPaise: unitPricePaise * entry.quantity,
        isAvailable,
      };
    });
}

/** Totals before any coupon or points, which only the server applies. */
export function cartTotals(pricedLines, taxRateBps) {
  const subtotalPaise = pricedLines.reduce((sum, line) => sum + line.lineTotalPaise, 0);
  const taxPaise = calculateTaxPaise(subtotalPaise, taxRateBps);
  return {
    totalItems: pricedLines.reduce((sum, line) => sum + line.quantity, 0),
    subtotalPaise,
    taxPaise,
    totalPaise: subtotalPaise + taxPaise,
  };
}

/**
 * Follows a live menu change. `entries` is the same array when nothing had to change; `messages`
 * says what the person should look at.
 */
export function syncCartWithMenu(entries, menuItems) {
  const itemMap = new Map(menuItems.map((m) => [m.id, m]));
  const messages = [];
  let changed = false;

  const nextEntries = entries.map((entry) => {
    const live = itemMap.get(entry.itemId);
    if (!live) {
      if (!entry.unavailable) changed = true;
      messages.push(`${entry.nameSnapshot || 'An item'} is no longer on the menu`);
      return { ...entry, unavailable: true };
    }

    const unavailable = live.availability !== 'Available';
    if (unavailable) messages.push(`${live.name} is sold out`);

    const addOnMap = new Map((live.addOns || []).map((a) => [a.id, a]));
    const addOns = (entry.selectedAddOns || []).map((id) => addOnMap.get(id)).filter(Boolean);
    const priceChanged =
      live.pricePaise !== entry.unitPricePaise ||
      sumPaise(addOns) !== sumPaise(entry.addOnsSnapshot);
    if (priceChanged) messages.push(`${live.name} pricing updated`);

    if (
      live.name === entry.nameSnapshot &&
      !priceChanged &&
      unavailable === Boolean(entry.unavailable)
    ) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      nameSnapshot: live.name,
      unitPricePaise: live.pricePaise,
      imageSnapshot: live.image,
      addOnsSnapshot: addOns,
      unavailable,
    };
  });

  return { entries: changed ? nextEntries : entries, messages: [...new Set(messages)] };
}

/** The check right before an order is sent, against a menu fetched just now. */
export function checkCartBeforeOrder(entries, freshItems) {
  const freshMap = new Map(freshItems.map((m) => [m.id, m]));
  const unavailableNames = [];
  const priceChangedNames = [];

  const nextEntries = entries.map((entry) => {
    const fresh = freshMap.get(entry.itemId);
    if (!fresh || fresh.availability !== 'Available') {
      unavailableNames.push(fresh?.name || entry.nameSnapshot || 'Item');
      return { ...entry, unavailable: true };
    }

    const addOnMap = new Map((fresh.addOns || []).map((a) => [a.id, a]));
    const wanted = entry.selectedAddOns || [];
    const addOns = wanted.map((id) => addOnMap.get(id)).filter(Boolean);
    if (
      fresh.pricePaise !== entry.unitPricePaise ||
      sumPaise(addOns) !== sumPaise(entry.addOnsSnapshot) ||
      addOns.length !== wanted.length
    ) {
      priceChangedNames.push(fresh.name);
    }

    return {
      ...entry,
      selectedAddOns: addOns.map((a) => a.id),
      nameSnapshot: fresh.name,
      unitPricePaise: fresh.pricePaise,
      imageSnapshot: fresh.image,
      addOnsSnapshot: addOns,
      unavailable: false,
    };
  });

  const parts = [];
  if (unavailableNames.length > 0) parts.push(`Unavailable: ${unavailableNames.join(', ')}`);
  if (priceChangedNames.length > 0) parts.push(`Updated pricing: ${priceChangedNames.join(', ')}`);
  return {
    ok: parts.length === 0,
    entries: nextEntries,
    reason:
      unavailableNames.length > 0 ? 'unavailable' : priceChangedNames.length > 0 ? 'price_changed' : 'ok',
    details: parts.join(' · '),
  };
}
