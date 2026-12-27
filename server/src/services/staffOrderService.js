import { prisma } from '../config/db.js';
import { findRepeatedOrder, normalizeOrderBasics, placeOrder } from './orderService.js';
import {
  claimStaffBill,
  findOpenSession,
  findStaffOrderSession,
  loadStaffTable,
  parseStaffBillChoice,
} from './tableSessionService.js';
import { formatWaiterOrder } from './waiterService.js';
import { emitTableSessionUpdated } from '../socket/socketEvents.js';

function formatPlacedOrder(order) {
  return {
    ...formatWaiterOrder(order),
    couponCode: order.couponCode || '',
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise || 0,
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
  };
}

/**
 * An order a staff member takes at a table. Unlike a guest's order it may be placed outside
 * business hours or while guest ordering is off, and it is always paid through the table's bill,
 * so the kitchen gets it at once. Phone numbers and loyalty points stay on the guest's own phone.
 */
export async function createStaffOrder({ cafeId, cafeName, user, tableId, body = {} }) {
  const payload = body || {};
  const table = await loadStaffTable({ cafeId, user, tableId });
  const cafe = await prisma.cafe.findUnique({ where: { id: String(cafeId) } });

  const repeated = await findRepeatedOrder({
    cafe,
    table,
    idempotencyKey: payload.idempotencyKey,
    source: 'staff',
  });
  if (repeated) return { created: false, order: formatPlacedOrder(repeated) };

  const choice = parseStaffBillChoice(payload);
  const customerName = typeof payload.customerName === 'string' ? payload.customerName.trim() : '';
  const input = {
    ...normalizeOrderBasics(payload),
    paymentMethod: 'pay_at_counter',
    upiChosen: false,
    customerDetails: { name: (customerName || 'Guest').slice(0, 120), email: '', phone: '' },
    notifyChannel: null,
    loyaltyPoints: 0,
    loyaltyToken: '',
  };

  const { created, order } = await placeOrder({
    cafe,
    table,
    input,
    placedBy: user,
    findSession: () => findStaffOrderSession({ cafe, table }),
    claimBill: (tx, link) => claimStaffBill(tx, link, { table, choice }),
  });
  if (!created) return { created: false, order: formatPlacedOrder(order) };

  if (!choice.billingPartyId) {
    // A new bill: other staff screens and phones at the table refresh their list
    const session = await findOpenSession({ cafeId: table.cafeId, tableId: table.id });
    if (session) emitTableSessionUpdated({ cafeId: table.cafeId, tableId: table.id, session });
  }
  await prisma.securityEvent.create({
    data: {
      event: `Staff placed order #${order.orderNumber} (Table ${order.tableNumber})`,
      action: 'staff.order.placed',
      userId: String(user.id || user._id),
      userName: user.name || 'Staff',
      cafeId: order.cafeId,
      workspaceName: cafeName || cafe.name || 'Cafe workspace',
      orderId: order.id,
      orderNumber: order.orderNumber,
      tableNumber: order.tableNumber,
      newStatus: order.status,
    },
  });
  return { created: true, order: formatPlacedOrder(order) };
}
