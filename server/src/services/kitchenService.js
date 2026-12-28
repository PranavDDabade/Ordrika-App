import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import {
  buildOrderStatusUpdateData,
  reassignTableAfterOrderClosed,
  STAFF_VISIBLE_PAYMENT_FILTER,
  validateOrderTransition,
} from './orderService.js';
import {
  emitMenuUpdated,
  emitOrderStatusUpdated,
  emitTableStatusUpdated,
} from '../socket/socketEvents.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import { getCafeBasics } from '../utils/cafeBasics.js';
import { formatRejection } from '../utils/formatRejection.js';
import { getDateBoundsInTimezone, getDayBoundsInTimezone } from '../utils/timezone.js';
import { markCounterRefundDue } from './counterPaymentService.js';
import { refundCancelledOrder } from './refundService.js';
import { lockBillingParties, syncBillingPartyPaymentState } from './tableSessionService.js';

export const KITCHEN_ACTIVE_STATUSES = Object.freeze(['new', 'accepted', 'preparing', 'ready']);
export const KITCHEN_TARGET_STATUSES = Object.freeze(['accepted', 'preparing', 'ready']);
export const KITCHEN_DISALLOWED_STATUSES = Object.freeze([
  'served',
  'completed',
  'rejected',
  'cancelled',
]);
export const KITCHEN_HISTORY_STATUSES = Object.freeze(['completed', 'rejected', 'cancelled']);

const KITCHEN_VISIBLE_PAYMENT_FILTER = STAFF_VISIBLE_PAYMENT_FILTER;

function createKitchenError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function parseOrderNumber(rawOrderNumber) {
  const num = toOrderNumber(rawOrderNumber);
  if (!num) {
    throw createKitchenError('Invalid order number.', 400);
  }
  return num;
}

/** One calendar day as the cafe sees it, not a UTC day. */
async function parseDateFilter(cafeId, rawDate) {
  if (rawDate === undefined || rawDate === null || String(rawDate).trim() === '') {
    return null;
  }
  const str = String(rawDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw createKitchenError('Invalid date format. Expected YYYY-MM-DD.', 400);
  }
  const cafe = await getCafeBasics(cafeId);
  const bounds = getDateBoundsInTimezone(cafe?.timezone, str);
  if (!bounds) throw createKitchenError('Invalid calendar date.', 400);
  return { gte: bounds.start, lte: bounds.end };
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

const isTableOrder = (order) => (order.orderType || 'dine_in') === 'dine_in';

export function formatKitchenOrder(order) {
  const ts = order.timestampsByStatus || {};
  const customerName = order.customerDetails?.name || '';
  return {
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    tableNumber: order.tableNumber,
    participantLabel: order.participantLabel || '',
    source: order.source || 'guest',
    placedByName: order.placedByName || '',
    // Called out when the order is ready. Table orders are carried to the table, so no name is sent.
    customerName: isTableOrder(order) || customerName === 'Guest' ? '' : customerName,
    tableSessionId: order.tableSessionId ? String(order.tableSessionId) : null,
    billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
    billingPartyLabel: order.billingPartyLabel || '',
    status: order.status,
    items: (order.items || []).map((item) => ({
      menuItemId: item.menuItemId ? String(item.menuItemId) : null,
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
    receivedAt: ts.receivedAt || order.receivedAt || order.createdAt || null,
    acceptedAt: ts.acceptedAt || null,
    preparingAt: ts.preparingAt || null,
    readyAt: ts.readyAt || order.readyAt || null,
    servedAt: ts.servedAt || order.servedAt || null,
    completedAt: ts.completedAt || order.completedAt || null,
    cancelledAt: ts.cancelledAt || null,
    rejectedAt: ts.rejectedAt || null,
    waiterNotifiedAt: order.waiterNotifiedAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function listActiveKitchenOrders({ cafeId, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const dateRange = await parseDateFilter(cafeId, query.date);

  let statusFilter = { in: KITCHEN_ACTIVE_STATUSES };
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

  const where = {
    cafeId: String(cafeId),
    status: statusFilter,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    ...(dateRange ? { createdAt: dateRange } : {}),
  };

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ receivedAt: 'asc' }, { createdAt: 'asc' }, { orderNumber: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.order.count({ where }),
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

export async function listKitchenOrderHistory({ cafeId, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20);
  const dateRange = await parseDateFilter(cafeId, query.date);

  let statusFilter = { in: KITCHEN_HISTORY_STATUSES };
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

  const where = {
    cafeId: String(cafeId),
    status: statusFilter,
    ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    ...(dateRange ? { createdAt: dateRange } : {}),
  };

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { orderNumber: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.order.count({ where }),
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

export async function getKitchenOrderDetails({ cafeId, orderNumber }) {
  const parsedNumber = parseOrderNumber(orderNumber);

  const order = await prisma.order.findFirst({
    where: {
      cafeId: String(cafeId),
      orderNumber: parsedNumber,
      ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    },
  });

  if (!order) {
    throw createKitchenError('Order not found.', 404);
  }

  return { order: formatKitchenOrder(order) };
}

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

  const cid = String(cafeId);
  const existing = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cid, orderNumber: parsedNumber } },
  });

  if (!existing) {
    throw createKitchenError('Order not found.', 404);
  }

  if (existing.paymentMethod === 'razorpay' && existing.paymentStatus !== 'Paid') {
    throw createKitchenError('Cannot update status for an unpaid Razorpay order.', 409);
  }

  validateOrderTransition(existing.status, normalizedNext);
  const updateData = buildOrderStatusUpdateData(existing, normalizedNext);
  const now = new Date();

  const claimed = await prisma.order.updateMany({
    where: {
      id: existing.id,
      cafeId: cid,
      status: existing.status,
      ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    },
    data: updateData,
  });

  if (claimed.count !== 1) {
    throw createKitchenError(
      'Order status was updated concurrently by another request. Please refresh and retry.',
      409
    );
  }

  const updated = await prisma.order.findUnique({ where: { id: existing.id } });

  await prisma.securityEvent.create({
    data: {
      event: `Kitchen order #${updated.orderNumber}: ${existing.status} -> ${normalizedNext}`,
      action: 'kitchen.order.status_updated',
      userId: user.id || user._id,
      userName: user.name,
      cafeId: cid,
      workspaceName: cafeName || 'Cafe workspace',
      orderId: updated.id,
      orderNumber: updated.orderNumber,
      previousStatus: existing.status,
      newStatus: normalizedNext,
      occurredAt: now,
    },
  });

  emitOrderStatusUpdated({
    cafeId: cid,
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

export async function getKitchenStats({ cafeId }) {
  const cid = String(cafeId);
  const cafe = await getCafeBasics(cid);
  const { start: startOfToday, end: endOfToday } = getDayBoundsInTimezone(cafe?.timezone);

  const completedBase = { cafeId: cid, status: 'completed', ...KITCHEN_VISIBLE_PAYMENT_FILTER };
  const [activeRows, completedWithTime, completedWithoutTime] = await Promise.all([
    prisma.order.groupBy({
      by: ['status'],
      where: {
        cafeId: cid,
        status: { in: KITCHEN_ACTIVE_STATUSES },
        ...KITCHEN_VISIBLE_PAYMENT_FILTER,
      },
      _count: { _all: true },
    }),
    prisma.order.count({
      where: {
        ...completedBase,
        completedAt: { gte: startOfToday, lte: endOfToday },
      },
    }),
    prisma.order.count({
      where: {
        ...completedBase,
        completedAt: null,
        updatedAt: { gte: startOfToday, lte: endOfToday },
      },
    }),
  ]);
  const completedTodayCount = completedWithTime + completedWithoutTime;

  const counts = {
    new: 0,
    accepted: 0,
    preparing: 0,
    ready: 0,
  };

  for (const row of activeRows) {
    if (Object.hasOwn(counts, row.status)) {
      counts[row.status] = row._count._all;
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

export const KITCHEN_REJECTION_REASONS = Object.freeze({
  out_of_stock: 'Item out of stock',
  kitchen_busy: 'Kitchen is too busy right now',
  equipment_issue: 'Kitchen equipment or preparation issue',
  closing: 'Kitchen is closing',
  other: 'Kitchen could not prepare this order',
});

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
  const cid = String(cafeId);

  const existing = await prisma.order.findFirst({
    where: {
      cafeId: cid,
      orderNumber: parsedNumber,
      ...KITCHEN_VISIBLE_PAYMENT_FILTER,
    },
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
      ? note
        ? `Out of stock: ${[...new Set(outNames)].join(', ')} (${note})`
        : `Out of stock: ${[...new Set(outNames)].join(', ')}`
      : reason === 'other'
        ? note || KITCHEN_REJECTION_REASONS[reason]
        : note
          ? `${KITCHEN_REJECTION_REASONS[reason]} (${note})`
          : KITCHEN_REJECTION_REASONS[reason];

  const now = new Date();
  let updated = null;
  let tableDoc = null;

  await withTransaction(async (tx) => {
    await lockBillingParties([existing.billingPartyId], tx);
    const ts = { ...(existing.timestampsByStatus || {}), rejectedAt: now.toISOString() };
    const claimed = await tx.order.updateMany({
      where: { id: existing.id, cafeId: cid, status: existing.status },
      data: {
        status: 'rejected',
        statusReason: reasonText.slice(0, 250),
        timestampsByStatus: ts,
        rejection: { reason, outOfStockItems: outOfStockIds },
      },
    });
    if (claimed.count !== 1) {
      throw createKitchenError('Order was updated by someone else. Please refresh and retry.', 409);
    }
    updated = await markCounterRefundDue(
      tx,
      await tx.order.findUnique({ where: { id: existing.id } })
    );
    if (updated?.billingPartyId) {
      await syncBillingPartyPaymentState(updated.billingPartyId, tx);
    }
    tableDoc = await reassignTableAfterOrderClosed(
      { cafeId: cid, tableId: updated.tableId, closedOrderId: updated.id },
      tx
    );
    if (outOfStockIds.length) {
      await tx.menuItem.updateMany({
        where: { id: { in: outOfStockIds }, cafeId: cid },
        data: { availability: 'Sold out', soldOutReason: 'Marked out of stock by kitchen' },
      });
    }
  });

  await prisma.securityEvent.create({
    data: {
      event: `Kitchen rejected order #${updated.orderNumber}: ${reasonText}`,
      action: 'kitchen.order.rejected',
      userId: user.id || user._id,
      userName: user.name,
      cafeId: cid,
      workspaceName: cafeName || 'Cafe workspace',
      orderId: updated.id,
      orderNumber: updated.orderNumber,
      previousStatus: existing.status,
      newStatus: 'rejected',
      occurredAt: now,
    },
  });

  emitOrderStatusUpdated({ cafeId: cid, order: updated, previousStatus: existing.status });
  if (tableDoc) emitTableStatusUpdated({ cafeId: cid, table: tableDoc });
  for (const id of outOfStockIds) {
    emitMenuUpdated({
      cafeId: cid,
      action: 'availability_updated',
      item: { id, availability: 'Sold out' },
    });
  }
  await afterOrderStatusChange({ order: updated });

  updated =
    (await refundCancelledOrder({
      orderId: updated.id,
      reason: updated.statusReason,
      razorpayGateway,
      razorpayConfig,
    })) || updated;

  return { order: formatKitchenOrder(updated), previousStatus: existing.status, newStatus: 'rejected' };
}

function formatKitchenMenuItem(item, categoryMap) {
  return {
    id: item.id,
    name: item.name,
    categoryId: item.categoryId,
    categoryName: categoryMap.get(String(item.categoryId))?.name || '',
    availability: item.availability,
    stockQuantity: Number.isInteger(item.stockQuantity) ? item.stockQuantity : null,
    soldOutReason: item.soldOutReason || '',
    dietType: item.dietType || '',
  };
}

export async function listKitchenMenu({ cafeId }) {
  const cid = String(cafeId);
  const [categories, items] = await Promise.all([
    prisma.category.findMany({
      where: { cafeId: cid },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.menuItem.findMany({
      where: { cafeId: cid },
      orderBy: { name: 'asc' },
    }),
  ]);
  const categoryMap = new Map(categories.map((c) => [String(c.id), c]));
  const order = new Map(categories.map((c, i) => [String(c.id), i]));
  items.sort((a, b) => (order.get(String(a.categoryId)) ?? 999) - (order.get(String(b.categoryId)) ?? 999));
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
    items: items.map((i) => formatKitchenMenuItem(i, categoryMap)),
  };
}

export async function updateKitchenMenuStock({ cafeId, cafeName, user, itemId, body = {} }) {
  if (!isValidId(String(itemId || ''))) {
    throw createKitchenError('Menu item not found.', 404);
  }
  const cid = String(cafeId);
  const item = await prisma.menuItem.findFirst({
    where: { id: String(itemId).trim(), cafeId: cid },
  });
  if (!item) throw createKitchenError('Menu item not found.', 404);

  if (body.availability === undefined && body.stockQuantity === undefined) {
    throw createKitchenError('Send availability and/or stockQuantity.', 400);
  }

  let nextStock = item.stockQuantity;
  let nextAvailability = item.availability;
  let nextReason = item.soldOutReason;

  if (body.stockQuantity !== undefined) {
    const raw = body.stockQuantity;
    if (raw === null || raw === '') {
      nextStock = null;
    } else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 100000) {
        throw createKitchenError(
          'stockQuantity must be a whole number between 0 and 100000, or empty.',
          400
        );
      }
      nextStock = n;
      if (n === 0) {
        nextAvailability = 'Sold out';
        nextReason = 'Stock ran out';
      } else if (body.availability === undefined && nextAvailability === 'Sold out') {
        nextAvailability = 'Available';
      }
    }
  }

  if (body.availability !== undefined) {
    if (!['Available', 'Sold out'].includes(body.availability)) {
      throw createKitchenError('availability must be "Available" or "Sold out".', 400);
    }
    nextAvailability = body.availability;
    if (body.availability === 'Sold out') {
      nextReason = 'Marked out of stock by kitchen';
    } else if (nextStock === 0) {
      nextStock = null;
    }
  }
  if (nextAvailability === 'Available') nextReason = '';

  const updatedItem = await prisma.menuItem.update({
    where: { id: item.id },
    data: {
      stockQuantity: nextStock,
      availability: nextAvailability,
      soldOutReason: nextReason,
    },
  });

  await prisma.securityEvent.create({
    data: {
      event: `Kitchen set "${updatedItem.name}" to ${updatedItem.availability}${Number.isInteger(updatedItem.stockQuantity) ? ` (${updatedItem.stockQuantity} left)` : ''}`,
      action: 'kitchen.menu.stock_updated',
      userId: user.id || user._id,
      userName: user.name,
      cafeId: cid,
      workspaceName: cafeName || 'Cafe workspace',
      occurredAt: new Date(),
    },
  });

  emitMenuUpdated({ cafeId: cid, action: 'availability_updated', item: updatedItem });
  const category = await prisma.category.findUnique({ where: { id: updatedItem.categoryId } });
  return {
    item: formatKitchenMenuItem(
      updatedItem,
      new Map(category ? [[String(category.id), category]] : [])
    ),
  };
}
