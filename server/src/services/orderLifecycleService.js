import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { paymentMethodRefusal } from '../utils/paymentOptions.js';
import {
  emitAssistanceResolved,
  emitOrderCreated,
  emitOrderStatusUpdated,
  emitTableStatusUpdated,
} from '../socket/socketEvents.js';
import {
  buildOrderStatusUpdateData,
  formatPublicOrderSummary,
  releaseTableIfOrderClosed,
} from './orderService.js';
import { sweepTaxInvoices } from './taxInvoiceService.js';
import { reconcileOrderPayment, resolveAuthorizedCustomerOrder } from './paymentService.js';
import {
  NOT_COLLECTED,
  assertNoUpiClaim,
  markCounterRefundDue,
  needsPaymentAtCounter,
  parseCounterMethod,
  recordCounterPayment,
} from './counterPaymentService.js';
import { refundCancelledOrder, sweepRefunds } from './refundService.js';
import { sweepOrderRefunds } from './orderRefundService.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import { assertTableInScope, formatWaiterOrder, getWaiterTableIds } from './waiterService.js';
import {
  closeOpenSessionForTable,
  findOpenSession,
  findUnpaidSessionOrders,
  lockBillingParties,
  syncBillingPartyPaymentState,
} from './tableSessionService.js';

const CLOSED_STATUSES = ['completed', 'cancelled', 'rejected'];
const HOUR_MS = 60 * 60 * 1000;

function createLifecycleError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Closes an order. `collect` ({ method, user }) also records the counter payment if one is still
 * due; `writeOff` closes it as never paid instead. `handOver` also closes a ready order, which
 * skips the separate "served" step. Returns null when someone else changed the order first.
 */
export async function closeOrder({
  orderId,
  match,
  nextStatus,
  reason = '',
  collect = null,
  writeOff = false,
  handOver = false,
}) {
  const id = String(orderId);
  const result = await withTransaction(async (tx) => {
    const bill = await tx.order.findUnique({ where: { id }, select: { billingPartyId: true } });
    await lockBillingParties([bill?.billingPartyId], tx);
    const order = await tx.order.findFirst({ where: { id, ...match } });
    if (!order) return null;

    const previousStatus = order.status;
    const served =
      handOver && previousStatus === 'ready' ? buildOrderStatusUpdateData(order, 'served') : {};
    // Already completed without a payment: only the money is still missing
    const updateData =
      previousStatus === nextStatus
        ? {}
        : {
            ...served,
            ...buildOrderStatusUpdateData({ ...order, ...served }, nextStatus, { reason }),
          };
    const collecting = Boolean(collect) && needsPaymentAtCounter(order);
    if (collecting) {
      assertNoUpiClaim([order]);
      updateData.paymentStatus = 'Paid';
      updateData.paidAt = new Date();
    } else if (writeOff && needsPaymentAtCounter(order)) {
      assertNoUpiClaim([order]);
      updateData.paymentStatus = NOT_COLLECTED;
    }

    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: previousStatus, paymentStatus: order.paymentStatus },
      data: updateData,
    });
    if (claimed.count !== 1) return null;
    let updatedOrder = await tx.order.findUnique({ where: { id: order.id } });
    if (collecting) await recordCounterPayment(tx, { order: updatedOrder, ...collect });
    updatedOrder = await markCounterRefundDue(tx, updatedOrder);
    if (updatedOrder.billingPartyId) {
      await syncBillingPartyPaymentState(updatedOrder.billingPartyId, tx);
    }
    const table = await releaseTableIfOrderClosed(updatedOrder, tx);
    return { order: updatedOrder, previousStatus, table };
  });

  if (result) {
    const { order, previousStatus, table } = result;
    emitOrderStatusUpdated({ cafeId: order.cafeId, order, previousStatus });
    if (table) emitTableStatusUpdated({ cafeId: order.cafeId, table });
    if (previousStatus !== order.status) await afterOrderStatusChange({ order });
  }
  return result;
}

export async function refreshCustomerPayment({ gatewayOptions = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  const { state, order: fresh } = await reconcileOrderPayment({ order, ...gatewayOptions });
  return { paymentState: state, order: formatPublicOrderSummary(fresh, cafe) };
}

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

  const orderId = String(order.id || order._id);
  const countRes = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: 'new',
      paymentMethod: 'razorpay',
      paymentStatus: { not: 'Paid' },
    },
    data: { paymentMethod: 'pay_at_counter', paymentStatus: 'Pending' },
  });
  if (countRes.count !== 1) {
    throw createLifecycleError('This order can no longer be changed. Please refresh.', 409);
  }

  const updated = await prisma.order.findUnique({ where: { id: orderId } });
  await syncBillingPartyPaymentState(updated.billingPartyId);
  emitOrderCreated({ cafeId: updated.cafeId, order: updated });
  return { paymentState: 'unpaid', order: formatPublicOrderSummary(updated, cafe) };
}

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

  if (order.source === 'staff') {
    throw createLifecycleError(
      'A staff member placed this order. Please ask them to cancel it.',
      409
    );
  }

  await reconcileOrderPayment({ order, ...gatewayOptions });

  const orderId = String(order.id || order._id);
  const closed = await closeOrder({
    orderId,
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
    orderId,
    reason: 'Cancelled by customer',
    ...gatewayOptions,
  });
  return { order: formatPublicOrderSummary(refunded || closed.order, cafe) };
}

async function auditWaiter({ cafeId, cafeName, user, ...event }) {
  await prisma.securityEvent.create({
    data: {
      userId: user?.id || user?._id || null,
      userName: user?.name || 'Staff',
      cafeId: String(cafeId),
      workspaceName: cafeName || 'Cafe workspace',
      occurredAt: new Date(),
      ...event,
    },
  });
}

/** Takes back an order staff placed by mistake, as long as the kitchen has not accepted it. */
export async function cancelStaffOrder({ cafeId, cafeName, user, orderNumber, body = {} }) {
  const parsed = toOrderNumber(orderNumber);
  if (!parsed) {
    throw createLifecycleError('Invalid order number.', 400);
  }
  const cid = String(cafeId);
  const order = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cid, orderNumber: parsed } },
  });
  if (!order) throw createLifecycleError('Order not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), order.tableId);
  if (order.source !== 'staff') {
    throw createLifecycleError('Only orders placed by staff can be cancelled here.', 409);
  }
  if (order.status === 'cancelled') return { order: formatWaiterOrder(order) };
  if (order.status !== 'new') {
    throw createLifecycleError(
      'The kitchen has already accepted this order. Ask the owner or manager to cancel it.',
      409
    );
  }
  if (order.paymentStatus !== 'Pending') {
    throw createLifecycleError(
      'This order has already been paid. Ask the owner or manager to cancel and refund it.',
      409
    );
  }
  assertNoUpiClaim([order]);

  const typed = typeof body?.reason === 'string' ? body.reason.trim() : '';
  const reason = typed || 'Cancelled by staff';
  const closed = await closeOrder({
    orderId: order.id,
    match: {
      status: 'new',
      paymentStatus: 'Pending',
      NOT: { upi: { path: ['status'], equals: 'claimed' } },
    },
    nextStatus: 'cancelled',
    reason,
  });
  if (!closed) throw createLifecycleError('This order was just updated. Please refresh.', 409);

  await auditWaiter({
    cafeId: cid,
    cafeName,
    user,
    event: `Staff cancelled order #${parsed} (Table ${order.tableNumber})`,
    action: 'staff.order.cancelled',
    orderId: order.id,
    orderNumber: parsed,
    tableNumber: order.tableNumber,
    previousStatus: 'new',
    newStatus: 'cancelled',
    reason: reason.slice(0, 250),
  });
  return { order: formatWaiterOrder(closed.order) };
}

export async function completeServedOrder({ cafeId, cafeName, user, orderNumber, body = {} }) {
  const parsed = toOrderNumber(orderNumber);
  if (!parsed) {
    throw createLifecycleError('Invalid order number.', 400);
  }

  const cid = String(cafeId);
  const order = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cid, orderNumber: parsed } },
  });
  if (!order) throw createLifecycleError('Order not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), order.tableId);
  if (order.status !== 'served') {
    throw createLifecycleError('Only served orders can be completed.', 409);
  }
  if (needsPaymentAtCounter(order) && body?.paymentCollected !== true) {
    throw createLifecycleError('Confirm that the payment was collected first.', 409);
  }
  const method = parseCounterMethod(body?.paymentMethod);

  const closed = await closeOrder({
    orderId: order.id,
    match: { status: 'served' },
    nextStatus: 'completed',
    collect: { method, user },
  });
  if (!closed) throw createLifecycleError('This order was just updated. Please refresh.', 409);

  await auditWaiter({
    cafeId: cid,
    cafeName,
    user,
    event: `Waiter completed order #${parsed} (Table ${order.tableNumber})`,
    action: 'waiter.order.completed',
    orderId: order.id,
    orderNumber: parsed,
    tableNumber: order.tableNumber,
    previousStatus: 'served',
    newStatus: 'completed',
  });
  return { orderNumber: parsed, status: 'completed', paymentStatus: closed.order.paymentStatus };
}

export async function clearTable({
  cafeId,
  cafeName,
  user,
  tableId,
  body = {},
  gatewayOptions = {},
}) {
  if (!isValidId(String(tableId || ''))) {
    throw createLifecycleError('Invalid table ID.', 400);
  }
  const cid = String(cafeId);
  const tid = String(tableId).trim();
  const method = parseCounterMethod(body?.paymentMethod);

  const table = await prisma.table.findFirst({
    where: { id: tid, cafeId: cid, retiredAt: null },
  });
  if (!table) throw createLifecycleError('Table not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), table.id);

  const openOrders = await prisma.order.findMany({
    where: {
      cafeId: cid,
      tableId: table.id,
      status: { notIn: CLOSED_STATUSES },
    },
    orderBy: { createdAt: 'asc' },
  });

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

  // Orders completed without a payment are no longer open, but their money is still owed
  const session = await findOpenSession({ cafeId: cid, tableId: table.id });
  const completedUnpaid = session
    ? (await findUnpaidSessionOrders(session)).filter((o) => o.status === 'completed')
    : [];

  const toCollect = [...served.filter(needsPaymentAtCounter), ...completedUnpaid];
  if (toCollect.length > 0 && body?.paymentCollected !== true) {
    throw createLifecycleError('Confirm that the payment was collected first.', 409);
  }

  assertNoUpiClaim(toCollect);

  for (const order of [...served, ...completedUnpaid]) {
    const closed = await closeOrder({
      orderId: order.id,
      match: { status: order.status },
      nextStatus: 'completed',
      collect: body?.paymentCollected === true ? { method, user } : null,
    });
    // Null means someone else got there first, which is fine if they finished it
    const current =
      closed?.order || (await prisma.order.findUnique({ where: { id: order.id } }));
    if (current.status !== 'completed' || needsPaymentAtCounter(current)) {
      throw createLifecycleError(
        `Order #${order.orderNumber} was just updated. Please check the table and try again.`,
        409
      );
    }
  }
  for (const order of unpaidOnline) {
    await closeOrder({
      orderId: order.id,
      match: { status: 'new', paymentMethod: 'razorpay', paymentStatus: { not: 'Paid' } },
      nextStatus: 'cancelled',
      reason: 'Table cleared before payment',
    });
  }

  const closedIds = openOrders.map((o) => o.id);
  const allowedActiveIds = [
    ...(table.activeOrderId ? [table.activeOrderId] : []),
    ...closedIds,
  ];
  const freedCount = await prisma.table.updateMany({
    where: {
      id: table.id,
      OR: [
        { activeOrderId: null },
        ...(allowedActiveIds.length ? [{ activeOrderId: { in: allowedActiveIds } }] : []),
      ],
    },
    data: { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() },
  });
  if (freedCount.count > 0) {
    const freed = await prisma.table.findUnique({ where: { id: table.id } });
    if (freed) emitTableStatusUpdated({ cafeId: cid, table: freed });
  }

  await resolveAssistance({ cafeId: cid, where: { tableId: table.id } });
  await closeOpenSessionForTable({ cafeId: cid, tableId: table.id, reason: 'cleared', user });

  await auditWaiter({
    cafeId: cid,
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

async function resolveAssistance({ cafeId, where }) {
  const open = await prisma.assistanceRequest.findMany({
    where: {
      cafeId: String(cafeId),
      ...where,
      status: { in: ['pending', 'acknowledged'] },
    },
  });
  const resolvedList = [];
  for (const request of open) {
    const updated = await prisma.assistanceRequest.update({
      where: { id: request.id },
      data: { status: 'resolved', resolvedAt: new Date() },
      include: { billingParty: { select: { name: true, tableSessionId: true } } },
    });
    emitAssistanceResolved({ cafeId, request: updated });
    resolvedList.push(updated);
  }
  return resolvedList;
}

export async function resolveWaiterAssistance({ cafeId, cafeName, user, requestId }) {
  if (!isValidId(String(requestId || ''))) {
    throw createLifecycleError('Invalid assistance request ID.', 400);
  }
  const cid = String(cafeId);
  const existing = await prisma.assistanceRequest.findFirst({
    where: { id: String(requestId).trim(), cafeId: cid },
  });
  if (!existing) throw createLifecycleError('Assistance request not found.', 404);
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), existing.tableId);

  const [resolved] = await resolveAssistance({ cafeId: cid, where: { id: existing.id } });
  if (resolved) {
    await auditWaiter({
      cafeId: cid,
      cafeName,
      user,
      event: `Waiter resolved assistance request for Table ${resolved.tableNumber}`,
      action: 'waiter.assistance.resolved',
      assistanceRequestId: resolved.id,
      tableNumber: resolved.tableNumber,
    });
  }
  const request = resolved || existing;
  return {
    request: {
      id: request.id,
      tableNumber: request.tableNumber,
      status: request.status,
      resolvedAt: request.resolvedAt,
    },
  };
}

async function expireUnpaidOrders({ gatewayOptions, ttlMinutes, now }) {
  const stale = await prisma.order.findMany({
    where: {
      paymentMethod: 'razorpay',
      status: 'new',
      paymentStatus: { not: 'Paid' },
      createdAt: {
        gte: new Date(now.getTime() - 24 * HOUR_MS),
        lte: new Date(now.getTime() - ttlMinutes * 60 * 1000),
      },
    },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });

  for (const order of stale) {
    const { state } = await reconcileOrderPayment({ order, ...gatewayOptions });

    const foundTooLate =
      state === 'paid' && now.getTime() - new Date(order.createdAt).getTime() > 3 * HOUR_MS;
    if (state !== 'unpaid' && !foundTooLate) continue;

    const reason = foundTooLate
      ? 'Payment was confirmed too late to prepare this order'
      : 'Payment was not completed in time';
    const closed = await closeOrder({
      orderId: order.id,
      match: { status: 'new', ...(foundTooLate ? {} : { paymentStatus: { not: 'Paid' } }) },
      nextStatus: 'cancelled',
      reason,
    });
    if (closed && foundTooLate) {
      await refundCancelledOrder({ orderId: order.id, reason, ...gatewayOptions });
    }
  }
}

async function checkRecentlyClosedOrders({ gatewayOptions, now }) {
  const payments = await prisma.payment.findMany({
    where: {
      provider: 'razorpay',
      status: { in: ['created', 'pending', 'authorized', 'failed'] },
      providerOrderId: { not: null },
      createdAt: { gte: new Date(now.getTime() - 2 * HOUR_MS) },
      OR: [
        { lastCheckedAt: null },
        { lastCheckedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) } },
      ],
    },
    take: 50,
  });

  for (const payment of payments) {
    const order = await prisma.order.findUnique({ where: { id: payment.orderId } });
    if (!order || (order.status === 'new' && order.paymentMethod === 'razorpay')) continue;
    await prisma.payment.update({ where: { id: payment.id }, data: { lastCheckedAt: now } });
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
  await sweepOrderRefunds({ ...gatewayOptions, now });
  await sweepTaxInvoices();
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
