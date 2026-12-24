import { afterOrderStatusChange } from '../orderSideEffectsService.js';
import mongoose from 'mongoose';
import { Cafe } from '../../models/Cafe.js';
import { Order } from '../../models/Order.js';
import { Payment } from '../../models/Payment.js';
import { Table } from '../../models/Table.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import {
  ORDER_STATUSES,
  releaseTableIfOrderClosed,
  validateOrderTransition,
} from '../orderService.js';
import { refundCancelledOrder } from '../refundService.js';
import { emitOrderStatusUpdated, emitTableStatusUpdated } from '../../socket/socketEvents.js';
import {
  ACTIVE_ORDER_STATUSES,
  ELIGIBLE_REVENUE_FILTER,
  createAdminError,
  formatAdminOrder,
  parseDateRangeInTimezone,
  parseOrderNumber,
  parsePagination,
  recordAdminAudit,
  toObjectId,
} from './adminHelpers.js';
import { getCafeBasics } from '../../utils/cafeBasics.js';

const ADMIN_TRANSITION_TIMESTAMP_KEYS = Object.freeze({
  accepted: 'acceptedAt',
  preparing: 'preparingAt',
  ready: 'readyAt',
  served: 'servedAt',
  completed: 'completedAt',
  cancelled: 'cancelledAt',
  rejected: 'rejectedAt',
});

/**
 * Computes net eligible revenue in integer paise across deduplicated orders,
 * subtracting any verified Payment refunds without double-counting multiple attempts.
 */
export async function computeEligibleRevenueForMatch(cafeObjectId, matchFilter) {
  const orders = await Order.find({
    cafeId: cafeObjectId,
    ...ELIGIBLE_REVENUE_FILTER,
    ...matchFilter,
  }).select('_id orderNumber totalPaise paymentMethod createdAt items');

  if (orders.length === 0) {
    return { revenuePaise: 0, orderCount: 0, orders: [] };
  }

  const rzpOrderIds = orders.filter((o) => o.paymentMethod === 'razorpay').map((o) => o._id);
  const refundByOrderId = new Map();

  if (rzpOrderIds.length > 0) {
    const payments = await Payment.find({
      cafeId: cafeObjectId,
      orderId: { $in: rzpOrderIds },
      status: { $in: ['captured', 'partially_refunded', 'refunded'] },
    }).select('orderId status amountPaise refundedAmountPaise');

    for (const p of payments) {
      const key = p.orderId.toString();
      // Partial unique index guarantees at most one settled payment per orderId,
      // and Map deduplicates defensively against double counting.
      if (!refundByOrderId.has(key)) {
        refundByOrderId.set(key, p.refundedAmountPaise || 0);
      }
    }
  }

  let revenuePaise = 0;
  for (const ord of orders) {
    const refunded = refundByOrderId.get(ord._id.toString()) || 0;
    revenuePaise += Math.max(0, ord.totalPaise - refunded);
  }

  return { revenuePaise, orderCount: orders.length, orders, refundByOrderId };
}

/**
 * GET /api/admin/dashboard
 */
export async function getAdminDashboard({ cafeId, now = new Date() }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start: todayStart, end: todayEnd } = getDayBoundsInTimezone(
    cafe?.timezone,
    now
  );

  const [
    todayRevSummary,
    todayPlacedCount,
    activeOrdersCount,
    totalTables,
    occupiedTables,
    availableTables,
    recentOrdersDocs,
    popularItemsAgg,
  ] = await Promise.all([
    computeEligibleRevenueForMatch(cafeObjectId, {
      createdAt: { $gte: todayStart, $lte: todayEnd },
    }),
    Order.countDocuments({
      cafeId: cafeObjectId,
      createdAt: { $gte: todayStart, $lte: todayEnd },
      status: { $nin: ['cancelled', 'rejected'] },
    }),
    Order.countDocuments({
      cafeId: cafeObjectId,
      status: { $in: ACTIVE_ORDER_STATUSES },
    }),
    Table.countDocuments({ cafeId: cafeObjectId }),
    Table.countDocuments({ cafeId: cafeObjectId, status: 'Occupied' }),
    Table.countDocuments({ cafeId: cafeObjectId, status: 'Available' }),
    Order.find({ cafeId: cafeObjectId }).sort({ createdAt: -1, orderNumber: -1 }).limit(10),
    Order.aggregate([
      {
        $match: {
          cafeId: cafeObjectId,
          // Last 30 days: what sells now, and it stays fast as the order history grows
          createdAt: { $gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
          ...ELIGIBLE_REVENUE_FILTER,
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.nameSnapshot',
          unitsSold: { $sum: '$items.quantity' },
          revenuePaise: { $sum: '$items.lineTotalPaise' },
        },
      },
      { $sort: { unitsSold: -1, revenuePaise: -1 } },
      { $limit: 5 },
    ]),
  ]);

  const todaysRevenuePaise = todayRevSummary.revenuePaise;
  const eligiblePaidOrdersToday = todayRevSummary.orderCount;
  const averageOrderValuePaise =
    eligiblePaidOrdersToday > 0 ? Math.round(todaysRevenuePaise / eligiblePaidOrdersToday) : 0;

  // Build hourly revenue chart buckets for today in the cafe's timezone
  const hourlyMap = new Map();
  // Oldest first, so the chart's hours run left to right whatever order the database used
  const ordersByTime = [...todayRevSummary.orders].sort((a, b) => a.createdAt - b.createdAt);
  for (const ord of ordersByTime) {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hour12: true,
    })
      .format(ord.createdAt)
      .toLowerCase()
      .replace(/\s+/g, '');
    const refunded = todayRevSummary.refundByOrderId?.get(ord._id.toString()) || 0;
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
    popularMenuItems: popularItemsAgg.map((row) => ({
      name: row._id,
      unitsSold: row.unitsSold,
      revenuePaise: row.revenuePaise,
    })),
    recentOrders: recentOrdersDocs.map(formatAdminOrder),
    revenueChart,
  };
}

/**
 * GET /api/admin/orders
 */
export async function listAdminOrders({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { page, limit, skip } = parsePagination(query, 20, 100);

  const filter = { cafeId: cafeObjectId };

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const st = String(query.status).trim().toLowerCase();
    if (st === 'active') {
      // Everything still on the floor: the "by table" view of the dashboard
      filter.status = { $in: ['new', 'accepted', 'preparing', 'ready', 'served'] };
    } else if (!ORDER_STATUSES.includes(st)) {
      throw createAdminError(`Invalid status filter "${st}".`, 400);
    } else {
      filter.status = st;
    }
  }

  if (query.paymentStatus !== undefined && String(query.paymentStatus).trim() !== '') {
    const ps = String(query.paymentStatus).trim();
    if (!['Paid', 'Pending', 'Failed', 'Refunded', 'Partially refunded'].includes(ps)) {
      throw createAdminError(`Invalid paymentStatus filter "${ps}".`, 400);
    }
    filter.paymentStatus = ps;
  }

  if (query.paymentMethod !== undefined && String(query.paymentMethod).trim() !== '') {
    const pm = String(query.paymentMethod).trim();
    if (!['pay_at_counter', 'razorpay'].includes(pm)) {
      throw createAdminError(`Invalid paymentMethod filter "${pm}".`, 400);
    }
    filter.paymentMethod = pm;
  }

  if (query.tableNumber !== undefined && String(query.tableNumber).trim() !== '') {
    filter.tableNumber = String(query.tableNumber).trim().padStart(2, '0');
  }

  if (query.search !== undefined && String(query.search).trim() !== '') {
    const clean = String(query.search).trim().replace(/^#/, '');
    const orderNum = Number(clean);
    if (!Number.isInteger(orderNum) || orderNum < 1) {
      throw createAdminError('Search by order number must be a positive integer.', 400);
    }
    filter.orderNumber = orderNum;
  }

  if (query.startDate || query.endDate) {
    const { start, end } = parseDateRangeInTimezone(query, cafe?.timezone);
    filter.createdAt = { $gte: start, $lte: end };
  }

  const sortOrder = query.sort === 'oldest' ? 1 : -1;

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: sortOrder, orderNumber: sortOrder })
      .skip(skip)
      .limit(limit),
    Order.countDocuments(filter),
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

/**
 * GET /api/admin/orders/:orderNumber
 */
export async function getAdminOrderDetails({ cafeId, orderNumber }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const parsedNumber = parseOrderNumber(orderNumber);

  const order = await Order.findOne({
    cafeId: cafeObjectId,
    orderNumber: parsedNumber,
  });

  if (!order) {
    throw createAdminError('Order not found.', 404);
  }

  return { order: formatAdminOrder(order) };
}

/**
 * GET /api/admin/orders/stats
 */
export async function getAdminOrderStats({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');

  // Two counts that MongoDB answers from indexes alone ({cafeId, status} and
  // {cafeId, paymentStatus}), without reading every order document
  const countBy = (field) =>
    Order.aggregate([
      { $match: { cafeId: cafeObjectId } },
      { $project: { _id: 0, [field]: 1 } },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
    ]).hint({ cafeId: 1, [field]: 1, ...(field === 'status' ? { createdAt: -1 } : {}) });
  const [statusRows, paymentRows] = await Promise.all([countBy('status'), countBy('paymentStatus')]);

  const byStatus = {};
  for (const row of statusRows) {
    byStatus[row._id] = row.count;
  }

  const byPaymentStatus = {};
  for (const row of paymentRows) {
    byPaymentStatus[row._id] = row.count;
  }

  return { byStatus, byPaymentStatus };
}

/**
 * PATCH /api/admin/orders/:orderNumber/status
 * Transitions order status atomically using shared validateOrderTransition(),
 * safely releases the associated Table on completion/cancellation/rejection
 * only if the Table still points to this Order, and never mutates payment fields.
 */
export async function updateAdminOrderStatus({
  cafeId,
  workspaceName,
  user,
  orderNumber,
  body = {},
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const parsedNumber = parseOrderNumber(orderNumber);

  const rawStatus = body?.status;
  if (!rawStatus || typeof rawStatus !== 'string' || !rawStatus.trim()) {
    throw createAdminError('Target status is required.', 400);
  }
  const nextStatus = rawStatus.trim().toLowerCase();

  if (!ORDER_STATUSES.includes(nextStatus) || nextStatus === 'new') {
    throw createAdminError(`Unsupported admin target status "${nextStatus}".`, 400);
  }

  const reason =
    typeof body?.reason === 'string' ? body.reason.trim().slice(0, 250) : '';

  if ((nextStatus === 'cancelled' || nextStatus === 'rejected') && !reason) {
    throw createAdminError(`A reason is required when marking an order as ${nextStatus}.`, 400);
  }

  const existing = await Order.findOne({
    cafeId: cafeObjectId,
    orderNumber: parsedNumber,
  });

  if (!existing) {
    throw createAdminError('Order not found.', 404);
  }

  validateOrderTransition(existing.status, nextStatus);

  const tsField = ADMIN_TRANSITION_TIMESTAMP_KEYS[nextStatus];
  const now = new Date();
  const updateSet = {
    status: nextStatus,
    [`timestampsByStatus.${tsField}`]: now,
  };
  if (nextStatus === 'cancelled' || nextStatus === 'rejected') {
    updateSet.statusReason = reason;
  }

  const session = await mongoose.startSession();
  let updatedOrder = null;
  let releasedTableDoc = null;

  try {
    await session.withTransaction(async () => {
      const updated = await Order.findOneAndUpdate(
        {
          _id: existing._id,
          cafeId: cafeObjectId,
          status: existing.status,
        },
        { $set: updateSet },
        { new: true, session }
      );

      if (!updated) {
        throw createAdminError(
          'Concurrent order status update detected. Please refresh and retry.',
          409
        );
      }

      releasedTableDoc = await releaseTableIfOrderClosed(updated, session);

      updatedOrder = updated;
    });
  } finally {
    await session.endSession();
  }

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.order.status_updated',
    event: `Admin order #${updatedOrder.orderNumber}: ${existing.status} -> ${nextStatus}`,
    orderId: updatedOrder._id,
    orderNumber: updatedOrder.orderNumber,
    tableNumber: updatedOrder.tableNumber,
    previousStatus: existing.status,
    newStatus: nextStatus,
  });

  emitOrderStatusUpdated({
    cafeId: cafeObjectId,
    order: updatedOrder,
    previousStatus: existing.status,
  });
  await afterOrderStatusChange({ order: updatedOrder });

  if (releasedTableDoc) {
    emitTableStatusUpdated({ cafeId: cafeObjectId, table: releasedTableDoc });
  }

  // A paid online order that will not be made is refunded automatically
  if (['cancelled', 'rejected'].includes(nextStatus)) {
    updatedOrder =
      (await refundCancelledOrder({
        orderId: updatedOrder._id,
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

/**
 * POST /api/admin/orders/:orderNumber/refund
 * Retries a refund that Razorpay did not accept. Only for cancelled or rejected online orders.
 */
export async function retryAdminOrderRefund({
  cafeId,
  workspaceName,
  user,
  orderNumber,
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const order = await Order.findOne({
    cafeId: toObjectId(cafeId, 'cafeId'),
    orderNumber: parseOrderNumber(orderNumber),
  });
  if (!order) {
    throw createAdminError('Order not found.', 404);
  }
  if (!['cancelled', 'rejected'].includes(order.status)) {
    throw createAdminError('Only cancelled or rejected orders can be refunded.', 409);
  }

  const refunded = await refundCancelledOrder({
    orderId: order._id,
    reason: order.statusReason,
    razorpayGateway,
    razorpayConfig,
  });
  if (!refunded) {
    throw createAdminError('This order has no online payment waiting to be refunded.', 409);
  }

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.order.refund_requested',
    event: `Refund requested for order #${order.orderNumber}`,
    orderId: order._id,
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
  });

  return { order: formatAdminOrder(refunded) };
}
