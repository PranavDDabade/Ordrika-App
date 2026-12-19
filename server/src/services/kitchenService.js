import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { STAFF_VISIBLE_PAYMENT_FILTER, validateOrderTransition } from './orderService.js';
import { emitOrderStatusUpdated } from '../socket/socketEvents.js';

export const KITCHEN_ACTIVE_STATUSES = Object.freeze(['new', 'accepted', 'preparing', 'ready']);
export const KITCHEN_TARGET_STATUSES = Object.freeze(['accepted', 'preparing', 'ready']);
export const KITCHEN_DISALLOWED_STATUSES = Object.freeze([
  'served',
  'completed',
  'rejected',
  'cancelled',
]);
export const KITCHEN_HISTORY_STATUSES = Object.freeze(['completed', 'rejected', 'cancelled']);

const STATUS_TIMESTAMP_KEYS = Object.freeze({
  accepted: 'acceptedAt',
  preparing: 'preparingAt',
  ready: 'readyAt',
});

const KITCHEN_VISIBLE_PAYMENT_FILTER = STAFF_VISIBLE_PAYMENT_FILTER;

function createKitchenError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function parseOrderNumber(rawOrderNumber) {
  const num = Number(String(rawOrderNumber || '').trim());
  if (!Number.isInteger(num) || num < 1) {
    throw createKitchenError('Invalid order number.', 400);
  }
  return num;
}

function parseDateFilter(rawDate) {
  if (rawDate === undefined || rawDate === null || String(rawDate).trim() === '') {
    return null;
  }
  const str = String(rawDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw createKitchenError('Invalid date format. Expected YYYY-MM-DD.', 400);
  }
  const start = new Date(`${str}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== str) {
    throw createKitchenError('Invalid calendar date.', 400);
  }
  const end = new Date(`${str}T23:59:59.999Z`);
  return { $gte: start, $lte: end };
}

function parsePagination(query = {}, defaultLimit = 50) {
  const rawPage = query.page === undefined ? '1' : String(query.page).trim();
  const rawLimit = query.limit === undefined ? String(defaultLimit) : String(query.limit).trim();

  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (!Number.isInteger(page) || page < 1) {
    throw createKitchenError('Invalid page parameter. Must be an integer >= 1.', 400);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createKitchenError('Invalid limit parameter. Must be an integer between 1 and 100.', 400);
  }

  return { page, limit, skip: (page - 1) * limit };
}

export function formatKitchenOrder(order) {
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    status: order.status,
    items: (order.items || []).map((item) => ({
      name: item.nameSnapshot,
      quantity: item.quantity,
      selectedAddOns: (item.selectedAddOns || []).map((a) => ({
        id: a.id,
        label: a.label,
      })),
      specialInstructions: item.specialInstructions || '',
    })),
    noteTag: order.noteTag || null,
    noteText: order.noteText || '',
    customerNote: order.noteText || '',
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    statusReason: order.statusReason || '',
    receivedAt: order.timestampsByStatus?.receivedAt || order.createdAt || null,
    acceptedAt: order.timestampsByStatus?.acceptedAt || null,
    preparingAt: order.timestampsByStatus?.preparingAt || null,
    readyAt: order.timestampsByStatus?.readyAt || null,
    servedAt: order.timestampsByStatus?.servedAt || null,
    completedAt: order.timestampsByStatus?.completedAt || null,
    cancelledAt: order.timestampsByStatus?.cancelledAt || null,
    rejectedAt: order.timestampsByStatus?.rejectedAt || null,
    waiterNotifiedAt: order.waiterNotifiedAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

/**
 * GET /api/kitchen/orders
 * Returns active kitchen orders (oldest first) scoped by authenticated cafeId.
 */
export async function listActiveKitchenOrders({ cafeId, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const dateRange = parseDateFilter(query.date);

  let statusFilter = { $in: KITCHEN_ACTIVE_STATUSES };
  if (query.status !== undefined && String(query.status).trim() !== '') {
    const requested = String(query.status).trim().toLowerCase();
    if (!KITCHEN_ACTIVE_STATUSES.includes(requested)) {
      throw createKitchenError(
        `Invalid status filter "${requested}". Allowed active statuses: ${KITCHEN_ACTIVE_STATUSES.join(', ')}.`,
        400
      );
    }
    statusFilter = requested;
  }

  const filter = {
    cafeId: new mongoose.Types.ObjectId(cafeId),
    status: statusFilter,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
  };

  if (dateRange) {
    filter.createdAt = dateRange;
  }

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ 'timestampsByStatus.receivedAt': 1, createdAt: 1, orderNumber: 1 })
      .skip(skip)
      .limit(limit),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map(formatKitchenOrder),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

/**
 * GET /api/kitchen/orders/history
 * Returns completed, rejected, and cancelled orders (newest first) scoped by cafeId.
 */
export async function listKitchenOrderHistory({ cafeId, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20);
  const dateRange = parseDateFilter(query.date);

  let statusFilter = { $in: KITCHEN_HISTORY_STATUSES };
  if (query.status !== undefined && String(query.status).trim() !== '') {
    const requested = String(query.status).trim().toLowerCase();
    if (!KITCHEN_HISTORY_STATUSES.includes(requested)) {
      throw createKitchenError(
        `Invalid history status "${requested}". Allowed values: ${KITCHEN_HISTORY_STATUSES.join(', ')}.`,
        400
      );
    }
    statusFilter = requested;
  }

  const filter = {
    cafeId: new mongoose.Types.ObjectId(cafeId),
    status: statusFilter,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
  };

  if (dateRange) {
    filter.createdAt = dateRange;
  }

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ updatedAt: -1, orderNumber: -1 })
      .skip(skip)
      .limit(limit),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map(formatKitchenOrder),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

/**
 * GET /api/kitchen/orders/:orderNumber
 */
export async function getKitchenOrderDetails({ cafeId, orderNumber }) {
  const parsedNumber = parseOrderNumber(orderNumber);

  const order = await Order.findOne({
    cafeId: new mongoose.Types.ObjectId(cafeId),
    orderNumber: parsedNumber,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
  });

  if (!order) {
    throw createKitchenError('Order not found.', 404);
  }

  return { order: formatKitchenOrder(order) };
}

/**
 * PATCH /api/kitchen/orders/:orderNumber/status
 * Atomically enforces allowed kitchen transitions (new -> accepted -> preparing -> ready)
 * and records non-duplicate audit events in SecurityEvent.
 */
export async function updateKitchenOrderStatus({
  cafeId,
  cafeName,
  user,
  orderNumber,
  nextStatus,
}) {
  const parsedNumber = parseOrderNumber(orderNumber);

  if (!nextStatus || typeof nextStatus !== 'string' || !nextStatus.trim()) {
    throw createKitchenError('Target status is required.', 400);
  }

  const normalizedNext = nextStatus.trim().toLowerCase();

  if (KITCHEN_DISALLOWED_STATUSES.includes(normalizedNext)) {
    throw createKitchenError(
      `Kitchen staff are not permitted to mark orders as "${normalizedNext}".`,
      403
    );
  }

  if (!KITCHEN_TARGET_STATUSES.includes(normalizedNext)) {
    throw createKitchenError(
      `Invalid status "${normalizedNext}". Kitchen allowed transitions: ${KITCHEN_TARGET_STATUSES.join(', ')}.`,
      400
    );
  }

  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const existing = await Order.findOne({
    cafeId: cafeObjectId,
    orderNumber: parsedNumber,
  });

  if (!existing) {
    throw createKitchenError('Order not found.', 404);
  }

  if (existing.paymentMethod === 'razorpay' && existing.paymentStatus !== 'Paid') {
    throw createKitchenError(
      'Cannot update status for an unpaid Razorpay order.',
      409
    );
  }

  // Reuses centralized lifecycle validator (throws 409 on skipped/backward/terminal transitions)
  validateOrderTransition(existing.status, normalizedNext);

  const tsField = STATUS_TIMESTAMP_KEYS[normalizedNext];
  const now = new Date();

  const updated = await Order.findOneAndUpdate(
    {
      _id: existing._id,
      cafeId: cafeObjectId,
      status: existing.status,
      ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    },
    {
      $set: {
        status: normalizedNext,
        [`timestampsByStatus.${tsField}`]: now,
      },
    },
    { new: true }
  );

  if (!updated) {
    throw createKitchenError(
      'Order status was updated concurrently by another request. Please refresh and retry.',
      409
    );
  }

  await SecurityEvent.create({
    event: `Kitchen order #${updated.orderNumber}: ${existing.status} -> ${normalizedNext}`,
    action: 'kitchen.order.status_updated',
    userId: user._id,
    userName: user.name,
    cafeId: cafeObjectId,
    workspaceName: cafeName || 'Cafe workspace',
    orderId: updated._id,
    orderNumber: updated.orderNumber,
    previousStatus: existing.status,
    newStatus: normalizedNext,
    occurredAt: now,
  });

  emitOrderStatusUpdated({
    cafeId: cafeObjectId,
    order: updated,
    previousStatus: existing.status,
  });

  return {
    order: formatKitchenOrder(updated),
    previousStatus: existing.status,
    newStatus: updated.status,
  };
}

/**
 * GET /api/kitchen/stats
 * Aggregates kitchen board counts for the authenticated cafe excluding unpaid Razorpay orders.
 */
export async function getKitchenStats({ cafeId }) {
  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const endOfToday = new Date();
  endOfToday.setUTCHours(23, 59, 59, 999);

  const [result] = await Order.aggregate([
    {
      $match: {
        cafeId: cafeObjectId,
        ...KITCHEN_VISIBLE_PAYMENT_FILTER,
      },
    },
    {
      $facet: {
        byActiveStatus: [
          {
            $match: {
              status: { $in: KITCHEN_ACTIVE_STATUSES },
            },
          },
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
            },
          },
        ],
        completedToday: [
          {
            $match: {
              status: 'completed',
              $or: [
                { 'timestampsByStatus.completedAt': { $gte: startOfToday, $lte: endOfToday } },
                {
                  'timestampsByStatus.completedAt': null,
                  updatedAt: { $gte: startOfToday, $lte: endOfToday },
                },
              ],
            },
          },
          { $count: 'count' },
        ],
      },
    },
  ]);

  const counts = {
    new: 0,
    accepted: 0,
    preparing: 0,
    ready: 0,
  };

  for (const row of result?.byActiveStatus || []) {
    if (Object.hasOwn(counts, row._id)) {
      counts[row._id] = row.count;
    }
  }

  const totalActiveOrders = counts.new + counts.accepted + counts.preparing + counts.ready;
  const completedTodayCount = result?.completedToday?.[0]?.count || 0;

  return {
    newOrdersCount: counts.new,
    acceptedOrdersCount: counts.accepted,
    preparingOrdersCount: counts.preparing,
    readyOrdersCount: counts.ready,
    totalActiveOrders,
    completedTodayCount,
  };
}
