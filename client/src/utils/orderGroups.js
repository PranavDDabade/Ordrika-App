import { describeOrderPlace, isAwaitingOnlinePayment } from './orderDisplay.js';
import { combineBillItems } from './receipt.js';

const STATUS_ORDER = ['ready', 'new', 'accepted', 'preparing', 'served', 'completed', 'cancelled', 'rejected'];

/** Same rule as the server's bill: cancelled orders and unfinished online payments are not on it. */
export const isOrderOnBill = (order) =>
  !['cancelled', 'rejected'].includes(order.status) &&
  order.paymentStatus !== 'Not collected' &&
  (order.paymentMethod === 'pay_at_counter' ||
    ['Paid', 'Refunded', 'Partially refunded'].includes(order.paymentStatus));

/**
 * One entry for each group that pays together, in the order the groups first appear. Orders
 * without a group, such as takeaway, stay on their own.
 */
export function groupOrdersByBill(orders = []) {
  const groups = new Map();
  for (const order of orders) {
    const partyId = order.groupBill ? order.billingPartyId : null;
    const key = partyId || order.id;
    if (!groups.has(key)) groups.set(key, { key, partyId, orders: [] });
    groups.get(key).orders.push(order);
  }
  return [...groups.values()].map(({ key, partyId, orders: found }) => {
    const list = [...found].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const { groupBill } = list[0];
    // The server's total also counts the group's orders that are not in this list
    const usesGroupBill = Boolean(partyId) && list.some(isOrderOnBill);
    const sum = (some) => some.reduce((total, o) => total + (o.totalPaise || 0), 0);
    return {
      key,
      partyId,
      place: describeOrderPlace(list[0]),
      name: partyId ? list[0].billingPartyLabel || 'Bill' : '',
      orders: list,
      items: combineBillItems(list),
      statuses: STATUS_ORDER.map((status) => [status, list.filter((o) => o.status === status).length]).filter(
        ([, count]) => count > 0
      ),
      usesGroupBill,
      billOrderCount: usesGroupBill ? groupBill.orderCount : list.length,
      totalPaise: usesGroupBill ? groupBill.totalPaise : sum(list),
      unpaidPaise: usesGroupBill
        ? groupBill.outstandingPaise
        : sum(list.filter((o) => o.paymentStatus === 'Pending' && !['cancelled', 'rejected'].includes(o.status))),
      // Not on the group's bill until the money arrives
      awaitingOnline: list.filter(isAwaitingOnlinePayment),
    };
  });
}
