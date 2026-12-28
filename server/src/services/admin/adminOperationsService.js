import { prisma, withTransaction } from '../../config/db.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import {
  buildOrderStatusUpdateData,
  ORDER_STATUSES,
  ORDER_TYPES,
  releaseTableIfOrderClosed,
  validateOrderTransition,
} from '../orderService.js';
import {
  COUNTER_PAYMENT_METHODS,
  NOT_COLLECTED,
  isCounterRefundDue,
  markCounterRefundDue,
  parseCounterMethod,
  recordCounterPayment,
  recordCounterRefund,
  resolveCompletionPayment,
} from '../counterPaymentService.js';
import { refundCancelledOrder } from '../refundService.js';
import { createOrderRefund } from '../orderRefundService.js';
import { getOrderDocuments, sellerFields } from '../taxInvoiceService.js';
import { afterOrderStatusChange } from '../orderSideEffectsService.js';
import {
  emitOrderStatusUpdated,
  emitRefundUpdated,
  emitTableStatusUpdated,
} from '../../socket/socketEvents.js';
import {
  getPartyBillTotals,
  lockBillingParties,
  syncBillingPartyPaymentState,
} from '../tableSessionService.js';
import {
  ACTIVE_ORDER_STATUSES,
  ELIGIBLE_REVENUE_WHERE,
  createAdminError,
  formatAdminOrder,
  parseDateRangeInTimezone,
  parseOrderNumber,
  parsePagination,
  recordAdminAudit,
  toObjectId,
} from './adminHelpers.js';
import { getCafeBasics } from '../../utils/cafeBasics.js';

export async function computeEligibleRevenueForMatch(cafeUuid, extraWhere = {}) {
  const orders = await prisma.order.findMany({
    where: {
      cafeId: cafeUuid,
      ...ELIGIBLE_REVENUE_WHERE,
      ...extraWhere,
    },
    select: {
      id: true,
      orderNumber: true,
      totalPaise: true,
      orderType: true,
      paymentMethod: true,
      latestPaymentId: true,
      createdAt: true,
      items: true,
      refunds: { where: { status: 'processed' }, select: { amountPaise: true } },
    },
  });

  // Refunds from before order_refunds existed are only on the payment that paid the order
  const refundByOrderId = new Map();
  const older = [];
  for (const order of orders) {
    const refunded = order.refunds.reduce((total, r) => total + r.amountPaise, 0);
    if (refunded > 0) refundByOrderId.set(String(order.id), refunded);
    else if (order.paymentMethod === 'razorpay' && order.latestPaymentId) older.push(order.latestPaymentId);
  }
  if (older.length > 0) {
    const payments = await prisma.payment.findMany({
      where: { cafeId: cafeUuid, id: { in: older }, refundedAmountPaise: { gt: 0 } },
      select: { orderId: true, refundedAmountPaise: true },
    });
    for (const p of payments) refundByOrderId.set(String(p.orderId), p.refundedAmountPaise);
  }

  let grossPaise = 0;
  let refundedPaise = 0;
  for (const ord of orders) {
    grossPaise += ord.totalPaise;
    refundedPaise += Math.min(ord.totalPaise, refundByOrderId.get(String(ord.id)) || 0);
  }

  return {
    grossPaise,
    refundedPaise,
    refundedOrderCount: refundByOrderId.size,
    revenuePaise: grossPaise - refundedPaise,
    orderCount: orders.length,
    orders,
    refundByOrderId,
  };
}

export async function getAdminDashboard({ cafeId, now = new Date() }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { timeZone, start: todayStart, end: todayEnd } = getDayBoundsInTimezone(
    cafe?.timezone,
    now
  );

  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [
    todayRevSummary,
    todayPlacedCount,
    activeOrdersCount,
    totalTables,
    occupiedTables,
    availableTables,
    recentOrdersDocs,
    last30DayEligibleOrders,
  ] = await Promise.all([
    computeEligibleRevenueForMatch(cafeUuid, {
      createdAt: { gte: todayStart, lte: todayEnd },
    }),
    prisma.order.count({
      where: {
        cafeId: cafeUuid,
        createdAt: { gte: todayStart, lte: todayEnd },
        status: { notIn: ['cancelled', 'rejected'] },
      },
    }),
    prisma.order.count({
      where: {
        cafeId: cafeUuid,
        status: { in: ACTIVE_ORDER_STATUSES },
      },
    }),
    prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null } }),
    prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null, status: 'Occupied' } }),
    prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null, status: 'Available' } }),
    prisma.order.findMany({
      where: { cafeId: cafeUuid },
      orderBy: [{ createdAt: 'desc' }, { orderNumber: 'desc' }],
      take: 10,
    }),
    prisma.order.findMany({
      where: {
        cafeId: cafeUuid,
        createdAt: { gte: thirtyDaysAgo },
        ...ELIGIBLE_REVENUE_WHERE,
      },
      select: { items: true },
    }),
  ]);

  const itemTotals = new Map();
  for (const ord of last30DayEligibleOrders) {
    for (const line of ord.items || []) {
      const name = line.nameSnapshot || '';
      if (!name) continue;
      const cur = itemTotals.get(name) || { name, unitsSold: 0, revenuePaise: 0 };
      cur.unitsSold += line.quantity || 0;
      cur.revenuePaise += line.lineTotalPaise || 0;
      itemTotals.set(name, cur);
    }
  }
  const popularMenuItems = Array.from(itemTotals.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenuePaise - a.revenuePaise)
    .slice(0, 5);

  const todaysRevenuePaise = todayRevSummary.revenuePaise;
  const eligiblePaidOrdersToday = todayRevSummary.orderCount;
  const averageOrderValuePaise =
    eligiblePaidOrdersToday > 0 ? Math.round(todaysRevenuePaise / eligiblePaidOrdersToday) : 0;

  const hourlyMap = new Map();
  const ordersByTime = [...todayRevSummary.orders].sort(
    (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
  );
  for (const ord of ordersByTime) {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hour12: true,
    })
      .format(new Date(ord.createdAt))
      .toLowerCase()
      .replace(/\s+/g, '');
    const refunded = todayRevSummary.refundByOrderId?.get(String(ord.id)) || 0;
    const net = Math.max(0, ord.totalPaise - refunded);
    hourlyMap.set(hourStr, (hourlyMap.get(hourStr) || 0) + net);
  }

  const revenueChart = Array.from(hourlyMap.entries()).map(([bucket, amountPaise]) => ({
    bucket,
    amountPaise,
  }));

  return {
    timezone: timeZone,
    todaysRevenuePaise,
    todaysOrderCount: todayPlacedCount,
    eligiblePaidOrdersToday,
    averageOrderValuePaise,
    activeOrdersCount,
    totalTables,
    occupiedTables,
    availableTables,
    popularMenuItems,
    recentOrders: recentOrdersDocs.map(formatAdminOrder),
    revenueChart,
  };
}

export async function listAdminOrders({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { page, limit, skip } = parsePagination(query, 20, 100);

  const where = { cafeId: cafeUuid };

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const st = String(query.status).trim().toLowerCase();
    if (st === 'active') {
      where.status = { in: ['new', 'accepted', 'preparing', 'ready', 'served'] };
    } else if (!ORDER_STATUSES.includes(st)) {
      throw createAdminError(`Invalid status filter "${st}".`, 400);
    } else {
      where.status = st;
    }
  }

  if (query.paymentStatus !== undefined && String(query.paymentStatus).trim() !== '') {
    const ps = String(query.paymentStatus).trim();
    if (!['Paid', 'Pending', 'Failed', 'Refunded', 'Partially refunded', NOT_COLLECTED].includes(ps)) {
      throw createAdminError(`Invalid paymentStatus filter "${ps}".`, 400);
    }
    where.paymentStatus = ps;
  }

  if (query.paymentMethod !== undefined && String(query.paymentMethod).trim() !== '') {
    const pm = String(query.paymentMethod).trim();
    if (!['pay_at_counter', 'razorpay'].includes(pm)) {
      throw createAdminError(`Invalid paymentMethod filter "${pm}".`, 400);
    }
    where.paymentMethod = pm;
  }

  if (query.orderType !== undefined && String(query.orderType).trim() !== '') {
    // One type, or several separated by commas: "takeaway,counter"
    const types = String(query.orderType).split(',').map((type) => type.trim());
    if (!types.every((type) => ORDER_TYPES.includes(type))) {
      throw createAdminError(`Invalid orderType filter. Allowed values: ${ORDER_TYPES.join(', ')}.`, 400);
    }
    where.orderType = { in: types };
  }

  if (query.tableNumber !== undefined && String(query.tableNumber).trim() !== '') {
    where.tableNumber = String(query.tableNumber).trim().padStart(2, '0');
  }

  if (query.search !== undefined && String(query.search).trim() !== '') {
    const clean = String(query.search).trim().replace(/^#/, '');
    const orderNum = Number(clean);
    if (!Number.isInteger(orderNum) || orderNum < 1) {
      throw createAdminError('Search by order number must be a positive integer.', 400);
    }
    where.orderNumber = orderNum;
  }

  if (query.startDate || query.endDate) {
    const { start, end } = parseDateRangeInTimezone(query, cafe?.timezone);
    where.createdAt = { gte: start, lte: end };
  }

  const sortOrder = query.sort === 'oldest' ? 'asc' : 'desc';

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: sortOrder }, { orderNumber: sortOrder }],
      skip,
      take: limit,
    }),
    prisma.order.count({ where }),
  ]);
  const billTotals = await getPartyBillTotals({
    cafeId: cafeUuid,
    partyIds: orders.map((order) => order.billingPartyId),
  });

  return {
    orders: orders.map((order) => ({
      ...formatAdminOrder(order),
      // The whole bill this order is part of, including its orders outside this list
      groupBill: billTotals.get(String(order.billingPartyId)) || null,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getAdminOrderDetails({ cafeId, orderNumber }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const parsedNumber = parseOrderNumber(orderNumber);

  const [order, cafe] = await Promise.all([
    prisma.order.findUnique({
      where: { cafeId_orderNumber: { cafeId: cafeUuid, orderNumber: parsedNumber } },
      include: {
        counterPayments: { orderBy: { createdAt: 'asc' } },
        refunds: { orderBy: { createdAt: 'asc' } },
      },
    }),
    prisma.cafe.findUnique({
      where: { id: cafeUuid },
      select: { name: true, address: true, location: true, phone: true, gstin: true, taxRateBps: true },
    }),
  ]);

  if (!order || !cafe) {
    throw createAdminError('Order not found.', 404);
  }

  const { invoiceNumber, invoice, creditNotes } = await getOrderDocuments(order);

  // The cafe's tax rate may have changed since the order. Then the bill works it out from the amounts.
  const taxablePaise = order.subtotalPaise - (order.discountPaise || 0) - (order.loyaltyDiscountPaise || 0);
  const isSameTaxRate = Math.round((taxablePaise * (cafe.taxRateBps || 0)) / 10000) === order.taxPaise;

  return {
    order: {
      ...formatAdminOrder(order),
      // What a printed bill shows about the cafe
      cafeName: cafe.name,
      cafeAddress: cafe.address || cafe.location || '',
      cafePhone: cafe.phone || '',
      cafeGstin: cafe.gstin || '',
      ...sellerFields(invoice),
      invoiceNumber,
      invoicedAt: invoice?.issuedAt || null,
      creditNotes,
      taxRateBps: isSameTaxRate ? cafe.taxRateBps || 0 : 0,
    },
  };
}

export async function getAdminOrderStats({ cafeId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');

  const [statusRows, paymentRows] = await Promise.all([
    prisma.order.groupBy({
      by: ['status'],
      where: { cafeId: cafeUuid },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ['paymentStatus'],
      where: { cafeId: cafeUuid },
      _count: { _all: true },
    }),
  ]);

  const byStatus = {};
  for (const row of statusRows) {
    byStatus[row.status] = row._count._all;
  }

  const byPaymentStatus = {};
  for (const row of paymentRows) {
    byPaymentStatus[row.paymentStatus] = row._count._all;
  }

  return { byStatus, byPaymentStatus };
}

export async function updateAdminOrderStatus({
  cafeId,
  workspaceName,
  user,
  orderNumber,
  body = {},
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const parsedNumber = parseOrderNumber(orderNumber);

  const rawStatus = body?.status;
  if (!rawStatus || typeof rawStatus !== 'string' || !rawStatus.trim()) {
    throw createAdminError('Target status is required.', 400);
  }
  const nextStatus = rawStatus.trim().toLowerCase();

  if (!ORDER_STATUSES.includes(nextStatus) || nextStatus === 'new') {
    throw createAdminError(`Unsupported admin target status "${nextStatus}".`, 400);
  }

  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 250) : '';

  if ((nextStatus === 'cancelled' || nextStatus === 'rejected') && !reason) {
    throw createAdminError(`A reason is required when marking an order as ${nextStatus}.`, 400);
  }

  const existing = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cafeUuid, orderNumber: parsedNumber } },
  });

  if (!existing) {
    throw createAdminError('Order not found.', 404);
  }

  validateOrderTransition(existing.status, nextStatus);
  const settlement =
    nextStatus === 'completed' ? resolveCompletionPayment(existing, body, reason) : null;
  const updateData = buildOrderStatusUpdateData(existing, nextStatus, { reason });
  if (settlement?.collected) Object.assign(updateData, { paymentStatus: 'Paid', paidAt: new Date() });
  else if (settlement) updateData.paymentStatus = NOT_COLLECTED;

  let updatedOrder = null;
  let releasedTableDoc = null;

  await withTransaction(async (tx) => {
    await lockBillingParties([existing.billingPartyId], tx);
    const claimed = await tx.order.updateMany({
      where: {
        id: existing.id,
        cafeId: cafeUuid,
        status: existing.status,
        ...(settlement ? { paymentStatus: existing.paymentStatus } : {}),
      },
      data: updateData,
    });

    if (claimed.count !== 1) {
      throw createAdminError(
        'Concurrent order status update detected. Please refresh and retry.',
        409
      );
    }

    updatedOrder = await markCounterRefundDue(
      tx,
      await tx.order.findUnique({ where: { id: existing.id } })
    );
    if (settlement?.collected) {
      await recordCounterPayment(tx, { order: updatedOrder, method: settlement.method, user });
    }
    if (updatedOrder?.billingPartyId) {
      await syncBillingPartyPaymentState(updatedOrder.billingPartyId, tx);
    }
    releasedTableDoc = await releaseTableIfOrderClosed(updatedOrder, tx);
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.order.status_updated',
    event: `Admin order #${updatedOrder.orderNumber}: ${existing.status} -> ${nextStatus}${
      settlement ? (settlement.collected ? `, paid (${settlement.method})` : `, not collected: ${reason}`) : ''
    }`,
    orderId: updatedOrder.id,
    orderNumber: updatedOrder.orderNumber,
    tableNumber: updatedOrder.tableNumber,
    previousStatus: existing.status,
    newStatus: nextStatus,
  });

  emitOrderStatusUpdated({
    cafeId: cafeUuid,
    order: updatedOrder,
    previousStatus: existing.status,
  });
  await afterOrderStatusChange({ order: updatedOrder });

  if (releasedTableDoc) {
    emitTableStatusUpdated({ cafeId: cafeUuid, table: releasedTableDoc });
  }

  if (['cancelled', 'rejected'].includes(nextStatus)) {
    updatedOrder =
      (await refundCancelledOrder({
        orderId: updatedOrder.id,
        reason: updatedOrder.statusReason,
        razorpayGateway,
        razorpayConfig,
      })) || updatedOrder;
  }

  const records = { where: { orderId: updatedOrder.id }, orderBy: { createdAt: 'asc' } };
  const [counterPayments, refunds] = await Promise.all([
    prisma.counterPayment.findMany(records),
    prisma.orderRefund.findMany(records),
  ]);
  return {
    order: formatAdminOrder({ ...updatedOrder, counterPayments, refunds }),
    previousStatus: existing.status,
    newStatus: nextStatus,
  };
}

export async function retryAdminOrderRefund({
  cafeId,
  workspaceName,
  user,
  orderNumber,
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const order = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cafeUuid, orderNumber: parseOrderNumber(orderNumber) } },
  });
  if (!order) {
    throw createAdminError('Order not found.', 404);
  }
  if (!['cancelled', 'rejected'].includes(order.status)) {
    throw createAdminError('Only cancelled or rejected orders can be refunded.', 409);
  }

  if (isCounterRefundDue(order) && order.refundStatus !== 'failed') {
    throw createAdminError(
      'This order was not paid through its own online payment. Give the money back, then record the refund.',
      409
    );
  }

  const refunded = await refundCancelledOrder({
    orderId: order.id,
    reason: order.statusReason,
    razorpayGateway,
    razorpayConfig,
  });
  if (!refunded) {
    throw createAdminError('This order has no online payment waiting to be refunded.', 409);
  }

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.order.refund_requested',
    event: `Refund requested for order #${order.orderNumber}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
  });

  return { order: formatAdminOrder(refunded) };
}

/** Refunds or corrects an order that was already served or completed. Owners only. */
export async function refundAdminOrder({ cafeId, orderNumber, ...args }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const number = parseOrderNumber(orderNumber);
  await createOrderRefund({ ...args, cafeId: cafeUuid, orderNumber: number });
  return getAdminOrderDetails({ cafeId: cafeUuid, orderNumber: number });
}

/** Records that the cafe gave a guest their money back for a cancelled order it had been paid for. */
export async function recordAdminCounterRefund({ cafeId, workspaceName, user, orderNumber, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const where = { cafeId_orderNumber: { cafeId: cafeUuid, orderNumber: parseOrderNumber(orderNumber) } };
  const order = await prisma.order.findUnique({ where });
  if (!order) throw createAdminError('Order not found.', 404);
  if (!isCounterRefundDue(order)) {
    throw createAdminError('This order has no refund waiting to be given.', 409);
  }
  const method = parseCounterMethod(body?.paymentMethod, {
    required: true,
    allowed: order.billPaymentId ? [...COUNTER_PAYMENT_METHODS, 'online'] : COUNTER_PAYMENT_METHODS,
  });

  const refunded = await withTransaction(async (tx) => {
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: order.status, paymentStatus: 'Paid' },
      data: { paymentStatus: 'Refunded', refundStatus: 'processed' },
    });
    if (claimed.count !== 1) {
      throw createAdminError('This refund was already recorded. Please refresh.', 409);
    }
    await recordCounterRefund(tx, { order, method, user, note: body?.note });
    return tx.order.findUnique({
      where,
      include: { counterPayments: { orderBy: { createdAt: 'asc' } } },
    });
  });

  emitRefundUpdated({ cafeId: cafeUuid, order: refunded });
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.order.counter_refunded',
    event: `Refund given for order #${refunded.orderNumber} (${method})`,
    orderId: refunded.id,
    orderNumber: refunded.orderNumber,
    tableNumber: refunded.tableNumber,
  });

  return { order: formatAdminOrder(refunded) };
}
