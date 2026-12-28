import {
  PLATFORM_ADMIN_ROOM,
  PLATFORM_SUPPORT_ROOM,
  getAdminRoom,
  getAuthorizedStaffRooms,
  getBillingPartyRoom,
  getCustomerMenuRoom,
  getKitchenRoom,
  getOrderRoom,
  getParticipantRoom,
  getStaffSessionRoom,
  getStaffUserRoom,
  getSubscriptionRoom,
  getTableSessionRoom,
  getTableRoom,
  getWaiterRoom,
  getWaiterUserRoom,
} from './socketRooms.js';
import { prisma } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { evaluateSubscription } from '../services/subscription/subscriptionAccessService.js';

let ioInstance = null;
let customEmitterOverride = null;

export function setSocketServer(io) {
  ioInstance = io;
}

export function getSocketServer() {
  return ioInstance;
}

export function setSocketEmitterOverride(fn) {
  customEmitterOverride = typeof fn === 'function' ? fn : null;
}

function safeEmitToRoom(room, eventName, payload) {
  try {
    if (customEmitterOverride) {
      customEmitterOverride(room, eventName, payload);
      return;
    }
    if (!ioInstance) return;
    ioInstance.to(room).emit(eventName, payload);
  } catch (err) {
    // Never fail a committed DB/REST operation due to socket delivery failure
    console.error(`[socket] Delivery error for ${eventName} -> ${room}:`, err.message);
  }
}

/**
 * Closes the live connection of staff whose sign-in just ended: one sign-in, one person, or a
 * whole cafe (every staff screen joins the cafe's subscription room). Call after the change is
 * saved, so the screen's next check is refused.
 */
export function disconnectStaffSockets({ sessionId, userId, cafeId }) {
  try {
    const room = sessionId
      ? getStaffSessionRoom(sessionId)
      : userId
        ? getStaffUserRoom(userId)
        : getSubscriptionRoom(cafeId);
    ioInstance?.in(room).disconnectSockets();
  } catch (err) {
    console.error('[socket] Could not disconnect staff:', err.message);
  }
}

function isKitchenVisiblePayment(order) {
  return (
    order.paymentMethod === 'pay_at_counter' ||
    (order.paymentMethod === 'razorpay' &&
      ['Paid', 'Partially refunded', 'Refunded'].includes(order.paymentStatus))
  );
}

function serializeOrderItems(items = []) {
  return items.map((item) => ({
    name: item.nameSnapshot || item.name || '',
    quantity: item.quantity,
    selectedAddOns: (item.selectedAddOns || []).map((a) => ({
      id: a.id,
      label: a.label,
    })),
    specialInstructions: item.specialInstructions || '',
  }));
}

export function serializeOrderCreatedPayload(order) {
  return {
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    tableNumber: order.tableNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt ? new Date(order.createdAt).toISOString() : new Date().toISOString(),
    items: serializeOrderItems(order.items),
    // Which guest and billing party at the table placed it; never contact details
    participantLabel: order.participantLabel || '',
    source: order.source || 'guest',
    tableSessionId: order.tableSessionId ? String(order.tableSessionId) : null,
    billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
    billingPartyLabel: order.billingPartyLabel || '',
  };
}

export function serializeOrderStatusPayload(order, previousStatus) {
  return {
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    tableNumber: order.tableNumber,
    previousStatus,
    participantLabel: order.participantLabel || '',
    status: order.status,
    statusReason: order.statusReason || '',
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    updatedAt: order.updatedAt ? new Date(order.updatedAt).toISOString() : new Date().toISOString(),
  };
}

/**
 * Waiter events for one table go to the waiter assigned to it, or to every waiter when the
 * table has nobody assigned. Looked up at send time, so a reassignment applies at once.
 */
function emitToTableWaiters(cafeId, tableId, eventName, payload) {
  const send = (room) => safeEmitToRoom(room, eventName, payload);
  const tid = tableId ? String(tableId) : '';
  const cid = cafeId ? String(cafeId) : '';
  if (!tid || !isValidId(tid) || !isValidId(cid)) {
    send(getWaiterRoom(cafeId));
    return;
  }
  prisma.table
    .findFirst({
      where: { id: tid, cafeId: cid },
      select: { assignedWaiterId: true },
    })
    .then((table) =>
      send(
        table?.assignedWaiterId
          ? getWaiterUserRoom(cafeId, table.assignedWaiterId)
          : getWaiterRoom(cafeId)
      )
    )
    .catch((err) => {
      console.error(`[socket] Waiter routing failed for ${eventName}:`, err.message);
      send(getWaiterRoom(cafeId));
    });
}

/** Takeaway and counter orders have no table, so no waiter is told about them. */
function emitToOrderWaiters(cafeId, order, eventName, payload) {
  if (order.orderType && order.orderType !== 'dine_in') return;
  emitToTableWaiters(cafeId, order.tableId, eventName, payload);
}

export function emitOrderCreated({ cafeId, order }) {
  const payload = serializeOrderCreatedPayload(order);
  // Staff screens also show who took the order; guests don't need the name
  const staffPayload = { ...payload, placedByName: order.placedByName || '' };
  // The guest's other phones/tabs in the session follow this order from now on. They join the
  // order room (server-side) instead of getting a second copy of each event.
  if (order.tableSessionId && ioInstance && !customEmitterOverride) {
    try {
      if (order.participantId) {
        ioInstance
          .in(getParticipantRoom(cafeId, order.tableSessionId, order.participantId))
          .socketsJoin(getOrderRoom(cafeId, order.orderNumber));
      }
      if (order.billingPartyId) {
        ioInstance
          .in(getBillingPartyRoom(cafeId, order.tableSessionId, order.billingPartyId))
          .socketsJoin(getOrderRoom(cafeId, order.orderNumber));
      }
    } catch (err) {
      console.error('[socket] Participant order join failed:', err.message);
    }
  }
  safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'order:created', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'order:created', staffPayload);

  // Payment visibility: unpaid Razorpay orders MUST NOT appear in kitchen queue.
  // A counter sale handed over on the spot leaves nothing to prepare.
  if (isKitchenVisiblePayment(order) && order.status !== 'completed') {
    safeEmitToRoom(getKitchenRoom(cafeId), 'kitchen:order_created', staffPayload);
  }
}

export function emitOrderStatusUpdated({ cafeId, order, previousStatus }) {
  const payload = serializeOrderStatusPayload(order, previousStatus);

  safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'order:status_updated', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'order:status_updated', payload);

  if (isKitchenVisiblePayment(order)) {
    safeEmitToRoom(getKitchenRoom(cafeId), 'kitchen:order_updated', payload);
    safeEmitToRoom(getKitchenRoom(cafeId), 'order:status_updated', payload);
  }

  if (order.status === 'ready' && isKitchenVisiblePayment(order)) {
    const readyPayload = {
      ...payload,
      items: serializeOrderItems(order.items),
    };
    emitToOrderWaiters(cafeId, order, 'waiter:ready_order_created', readyPayload);
    emitToOrderWaiters(cafeId, order, 'order:waiter_notified', readyPayload);
  }

  // Ready, served, completed and cancelled orders have their own waiter events below and above
  if (['accepted', 'preparing', 'rejected'].includes(order.status) && isKitchenVisiblePayment(order)) {
    emitToOrderWaiters(cafeId, order, 'order:status_updated', payload);
  }

  if (order.status === 'served') {
    emitToOrderWaiters(cafeId, order, 'waiter:order_served', payload);
  }

  if (order.status === 'completed') {
    safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'order:completed', payload);
    safeEmitToRoom(getAdminRoom(cafeId), 'order:completed', payload);
    safeEmitToRoom(getKitchenRoom(cafeId), 'order:completed', payload);
    emitToOrderWaiters(cafeId, order, 'order:completed', payload);
  }

  if (order.status === 'cancelled') {
    safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'order:cancelled', payload);
    safeEmitToRoom(getAdminRoom(cafeId), 'order:cancelled', payload);
    if (isKitchenVisiblePayment(order)) {
      safeEmitToRoom(getKitchenRoom(cafeId), 'order:cancelled', payload);
    }
    emitToOrderWaiters(cafeId, order, 'order:cancelled', payload);
  }

  if (order.status === 'rejected') {
    safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'order:rejected', payload);
    safeEmitToRoom(getAdminRoom(cafeId), 'order:rejected', payload);
    if (isKitchenVisiblePayment(order)) {
      safeEmitToRoom(getKitchenRoom(cafeId), 'order:rejected', payload);
    }
  }
}

/** Tickets still on the kitchen screen say whether the order is paid. */
function emitPaidToKitchen(cafeId, order) {
  if (!['new', 'accepted', 'preparing', 'ready'].includes(order.status)) return;
  safeEmitToRoom(getKitchenRoom(cafeId), 'kitchen:order_updated', serializeOrderStatusPayload(order, order.status));
}

export function emitPaymentCaptured({ cafeId, order, payment, newlyPaid = false }) {
  const payload = {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    status: 'captured',
    paymentStatus: order.paymentStatus,
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    capturedAt: payment.capturedAt
      ? new Date(payment.capturedAt).toISOString()
      : new Date().toISOString(),
  };

  safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'payment:captured', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'payment:captured', payload);

  // When a Razorpay order transitions to Paid, it becomes eligible for kitchen queue!
  if (newlyPaid && order.paymentMethod === 'razorpay') {
    const orderPayload = serializeOrderCreatedPayload(order);
    if (['new', 'accepted', 'preparing', 'ready'].includes(order.status)) {
      safeEmitToRoom(getKitchenRoom(cafeId), 'kitchen:order_created', orderPayload);
    }
    if (order.status === 'ready') {
      emitToOrderWaiters(cafeId, order, 'waiter:ready_order_created', orderPayload);
    }
  } else {
    emitPaidToKitchen(cafeId, order);
  }
}

export function emitPaymentFailed({ cafeId, order, payment }) {
  const payload = {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    status: 'failed',
    paymentStatus: order.paymentStatus,
    failureCode: payment.failureCode || 'PAYMENT_FAILED',
    failedAt: payment.failedAt ? new Date(payment.failedAt).toISOString() : new Date().toISOString(),
  };

  safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'payment:failed', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'payment:failed', payload);
}

export function emitRefundUpdated({ cafeId, order }) {
  const payload = {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    refundStatus: order.refundStatus,
    paymentStatus: order.paymentStatus,
    updatedAt: new Date().toISOString(),
  };
  safeEmitToRoom(getOrderRoom(cafeId, order.orderNumber), 'payment:refund_updated', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'payment:refund_updated', payload);
}

/** The answer to a waiter call goes only to the group that called, not to the whole table. */
function emitToCallingGuests(cafeId, request, eventName, payload) {
  const room = request.billingParty
    ? getBillingPartyRoom(cafeId, request.billingParty.tableSessionId, request.billingPartyId)
    : getTableRoom(cafeId, request.tableNumber);
  safeEmitToRoom(room, eventName, {
    ...payload,
    billingPartyId: request.billingParty ? String(request.billingPartyId) : null,
  });
}

export function emitAssistanceCreated({ cafeId, request }) {
  const payload = {
    requestId: String(request.id || request._id),
    tableNumber: request.tableNumber,
    requestType: request.requestType || 'waiter_assistance',
    message: request.message || '',
    status: request.status,
    createdAt: request.createdAt ? new Date(request.createdAt).toISOString() : new Date().toISOString(),
  };

  emitToTableWaiters(cafeId, request.tableId, 'waiter:assistance_created', payload);
  safeEmitToRoom(getAdminRoom(cafeId), 'waiter:assistance_created', payload);
}

export function emitAssistanceAcknowledged({ cafeId, request }) {
  const payload = {
    requestId: String(request.id || request._id),
    tableNumber: request.tableNumber,
    requestType: request.requestType || 'waiter_assistance',
    status: request.status,
    acknowledgedAt: request.acknowledgedAt
      ? new Date(request.acknowledgedAt).toISOString()
      : new Date().toISOString(),
  };

  safeEmitToRoom(getAdminRoom(cafeId), 'waiter:assistance_acknowledged', payload);
  emitToTableWaiters(cafeId, request.tableId, 'waiter:assistance_acknowledged', payload);
  emitToCallingGuests(cafeId, request, 'waiter:assistance_acknowledged', payload);
}

export function emitAssistanceResolved({ cafeId, request }) {
  const payload = {
    requestId: String(request.id || request._id),
    tableNumber: request.tableNumber,
    requestType: request.requestType || 'waiter_assistance',
    status: request.status,
    resolvedAt: new Date(request.resolvedAt || Date.now()).toISOString(),
  };
  safeEmitToRoom(getAdminRoom(cafeId), 'waiter:assistance_resolved', payload);
  emitToTableWaiters(cafeId, request.tableId, 'waiter:assistance_resolved', payload);
  emitToCallingGuests(cafeId, request, 'waiter:assistance_resolved', payload);
}

export function emitTableStatusUpdated({ cafeId, table }) {
  const payload = {
    tableId: String(table.id || table._id),
    tableNumber: table.number,
    status: table.status,
    area: table.area,
    activeOrderId: table.activeOrderId ? String(table.activeOrderId) : null,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(getAdminRoom(cafeId), 'table:status_updated', payload);
  safeEmitToRoom(getWaiterRoom(cafeId), 'table:status_updated', payload);
  // Guests' phones only learn that the visit ended (no order ids or staff details)
  safeEmitToRoom(getTableRoom(cafeId, table.number), 'table:status_updated', {
    tableNumber: table.number,
    status: table.status,
    sittingStartedAt: table.sittingStartedAt ? new Date(table.sittingStartedAt).toISOString() : null,
  });
}

export function emitMenuUpdated({ cafeId, action, item = null }) {
  const payload = {
    action,
    itemId: item?.id ? String(item.id) : item?._id?.toString() || null,
    availability: item?.availability || null,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(getAdminRoom(cafeId), 'menu:updated', payload);
  safeEmitToRoom(getKitchenRoom(cafeId), 'menu:updated', payload);
  safeEmitToRoom(getWaiterRoom(cafeId), 'menu:updated', payload);
  safeEmitToRoom(getCustomerMenuRoom(cafeId), 'menu:updated', payload);
}

export function emitCategoriesUpdated({ cafeId, action }) {
  const payload = {
    action,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(getAdminRoom(cafeId), 'categories:updated', payload);
  safeEmitToRoom(getWaiterRoom(cafeId), 'categories:updated', payload);
  safeEmitToRoom(getCustomerMenuRoom(cafeId), 'categories:updated', payload);
}

export function emitPlatformCafeStatusUpdated({ cafe }) {
  const payload = {
    cafeId: String(cafe.id || cafe._id),
    slug: cafe.slug,
    name: cafe.name,
    status: cafe.status,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(PLATFORM_ADMIN_ROOM, 'platform:cafe_status_updated', payload);
  safeEmitToRoom(PLATFORM_SUPPORT_ROOM, 'platform:cafe_status_updated', payload);
}

export function emitPlatformSubscriptionUpdated({ subscription }) {
  const payload = {
    subscriptionId: String(subscription.id || subscription._id),
    cafeId: String(subscription.cafe?.id || subscription.cafeId?.id || subscription.cafeId?._id || subscription.cafeId),
    status: subscription.status,
    renewalDate: subscription.renewalDate ? new Date(subscription.renewalDate).toISOString() : null,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(PLATFORM_ADMIN_ROOM, 'platform:subscription_updated', payload);
  safeEmitToRoom(PLATFORM_SUPPORT_ROOM, 'platform:subscription_updated', payload);
}

/**
 * Tells a cafe's staff (and platform admins) that the subscription changed, and starts or stops
 * live order events for staff who are already connected.
 */
export async function emitSubscriptionChanged({ subscription }) {
  const cafeId = String(subscription.cafe?.id || subscription.cafeId?.id || subscription.cafeId?._id || subscription.cafeId);
  const { hasAccess, accessLevel, statusCode } = evaluateSubscription(subscription);
  try {
    const staff = ioInstance ? await ioInstance.in(getSubscriptionRoom(cafeId)).fetchSockets() : [];
    for (const socket of staff) {
      const rooms = getAuthorizedStaffRooms(socket.data.principal);
      if (accessLevel !== 'none') socket.join(rooms);
      else rooms.forEach((room) => socket.leave(room));
    }
  } catch (err) {
    console.error('[socket] Could not update staff rooms:', err.message);
  }
  safeEmitToRoom(getSubscriptionRoom(cafeId), 'subscription:updated', {
    cafeId,
    hasAccess,
    accessLevel,
    statusCode,
  });
  emitPlatformSubscriptionUpdated({ subscription });
}

export function emitPlatformSubscriptionPlanUpdated({ plan }) {
  const payload = {
    planId: String(plan.id || plan._id),
    name: plan.name,
    slug: plan.slug,
    isActive: plan.isActive !== false,
    updatedAt: new Date().toISOString(),
  };

  safeEmitToRoom(PLATFORM_ADMIN_ROOM, 'platform:subscription_plan_updated', payload);
  safeEmitToRoom(PLATFORM_SUPPORT_ROOM, 'platform:subscription_plan_updated', payload);
}

// ─── Direct UPI payments (staff confirm) ───────────────────────────────────────

function serializeUpiPayment(payment) {
  return {
    id: String(payment.id || payment._id),
    scope: payment.scope,
    tableNumber: payment.tableNumber,
    billingPartyId: payment.billingPartyId ? String(payment.billingPartyId) : null,
    orderNumbers: payment.orderNumbers || [],
    amountPaise: payment.amountPaise,
    reference: payment.reference,
    status: payment.status,
    rejectReason: payment.rejectReason || '',
    claimedAt: payment.createdAt ? new Date(payment.createdAt).toISOString() : null,
  };
}

/** A group's payment is only for that group; without a group it is the whole table's. */
function getPayingGuestsRoom(cafeId, payment) {
  return payment.billingPartyId && payment.tableSessionId
    ? getBillingPartyRoom(cafeId, payment.tableSessionId, payment.billingPartyId)
    : getTableRoom(cafeId, payment.tableNumber);
}

/** A guest says they paid by UPI: staff of that table (and admins) must check it. */
export function emitUpiPaymentClaimed({ cafeId, payment }) {
  const payload = serializeUpiPayment(payment);
  safeEmitToRoom(getAdminRoom(cafeId), 'upi:claimed', payload);
  emitToTableWaiters(cafeId, payment.tableId, 'upi:claimed', payload);
  safeEmitToRoom(getPayingGuestsRoom(cafeId, payment), 'upi:updated', payload);
}

/** Staff confirmed or rejected a UPI payment: update staff screens and the guest's screens. */
export function emitUpiPaymentDecided({ cafeId, payment, orders = [] }) {
  const payload = serializeUpiPayment(payment);
  safeEmitToRoom(getAdminRoom(cafeId), 'upi:decided', payload);
  emitToTableWaiters(cafeId, payment.tableId, 'upi:decided', payload);
  safeEmitToRoom(getPayingGuestsRoom(cafeId, payment), 'upi:updated', payload);

  const at = new Date().toISOString();
  for (const order of orders) {
    const room = getOrderRoom(cafeId, order.orderNumber);
    if (payment.status === 'confirmed') {
      safeEmitToRoom(room, 'payment:captured', {
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber,
        status: 'captured',
        paymentStatus: order.paymentStatus,
        amountPaise: order.totalPaise,
        currency: 'INR',
        method: 'upi',
        capturedAt: at,
      });
      emitPaidToKitchen(cafeId, order);
    } else {
      safeEmitToRoom(room, 'payment:failed', {
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber,
        status: 'failed',
        paymentStatus: order.paymentStatus,
        failureCode: 'UPI_NOT_RECEIVED',
        failedAt: at,
      });
    }
  }
}

/**
 * The owner changed how guests order, pay, or style the cafe. Open guest pages and staff
 * workspaces receive the updated settings live without requiring a page reload.
 */
export function emitCafeSettingsUpdated({ cafeId, branding = null } = {}) {
  if (!cafeId) return;
  const payload = {
    ...(branding ? { branding } : {}),
    updatedAt: new Date().toISOString(),
  };
  for (const room of [
    getCustomerMenuRoom(cafeId),
    getAdminRoom(cafeId),
    getKitchenRoom(cafeId),
    getWaiterRoom(cafeId),
  ]) {
    safeEmitToRoom(room, 'cafe:settings_updated', payload);
  }
}

/** Staff-side summary of a session (no tokens); guests get formatGuestSessionPayload instead. */
function serializeStaffSession(session, tableId) {
  return {
    tableId: String(tableId || session.tableId),
    tableNumber: session.tableNumber,
    sessionId: String(session.id || session._id),
    number: session.number,
    status: session.status,
    participantCount: (session.participants || []).length,
    billingPartyCount: (session.billingParties || []).length,
    orderCount: session.orderCount || 0,
    closeReason: session.closeReason || '',
    updatedAt: new Date().toISOString(),
  };
}

function formatGuestSessionPayload(session) {
  return {
    number: session.number,
    status: session.status,
    tableNumber: session.tableNumber,
    participantCount: (session.participants || []).length,
  };
}

function emitSessionToStaff(cafeId, tableId, eventName, payload) {
  safeEmitToRoom(getAdminRoom(cafeId), eventName, payload);
  emitToTableWaiters(cafeId, tableId, eventName, payload);
}

/** A session opened, changed state, or staff asked for last orders. */
export function emitTableSessionUpdated({ cafeId, tableId, session, closeRequested = false }) {
  emitSessionToStaff(cafeId, tableId, 'table:session_updated', serializeStaffSession(session, tableId));
  safeEmitToRoom(
    getTableSessionRoom(cafeId, session.id || session._id),
    'table:session_updated',
    formatGuestSessionPayload(session)
  );
  if (closeRequested) {
    safeEmitToRoom(getTableSessionRoom(cafeId, session.id || session._id), 'table:close_requested', {
      ...formatGuestSessionPayload(session),
      requestedAt: new Date().toISOString(),
    });
  }
}

/** Another phone joined the table: guests of other groups see only how many are there, no name. */
export function emitTableParticipantJoined({ cafeId, tableId, session, participant }) {
  const index = (session.participants || []).findIndex(
    (p) => p.participantId === participant?.participantId
  );
  const label = participant?.displayName || `Guest ${index + 1}`;
  safeEmitToRoom(getTableSessionRoom(cafeId, session.id || session._id), 'table:participant_joined', {
    ...formatGuestSessionPayload(session),
  });
  emitSessionToStaff(cafeId, tableId, 'table:participant_joined', {
    ...serializeStaffSession(session, tableId),
    participantId: participant?.participantId || null,
    label,
  });
}

/**
 * The session closed: phones are told, then removed from the session's rooms, so a closed
 * session never sends them anything again.
 */
export function emitTableSessionClosed({ cafeId, tableId, session }) {
  const sid = session.id || session._id;
  const room = getTableSessionRoom(cafeId, sid);
  safeEmitToRoom(room, 'table:session_closed', {
    ...formatGuestSessionPayload(session),
    closedAt: (session.closedAt ? new Date(session.closedAt) : new Date()).toISOString(),
  });
  emitSessionToStaff(cafeId, tableId, 'table:session_closed', serializeStaffSession(session, tableId));
  if (ioInstance && !customEmitterOverride) {
    try {
      ioInstance.in(room).socketsLeave(room);
      for (const p of session.participants || []) {
        const participantRoom = getParticipantRoom(cafeId, sid, p.participantId);
        ioInstance.in(participantRoom).socketsLeave(participantRoom);
      }
      for (const party of session.billingParties || []) {
        const partyRoom = getBillingPartyRoom(cafeId, sid, party.id);
        ioInstance.in(partyRoom).socketsLeave(partyRoom);
      }
    } catch (err) {
      console.error('[socket] Session room cleanup failed:', err.message);
    }
  }
}
