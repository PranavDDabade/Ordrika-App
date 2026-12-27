import { prisma, withTransaction } from '../../config/db.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import {
  buildOrderStatusUpdateData,
  ORDER_STATUSES,
  releaseTableIfOrderClosed,
  validateOrderTransition,
} from '../orderService.js';
import { refundCancelledOrder } from '../refundService.js';
import { afterOrderStatusChange } from '../orderSideEffectsService.js';
import { emitOrderStatusUpdated, emitTableStatusUpdated } from '../../socket/socketEvents.js';
import { lockBillingParties, syncBillingPartyPaymentState } from '../tableSessionService.js';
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
      paymentMethod: true,
      createdAt: true,
      items: true,
    },
  });

  if (orders.length === 0) {
    return { revenuePaise: 0, orderCount: 0, orders: [], refundByOrderId: new Map() };
  }

  const rzpOrderIds = orders.filter((o) => o.paymentMethod === 'razorpay').map((o) => o.id);
  const refundByOrderId = new Map();

  if (rzpOrderIds.length > 0) {
    const payments = await prisma.payment.findMany({
      where: {
        cafeId: cafeUuid,
        orderId: { in: rzpOrderIds },
        status: { in: ['captured', 'partially_refunded', 'refunded'] },
      },
      select: { orderId: true, status: true, amountPaise: true, refundedAmountPaise: true },
    });

    for (const p of payments) {
      const key = String(p.orderId);
      if (!refundByOrderId.has(key)) {
        refundByOrderId.set(key, p.refundedAmountPaise || 0);
      }
    }
  }

  let revenuePaise = 0;
  for (const ord of orders) {
    const refunded = refundByOrderId.get(String(ord.id)) || 0;
    revenuePaise += Math.max(0, ord.totalPaise - refunded);
  }

  return { revenuePaise, orderCount: orders.length, orders, refundByOrderId };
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
    prisma.table.count({ where: { cafeId: cafeUuid } }),
    prisma.table.count({ where: { cafeId: cafeUuid, status: 'Occupied' } }),
    prisma.table.count({ where: { cafeId: cafeUuid, status: 'Available' } }),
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
    if (!['Paid', 'Pending', 'Failed', 'Refunded', 'Partially refunded'].includes(ps)) {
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

  return {
    orders: orders.map(formatAdminOrder),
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

  const order = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cafeUuid, orderNumber: parsedNumber } },
  });

  if (!order) {
    throw createAdminError('Order not found.', 404);
  }

  return { order: formatAdminOrder(order) };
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
  const updateData = buildOrderStatusUpdateData(existing, nextStatus, { reason });

  let updatedOrder = null;
  let releasedTableDoc = null;

  await withTransaction(async (tx) => {
    await lockBillingParties([existing.billingPartyId], tx);
    const claimed = await tx.order.updateMany({
      where: {
        id: existing.id,
        cafeId: cafeUuid,
        status: existing.status,
      },
      data: updateData,
    });

    if (claimed.count !== 1) {
      throw createAdminError(
        'Concurrent order status update detected. Please refresh and retry.',
        409
      );
    }

    updatedOrder = await tx.order.findUnique({ where: { id: existing.id } });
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
    event: `Admin order #${updatedOrder.orderNumber}: ${existing.status} -> ${nextStatus}`,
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

  return {
    order: formatAdminOrder(updatedOrder),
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
