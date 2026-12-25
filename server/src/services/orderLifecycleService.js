import { paymentMethodRefusal } from '../utils/paymentOptions.js';
import mongoose from 'mongoose';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { Table } from '../models/Table.js';
import {
  emitAssistanceResolved,
  emitOrderCreated,
  emitOrderStatusUpdated,
  emitTableStatusUpdated,
} from '../socket/socketEvents.js';
import {
  applyOrderStatusTransition,
  formatPublicOrderSummary,
  releaseTableIfOrderClosed,
} from './orderService.js';
import { reconcileOrderPayment, resolveAuthorizedCustomerOrder } from './paymentService.js';
import { refundCancelledOrder, sweepRefunds } from './refundService.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import { assertTableInScope, getWaiterTableIds } from './waiterService.js';
import { closeOpenSessionForTable } from './tableSessionService.js';

const CLOSED_STATUSES = ['completed', 'cancelled', 'rejected'];
const HOUR_MS = 60 * 60 * 1000;

function createLifecycleError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Closes an order and updates its table in one transaction. `match` guards against changes made
 * by someone else in the meantime; returns null when the order no longer matches.
 */
async function closeOrder({ orderId, match, nextStatus, reason = '', markPaid = false }) {
  const session = await mongoose.startSession();
  let result = null;
  try {
    await session.withTransaction(async () => {
      result = null;
      const order = await Order.findOne({ _id: orderId, ...match }).session(session);
      if (!order) return;

      const previousStatus = order.status;
      applyOrderStatusTransition(order, nextStatus, { reason });
      if (markPaid && order.paymentStatus !== 'Paid') {
        order.paymentStatus = 'Paid';
        order.paidAt = new Date();
      }
      await order.save({ session });
      const table = await releaseTableIfOrderClosed(order, session);
      result = { order, previousStatus, table };
    });
  } finally {
    await session.endSession();
  }

  if (result) {
    const { order, previousStatus, table } = result;
    emitOrderStatusUpdated({ cafeId: order.cafeId, order, previousStatus });
    if (table) emitTableStatusUpdated({ cafeId: order.cafeId, table });
    // Gives back stock, coupon use and points, awards points and sends the guest an update
    await afterOrderStatusChange({ order });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Customer actions (authorised by the order's tracking token)
// ---------------------------------------------------------------------------

/** Asks Razorpay for the real payment state, for when the browser never got the result. */
export async function refreshCustomerPayment({ gatewayOptions = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  const { state, order: fresh } = await reconcileOrderPayment({ order, ...gatewayOptions });
  return { paymentState: state, order: formatPublicOrderSummary(fresh, cafe) };
}

/** Switches an unpaid online order to paying at the counter, which sends it to the kitchen. */
export async function switchOrderToCounter({ gatewayOptions = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  if (order.paymentMethod === 'pay_at_counter') {
    return { paymentState: 'unpaid', order: formatPublicOrderSummary(order, cafe) };
  }
  const refusal = paymentMethodRefusal(cafe, 'pay_at_counter');
  if (refusal) throw createLifecycleError(refusal, 409);

  const { state, order: fresh } = await reconcileOrderPayment({ order, ...gatewayOptions });
  if (state === 'paid') {
    return { paymentState: state, order: formatPublicOrderSummary(fresh, cafe) };
  }
  if (state === 'processing') {
    throw createLifecycleError(
      'Your online payment is still being confirmed. Please wait a minute and check again.',
      409
    );
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: 'new', paymentMethod: 'razorpay', paymentStatus: { $ne: 'Paid' } },
    { $set: { paymentMethod: 'pay_at_counter', paymentStatus: 'Pending' } },
    { new: true }
  );
  if (!updated) {
    throw createLifecycleError('This order can no longer be changed. Please refresh.', 409);
  }

  emitOrderCreated({ cafeId: updated.cafeId, order: updated });
  return { paymentState: 'unpaid', order: formatPublicOrderSummary(updated, cafe) };
}

/** Customers may cancel until the kitchen accepts. A paid order is refunded. */
export async function cancelCustomerOrder({ gatewayOptions = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  if (order.status === 'cancelled') {
    return { order: formatPublicOrderSummary(order, cafe) };
  }
  if (order.status !== 'new') {
    throw createLifecycleError(
      'The kitchen has already started on this order. Please ask a staff member for help.',
      409
    );
  }

  // Finds a payment the browser never reported, so that it is refunded below
  await reconcileOrderPayment({ order, ...gatewayOptions });

  const closed = await closeOrder({
    orderId: order._id,
    match: { status: 'new' },
    nextStatus: 'cancelled',
    reason: 'Cancelled by customer',
  });
  if (!closed) {
    throw createLifecycleError(
      'The kitchen has just accepted this order. Please ask a staff member for help.',
      409
    );
  }

  const refunded = await refundCancelledOrder({
    orderId: order._id,
    reason: 'Cancelled by customer',
    ...gatewayOptions,
  });
  return { order: formatPublicOrderSummary(refunded || closed.order, cafe) };
}

// ---------------------------------------------------------------------------
// Waiter actions
// ---------------------------------------------------------------------------

function needsPaymentAtCounter(order) {
  return order.paymentMethod === 'pay_at_counter' && order.paymentStatus !== 'Paid';
}

async function auditWaiter({ cafeId, cafeName, user, ...event }) {
  await SecurityEvent.create({
    userId: user._id,
    userName: user.name,
    cafeId,
    workspaceName: cafeName || 'Cafe workspace',
    occurredAt: new Date(),
    ...event,
  });
}

/** PATCH /api/waiter/orders/:orderNumber/complete — served -> completed */
export async function completeServedOrder({ cafeId, cafeName, user, orderNumber, body = {} }) {
  const parsed = Number(String(orderNumber || '').trim());
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw createLifecycleError('Invalid order number.', 400);
  }

  const order = await Order.findOne({ cafeId, orderNumber: parsed });
  if (!order) throw createLifecycleError('Order not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), order.tableId);
  if (order.status !== 'served') {
    throw createLifecycleError('Only served orders can be completed.', 409);
  }
  if (needsPaymentAtCounter(order) && body?.paymentCollected !== true) {
    throw createLifecycleError('Confirm that the payment was collected first.', 409);
  }

  const closed = await closeOrder({
    orderId: order._id,
    match: { status: 'served' },
    nextStatus: 'completed',
    markPaid: needsPaymentAtCounter(order),
  });
  if (!closed) throw createLifecycleError('This order was just updated. Please refresh.', 409);

  await auditWaiter({
    cafeId,
    cafeName,
    user,
    event: `Waiter completed order #${parsed} (Table ${order.tableNumber})`,
    action: 'waiter.order.completed',
    orderId: order._id,
    orderNumber: parsed,
    tableNumber: order.tableNumber,
    previousStatus: 'served',
    newStatus: 'completed',
  });
  return { orderNumber: parsed, status: 'completed', paymentStatus: closed.order.paymentStatus };
}

/**
 * POST /api/waiter/tables/:tableId/clear
 * Guests have left: completes served orders, drops unpaid online ones and closes waiter calls.
 */
export async function clearTable({
  cafeId,
  cafeName,
  user,
  tableId,
  body = {},
  gatewayOptions = {},
}) {
  if (!mongoose.Types.ObjectId.isValid(String(tableId || ''))) {
    throw createLifecycleError('Invalid table ID.', 400);
  }
  const table = await Table.findOne({ _id: tableId, cafeId });
  if (!table) throw createLifecycleError('Table not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), table._id);

  const openOrders = await Order.find({
    cafeId,
    tableId: table._id,
    status: { $nin: CLOSED_STATUSES },
  }).sort({ createdAt: 1 });

  const served = [];
  const unpaidOnline = [];
  const inKitchen = [];
  for (const order of openOrders) {
    if (order.status === 'served') {
      served.push(order);
    } else if (
      order.status === 'new' &&
      order.paymentMethod === 'razorpay' &&
      order.paymentStatus !== 'Paid'
    ) {
      const { state } = await reconcileOrderPayment({ order, ...gatewayOptions });
      if (state === 'paid') inKitchen.push(order);
      else if (state === 'processing') {
        throw createLifecycleError(
          `Order #${order.orderNumber} has an online payment being confirmed. Try again in a minute.`,
          409
        );
      } else unpaidOnline.push(order);
    } else {
      inKitchen.push(order);
    }
  }

  if (inKitchen.length > 0) {
    const numbers = inKitchen.map((o) => `#${o.orderNumber}`).join(', ');
    throw createLifecycleError(`Not served yet: ${numbers}. Serve or cancel first.`, 409);
  }

  const toCollect = served.filter(needsPaymentAtCounter);
  if (toCollect.length > 0 && body?.paymentCollected !== true) {
    throw createLifecycleError('Confirm that the payment was collected first.', 409);
  }

  for (const order of served) {
    await closeOrder({
      orderId: order._id,
      match: { status: 'served' },
      nextStatus: 'completed',
      markPaid: needsPaymentAtCounter(order),
    });
  }
  for (const order of unpaidOnline) {
    await closeOrder({
      orderId: order._id,
      match: { status: 'new', paymentMethod: 'razorpay', paymentStatus: { $ne: 'Paid' } },
      nextStatus: 'cancelled',
      reason: 'Table cleared before payment',
    });
  }

  // Free the table unless someone ordered again while it was being cleared
  const closedIds = openOrders.map((o) => o._id);
  const freed = await Table.findOneAndUpdate(
    { _id: table._id, activeOrderId: { $in: [null, table.activeOrderId, ...closedIds] } },
    { $set: { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() } },
    { new: true }
  );
  if (freed) emitTableStatusUpdated({ cafeId, table: freed });

  await resolveAssistance({ cafeId, filter: { tableId: table._id } });
  // Staff confirmed the guests left and settled up: their table session ends here
  await closeOpenSessionForTable({ cafeId, tableId: table._id, reason: 'cleared', user });

  await auditWaiter({
    cafeId,
    cafeName,
    user,
    event: `Waiter cleared Table ${table.number}`,
    action: 'waiter.table.cleared',
    tableNumber: table.number,
  });

  return {
    tableNumber: table.number,
    completedOrders: served.map((o) => o.orderNumber),
    cancelledOrders: unpaidOnline.map((o) => o.orderNumber),
  };
}

async function resolveAssistance({ cafeId, filter }) {
  const open = await AssistanceRequest.find({
    cafeId,
    ...filter,
    status: { $in: ['pending', 'acknowledged'] },
  });
  for (const request of open) {
    request.status = 'resolved';
    request.resolvedAt = new Date();
    await request.save();
    emitAssistanceResolved({ cafeId, request });
  }
  return open;
}

/** PATCH /api/waiter/assistance/:requestId/resolve */
export async function resolveWaiterAssistance({ cafeId, cafeName, user, requestId }) {
  if (!mongoose.Types.ObjectId.isValid(String(requestId || ''))) {
    throw createLifecycleError('Invalid assistance request ID.', 400);
  }
  const existing = await AssistanceRequest.findOne({ _id: requestId, cafeId });
  if (!existing) throw createLifecycleError('Assistance request not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), existing.tableId);

  const [resolved] = await resolveAssistance({ cafeId, filter: { _id: existing._id } });
  if (resolved) {
    await auditWaiter({
      cafeId,
      cafeName,
      user,
      event: `Waiter resolved assistance request for Table ${resolved.tableNumber}`,
      action: 'waiter.assistance.resolved',
      assistanceRequestId: resolved._id,
      tableNumber: resolved.tableNumber,
    });
  }
  const request = resolved || existing;
  return {
    request: {
      id: request._id.toString(),
      tableNumber: request.tableNumber,
      status: request.status,
      resolvedAt: request.resolvedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// Background sweeper
// ---------------------------------------------------------------------------

/** Cancels online orders nobody paid for. Never cancels when Razorpay could not be asked. */
async function expireUnpaidOrders({ gatewayOptions, ttlMinutes, now }) {
  const stale = await Order.find({
    paymentMethod: 'razorpay',
    status: 'new',
    paymentStatus: { $ne: 'Paid' },
    createdAt: {
      $gte: new Date(now.getTime() - 24 * HOUR_MS),
      $lte: new Date(now.getTime() - ttlMinutes * 60 * 1000),
    },
  })
    .sort({ createdAt: 1 })
    .limit(50);

  for (const order of stale) {
    const { state } = await reconcileOrderPayment({ order, ...gatewayOptions });

    // Payment found hours later: the guest is long gone, so return the money
    const foundTooLate =
      state === 'paid' && now.getTime() - order.createdAt.getTime() > 3 * HOUR_MS;
    if (state !== 'unpaid' && !foundTooLate) continue;

    const reason = foundTooLate
      ? 'Payment was confirmed too late to prepare this order'
      : 'Payment was not completed in time';
    const closed = await closeOrder({
      orderId: order._id,
      match: { status: 'new', ...(foundTooLate ? {} : { paymentStatus: { $ne: 'Paid' } }) },
      nextStatus: 'cancelled',
      reason,
    });
    if (closed && foundTooLate) {
      await refundCancelledOrder({ orderId: order._id, reason, ...gatewayOptions });
    }
  }
}

/** Finds payments that went through just after their order was closed, so they are refunded. */
async function checkRecentlyClosedOrders({ gatewayOptions, now }) {
  const payments = await Payment.find({
    provider: 'razorpay',
    status: { $in: ['created', 'pending', 'authorized', 'failed'] },
    providerOrderId: { $type: 'string' },
    createdAt: { $gte: new Date(now.getTime() - 2 * HOUR_MS) },
    $or: [
      { lastCheckedAt: null },
      { lastCheckedAt: { $lt: new Date(now.getTime() - 10 * 60 * 1000) } },
    ],
  }).limit(50);

  for (const payment of payments) {
    const order = await Order.findById(payment.orderId);
    // Open unpaid orders are handled by expireUnpaidOrders
    if (!order || (order.status === 'new' && order.paymentMethod === 'razorpay')) continue;
    await Payment.updateOne({ _id: payment._id }, { $set: { lastCheckedAt: now } });
    await reconcileOrderPayment({ order, ...gatewayOptions });
  }
}

export async function runOrderSweep({
  gatewayOptions = {},
  ttlMinutes = 20,
  now = new Date(),
} = {}) {
  await expireUnpaidOrders({ gatewayOptions, ttlMinutes, now });
  await checkRecentlyClosedOrders({ gatewayOptions, now });
  await sweepRefunds({ ...gatewayOptions, now });
}

export function startOrderSweeper({ ttlMinutes, intervalMs = 60 * 1000 } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runOrderSweep({ ttlMinutes });
    } catch (err) {
      console.error('[sweeper] Failed:', err.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
