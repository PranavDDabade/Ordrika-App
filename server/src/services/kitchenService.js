import mongoose from 'mongoose';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { reassignTableAfterOrderClosed } from './orderService.js';
import { emitMenuUpdated, emitTableStatusUpdated } from '../socket/socketEvents.js';
import { Order } from '../models/Order.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { STAFF_VISIBLE_PAYMENT_FILTER, validateOrderTransition } from './orderService.js';
import { emitOrderStatusUpdated } from '../socket/socketEvents.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import { formatRejection } from '../utils/formatRejection.js';
import { refundCancelledOrder } from './refundService.js';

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
    // Which guest at the table placed it, so the kitchen can group a table's orders
    participantLabel: order.participantLabel || '',
    tableSessionId: order.tableSessionId ? String(order.tableSessionId) : null,
    status: order.status,
    items: (order.items || []).map((item) => ({
      menuItemId: item.menuItemId ? item.menuItemId.toString() : null,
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
    rejection: formatRejection(order),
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
  await afterOrderStatusChange({ order: updated });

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

  // Active orders are few and found through the {cafeId, status} index; "completed today"
  // uses the completedAt index. Neither reads the cafe's whole order history.
  const completedBase = { cafeId: cafeObjectId, status: 'completed', ...KITCHEN_VISIBLE_PAYMENT_FILTER };
  const [activeRows, completedWithTime, completedWithoutTime] = await Promise.all([
    Order.aggregate([
      {
        $match: {
          cafeId: cafeObjectId,
          status: { $in: KITCHEN_ACTIVE_STATUSES },
          ...KITCHEN_VISIBLE_PAYMENT_FILTER,
        },
      },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    // Two simple counts (they never overlap) so each one can use the {cafeId, status,
    // completedAt} index; a single query with nested $or made MongoDB scan every order.
    Order.countDocuments({
      ...completedBase,
      'timestampsByStatus.completedAt': { $gte: startOfToday, $lte: endOfToday },
    }),
    Order.countDocuments({
      ...completedBase,
      'timestampsByStatus.completedAt': null,
      updatedAt: { $gte: startOfToday, $lte: endOfToday },
    }),
  ]);
  const completedTodayCount = completedWithTime + completedWithoutTime;
  const result = { byActiveStatus: activeRows };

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

  return {
    newOrdersCount: counts.new,
    acceptedOrdersCount: counts.accepted,
    preparingOrdersCount: counts.preparing,
    readyOrdersCount: counts.ready,
    totalActiveOrders,
    completedTodayCount,
  };
}

// ─── Rejection & stock (kitchen) ─────────────────────────────────────────────

export const KITCHEN_REJECTION_REASONS = Object.freeze({
  out_of_stock: 'Item out of stock',
  kitchen_busy: 'Kitchen is too busy right now',
  closing: 'Kitchen is closing',
  other: 'Kitchen could not prepare this order',
});

/**
 * PATCH /api/kitchen/orders/:orderNumber/reject
 * Rejects a new/accepted/preparing order with a reason. For "out_of_stock", the chosen items
 * are marked Sold out on the menu straight away so no one else can order them.
 */
export async function rejectKitchenOrder({
  cafeId,
  cafeName,
  user,
  orderNumber,
  body = {},
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const parsedNumber = parseOrderNumber(orderNumber);
  const reason = String(body.reason || '').trim();
  if (!Object.hasOwn(KITCHEN_REJECTION_REASONS, reason)) {
    throw createKitchenError(
      `reason must be one of: ${Object.keys(KITCHEN_REJECTION_REASONS).join(', ')}.`,
      400
    );
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 160) : '';
  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);

  const existing = await Order.findOne({
    cafeId: cafeObjectId,
    orderNumber: parsedNumber,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
  });
  if (!existing) throw createKitchenError('Order not found.', 404);
  validateOrderTransition(existing.status, 'rejected');

  const orderItemIds = new Set((existing.items || []).map((i) => String(i.menuItemId)));
  let outOfStockIds = [];
  if (reason === 'out_of_stock') {
    const raw = Array.isArray(body.outOfStockItemIds) ? body.outOfStockItemIds.map(String) : [];
    outOfStockIds = [...new Set(raw)].filter((id) => orderItemIds.has(id));
    if (outOfStockIds.length === 0) {
      throw createKitchenError('Pick which item(s) in this order are out of stock.', 400);
    }
  }

  const outNames = (existing.items || [])
    .filter((i) => outOfStockIds.includes(String(i.menuItemId)))
    .map((i) => i.nameSnapshot);
  const reasonText =
    reason === 'out_of_stock'
      ? `Out of stock: ${[...new Set(outNames)].join(', ')}`
      : note || KITCHEN_REJECTION_REASONS[reason];

  const now = new Date();
  const session = await mongoose.startSession();
  let updated = null;
  let tableDoc = null;
  try {
    await session.withTransaction(async () => {
      updated = await Order.findOneAndUpdate(
        { _id: existing._id, cafeId: cafeObjectId, status: existing.status },
        {
          $set: {
            status: 'rejected',
            statusReason: reasonText.slice(0, 250),
            'timestampsByStatus.rejectedAt': now,
            rejection: { reason, outOfStockItems: outOfStockIds },
          },
        },
        { new: true, session }
      );
      if (!updated) {
        throw createKitchenError('Order was updated by someone else. Please refresh and retry.', 409);
      }
      tableDoc = await reassignTableAfterOrderClosed(
        { cafeId: cafeObjectId, tableId: updated.tableId, closedOrderId: updated._id },
        session
      );
      if (outOfStockIds.length) {
        await MenuItem.updateMany(
          { _id: { $in: outOfStockIds }, cafeId: cafeObjectId },
          { $set: { availability: 'Sold out', soldOutReason: 'Marked out of stock by kitchen' } },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }

  await SecurityEvent.create({
    event: `Kitchen rejected order #${updated.orderNumber}: ${reasonText}`,
    action: 'kitchen.order.rejected',
    userId: user._id,
    userName: user.name,
    cafeId: cafeObjectId,
    workspaceName: cafeName || 'Cafe workspace',
    orderId: updated._id,
    orderNumber: updated.orderNumber,
    previousStatus: existing.status,
    newStatus: 'rejected',
    occurredAt: now,
  });

  emitOrderStatusUpdated({ cafeId: cafeObjectId, order: updated, previousStatus: existing.status });
  if (tableDoc) emitTableStatusUpdated({ cafeId: cafeObjectId, table: tableDoc });
  for (const id of outOfStockIds) {
    emitMenuUpdated({ cafeId: cafeObjectId, action: 'availability_updated', item: { _id: id, availability: 'Sold out' } });
  }
  await afterOrderStatusChange({ order: updated });

  // A paid online order that will not be made is refunded automatically
  updated =
    (await refundCancelledOrder({
      orderId: updated._id,
      reason: updated.statusReason,
      razorpayGateway,
      razorpayConfig,
    })) || updated;

  return { order: formatKitchenOrder(updated), previousStatus: existing.status, newStatus: 'rejected' };
}

function formatKitchenMenuItem(item, categoryMap) {
  return {
    id: item._id.toString(),
    name: item.name,
    categoryId: item.categoryId.toString(),
    categoryName: categoryMap.get(item.categoryId.toString())?.name || '',
    availability: item.availability,
    stockQuantity: Number.isInteger(item.stockQuantity) ? item.stockQuantity : null,
    soldOutReason: item.soldOutReason || '',
    dietType: item.dietType || '',
  };
}

/** GET /api/kitchen/menu — every item with its availability and stock, grouped by category order. */
export async function listKitchenMenu({ cafeId }) {
  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const [categories, items] = await Promise.all([
    Category.find({ cafeId: cafeObjectId }).sort({ displayOrder: 1, name: 1 }),
    MenuItem.find({ cafeId: cafeObjectId }).sort({ name: 1 }),
  ]);
  const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));
  const order = new Map(categories.map((c, i) => [c._id.toString(), i]));
  items.sort((a, b) => (order.get(a.categoryId.toString()) ?? 999) - (order.get(b.categoryId.toString()) ?? 999));
  return {
    categories: categories.map((c) => ({ id: c._id.toString(), name: c.name })),
    items: items.map((i) => formatKitchenMenuItem(i, categoryMap)),
  };
}

/**
 * PATCH /api/kitchen/menu/:itemId/stock
 * Body: { availability?: 'Available'|'Sold out', stockQuantity?: number|null }
 * Kitchen staff can switch an item off/on and set how many portions are left.
 */
export async function updateKitchenMenuStock({ cafeId, cafeName, user, itemId, body = {} }) {
  if (!mongoose.Types.ObjectId.isValid(String(itemId || ''))) {
    throw createKitchenError('Menu item not found.', 404);
  }
  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const item = await MenuItem.findOne({ _id: itemId, cafeId: cafeObjectId });
  if (!item) throw createKitchenError('Menu item not found.', 404);

  if (body.availability === undefined && body.stockQuantity === undefined) {
    throw createKitchenError('Send availability and/or stockQuantity.', 400);
  }

  if (body.stockQuantity !== undefined) {
    const raw = body.stockQuantity;
    if (raw === null || raw === '') {
      item.stockQuantity = null;
    } else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 100000) {
        throw createKitchenError('stockQuantity must be a whole number between 0 and 100000, or empty.', 400);
      }
      item.stockQuantity = n;
      if (n === 0) {
        item.availability = 'Sold out';
        item.soldOutReason = 'Stock ran out';
      } else if (body.availability === undefined && item.availability === 'Sold out') {
        item.availability = 'Available';
      }
    }
  }

  if (body.availability !== undefined) {
    if (!['Available', 'Sold out'].includes(body.availability)) {
      throw createKitchenError('availability must be "Available" or "Sold out".', 400);
    }
    item.availability = body.availability;
    if (body.availability === 'Sold out') {
      item.soldOutReason = 'Marked out of stock by kitchen';
    } else if (item.stockQuantity === 0) {
      // Turning an item back on with no count left switches stock tracking off
      item.stockQuantity = null;
    }
  }
  if (item.availability === 'Available') item.soldOutReason = '';

  await item.save();

  await SecurityEvent.create({
    event: `Kitchen set "${item.name}" to ${item.availability}${Number.isInteger(item.stockQuantity) ? ` (${item.stockQuantity} left)` : ''}`,
    action: 'kitchen.menu.stock_updated',
    userId: user._id,
    userName: user.name,
    cafeId: cafeObjectId,
    workspaceName: cafeName || 'Cafe workspace',
    occurredAt: new Date(),
  });

  emitMenuUpdated({ cafeId: cafeObjectId, action: 'availability_updated', item });
  const category = await Category.findById(item.categoryId);
  return { item: formatKitchenMenuItem(item, new Map(category ? [[category._id.toString(), category]] : [])) };
}
