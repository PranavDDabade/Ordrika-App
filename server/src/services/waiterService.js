import {
  findOpenSessionsByTable,
  formatSessionForStaff,
  summarizeSessionOrders,
} from './tableSessionService.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import mongoose from 'mongoose';
import { Cafe } from '../models/Cafe.js';
import { Table } from '../models/Table.js';
import { Order } from '../models/Order.js';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { STAFF_VISIBLE_PAYMENT_FILTER, validateOrderTransition } from './orderService.js';
import { getDayBoundsInTimezone } from '../utils/timezone.js';
import {
  emitAssistanceAcknowledged,
  emitOrderStatusUpdated,
} from '../socket/socketEvents.js';
import { getCafeBasics } from '../utils/cafeBasics.js';

const TABLE_AREAS = ['Main floor', 'Patio'];
const TABLE_STATUSES = ['Available', 'Occupied'];
const ACKNOWLEDGED_VISIBLE_MS = 2 * 60 * 60 * 1000;
const ASSISTANCE_STATUSES = ['pending', 'acknowledged', 'resolved'];

/**
 * The tables a waiter works: the ones assigned to them, plus unassigned tables anyone may
 * cover, so no table is left without a waiter. Returns null (no limit) for other roles.
 */
export async function getWaiterTableIds({ cafeId, user }) {
  if (!user || user.role !== 'waiter') return null;
  const tables = await Table.find({
    cafeId: new mongoose.Types.ObjectId(cafeId),
    assignedWaiterId: { $in: [user._id, null] },
  })
    .select('_id')
    .lean();
  return tables.map((table) => table._id);
}

const inScope = (tableIds, field = 'tableId') => (tableIds ? { [field]: { $in: tableIds } } : {});

/** Refuses actions on tables assigned to another waiter. */
export function assertTableInScope(tableIds, tableId) {
  if (tableIds && !tableIds.some((id) => String(id) === String(tableId))) {
    throw createWaiterError('This table is assigned to another waiter.', 403);
  }
}

function createWaiterError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function parseOrderNumber(rawOrderNumber) {
  const num = Number(String(rawOrderNumber || '').trim());
  if (!Number.isInteger(num) || num < 1) {
    throw createWaiterError('Invalid order number.', 400);
  }
  return num;
}

function parsePagination(query = {}, defaultLimit = 50) {
  const rawPage = query.page === undefined ? '1' : String(query.page).trim();
  const rawLimit = query.limit === undefined ? String(defaultLimit) : String(query.limit).trim();
  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (!Number.isInteger(page) || page < 1) {
    throw createWaiterError('Invalid page parameter. Must be an integer >= 1.', 400);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createWaiterError('Invalid limit parameter. Must be an integer between 1 and 100.', 400);
  }

  return { page, limit, skip: (page - 1) * limit };
}

function formatWaiterUserRef(userDoc) {
  if (!userDoc || typeof userDoc !== 'object' || !userDoc._id) return null;
  return {
    id: userDoc._id.toString(),
    name: userDoc.name,
    status: userDoc.status || 'Active',
  };
}

export function formatWaiterOrder(order) {
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    participantLabel: order.participantLabel || '',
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
    assignedWaiter: formatWaiterUserRef(order.waiterId),
    receivedAt: order.timestampsByStatus?.receivedAt || order.createdAt || null,
    readyAt: order.timestampsByStatus?.readyAt || null,
    servedAt: order.timestampsByStatus?.servedAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function formatWaiterTable(table, openOrders = [], session = null, sessionOrders = []) {
  const activeOrder =
    table.activeOrderId && typeof table.activeOrderId === 'object' && table.activeOrderId.orderNumber
      ? table.activeOrderId
      : null;

  return {
    id: table._id.toString(),
    number: table.number,
    seats: table.seats,
    area: table.area,
    status: table.status,
    activeOrderNumber: activeOrder ? activeOrder.orderNumber : null,
    activeOrder: activeOrder
      ? {
          orderNumber: activeOrder.orderNumber,
          status: activeOrder.status,
          paymentMethod: activeOrder.paymentMethod,
          paymentStatus: activeOrder.paymentStatus,
          itemCount: Array.isArray(activeOrder.items)
            ? activeOrder.items.reduce((sum, i) => sum + (i.quantity || 0), 0)
            : 0,
          createdAt: activeOrder.createdAt,
        }
      : null,
    // Everything still open at this table; guests may have ordered separately
    openOrders: openOrders.map((order) => ({
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      totalPaise: order.totalPaise,
      noteTag: order.noteTag || null,
      participantLabel: order.participantLabel || '',
    })),
    assignedWaiter: formatWaiterUserRef(table.assignedWaiterId),
    // The group's visit: how many phones joined, its orders and money, still to collect
    session: session
      ? {
          ...formatSessionForStaff(session),
          participants: undefined,
          ...summarizeSessionOrders(sessionOrders),
        }
      : null,
  };
}

function formatAssistanceRequest(reqDoc) {
  return {
    id: reqDoc._id.toString(),
    tableNumber: reqDoc.tableNumber,
    requestType: reqDoc.requestType || 'waiter_assistance',
    message: reqDoc.message || '',
    status: reqDoc.status,
    acknowledgedBy: formatWaiterUserRef(reqDoc.acknowledgedBy),
    acknowledgedAt: reqDoc.acknowledgedAt || null,
    resolvedAt: reqDoc.resolvedAt || null,
    createdAt: reqDoc.createdAt,
  };
}

/**
 * GET /api/waiter/tables
 */
export async function listWaiterTables({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  // Same scope as getWaiterTableIds (own tables + unassigned), applied in the query itself so
  // no separate lookup has to finish first
  const scopedToWaiter = user?.role === 'waiter';
  const filter = {
    cafeId: new mongoose.Types.ObjectId(cafeId),
    ...(scopedToWaiter ? { assignedWaiterId: { $in: [user._id, null] } } : {}),
  };

  if (query.area !== undefined && String(query.area).trim() !== '') {
    const area = String(query.area).trim();
    if (!TABLE_AREAS.includes(area)) {
      throw createWaiterError(
        `Invalid area "${area}". Allowed values: ${TABLE_AREAS.join(', ')}.`,
        400
      );
    }
    filter.area = area;
  }

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const status = String(query.status).trim();
    if (!TABLE_STATUSES.includes(status)) {
      throw createWaiterError(
        `Invalid status "${status}". Allowed values: ${TABLE_STATUSES.join(', ')}.`,
        400
      );
    }
    filter.status = status;
  }

  // Open orders are few (only tables seated right now), so the cafe's open orders are read
  // alongside the tables instead of waiting for the table list first
  const [tables, total, cafeOpenOrders] = await Promise.all([
    Table.find(filter)
      .sort({ number: 1 })
      .skip(skip)
      .limit(limit)
      .populate('activeOrderId', 'orderNumber status paymentMethod paymentStatus items createdAt')
      .populate('assignedWaiterId', '_id name status'),
    Table.countDocuments(filter),
    Order.find({
      cafeId: filter.cafeId,
      status: { $in: ['new', 'accepted', 'preparing', 'ready', 'served'] },
    })
      .sort({ createdAt: 1 })
      .select('tableId orderNumber status paymentMethod paymentStatus totalPaise noteTag participantLabel'),
  ]);
  const shownTableIds = new Set(tables.map((table) => String(table._id)));
  const openOrders = cafeOpenOrders.filter((order) => shownTableIds.has(String(order.tableId)));

  const sessionsByTable = await findOpenSessionsByTable(
    filter.cafeId,
    tables.map((table) => table._id)
  );
  const sessionIds = [...sessionsByTable.values()].map((s) => s._id);
  const sessionOrders = sessionIds.length
    ? await Order.find({
        cafeId: filter.cafeId,
        tableSessionId: { $in: sessionIds },
        ...STAFF_VISIBLE_PAYMENT_FILTER,
      })
        .select('tableSessionId status paymentStatus totalPaise')
        .lean()
    : [];

  return {
    tables: tables.map((table) => {
      const session = sessionsByTable.get(String(table._id)) || null;
      return formatWaiterTable(
        table,
        openOrders.filter((order) => String(order.tableId) === String(table._id)),
        session,
        session
          ? sessionOrders.filter((o) => String(o.tableSessionId) === String(session._id))
          : []
      );
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

/**
 * GET /api/waiter/ready-orders
 */
export async function listWaiterReadyOrders({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const tableIds = await getWaiterTableIds({ cafeId, user });
  const filter = {
    cafeId: new mongoose.Types.ObjectId(cafeId),
    status: 'ready',
    ...STAFF_VISIBLE_PAYMENT_FILTER,
    ...inScope(tableIds),
  };

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ 'timestampsByStatus.readyAt': 1, createdAt: 1, orderNumber: 1 })
      .skip(skip)
      .limit(limit)
      .populate('waiterId', '_id name status'),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map(formatWaiterOrder),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

/**
 * GET /api/waiter/orders/:orderNumber
 */
export async function getWaiterOrderDetails({ cafeId, user, orderNumber }) {
  const parsedNumber = parseOrderNumber(orderNumber);
  const order = await Order.findOne({
    cafeId: new mongoose.Types.ObjectId(cafeId),
    orderNumber: parsedNumber,
    ...STAFF_VISIBLE_PAYMENT_FILTER,
  }).populate('waiterId', '_id name status');

  if (!order) {
    throw createWaiterError('Order not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), order.tableId);

  return { order: formatWaiterOrder(order) };
}

/**
 * PATCH /api/waiter/orders/:orderNumber/serve
 * Transitions strictly ready -> served atomically without releasing table activeOrderId.
 */
export async function serveWaiterOrder({ cafeId, cafeName, user, orderNumber, body = {} }) {
  const parsedNumber = parseOrderNumber(orderNumber);

  if (body?.status !== undefined && String(body.status).trim().toLowerCase() !== 'served') {
    throw createWaiterError('Waiters can only mark ready orders as served.', 403);
  }

  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const existing = await Order.findOne({
    cafeId: cafeObjectId,
    orderNumber: parsedNumber,
  });

  if (!existing) {
    throw createWaiterError('Order not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), existing.tableId);

  if (existing.paymentMethod === 'razorpay' && existing.paymentStatus !== 'Paid') {
    throw createWaiterError('Cannot serve an unpaid Razorpay order.', 409);
  }

  // Reuse centralized lifecycle validator (throws 409 for any non-ready status)
  validateOrderTransition(existing.status, 'served');

  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    {
      _id: existing._id,
      cafeId: cafeObjectId,
      status: 'ready',
      ...STAFF_VISIBLE_PAYMENT_FILTER,
    },
    {
      $set: {
        status: 'served',
        'timestampsByStatus.servedAt': now,
        waiterId: user._id,
      },
    },
    { new: true }
  ).populate('waiterId', '_id name status');

  if (!updated) {
    throw createWaiterError(
      'Order was already served or updated concurrently. Please refresh and retry.',
      409
    );
  }

  await SecurityEvent.create({
    event: `Waiter served order #${updated.orderNumber} (Table ${updated.tableNumber})`,
    action: 'waiter.order.served',
    userId: user._id,
    userName: user.name,
    cafeId: cafeObjectId,
    workspaceName: cafeName || 'Cafe workspace',
    orderId: updated._id,
    orderNumber: updated.orderNumber,
    tableNumber: updated.tableNumber,
    previousStatus: 'ready',
    newStatus: 'served',
    occurredAt: now,
  });

  emitOrderStatusUpdated({
    cafeId: cafeObjectId,
    order: updated,
    previousStatus: 'ready',
  });
  await afterOrderStatusChange({ order: updated });

  return {
    order: formatWaiterOrder(updated),
    previousStatus: 'ready',
    newStatus: 'served',
  };
}

/**
 * GET /api/waiter/assistance
 */
export async function listWaiterAssistance({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const filter = {
    cafeId: new mongoose.Types.ObjectId(cafeId),
    ...inScope(await getWaiterTableIds({ cafeId, user })),
  };

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const status = String(query.status).trim().toLowerCase();
    if (!ASSISTANCE_STATUSES.includes(status)) {
      throw createWaiterError(
        `Invalid assistance status "${status}". Allowed values: ${ASSISTANCE_STATUSES.join(', ')}.`,
        400
      );
    }
    filter.status = status;
  } else {
    // Active requests by default. Acknowledged ones drop off after a while so they can never
    // crowd out new calls when nobody marks them as done.
    filter.$or = [
      { status: 'pending' },
      {
        status: 'acknowledged',
        acknowledgedAt: { $gte: new Date(Date.now() - ACKNOWLEDGED_VISIBLE_MS) },
      },
    ];
  }

  const [requests, total] = await Promise.all([
    AssistanceRequest.find(filter)
      .sort({ status: -1, createdAt: 1 }) // "pending" sorts before "acknowledged"
      .skip(skip)
      .limit(limit)
      .populate('acknowledgedBy', '_id name status'),
    AssistanceRequest.countDocuments(filter),
  ]);

  return {
    requests: requests.map(formatAssistanceRequest),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

/**
 * PATCH /api/waiter/assistance/:requestId/acknowledge
 */
export async function acknowledgeWaiterAssistance({ cafeId, cafeName, user, requestId }) {
  const rawId = String(requestId || '').trim();
  if (!mongoose.Types.ObjectId.isValid(rawId)) {
    throw createWaiterError('Invalid assistance request ID.', 400);
  }

  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const existing = await AssistanceRequest.findOne({
    _id: rawId,
    cafeId: cafeObjectId,
  });

  if (!existing) {
    throw createWaiterError('Assistance request not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), existing.tableId);

  if (existing.status !== 'pending') {
    throw createWaiterError('Assistance request has already been acknowledged or resolved.', 409);
  }

  const now = new Date();
  const updated = await AssistanceRequest.findOneAndUpdate(
    {
      _id: existing._id,
      cafeId: cafeObjectId,
      status: 'pending',
    },
    {
      $set: {
        status: 'acknowledged',
        acknowledgedBy: user._id,
        acknowledgedAt: now,
      },
    },
    { new: true }
  ).populate('acknowledgedBy', '_id name status');

  if (!updated) {
    throw createWaiterError('Assistance request was already acknowledged concurrently.', 409);
  }

  await SecurityEvent.create({
    event: `Waiter acknowledged assistance request for Table ${updated.tableNumber}`,
    action: 'waiter.assistance.acknowledged',
    userId: user._id,
    userName: user.name,
    cafeId: cafeObjectId,
    workspaceName: cafeName || 'Cafe workspace',
    assistanceRequestId: updated._id,
    tableNumber: updated.tableNumber,
    previousStatus: 'pending',
    newStatus: 'acknowledged',
    occurredAt: now,
  });

  emitAssistanceAcknowledged({
    cafeId: cafeObjectId,
    request: updated,
  });

  return {
    request: formatAssistanceRequest(updated),
  };
}

/**
 * GET /api/waiter/stats
 * Computes cafe-scoped floor & service stats using the cafe's configured timezone.
 */
export async function getWaiterStats({ cafeId, user, now = new Date() }) {
  const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
  const tableIds = await getWaiterTableIds({ cafeId, user });
  const tables = inScope(tableIds, '_id');
  const orders = inScope(tableIds);
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start, end } = getDayBoundsInTimezone(cafe?.timezone, now);

  const [
    totalTables,
    occupiedTables,
    availableTables,
    readyOrdersCount,
    ordersServedTodayCount,
    pendingAssistanceCount,
  ] = await Promise.all([
    Table.countDocuments({ cafeId: cafeObjectId, ...tables }),
    Table.countDocuments({ cafeId: cafeObjectId, status: 'Occupied', ...tables }),
    Table.countDocuments({ cafeId: cafeObjectId, status: 'Available', ...tables }),
    Order.countDocuments({
      cafeId: cafeObjectId,
      status: 'ready',
      ...STAFF_VISIBLE_PAYMENT_FILTER,
      ...orders,
    }),
    Order.countDocuments({
      cafeId: cafeObjectId,
      status: { $in: ['served', 'completed'] },
      'timestampsByStatus.servedAt': { $gte: start, $lte: end },
      ...STAFF_VISIBLE_PAYMENT_FILTER,
      ...orders,
    }),
    AssistanceRequest.countDocuments({
      cafeId: cafeObjectId,
      status: 'pending',
      ...orders,
    }),
  ]);

  return {
    totalTables,
    occupiedTables,
    availableTables,
    readyOrdersCount,
    ordersServedTodayCount,
    pendingAssistanceCount,
    timezone: timeZone,
  };
}
