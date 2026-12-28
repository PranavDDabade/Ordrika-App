import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import {
  findOpenSessionsByTable,
  formatSessionForStaff,
  partyDisplayName,
  partyPaymentStatus,
  summarizeSessionOrders,
} from './tableSessionService.js';
import { afterOrderStatusChange } from './orderSideEffectsService.js';
import {
  buildOrderStatusUpdateData,
  STAFF_VISIBLE_PAYMENT_FILTER,
  validateOrderTransition,
} from './orderService.js';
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

export async function getWaiterTableIds({ cafeId, user }) {
  if (!user || user.role !== 'waiter') return null;
  const uid = String(user.id || user._id);
  const tables = await prisma.table.findMany({
    where: {
      cafeId: String(cafeId),
      OR: [{ assignedWaiterId: uid }, { assignedWaiterId: null }],
    },
    select: { id: true },
  });
  return tables.map((table) => table.id);
}

const inScope = (tableIds, field = 'tableId') =>
  tableIds ? { [field]: { in: tableIds.map(String) } } : {};

export function assertTableInScope(tableIds, tableId) {
  if (tableIds && !tableId) {
    throw createWaiterError('Takeaway and counter orders are handled at the counter.', 403);
  }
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
  const num = toOrderNumber(rawOrderNumber);
  if (!num) {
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
  if (!userDoc || typeof userDoc !== 'object' || !(userDoc.id || userDoc._id)) return null;
  return {
    id: String(userDoc.id || userDoc._id),
    name: userDoc.name,
    status: userDoc.status || 'Active',
  };
}

export function formatWaiterOrder(order) {
  const ts = order.timestampsByStatus || {};
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    participantLabel: order.participantLabel || '',
    source: order.source || 'guest',
    placedByName: order.placedByName || '',
    billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
    billingPartyLabel: order.billingPartyLabel || '',
    status: order.status,
    statusReason: order.statusReason || '',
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
    assignedWaiter: formatWaiterUserRef(order.waiter),
    receivedAt: ts.receivedAt || order.receivedAt || order.createdAt || null,
    readyAt: ts.readyAt || order.readyAt || null,
    servedAt: ts.servedAt || order.servedAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function formatWaiterTable(
  table,
  activeOrder = null,
  openOrders = [],
  session = null,
  sessionOrders = []
) {
  return {
    id: String(table.id || table._id),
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
    openOrders: openOrders.map((order) => ({
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      totalPaise: order.totalPaise,
      noteTag: order.noteTag || null,
      noteText: order.noteText || '',
      participantLabel: order.participantLabel || '',
      source: order.source || 'guest',
      placedByName: order.placedByName || '',
      billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
      billingPartyLabel: order.billingPartyLabel || '',
    })),
    assignedWaiter: formatWaiterUserRef(table.assignedWaiter),
    session: session
      ? {
          ...formatSessionForStaff(session),
          participants: undefined,
          ...summarizeSessionOrders(sessionOrders),
          billingParties: (session.billingParties || []).map((party) => {
            const partyOrders = sessionOrders.filter(
              (o) => String(o.billingPartyId) === String(party.id)
            );
            const summary = summarizeSessionOrders(partyOrders);
            return {
              id: String(party.id),
              partyNumber: party.partyNumber,
              name: partyDisplayName(party),
              kind: party.kind || 'group',
              paymentStatus: partyPaymentStatus(party, summary),
              isPaidLocked: Boolean(party.isPaidLocked),
              orderCount: partyOrders.length,
              totals: summary.totals,
            };
          }),
        }
      : null,
  };
}

function formatAssistanceRequest(reqDoc) {
  return {
    id: String(reqDoc.id || reqDoc._id),
    tableNumber: reqDoc.tableNumber,
    requestType: reqDoc.requestType || 'waiter_assistance',
    message: reqDoc.message || '',
    billName: reqDoc.billingParty?.name || '',
    status: reqDoc.status,
    acknowledgedBy: formatWaiterUserRef(reqDoc.acknowledger),
    acknowledgedAt: reqDoc.acknowledgedAt || null,
    resolvedAt: reqDoc.resolvedAt || null,
    createdAt: reqDoc.createdAt,
  };
}

export async function listWaiterTables({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const cid = String(cafeId);
  const scopedToWaiter = user?.role === 'waiter';
  const uid = user ? String(user.id || user._id) : null;

  const where = {
    cafeId: cid,
    retiredAt: null,
    ...(scopedToWaiter ? { OR: [{ assignedWaiterId: uid }, { assignedWaiterId: null }] } : {}),
  };

  if (query.area !== undefined && String(query.area).trim() !== '') {
    const area = String(query.area).trim();
    if (!TABLE_AREAS.includes(area)) {
      throw createWaiterError(
        `Invalid area "${area}". Allowed values: ${TABLE_AREAS.join(', ')}.`,
        400
      );
    }
    where.area = area;
  }

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const status = String(query.status).trim();
    if (!TABLE_STATUSES.includes(status)) {
      throw createWaiterError(
        `Invalid status "${status}". Allowed values: ${TABLE_STATUSES.join(', ')}.`,
        400
      );
    }
    where.status = status;
  }

  const [tables, total, cafeOpenOrders] = await Promise.all([
    prisma.table.findMany({
      where,
      orderBy: { number: 'asc' },
      skip,
      take: limit,
      include: {
        assignedWaiter: { select: { id: true, name: true, status: true } },
      },
    }),
    prisma.table.count({ where }),
    prisma.order.findMany({
      where: {
        cafeId: cid,
        status: { in: ['new', 'accepted', 'preparing', 'ready', 'served'] },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        tableId: true,
        orderNumber: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        totalPaise: true,
        noteTag: true,
        noteText: true,
        participantLabel: true,
        source: true,
        placedByName: true,
        billingPartyId: true,
        billingPartyLabel: true,
        items: true,
        createdAt: true,
      },
    }),
  ]);

  const activeOrderIds = tables.map((t) => t.activeOrderId).filter(Boolean);
  const openOrderById = new Map(cafeOpenOrders.map((o) => [String(o.id), o]));
  const missingActiveIds = activeOrderIds.filter((id) => !openOrderById.has(String(id)));
  if (missingActiveIds.length > 0) {
    const extraActive = await prisma.order.findMany({
      where: { id: { in: missingActiveIds } },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        items: true,
        createdAt: true,
      },
    });
    for (const o of extraActive) openOrderById.set(String(o.id), o);
  }

  const shownTableIds = new Set(tables.map((table) => String(table.id)));
  const openOrders = cafeOpenOrders.filter((order) => shownTableIds.has(String(order.tableId)));

  const sessionsByTable = await findOpenSessionsByTable(
    cid,
    tables.map((table) => table.id)
  );
  const sessionIds = [...sessionsByTable.values()].map((s) => s.id);
  const sessionOrders = sessionIds.length
    ? await prisma.order.findMany({
        where: {
          cafeId: cid,
          tableSessionId: { in: sessionIds },
          ...STAFF_VISIBLE_PAYMENT_FILTER,
        },
        select: {
          tableSessionId: true,
          billingPartyId: true,
          status: true,
          paymentStatus: true,
          totalPaise: true,
        },
      })
    : [];

  return {
    tables: tables.map((table) => {
      const session = sessionsByTable.get(String(table.id)) || null;
      const activeOrder = table.activeOrderId
        ? openOrderById.get(String(table.activeOrderId)) || null
        : null;
      return formatWaiterTable(
        table,
        activeOrder,
        openOrders.filter((order) => String(order.tableId) === String(table.id)),
        session,
        session
          ? sessionOrders.filter((o) => String(o.tableSessionId) === String(session.id))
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

export async function listWaiterReadyOrders({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const cid = String(cafeId);
  const tableIds = await getWaiterTableIds({ cafeId: cid, user });
  const where = {
    cafeId: cid,
    status: 'ready',
    ...STAFF_VISIBLE_PAYMENT_FILTER,
    ...inScope(tableIds),
  };

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ readyAt: 'asc' }, { createdAt: 'asc' }, { orderNumber: 'asc' }],
      skip,
      take: limit,
      include: { waiter: { select: { id: true, name: true, status: true } } },
    }),
    prisma.order.count({ where }),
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

export async function getWaiterOrderDetails({ cafeId, user, orderNumber }) {
  const parsedNumber = parseOrderNumber(orderNumber);
  const cid = String(cafeId);
  const order = await prisma.order.findFirst({
    where: {
      cafeId: cid,
      orderNumber: parsedNumber,
      ...STAFF_VISIBLE_PAYMENT_FILTER,
    },
    include: { waiter: { select: { id: true, name: true, status: true } } },
  });

  if (!order) {
    throw createWaiterError('Order not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), order.tableId);

  return { order: formatWaiterOrder(order) };
}

export async function serveWaiterOrder({ cafeId, cafeName, user, orderNumber, body = {} }) {
  const parsedNumber = parseOrderNumber(orderNumber);

  if (body?.status !== undefined && String(body.status).trim().toLowerCase() !== 'served') {
    throw createWaiterError('Waiters can only mark ready orders as served.', 403);
  }

  const cid = String(cafeId);
  const existing = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cid, orderNumber: parsedNumber } },
  });

  if (!existing) {
    throw createWaiterError('Order not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), existing.tableId);

  if (existing.paymentMethod === 'razorpay' && existing.paymentStatus !== 'Paid') {
    throw createWaiterError('Cannot serve an unpaid Razorpay order.', 409);
  }

  validateOrderTransition(existing.status, 'served');

  const uid = String(user.id || user._id);
  const updateData = buildOrderStatusUpdateData(existing, 'served', { waiterId: uid });
  const now = new Date();

  const claimed = await prisma.order.updateMany({
    where: {
      id: existing.id,
      cafeId: cid,
      status: 'ready',
      ...STAFF_VISIBLE_PAYMENT_FILTER,
    },
    data: updateData,
  });

  if (claimed.count !== 1) {
    throw createWaiterError(
      'Order was already served or updated concurrently. Please refresh and retry.',
      409
    );
  }

  const updated = await prisma.order.findUnique({
    where: { id: existing.id },
    include: { waiter: { select: { id: true, name: true, status: true } } },
  });

  await prisma.securityEvent.create({
    data: {
      event: `Waiter served order #${updated.orderNumber} (Table ${updated.tableNumber})`,
      action: 'waiter.order.served',
      userId: uid,
      userName: user.name,
      cafeId: cid,
      workspaceName: cafeName || 'Cafe workspace',
      orderId: updated.id,
      orderNumber: updated.orderNumber,
      tableNumber: updated.tableNumber,
      previousStatus: 'ready',
      newStatus: 'served',
      occurredAt: now,
    },
  });

  emitOrderStatusUpdated({
    cafeId: cid,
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

export async function listWaiterAssistance({ cafeId, user, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 50);
  const cid = String(cafeId);
  const where = {
    cafeId: cid,
    ...inScope(await getWaiterTableIds({ cafeId: cid, user })),
  };

  if (query.status !== undefined && String(query.status).trim() !== '') {
    const status = String(query.status).trim().toLowerCase();
    if (!ASSISTANCE_STATUSES.includes(status)) {
      throw createWaiterError(
        `Invalid assistance status "${status}". Allowed values: ${ASSISTANCE_STATUSES.join(', ')}.`,
        400
      );
    }
    where.status = status;
  } else {
    where.OR = [
      { status: 'pending' },
      {
        status: 'acknowledged',
        acknowledgedAt: { gte: new Date(Date.now() - ACKNOWLEDGED_VISIBLE_MS) },
      },
    ];
  }

  const [requests, total] = await Promise.all([
    prisma.assistanceRequest.findMany({
      where,
      orderBy: [{ status: 'desc' }, { createdAt: 'asc' }],
      skip,
      take: limit,
      include: {
        acknowledger: { select: { id: true, name: true, status: true } },
        billingParty: { select: { name: true } },
      },
    }),
    prisma.assistanceRequest.count({ where }),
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

export async function acknowledgeWaiterAssistance({ cafeId, cafeName, user, requestId }) {
  const rawId = String(requestId || '').trim();
  if (!isValidId(rawId)) {
    throw createWaiterError('Invalid assistance request ID.', 400);
  }

  const cid = String(cafeId);
  const existing = await prisma.assistanceRequest.findFirst({
    where: { id: rawId, cafeId: cid },
  });

  if (!existing) {
    throw createWaiterError('Assistance request not found.', 404);
  }
  assertTableInScope(await getWaiterTableIds({ cafeId: cid, user }), existing.tableId);

  if (existing.status !== 'pending') {
    throw createWaiterError('Assistance request has already been acknowledged or resolved.', 409);
  }

  const now = new Date();
  const uid = String(user.id || user._id);
  const claimed = await prisma.assistanceRequest.updateMany({
    where: {
      id: existing.id,
      cafeId: cid,
      status: 'pending',
    },
    data: {
      status: 'acknowledged',
      acknowledgedBy: uid,
      acknowledgedAt: now,
    },
  });

  if (claimed.count !== 1) {
    throw createWaiterError('Assistance request was already acknowledged concurrently.', 409);
  }

  const updated = await prisma.assistanceRequest.findUnique({
    where: { id: existing.id },
    include: {
      acknowledger: { select: { id: true, name: true, status: true } },
      billingParty: { select: { name: true, tableSessionId: true } },
    },
  });

  await prisma.securityEvent.create({
    data: {
      event: `Waiter acknowledged assistance request for Table ${updated.tableNumber}`,
      action: 'waiter.assistance.acknowledged',
      userId: uid,
      userName: user.name,
      cafeId: cid,
      workspaceName: cafeName || 'Cafe workspace',
      assistanceRequestId: updated.id,
      tableNumber: updated.tableNumber,
      previousStatus: 'pending',
      newStatus: 'acknowledged',
      occurredAt: now,
    },
  });

  emitAssistanceAcknowledged({
    cafeId: cid,
    request: updated,
  });

  return {
    request: formatAssistanceRequest(updated),
  };
}

export async function getWaiterStats({ cafeId, user, now = new Date() }) {
  const cid = String(cafeId);
  const tableIds = await getWaiterTableIds({ cafeId: cid, user });
  const tablesFilter = inScope(tableIds, 'id');
  const ordersFilter = inScope(tableIds);
  const cafe = await getCafeBasics(cid);
  const { timeZone, start, end } = getDayBoundsInTimezone(cafe?.timezone, now);

  const [
    totalTables,
    occupiedTables,
    availableTables,
    readyOrdersCount,
    ordersServedTodayCount,
    pendingAssistanceCount,
  ] = await Promise.all([
    prisma.table.count({ where: { cafeId: cid, retiredAt: null, ...tablesFilter } }),
    prisma.table.count({ where: { cafeId: cid, retiredAt: null, status: 'Occupied', ...tablesFilter } }),
    prisma.table.count({ where: { cafeId: cid, retiredAt: null, status: 'Available', ...tablesFilter } }),
    prisma.order.count({
      where: {
        cafeId: cid,
        status: 'ready',
        ...STAFF_VISIBLE_PAYMENT_FILTER,
        ...ordersFilter,
      },
    }),
    prisma.order.count({
      where: {
        cafeId: cid,
        status: { in: ['served', 'completed'] },
        servedAt: { gte: start, lte: end },
        ...STAFF_VISIBLE_PAYMENT_FILTER,
        ...ordersFilter,
      },
    }),
    prisma.assistanceRequest.count({
      where: {
        cafeId: cid,
        status: 'pending',
        ...ordersFilter,
      },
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
