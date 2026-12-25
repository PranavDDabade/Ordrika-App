import mongoose from 'mongoose';
import { TableSession } from '../models/TableSession.js';
import { Table } from '../models/Table.js';
import { Order } from '../models/Order.js';
import { Counter } from '../models/Counter.js';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { UpiPayment } from '../models/UpiPayment.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import {
  emitTableParticipantJoined,
  emitTableSessionClosed,
  emitTableSessionUpdated,
  emitTableStatusUpdated,
} from '../socket/socketEvents.js';

// A session nobody has used for this long belongs to guests who left without staff closing it
export const TABLE_SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
// Generous for a big group, small enough that one QR photo cannot flood a session
export const MAX_SESSION_PARTICIPANTS = 30;
const OPEN_STATUSES = ['active', 'closing'];
const TERMINAL_ORDER_STATUSES = ['completed', 'cancelled', 'rejected'];
// Orders that never needed paying, or were paid or refunded
const SETTLED_PAYMENT_STATUSES = ['Paid', 'Refunded', 'Partially refunded'];

function sessionError(message, statusCode, code, details) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  if (details) err.details = details;
  return err;
}

/** Thrown when a phone's participant credential no longer opens a session (closed or unknown). */
export function sessionEndedError() {
  return sessionError(
    'Your table session has ended. Scan the table QR code again to start a new one.',
    401,
    'TABLE_SESSION_ENDED'
  );
}

export function participantLabel(session, participant) {
  if (!participant) return '';
  if (participant.displayName) return participant.displayName;
  const index = (session.participants || []).findIndex(
    (p) => p.participantId === participant.participantId
  );
  return `Guest ${index >= 0 ? index + 1 : (session.participants || []).length + 1}`;
}

/** What a guest's phone may see about its session: no other guests' identities or orders. */
export function formatSessionForGuest(session, participant = null) {
  return {
    number: session.number,
    status: session.status,
    tableNumber: session.tableNumber,
    startedAt: session.startedAt,
    participantCount: (session.participants || []).length,
    ...(participant
      ? {
          participant: {
            participantId: participant.participantId,
            label: participantLabel(session, participant),
            displayName: participant.displayName || '',
            joinedAt: participant.joinedAt,
          },
        }
      : {}),
  };
}

export function formatSessionForStaff(session) {
  if (!session) return null;
  return {
    sessionId: String(session._id),
    number: session.number,
    status: session.status,
    tableNumber: session.tableNumber,
    startedAt: session.startedAt,
    closeRequestedAt: session.closeRequestedAt || null,
    participantCount: (session.participants || []).length,
    participants: (session.participants || []).map((p) => ({
      participantId: p.participantId,
      label: participantLabel(session, p),
      joinedAt: p.joinedAt,
    })),
    orderCount: session.orderCount || 0,
  };
}

function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  // Letters, numbers, spaces and simple punctuation only; it is shown to staff
  return raw
    .replace(/[^\p{L}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function findOpenSession({ cafeId, tableId }, dbSession = null) {
  return TableSession.findOne({ cafeId, tableId, isOpen: true }).session(dbSession);
}

async function nextSessionNumber(cafeId) {
  const counter = await Counter.findOneAndUpdate(
    { cafeId, name: 'tableSession' },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return counter.seq;
}

/**
 * Returns the table's open session, starting one if there is none. Safe under simultaneous
 * first scans: the unique partial index lets exactly one insert win, and the others read it.
 */
export async function getOrOpenSession({ cafe, table }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await findOpenSession({ cafeId: cafe._id, tableId: table._id });
    if (existing) {
      const idleFor = Date.now() - new Date(existing.lastActivityAt || existing.startedAt).getTime();
      const tableIsFree = !table.activeOrderId;
      if (idleFor > TABLE_SESSION_IDLE_MS && tableIsFree) {
        await closeSessionRecord(existing, { reason: 'expired' });
        continue;
      }
      return { session: existing, created: false };
    }

    const number = await nextSessionNumber(cafe._id);
    try {
      const now = new Date();
      const created = await TableSession.create({
        cafeId: cafe._id,
        tableId: table._id,
        tableNumber: table.number,
        number,
        status: 'active',
        isOpen: true,
        startedAt: now,
        lastActivityAt: now,
      });
      emitTableSessionUpdated({ cafeId: cafe._id, tableId: table._id, session: created });
      return { session: created, created: true };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // Another phone opened it a moment earlier: join that one
    }
  }
  throw sessionError('Could not open the table session. Please try again.', 503);
}

/** Finds the participant a raw credential belongs to in this table's open session, or nulls. */
export async function resolveParticipant({ cafe, table, rawParticipantToken }) {
  const raw = typeof rawParticipantToken === 'string' ? rawParticipantToken.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(raw)) return { session: null, participant: null };
  const tokenHash = TableSession.hashParticipantToken(raw);
  const session = await TableSession.findOne({
    cafeId: cafe._id,
    tableId: table._id,
    isOpen: true,
    'participants.tokenHash': tokenHash,
  }).select('+participants.tokenHash');
  if (!session) return { session: null, participant: null };
  const participant = session.participants.find((p) => p.tokenHash === tokenHash) || null;
  return { session, participant };
}

/**
 * POST /api/public/:cafeSlug/table-session/join
 * A phone that scanned the table QR joins the open session (starting it if needed). A phone that
 * already belongs to the session gets the same identity back; a credential from an earlier,
 * closed session never reaches the new one: that phone joins as a new participant instead.
 */
export async function joinTableSession({ cafe, table, rawParticipantToken, displayName }) {
  const name = normalizeDisplayName(displayName);

  const known = await resolveParticipant({ cafe, table, rawParticipantToken });
  if (known.session && known.participant) {
    const $set = {
      'participants.$.lastSeenAt': new Date(),
      lastActivityAt: new Date(),
      ...(name ? { 'participants.$.displayName': name } : {}),
    };
    const updated = await TableSession.findOneAndUpdate(
      {
        _id: known.session._id,
        isOpen: true,
        'participants.participantId': known.participant.participantId,
      },
      { $set },
      { new: true }
    );
    if (updated) {
      const participant = updated.participants.find(
        (p) => p.participantId === known.participant.participantId
      );
      return {
        session: updated,
        participant,
        participantToken: null,
        rejoined: true,
      };
    }
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { session } = await getOrOpenSession({ cafe, table });
    if (session.status !== 'active') {
      throw sessionError(
        'Staff are closing this table. Please ask them if you would like to order.',
        409,
        'TABLE_SESSION_CLOSING'
      );
    }

    const credential = TableSession.generateParticipantCredential();
    const now = new Date();
    const updated = await TableSession.findOneAndUpdate(
      {
        _id: session._id,
        isOpen: true,
        status: 'active',
        [`participants.${MAX_SESSION_PARTICIPANTS - 1}`]: { $exists: false },
      },
      {
        $push: {
          participants: {
            participantId: credential.participantId,
            tokenHash: credential.tokenHash,
            displayName: name,
            joinedAt: now,
            lastSeenAt: now,
          },
        },
        $set: { lastActivityAt: now },
      },
      { new: true }
    );

    if (updated) {
      const participant = updated.participants.find(
        (p) => p.participantId === credential.participantId
      );
      emitTableParticipantJoined({
        cafeId: cafe._id,
        tableId: table._id,
        session: updated,
        participant,
      });
      return {
        session: updated,
        participant,
        participantToken: credential.rawToken,
        rejoined: false,
      };
    }

    const current = await TableSession.findById(session._id).lean();
    if (current?.isOpen && current.status === 'active') {
      throw sessionError(
        'This table already has the most phones that can join. Please ask a staff member.',
        409,
        'TABLE_SESSION_FULL'
      );
    }
    // Closed or closing in the meantime: try again against the table's current session
  }
  throw sessionError('Could not join the table session. Please try again.', 503);
}

/**
 * Which session (and guest) a new order belongs to. With a participant credential the order
 * goes to that guest's session, which must still be open; without one (older app versions) it
 * goes to the table's open session with no guest attached.
 */
export async function resolveOrderSession({ cafe, table, rawParticipantToken }) {
  const hasToken = typeof rawParticipantToken === 'string' && rawParticipantToken.trim() !== '';
  if (hasToken) {
    const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken });
    if (!session || !participant) throw sessionEndedError();
    if (session.status !== 'active') {
      throw sessionError(
        'Staff are closing this table, so it is not taking new orders.',
        409,
        'TABLE_SESSION_CLOSING'
      );
    }
    return {
      session,
      participantId: participant.participantId,
      participantLabel: participantLabel(session, participant),
    };
  }

  const { session } = await getOrOpenSession({ cafe, table });
  if (session.status !== 'active') {
    throw sessionError(
      'Staff are closing this table, so it is not taking new orders.',
      409,
      'TABLE_SESSION_CLOSING'
    );
  }
  return { session, participantId: null, participantLabel: '' };
}

/**
 * Counts an order against its session inside the order's transaction. Fails if the session
 * closed in the meantime, so no order is ever attached to a closed session.
 */
export async function recordSessionOrder(sessionId, dbSession) {
  const result = await TableSession.updateOne(
    { _id: sessionId, isOpen: true, status: 'active' },
    { $inc: { orderCount: 1 }, $set: { lastActivityAt: new Date() } },
    { session: dbSession }
  );
  if (result.matchedCount === 0) {
    throw sessionError(
      'This table session just closed. Scan the table QR code again to order.',
      409,
      'TABLE_SESSION_ENDED'
    );
  }
}

/** Closes one session record (atomically, once) and tells staff and the guests' phones. */
async function closeSessionRecord(session, { reason, user = null, overrideReason = '' }, dbSession = null) {
  const closed = await TableSession.findOneAndUpdate(
    { _id: session._id, isOpen: true },
    {
      $set: {
        status: 'closed',
        closedAt: new Date(),
        closeReason: reason,
        overrideReason: overrideReason || '',
        closedBy: {
          userId: user?._id || null,
          name: user?.name || '',
          role: user?.role || '',
        },
      },
      $unset: { isOpen: 1 },
    },
    { new: true, ...(dbSession ? { session: dbSession } : {}) }
  );
  if (closed) {
    emitTableSessionClosed({ cafeId: closed.cafeId, tableId: closed.tableId, session: closed });
  }
  return closed;
}

/**
 * Closes the table's open session, if any, after the caller has already handled its orders:
 * staff cleared the table, the last order was completed, or the table was freed by hand.
 */
export async function closeOpenSessionForTable({ cafeId, tableId, reason, user = null }, dbSession = null) {
  const session = await findOpenSession({ cafeId, tableId }, dbSession);
  if (!session) return null;
  return closeSessionRecord(session, { reason, user }, dbSession);
}

/** Everything that keeps a session from closing normally. Empty when it can close. */
export async function findCloseBlockers(session) {
  const orders = await Order.find({ cafeId: session.cafeId, tableSessionId: session._id })
    .select('orderNumber status paymentMethod paymentStatus totalPaise participantLabel upi')
    .lean();

  const blockers = [];
  for (const order of orders) {
    const unpaidOnline =
      order.paymentMethod === 'razorpay' && order.paymentStatus !== 'Paid' && order.status === 'new';
    // An online order nobody paid for never reached the kitchen and expires by itself
    if (unpaidOnline) continue;

    if (!TERMINAL_ORDER_STATUSES.includes(order.status)) {
      blockers.push({
        type: 'order_open',
        orderNumber: order.orderNumber,
        status: order.status,
        participantLabel: order.participantLabel || '',
        message: `Order #${order.orderNumber} is still ${order.status}.`,
      });
      continue;
    }
    const needsPayment = !['cancelled', 'rejected'].includes(order.status);
    if (needsPayment && !SETTLED_PAYMENT_STATUSES.includes(order.paymentStatus)) {
      blockers.push({
        type: 'payment_pending',
        orderNumber: order.orderNumber,
        participantLabel: order.participantLabel || '',
        amountPaise: order.totalPaise,
        message: `Order #${order.orderNumber} is not paid yet.`,
      });
    }
  }

  const [openUpiClaims, openRequests] = await Promise.all([
    UpiPayment.countDocuments({
      cafeId: session.cafeId,
      status: 'claimed',
      orderIds: { $in: orders.map((o) => o._id) },
    }),
    AssistanceRequest.countDocuments({
      cafeId: session.cafeId,
      tableId: session.tableId,
      status: { $in: ['pending', 'acknowledged'] },
      createdAt: { $gte: session.startedAt },
    }),
  ]);
  if (openUpiClaims > 0) {
    blockers.push({
      type: 'upi_unchecked',
      count: openUpiClaims,
      message: 'A UPI payment is waiting for staff to check it.',
    });
  }
  if (openRequests > 0) {
    blockers.push({
      type: 'assistance_open',
      count: openRequests,
      message: 'A waiter call from this table is still open.',
    });
  }
  return blockers;
}

async function loadStaffTable({ cafeId, user, tableId }) {
  if (!mongoose.Types.ObjectId.isValid(String(tableId || ''))) {
    throw sessionError('Invalid table ID.', 400);
  }
  const table = await Table.findOne({ _id: tableId, cafeId });
  if (!table) throw sessionError('Table not found.', 404);
  // Imported lazily: waiterService depends on modules that import this one
  const { assertTableInScope, getWaiterTableIds } = await import('./waiterService.js');
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), table._id);
  return table;
}

async function auditSession({ cafeId, cafeName, user, table, action, reason = '', newStatus = '' }) {
  await SecurityEvent.create({
    event: 'table_session',
    userId: user?._id || null,
    userName: user?.name || 'Staff',
    cafeId,
    workspaceName: cafeName || 'Cafe workspace',
    occurredAt: new Date(),
    action,
    tableNumber: table.number,
    newStatus,
    reason: String(reason || '').slice(0, 300),
  });
}

/**
 * GET /api/waiter/tables/:tableId/session
 * The table's open session with every order in it, which guest placed each, and the money.
 */
export async function getStaffTableSession({ cafeId, user, tableId }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table._id });
  if (!session) return { table: { tableId: String(table._id), number: table.number }, session: null };

  const orders = await Order.find({ cafeId, tableSessionId: session._id })
    .sort({ createdAt: 1 })
    .select(
      'orderNumber status paymentMethod paymentStatus totalPaise participantId participantLabel items createdAt upi'
    )
    .lean();
  // Unpaid online orders never reached the kitchen, so staff do not see them
  const visible = orders.filter(
    (o) => o.paymentMethod === 'pay_at_counter' || SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus)
  );
  const blockers = await findCloseBlockers(session);
  return {
    table: { tableId: String(table._id), number: table.number },
    session: {
      ...formatSessionForStaff(session),
      ...summarizeSessionOrders(visible),
      orders: visible.map((o) => ({
        orderNumber: o.orderNumber,
        status: o.status,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        upiStatus: o.upi?.status || 'none',
        totalPaise: o.totalPaise,
        participantId: o.participantId || null,
        participantLabel: o.participantLabel || '',
        createdAt: o.createdAt,
        items: (o.items || []).map((i) => ({ name: i.nameSnapshot, quantity: i.quantity })),
      })),
      canClose: blockers.length === 0,
      blockers,
    },
  };
}

/** Counts and money for a session's orders (cancelled and rejected orders do not count). */
export function summarizeSessionOrders(orders = []) {
  const counted = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const totalPaise = counted.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const paidPaise = counted
    .filter((o) => SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus))
    .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const byStatus = (statuses) => orders.filter((o) => statuses.includes(o.status)).length;
  return {
    totals: {
      totalPaise,
      paidPaise,
      outstandingPaise: Math.max(0, totalPaise - paidPaise),
    },
    counts: {
      pending: byStatus(['new', 'accepted']),
      preparing: byStatus(['preparing']),
      ready: byStatus(['ready']),
      served: byStatus(['served']),
      completed: byStatus(['completed']),
    },
    paymentStatus:
      totalPaise === 0 ? 'none' : paidPaise >= totalPaise ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid',
  };
}

/** Frees the table once no open order holds it, so the next guests start fresh. */
async function freeTableIfIdle({ cafeId, table }) {
  const openOrder = await Order.exists({
    cafeId,
    tableId: table._id,
    status: { $nin: TERMINAL_ORDER_STATUSES },
    $or: [{ paymentMethod: 'pay_at_counter' }, { paymentStatus: 'Paid' }],
  });
  if (openOrder) return null;
  const freed = await Table.findOneAndUpdate(
    { _id: table._id, cafeId },
    { $set: { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() } },
    { new: true }
  );
  if (freed) emitTableStatusUpdated({ cafeId, table: freed });
  return freed;
}

/**
 * POST /api/waiter/tables/:tableId/session/close
 * Closes the session once every order is finished and paid, no UPI payment is waiting to be
 * checked and no waiter call is open. Owners and managers may close it anyway (override) with a
 * reason, which is written to the audit log; waiters may not.
 */
export async function staffCloseTableSession({ cafeId, cafeName, user, tableId, body = {} }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table._id });
  if (!session) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');

  const override = body?.override === true;
  const overrideReason = String(body?.reason || '').trim();
  const blockers = await findCloseBlockers(session);

  if (blockers.length > 0 && !override) {
    throw sessionError(
      'This table cannot close yet.',
      409,
      'TABLE_SESSION_HAS_BLOCKERS',
      { blockers }
    );
  }
  if (override) {
    if (!['owner', 'manager'].includes(user?.role)) {
      throw sessionError('Only an owner or manager can close a table that still has open items.', 403);
    }
    if (overrideReason.length < 3) {
      throw sessionError('Give a reason for closing the table anyway.', 400);
    }
  }

  const closed = await closeSessionRecord(session, {
    reason: override && blockers.length > 0 ? 'override' : 'staff',
    user,
    overrideReason: override ? overrideReason : '',
  });
  if (!closed) throw sessionError('This table session was already closed.', 409, 'NO_OPEN_SESSION');

  if (override) {
    // Guests are gone: their waiter calls must not follow the next group
    await AssistanceRequest.updateMany(
      { cafeId, tableId: table._id, status: { $in: ['pending', 'acknowledged'] } },
      { $set: { status: 'resolved', resolvedAt: new Date() } }
    );
  }
  await freeTableIfIdle({ cafeId, table });

  await auditSession({
    cafeId,
    cafeName,
    user,
    table,
    action: override && blockers.length > 0 ? 'table.session.override_closed' : 'table.session.closed',
    newStatus: 'closed',
    reason:
      override && blockers.length > 0
        ? `${overrideReason} | open: ${blockers.map((b) => b.message).join(' ')}`
        : `Session ${closed.number}`,
  });

  return { session: formatSessionForStaff(closed), closeReason: closed.closeReason, blockers };
}

/**
 * POST /api/waiter/tables/:tableId/session/closing  { closing: true | false }
 * "Last orders": stops new orders and new phones joining while the group settles up, and tells
 * the guests' phones. Sending closing: false lets the table order again.
 */
export async function setTableSessionClosing({ cafeId, cafeName, user, tableId, body = {} }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const closing = body?.closing !== false;
  const updated = await TableSession.findOneAndUpdate(
    { cafeId, tableId: table._id, isOpen: true, status: closing ? 'active' : 'closing' },
    closing
      ? { $set: { status: 'closing', closeRequestedAt: new Date() } }
      : { $set: { status: 'active', closeRequestedAt: null, lastActivityAt: new Date() } },
    { new: true }
  );
  if (!updated) {
    const open = await findOpenSession({ cafeId, tableId: table._id });
    if (!open) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');
    return { session: formatSessionForStaff(open) };
  }
  emitTableSessionUpdated({ cafeId, tableId: table._id, session: updated, closeRequested: closing });
  await auditSession({
    cafeId,
    cafeName,
    user,
    table,
    action: closing ? 'table.session.close_requested' : 'table.session.reopened',
    newStatus: updated.status,
    reason: `Session ${updated.number}`,
  });
  return { session: formatSessionForStaff(updated) };
}

/** The open session of each given table, keyed by table id (for table lists). */
export async function findOpenSessionsByTable(cafeId, tableIds) {
  if (!tableIds?.length) return new Map();
  const sessions = await TableSession.find({
    cafeId,
    tableId: { $in: tableIds },
    isOpen: true,
  }).lean();
  return new Map(sessions.map((s) => [String(s.tableId), s]));
}

export { OPEN_STATUSES as TABLE_SESSION_OPEN_STATUSES };
