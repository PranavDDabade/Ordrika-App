/**
 * Which tickets this device has sent to the printer, or staff said are dealt with. Kept across
 * reloads, so an order that arrived while the kitchen page was closed can still be printed.
 */
const KEY = 'cafeflow.kitchen.tickets';
const MAX_KEPT = 400;
/** Food that still has to be made or finished needs its ticket. */
const NEEDS_TICKET = ['new', 'accepted', 'preparing'];

/** The orders without a ticket yet. */
export function withoutTicket(orders, handled) {
  return orders.filter((order) => NEEDS_TICKET.includes(order.status) && !handled.has(order.id));
}

/** The handled order numbers of this cafe, or null when this device has kept none yet. */
export function readHandledTickets(cafeId) {
  try {
    const stored = JSON.parse(globalThis.localStorage.getItem(KEY) || 'null');
    return stored?.cafeId === cafeId && Array.isArray(stored.ids) ? new Set(stored.ids) : null;
  } catch {
    return null;
  }
}

export function writeHandledTickets(cafeId, handled) {
  try {
    if (handled) {
      globalThis.localStorage.setItem(KEY, JSON.stringify({ cafeId, ids: [...handled].slice(-MAX_KEPT) }));
    } else {
      globalThis.localStorage.removeItem(KEY);
    }
  } catch {
    // Without storage, tickets are only remembered until the page is reloaded
  }
}
