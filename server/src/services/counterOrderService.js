import { prisma, withTransaction } from '../config/db.js';
import { emitPaymentCaptured } from '../socket/socketEvents.js';
import {
  createAdminError,
  formatAdminOrder,
  parseOrderNumber,
  recordAdminAudit,
} from './admin/adminHelpers.js';
import {
  NOT_COLLECTED,
  needsPaymentAtCounter,
  parseCounterMethod,
  recordCounterPayment,
  resolveCompletionPayment,
} from './counterPaymentService.js';
import { closeOrder } from './orderLifecycleService.js';
import {
  findRepeatedOrder,
  normalizeOrderBasics,
  placeOrder,
  quoteOrder,
} from './orderService.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';

const COUNTER_ORDER_TYPES = Object.freeze(['takeaway', 'counter']);

function counterOrderError(message, statusCode, code) {
  const err = createAdminError(message, statusCode);
  if (code) err.code = code;
  return err;
}

async function loadFormatted(orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { counterPayments: { orderBy: { createdAt: 'asc' } } },
  });
  return formatAdminOrder(order);
}

async function loadCounterOrder({ cafeId, orderNumber }) {
  const order = await prisma.order.findUnique({
    where: {
      cafeId_orderNumber: { cafeId: String(cafeId), orderNumber: parseOrderNumber(orderNumber) },
    },
  });
  if (!order) throw counterOrderError('Order not found.', 404);
  if (!COUNTER_ORDER_TYPES.includes(order.orderType)) {
    throw counterOrderError('This order belongs to a table. Use the table to finish it.', 409);
  }
  return order;
}

/**
 * What was paid on the spot, or null when the customer pays later. The amount taken has to be
 * sent, so a price that changed a moment ago can't leave a payment that differs from the cash.
 */
function parseSettlement(body) {
  const handedOver = body.handedOver === true;
  if (body.paymentCollected !== true) {
    if (handedOver) {
      throw counterOrderError('Take the payment before handing the order over.', 400);
    }
    if (body.paymentMethod !== undefined || body.amountPaise !== undefined) {
      throw counterOrderError('Confirm that the payment was collected.', 400);
    }
    return null;
  }
  const method = parseCounterMethod(body.paymentMethod, { required: true });
  if (!Number.isInteger(body.amountPaise) || body.amountPaise < 0) {
    throw counterOrderError('amountPaise must be the amount collected, in paise.', 400);
  }
  return { method, amountPaise: body.amountPaise, handedOver };
}

/** What the order would cost. Shown before the money is taken; places nothing. */
export async function getCounterOrderTotal({ cafeId, body }) {
  const cafe = await prisma.cafe.findUnique({ where: { id: String(cafeId) } });
  return { total: await quoteOrder({ cafe, payload: body }) };
}

/**
 * A takeaway or counter order an owner or manager takes. It has no table, session or bill. With
 * `handedOver` it is complete at once and never reaches the kitchen.
 */
export async function createCounterOrder({ cafeId, workspaceName, user, body }) {
  const payload = body || {};
  const orderType = payload.orderType;
  if (!COUNTER_ORDER_TYPES.includes(orderType)) {
    throw counterOrderError(`orderType must be one of: ${COUNTER_ORDER_TYPES.join(', ')}.`, 400);
  }
  const cafe = await prisma.cafe.findUnique({ where: { id: String(cafeId) } });

  const repeated = await findRepeatedOrder({
    cafe,
    table: null,
    orderType,
    idempotencyKey: payload.idempotencyKey,
    source: 'staff',
  });
  if (repeated) return { created: false, order: await loadFormatted(repeated.id) };

  const settlement = parseSettlement(payload);
  const customerName = typeof payload.customerName === 'string' ? payload.customerName.trim() : '';
  const { created, order } = await placeOrder({
    cafe,
    table: null,
    orderType,
    input: {
      ...normalizeOrderBasics(payload),
      paymentMethod: 'pay_at_counter',
      upiChosen: false,
      customerDetails: { name: (customerName || 'Guest').slice(0, 120), email: '', phone: '' },
      notifyChannel: null,
      loyaltyPoints: 0,
      loyaltyToken: '',
    },
    placedBy: user,
    settlement,
  });
  if (!created) return { created: false, order: await loadFormatted(order.id) };

  await recordAdminAudit({
    cafeId: order.cafeId,
    workspaceName,
    user,
    action: 'counter.order.placed',
    event: `Placed ${orderType} order #${order.orderNumber}${
      settlement ? `, paid (${settlement.method})` : ''
    }${settlement?.handedOver ? ' and handed over' : ''}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    newStatus: order.status,
  });
  if (order.status === 'completed') await afterOrderStatusChange({ order, cafe });
  return { created: true, order: await loadFormatted(order.id) };
}

/** Takes the money for an order that was placed unpaid, whether or not it is ready yet. */
export async function payCounterOrder({ cafeId, workspaceName, user, orderNumber, body }) {
  const method = parseCounterMethod(body?.paymentMethod, { required: true });
  const order = await loadCounterOrder({ cafeId, orderNumber });
  if (order.paymentStatus === 'Paid') {
    throw counterOrderError(`Order #${order.orderNumber} is already paid.`, 409, 'ALREADY_PAID');
  }
  if (['cancelled', 'rejected'].includes(order.status) || !needsPaymentAtCounter(order)) {
    throw counterOrderError('There is nothing to collect for this order.', 409);
  }

  const paid = await withTransaction(async (tx) => {
    const claimed = await tx.order.updateMany({
      where: {
        id: order.id,
        paymentStatus: 'Pending',
        status: { notIn: ['cancelled', 'rejected'] },
      },
      data: { paymentStatus: 'Paid', paidAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw counterOrderError('This order was just updated. Please refresh.', 409);
    }
    const updated = await tx.order.findUnique({ where: { id: order.id } });
    await recordCounterPayment(tx, { order: updated, method, user });
    return updated;
  });

  emitPaymentCaptured({
    cafeId: paid.cafeId,
    order: paid,
    payment: { amountPaise: paid.totalPaise, currency: 'INR', capturedAt: paid.paidAt },
  });
  await recordAdminAudit({
    cafeId: paid.cafeId,
    workspaceName,
    user,
    action: 'counter.order.paid',
    event: `Order #${paid.orderNumber} paid (${method})`,
    orderId: paid.id,
    orderNumber: paid.orderNumber,
    previousStatus: paid.status,
    newStatus: paid.status,
  });
  return { order: await loadFormatted(paid.id) };
}

/**
 * The answer when the order is already closed: fine for the same tap again or a reply that got
 * lost, refused if this request says something else about the money.
 */
async function replayHandOver(order, payload) {
  const expected = payload.notCollected === true ? NOT_COLLECTED : 'Paid';
  if (order.paymentStatus === expected) return { order: await loadFormatted(order.id) };
  throw counterOrderError(
    `Order #${order.orderNumber} was already closed as "${order.paymentStatus}".`,
    409
  );
}

/** Gives a ready order to the customer and closes it, taking the payment if one is still due. */
export async function handOverCounterOrder({ cafeId, workspaceName, user, orderNumber, body }) {
  const payload = body || {};
  const reason = typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 250) : '';
  const order = await loadCounterOrder({ cafeId, orderNumber });

  if (order.status === 'completed') return replayHandOver(order, payload);
  if (!['ready', 'served'].includes(order.status)) {
    throw counterOrderError(
      `Order #${order.orderNumber} is not ready yet, so it cannot be handed over.`,
      409
    );
  }
  if (order.paymentStatus === 'Paid' && (payload.paymentCollected || payload.notCollected)) {
    throw counterOrderError(
      `Order #${order.orderNumber} is already paid. Hand it over without taking money.`,
      409,
      'ALREADY_PAID'
    );
  }
  const settlement = resolveCompletionPayment(order, payload, reason, { requireMethod: true });

  const closed = await closeOrder({
    orderId: order.id,
    match: { status: order.status, paymentStatus: order.paymentStatus },
    nextStatus: 'completed',
    collect: settlement?.collected ? { method: settlement.method, user } : null,
    writeOff: settlement?.collected === false,
    handOver: true,
  });
  if (!closed) {
    const current = await prisma.order.findUnique({ where: { id: order.id } });
    if (current?.status === 'completed') return replayHandOver(current, payload);
    throw counterOrderError('This order was just updated. Please refresh.', 409);
  }

  await recordAdminAudit({
    cafeId: order.cafeId,
    workspaceName,
    user,
    action: 'counter.order.handed_over',
    event: `Handed over order #${order.orderNumber}${
      settlement
        ? settlement.collected
          ? `, paid (${settlement.method})`
          : `, not collected: ${reason}`
        : ''
    }`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    previousStatus: order.status,
    newStatus: 'completed',
  });
  return { order: await loadFormatted(order.id) };
}
