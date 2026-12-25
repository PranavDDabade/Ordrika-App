import { paymentMethodRefusal } from '../utils/paymentOptions.js';
import { formatUpiPayment } from '../utils/formatUpiPayment.js';
import { UpiPayment } from '../models/UpiPayment.js';
import mongoose from 'mongoose';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { Counter } from '../models/Counter.js';
import { Table } from '../models/Table.js';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { encryptTrackingToken, decryptTrackingToken } from '../utils/tokenCrypto.js';
import { getCafeOpenState, resolveCafeBySlug } from './qrService.js';
import { assertCanTakeGuestOrders } from './subscription/subscriptionAccessService.js';
import { consumeCouponUse, resolveApplicableCoupon } from './couponService.js';
import { getLoyaltyConfig, maxRedeemablePoints, verifyLoyaltyToken } from './loyaltyService.js';
import { normalizePhone } from './notificationService.js';
import { LoyaltyAccount } from '../models/LoyaltyAccount.js';
import { notifyOrderReceived } from './orderSideEffectsService.js';
import { mentionsAllergy } from '../utils/allergy.js';
import { emitMenuUpdated, emitOrderCreated, emitTableStatusUpdated } from '../socket/socketEvents.js';
import { formatRejection } from '../utils/formatRejection.js';
import {
  closeOpenSessionForTable,
  formatSessionForGuest,
  recordSessionOrder,
  resolveOrderSession,
  resolveParticipant,
  sessionEndedError,
} from './tableSessionService.js';

// 'upi' is paid straight to the cafe's UPI ID and stored as a cafe-collected (pay_at_counter)
// order: it reaches the kitchen at once, and staff confirm the payment (see upiPaymentService)
export const ALLOWED_PUBLIC_PAYMENT_METHODS = Object.freeze(['pay_at_counter', 'razorpay', 'upi']);

// Shared staff visibility rule: counter orders immediately, razorpay orders only after capture
export const STAFF_VISIBLE_PAYMENT_FILTER = Object.freeze({
  $or: [
    { paymentMethod: 'pay_at_counter' },
    { paymentMethod: 'razorpay', paymentStatus: 'Paid' },
  ],
});

export const ORDER_STATUSES = Object.freeze([
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'completed',
  'cancelled',
  'rejected',
]);

export const TERMINAL_ORDER_STATUSES = Object.freeze(['completed', 'cancelled', 'rejected']);

export const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  new: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing', 'rejected', 'cancelled'],
  // Kitchen may still reject while cooking (e.g. an ingredient turns out to be finished)
  preparing: ['ready', 'rejected', 'cancelled'],
  ready: ['served'],
  served: ['completed'],
  completed: [],
  cancelled: [],
  rejected: [],
});

const STATUS_TIMESTAMP_KEYS = Object.freeze({
  new: 'receivedAt',
  accepted: 'acceptedAt',
  preparing: 'preparingAt',
  ready: 'readyAt',
  served: 'servedAt',
  completed: 'completedAt',
  cancelled: 'cancelledAt',
  rejected: 'rejectedAt',
});

function createOrderError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Reusable order state lifecycle validator (for Kitchen, Waiter, Admin transitions).
 */
export function validateOrderTransition(currentStatus, nextStatus) {
  if (!ORDER_STATUSES.includes(currentStatus)) {
    throw createOrderError(`Unknown current order status "${currentStatus}".`, 400);
  }
  if (!ORDER_STATUSES.includes(nextStatus)) {
    throw createOrderError(`Unknown target order status "${nextStatus}".`, 400);
  }

  const allowedNext = ALLOWED_ORDER_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw createOrderError(
      `Invalid order status transition from "${currentStatus}" to "${nextStatus}".`,
      409
    );
  }
  return true;
}

export function applyOrderStatusTransition(order, nextStatus, { reason = '', waiterId = null } = {}) {
  validateOrderTransition(order.status, nextStatus);
  order.status = nextStatus;

  const tsKey = STATUS_TIMESTAMP_KEYS[nextStatus];
  if (tsKey) {
    if (!order.timestampsByStatus) {
      order.timestampsByStatus = {};
    }
    order.timestampsByStatus[tsKey] = new Date();
  }

  if ((nextStatus === 'cancelled' || nextStatus === 'rejected') && reason) {
    order.statusReason = String(reason).trim().slice(0, 250);
  }

  if (waiterId) {
    order.waiterId = waiterId;
  }

  return order;
}

// Orders still waiting on the cafe or on payment. Served orders do not count towards the limit.
const UNSERVED_ORDER_STATUSES = Object.freeze(['new', 'accepted', 'preparing', 'ready']);

// Generous for a real table, small enough to stop one QR code flooding the kitchen
export const MAX_UNSERVED_ORDERS_PER_TABLE = 15;

/**
 * A table can hold several open orders; Table.activeOrderId points at the most recent one.
 * When an order closes, hand the table to the next open order, or free it if none remain.
 * Unpaid online orders never hold a table (they expire on their own). Only touches the table
 * while it still points at the closed order. Returns the updated table, or null.
 */
export async function reassignTableAfterOrderClosed(
  { cafeId, tableId, closedOrderId },
  session = null
) {
  const nextOpenOrder = await Order.findOne({
    cafeId,
    tableId,
    _id: { $ne: closedOrderId },
    status: { $nin: TERMINAL_ORDER_STATUSES },
    ...STAFF_VISIBLE_PAYMENT_FILTER,
  })
    .sort({ createdAt: -1 })
    .select('_id')
    .session(session);

  const opts = session ? { session } : {};
  const updated = await Table.findOneAndUpdate(
    { _id: tableId, cafeId, activeOrderId: closedOrderId },
    {
      $set: nextOpenOrder
        ? { activeOrderId: nextOpenOrder._id, status: 'Occupied' }
        : { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() },
    },
    { new: true, ...opts }
  );

  if (updated && !nextOpenOrder) {
    // The visit is over: requests left open by these guests must not block the next ones
    await AssistanceRequest.updateMany(
      { cafeId, tableId, status: { $in: ['pending', 'acknowledged'] } },
      { $set: { status: 'resolved', resolvedAt: new Date() } },
      opts
    );
    // Staff finished the group's last order: the table session ends with the visit
    await closeOpenSessionForTable({ cafeId, tableId, reason: 'completed' }, session);
  }
  return updated;
}

/**
 * Hands the table on (or frees it) when an order reaches a terminal status.
 */
export async function releaseTableIfOrderClosed(order, session = null) {
  if (!TERMINAL_ORDER_STATUSES.includes(order.status)) {
    return null;
  }
  return reassignTableAfterOrderClosed(
    { cafeId: order.cafeId, tableId: order.tableId, closedOrderId: order._id },
    session
  );
}

export function formatPublicOrderSummary(order, cafe) {
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    cafeName: cafe.name,
    cafeSlug: cafe.slug,
    items: (order.items || []).map((item) => ({
      menuItemId: item.menuItemId ? item.menuItemId.toString() : null,
      name: item.nameSnapshot,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      selectedAddOns: (item.selectedAddOns || []).map((a) => ({
        id: a.id,
        label: a.label,
        pricePaise: a.pricePaise,
      })),
      specialInstructions: item.specialInstructions || '',
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalPaise: order.subtotalPaise,
    couponCode: order.couponCode || '',
    discountPaise: order.discountPaise || 0,
    loyaltyPointsRedeemed: order.loyaltyPointsRedeemed || 0,
    loyaltyDiscountPaise: order.loyaltyDiscountPaise || 0,
    loyaltyPointsEarned: order.loyaltyPointsEarned ?? null,
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    upi: {
      chosen: Boolean(order.upi?.chosen),
      status: order.upi?.status || 'none',
      reference: order.upi?.reference || '',
      rejectReason: order.upi?.rejectReason || '',
    },
    refundStatus: order.refundStatus || 'none',
    // The guest's own label at the table ("Guest 2"); the session itself is never exposed here
    participantLabel: order.participantLabel || '',
    status: order.status,
    statusReason: order.statusReason || '',
    rejection: formatRejection(order),
    notifyChannel: order.notifyChannel || null,
    timestampsByStatus: {
      receivedAt: order.timestampsByStatus?.receivedAt || null,
      acceptedAt: order.timestampsByStatus?.acceptedAt || null,
      preparingAt: order.timestampsByStatus?.preparingAt || null,
      readyAt: order.timestampsByStatus?.readyAt || null,
      servedAt: order.timestampsByStatus?.servedAt || null,
      completedAt: order.timestampsByStatus?.completedAt || null,
      cancelledAt: order.timestampsByStatus?.cancelledAt || null,
      rejectedAt: order.timestampsByStatus?.rejectedAt || null,
    },
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function validateAndNormalizeOrderInput(cafe, payload = {}) {
  if (cafe.preferences?.acceptNewOrders === false) {
    throw createOrderError('This cafe is currently not accepting new orders.', 403);
  }
  if (!getCafeOpenState(cafe).canOrder) {
    throw createOrderError('This cafe is closed right now, so orders cannot be placed.', 403);
  }

  const rawKey = payload.idempotencyKey;
  if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length < 8 || rawKey.trim().length > 128) {
    throw createOrderError('A valid idempotencyKey (8–128 characters) is required.', 400);
  }
  const idempotencyKey = rawKey.trim();

  const requestedMethod = payload.paymentMethod === undefined ? 'pay_at_counter' : payload.paymentMethod;
  if (typeof requestedMethod !== 'string' || !ALLOWED_PUBLIC_PAYMENT_METHODS.includes(requestedMethod)) {
    throw createOrderError(
      `Unsupported paymentMethod. Allowed values: ${ALLOWED_PUBLIC_PAYMENT_METHODS.join(', ')}.`,
      400
    );
  }
  const paymentRefusal = paymentMethodRefusal(cafe, requestedMethod);
  if (paymentRefusal) throw createOrderError(paymentRefusal, 409);
  const paymentMethod = requestedMethod === 'upi' ? 'pay_at_counter' : requestedMethod;

  const requireDetails =
    Boolean(cafe.preferences?.requireCustomerDetails) || cafe.preferences?.guestCheckout === false;
  const rawName = typeof payload.customerName === 'string' ? payload.customerName.trim() : '';
  const rawEmail = typeof payload.customerEmail === 'string' ? payload.customerEmail.trim().toLowerCase() : '';

  if (requireDetails) {
    if (!rawName) {
      throw createOrderError('Customer name is required by this cafe.', 400);
    }
    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      throw createOrderError('A valid customer email is required by this cafe.', 400);
    }
  } else if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw createOrderError('Customer email format is invalid.', 400);
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0 || payload.items.length > 50) {
    throw createOrderError('Order must include between 1 and 50 items.', 400);
  }

  const normalizedItems = payload.items.map((entry, idx) => {
    const itemId = entry?.menuItemId || entry?.itemId;
    if (!itemId || !mongoose.Types.ObjectId.isValid(String(itemId))) {
      throw createOrderError(`Item at index ${idx} has an invalid menuItemId.`, 400);
    }

    const quantity = Number(entry?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw createOrderError(`Item at index ${idx} must have an integer quantity between 1 and 50.`, 400);
    }

    const selectedAddOns = Array.isArray(entry?.selectedAddOns)
      ? [...new Set(entry.selectedAddOns.map((id) => String(id).trim()).filter(Boolean))]
      : [];

    const specialInstructions =
      typeof entry?.specialInstructions === 'string'
        ? entry.specialInstructions.trim().slice(0, 250)
        : '';

    return {
      menuItemId: String(itemId),
      quantity,
      selectedAddOns,
      specialInstructions,
    };
  });

  const hasAllergy = payload.hasAllergy === true || payload.noteTag === 'ALLERGY';
  const rawPhone = payload.customerPhone;
  const customerPhone =
    rawPhone === undefined || rawPhone === null || String(rawPhone).trim() === ''
      ? ''
      : normalizePhone(rawPhone);
  if (rawPhone && String(rawPhone).trim() && !customerPhone) {
    throw createOrderError('Enter a valid mobile number (10 digits, or with country code).', 400);
  }
  let notifyChannel = null;
  if (payload.notifyChannel !== undefined && payload.notifyChannel !== null && payload.notifyChannel !== '') {
    if (!['whatsapp', 'sms'].includes(payload.notifyChannel)) {
      throw createOrderError('notifyChannel must be "whatsapp" or "sms".', 400);
    }
    if (!customerPhone) {
      throw createOrderError('Add a mobile number to get order updates.', 400);
    }
    notifyChannel = payload.notifyChannel;
  }

  const couponCode = typeof payload.couponCode === 'string' ? payload.couponCode.trim().toUpperCase() : '';
  const loyaltyPoints =
    payload.loyaltyPoints === undefined || payload.loyaltyPoints === null ? 0 : Number(payload.loyaltyPoints);
  if (!Number.isInteger(loyaltyPoints) || loyaltyPoints < 0) {
    throw createOrderError('loyaltyPoints must be a whole number.', 400);
  }
  const noteText =
    typeof payload.noteText === 'string' ? payload.noteText.trim().slice(0, 250) : '';

  return {
    idempotencyKey,
    paymentMethod,
    upiChosen: requestedMethod === 'upi',
    customerDetails: {
      name: (rawName || 'Guest').slice(0, 120),
      email: rawEmail.slice(0, 160),
      phone: customerPhone,
    },
    notifyChannel,
    couponCode,
    loyaltyPoints,
    loyaltyToken: typeof payload.loyaltyToken === 'string' ? payload.loyaltyToken : '',
    items: normalizedItems,
    hasAllergy,
    noteText,
  };
}

/**
 * Builds the single note shown on kitchen and waiter tickets. An allergy anywhere in the order
 * (the checkbox, the order note, or any item instruction) always wins over a plain note.
 */
function deriveKitchenNote({ hasAllergy, noteText }, itemSnapshots) {
  const allergyInstructions = itemSnapshots
    .filter((item) => mentionsAllergy(item.specialInstructions))
    .map((item) => `${item.nameSnapshot}: ${item.specialInstructions}`);

  if (hasAllergy || mentionsAllergy(noteText) || allergyInstructions.length > 0) {
    const text = [noteText, ...allergyInstructions].filter(Boolean).join(' · ');
    return {
      noteTag: 'ALLERGY',
      noteText: text || 'Customer reported an allergy. Check with the table before preparing.',
    };
  }

  const text =
    noteText || itemSnapshots.find((item) => item.specialInstructions)?.specialInstructions || '';
  return { noteTag: text ? 'NOTE' : null, noteText: text };
}

function recoverTrackingTokenForReplay(existingOrder, { cafe, table, idempotencyKey }) {
  if (String(existingOrder.tableId) !== String(table._id)) {
    throw createOrderError('Idempotency key conflicts with another table order.', 409);
  }

  if (!existingOrder.trackingTokenEncrypted) {
    throw createOrderError(
      'Unable to recover tracking token for this idempotent order.',
      500
    );
  }

  let recoveredToken;
  try {
    recoveredToken = decryptTrackingToken(existingOrder.trackingTokenEncrypted, {
      cafeId: cafe._id,
      tableId: table._id,
      idempotencyKey,
    });
  } catch {
    throw createOrderError('Idempotency key verification failed.', 409);
  }

  if (Order.hashTrackingToken(recoveredToken) !== existingOrder.trackingTokenHash) {
    throw createOrderError('Recovered tracking token integrity check failed.', 500);
  }

  return recoveredToken;
}

/**
 * Creates a customer order with strict server-side pricing, tenant scoping,
 * encrypted idempotent token recovery, atomic table locking, and MongoDB transactions.
 */
export async function createPublicOrder({ cafe, table, payload, participantToken = '' }) {
  // Fast-path idempotency check. Runs before validation so a customer retrying after a dropped
  // connection still gets their order back even if the cafe closed in the meantime.
  const replayKey = typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
  const existing =
    replayKey.length >= 8 &&
    (await Order.findOne({
      cafeId: cafe._id,
      idempotencyKey: replayKey,
    }).select('+trackingTokenEncrypted +trackingTokenHash'));

  if (existing) {
    const recoveredToken = recoverTrackingTokenForReplay(existing, {
      cafe,
      table,
      idempotencyKey: replayKey,
    });
    return {
      created: false,
      idempotentReplay: true,
      order: formatPublicOrderSummary(existing, cafe),
      trackingToken: recoveredToken,
    };
  }

  await assertCanTakeGuestOrders(cafe._id);
  const input = validateAndNormalizeOrderInput(cafe, payload);

  const unservedCount = await Order.countDocuments({
    cafeId: cafe._id,
    tableId: table._id,
    status: { $in: UNSERVED_ORDER_STATUSES },
  });
  if (unservedCount >= MAX_UNSERVED_ORDERS_PER_TABLE) {
    throw createOrderError(
      'This table already has many open orders. Please ask a staff member to help.',
      409
    );
  }

  // Load menu items strictly scoped to this cafe
  const uniqueIds = [...new Set(input.items.map((i) => i.menuItemId))];
  const menuItems = await MenuItem.find({
    _id: { $in: uniqueIds },
    cafeId: cafe._id,
  });

  const itemMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
  if (itemMap.size !== uniqueIds.length) {
    throw createOrderError('One or more selected menu items are invalid for this cafe.', 400);
  }

  // Verify every item's category is Published
  const categoryIds = [...new Set(menuItems.map((m) => m.categoryId.toString()))];
  const publishedCategories = await Category.find({
    _id: { $in: categoryIds },
    cafeId: cafe._id,
    visibility: 'Published',
  }).select('_id');

  const publishedCategorySet = new Set(publishedCategories.map((c) => c._id.toString()));

  // Build immutable item and add-on snapshots using authoritative server prices in integer paise
  const itemSnapshots = input.items.map((reqItem) => {
    const menuItem = itemMap.get(reqItem.menuItemId);

    if (!publishedCategorySet.has(menuItem.categoryId.toString())) {
      throw createOrderError(`Menu item "${menuItem.name}" is currently unavailable.`, 400);
    }

    if (menuItem.availability !== 'Available') {
      throw createOrderError(`Menu item "${menuItem.name}" is currently sold out.`, 400);
    }

    const availableAddOnMap = new Map((menuItem.addOns || []).map((a) => [a.id, a]));
    const resolvedAddOns = reqItem.selectedAddOns.map((addOnId) => {
      const found = availableAddOnMap.get(addOnId);
      if (!found) {
        throw createOrderError(
          `Add-on "${addOnId}" is not valid for menu item "${menuItem.name}".`,
          400
        );
      }
      return {
        id: found.id,
        label: found.label,
        pricePaise: found.pricePaise,
      };
    });

    const addOnsSumPaise = resolvedAddOns.reduce((sum, a) => sum + a.pricePaise, 0);
    const lineTotalPaise = (menuItem.pricePaise + addOnsSumPaise) * reqItem.quantity;

    return {
      menuItemId: menuItem._id,
      nameSnapshot: menuItem.name,
      unitPricePaise: menuItem.pricePaise,
      quantity: reqItem.quantity,
      selectedAddOns: resolvedAddOns,
      specialInstructions: reqItem.specialInstructions,
      lineTotalPaise,
    };
  });

  const subtotalPaise = itemSnapshots.reduce((sum, item) => sum + item.lineTotalPaise, 0);

  // Coupon (validated again inside the transaction when its use is counted)
  let coupon = null;
  let discountPaise = 0;
  if (input.couponCode) {
    const resolved = await resolveApplicableCoupon({ cafeId: cafe._id, code: input.couponCode, subtotalPaise });
    coupon = resolved.coupon;
    discountPaise = resolved.discountPaise;
  }
  const afterCouponPaise = subtotalPaise - discountPaise;

  // Loyalty points (1 point = ₹1), proven by a short-lived token from the OTP check
  let loyaltyPhone = '';
  let loyaltyPointsRedeemed = 0;
  if (input.loyaltyPoints > 0) {
    const config = getLoyaltyConfig(cafe);
    if (!config.enabled) throw createOrderError('This cafe does not run a loyalty programme.', 400);
    loyaltyPhone = verifyLoyaltyToken(input.loyaltyToken, cafe);
    const account = await LoyaltyAccount.findOne({ cafeId: cafe._id, phone: loyaltyPhone });
    const balance = account?.pointsBalance || 0;
    if (input.loyaltyPoints < config.minRedeemPoints) {
      throw createOrderError(`Use at least ${config.minRedeemPoints} points at a time.`, 400);
    }
    const maxPoints = maxRedeemablePoints(afterCouponPaise, cafe, balance);
    if (input.loyaltyPoints > maxPoints) {
      throw createOrderError(`You can use up to ${maxPoints} points on this order.`, 400);
    }
    loyaltyPointsRedeemed = input.loyaltyPoints;
    if (!input.customerDetails.phone) input.customerDetails.phone = loyaltyPhone;
  }
  const loyaltyDiscountPaise = loyaltyPointsRedeemed * 100;

  const taxablePaise = afterCouponPaise - loyaltyDiscountPaise;
  const taxRateBps = Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0;
  const taxPaise = Math.round((taxablePaise * taxRateBps) / 10000);
  const totalPaise = taxablePaise + taxPaise;

  // Units per tracked menu item, taken from stock inside the transaction
  const qtyByItemId = new Map();
  for (const snap of itemSnapshots) {
    const id = snap.menuItemId.toString();
    qtyByItemId.set(id, (qtyByItemId.get(id) || 0) + snap.quantity);
  }
  for (const [id, qty] of qtyByItemId) {
    const item = itemMap.get(id);
    if (Number.isInteger(item.stockQuantity) && item.stockQuantity < qty) {
      throw createOrderError(
        item.stockQuantity === 0
          ? `"${item.name}" just sold out.`
          : `Only ${item.stockQuantity} × "${item.name}" left. Please reduce the quantity.`,
        409
      );
    }
  }

  const { noteTag: derivedNoteTag, noteText: derivedNoteText } = deriveKitchenNote(
    input,
    itemSnapshots
  );

  // The guest's table session; the credential decides it, never a session id in the request
  const sessionLink = await resolveOrderSession({
    cafe,
    table,
    rawParticipantToken: participantToken,
  });

  const { rawToken, tokenHash } = Order.generateTrackingTokenPair();
  const trackingTokenEncrypted = encryptTrackingToken(rawToken, {
    cafeId: cafe._id,
    tableId: table._id,
    idempotencyKey: input.idempotencyKey,
  });

  // Ensure Counter exists before transaction so concurrent new-cafe requests don't collide on upsert
  try {
    await Counter.updateOne(
      { cafeId: cafe._id, name: 'orderNumber' },
      { $setOnInsert: { cafeId: cafe._id, name: 'orderNumber', seq: 1000 } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  const session = await mongoose.startSession();
  let createdOrder = null;
  let updatedTableDoc = null;
  let soldOutItemIds = [];

  try {
    await session.withTransaction(async () => {
      soldOutItemIds = [];
      // Fails (and rolls everything back) if staff closed the session a moment ago
      await recordSessionOrder(sessionLink.session._id, session);
      // Take stock for tracked items; auto-mark Sold out when the last unit goes
      for (const [id, qty] of qtyByItemId) {
        const item = itemMap.get(id);
        if (!Number.isInteger(item.stockQuantity)) continue;
        const taken = await MenuItem.findOneAndUpdate(
          { _id: item._id, cafeId: cafe._id, stockQuantity: { $gte: qty } },
          { $inc: { stockQuantity: -qty } },
          { new: true, session }
        );
        if (!taken) {
          throw createOrderError(`Not enough "${item.name}" left. Please reduce the quantity.`, 409);
        }
        if (taken.stockQuantity === 0) {
          await MenuItem.updateOne(
            { _id: item._id, stockQuantity: 0 },
            { $set: { availability: 'Sold out', soldOutReason: 'Stock ran out' } },
            { session }
          );
          soldOutItemIds.push(item._id);
        }
      }

      if (coupon) {
        await consumeCouponUse(coupon, session);
      }

      if (loyaltyPointsRedeemed > 0) {
        const spent = await LoyaltyAccount.findOneAndUpdate(
          { cafeId: cafe._id, phone: loyaltyPhone, pointsBalance: { $gte: loyaltyPointsRedeemed } },
          { $inc: { pointsBalance: -loyaltyPointsRedeemed } },
          { new: true, session }
        );
        if (!spent) throw createOrderError('Not enough loyalty points.', 409);
      }

      const counterDoc = await Counter.findOneAndUpdate(
        { cafeId: cafe._id, name: 'orderNumber' },
        { $inc: { seq: 1 } },
        { new: true, session }
      );

      const [inserted] = await Order.create(
        [
          {
            cafeId: cafe._id,
            orderNumber: counterDoc.seq,
            tableId: table._id,
            tableNumber: table.number,
            tableSessionId: sessionLink.session._id,
            participantId: sessionLink.participantId,
            participantLabel: sessionLink.participantLabel,
            customerDetails: input.customerDetails,
            items: itemSnapshots,
            subtotalPaise,
            couponCode: coupon ? coupon.code : '',
            discountPaise,
            loyaltyPointsRedeemed,
            loyaltyDiscountPaise,
            taxPaise,
            totalPaise,
            notifyChannel: input.notifyChannel,
            paymentMethod: input.paymentMethod,
            upi: { chosen: Boolean(input.upiChosen) },
            // Payment is always Pending on order creation; never trust unverified submissions as Paid
            paymentStatus: 'Pending',
            status: 'new',
            noteTag: derivedNoteTag,
            noteText: derivedNoteText,
            waiterId: table.assignedWaiterId || null,
            timestampsByStatus: {
              receivedAt: new Date(),
            },
            trackingTokenHash: tokenHash,
            trackingTokenEncrypted,
            idempotencyKey: input.idempotencyKey,
          },
        ],
        { session }
      );

      // Guests at one table may order separately, so an existing open order never blocks a new one
      const occupiedTable = await Table.findOneAndUpdate(
        { _id: table._id, cafeId: cafe._id },
        {
          $set: {
            status: 'Occupied',
            activeOrderId: inserted._id,
          },
        },
        { new: true, session }
      );

      if (!occupiedTable) {
        throw createOrderError('This table is no longer available. Please ask a staff member.', 409);
      }

      createdOrder = inserted;
      updatedTableDoc = occupiedTable;
    });
  } catch (err) {
    // Re-check idempotency race if duplicate key was triggered concurrently
    if (err?.code === 11000) {
      const winner = await Order.findOne({
        cafeId: cafe._id,
        idempotencyKey: input.idempotencyKey,
      }).select('+trackingTokenEncrypted +trackingTokenHash');

      if (winner) {
        const recoveredToken = recoverTrackingTokenForReplay(winner, {
          cafe,
          table,
          idempotencyKey: input.idempotencyKey,
        });
        return {
          created: false,
          idempotentReplay: true,
          order: formatPublicOrderSummary(winner, cafe),
          trackingToken: recoveredToken,
        };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }

  // Emit real-time events strictly AFTER MongoDB transaction commits
  emitOrderCreated({ cafeId: cafe._id, order: createdOrder });
  if (updatedTableDoc) {
    emitTableStatusUpdated({ cafeId: cafe._id, table: updatedTableDoc });
  }
  for (const itemId of soldOutItemIds) {
    emitMenuUpdated({ cafeId: cafe._id, action: 'availability_updated', item: { _id: itemId, availability: 'Sold out' } });
  }
  if (createdOrder.paymentMethod === 'pay_at_counter') {
    void notifyOrderReceived({ order: createdOrder, cafe });
  }

  return {
    created: true,
    idempotentReplay: false,
    order: formatPublicOrderSummary(createdOrder, cafe),
    trackingToken: rawToken,
  };
}

/**
 * Reusable customer order tracking verifier shared by REST tracking & Socket.IO authorization.
 */
export async function verifyCustomerOrderTracking({ cafeSlug, orderNumber, rawTrackingToken }) {
  const cafe = await resolveCafeBySlug(cafeSlug);
  const parsedNumber = Number(String(orderNumber || '').trim());

  if (!Number.isInteger(parsedNumber) || parsedNumber < 1) {
    throw createOrderError('Invalid order number.', 400);
  }

  if (!rawTrackingToken || typeof rawTrackingToken !== 'string' || !rawTrackingToken.trim()) {
    throw createOrderError(
      'Tracking token must be provided in the Authorization Bearer header.',
      401
    );
  }

  const trackingTokenHash = Order.hashTrackingToken(rawTrackingToken.trim());
  const order = await Order.findOne({
    cafeId: cafe._id,
    orderNumber: parsedNumber,
    trackingTokenHash,
  });

  if (!order) {
    throw createOrderError('Invalid tracking token or order not found.', 401);
  }

  return { cafe, order };
}

// Orders older than this are treated as a previous sitting, not part of the current bill
const TABLE_BILL_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * The running bill for a table: every counter order placed at it recently that is still
 * unpaid and was not cancelled or rejected. Guests at one table share it, so it carries
 * dishes and totals only (no names, emails or tracking tokens).
 */
/** The current visit's orders still waiting on the table bill. */
export async function findOpenBillOrders({ cafe, table }) {
  // Only the current visit: orders placed before the table was last freed belong to the
  // previous guests, even if staff never marked them paid
  const windowStart = new Date(Date.now() - TABLE_BILL_WINDOW_MS);
  const sittingStart = table.sittingStartedAt ? new Date(table.sittingStartedAt) : null;
  const since = sittingStart && sittingStart > windowStart ? sittingStart : windowStart;

  const orders = await Order.find({
    cafeId: cafe._id,
    tableId: table._id,
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    status: { $nin: ['cancelled', 'rejected'] },
    createdAt: { $gte: since },
  })
    .sort({ createdAt: 1, orderNumber: 1 })
    .lean();
  return orders;
}

/** Latest direct UPI claim covering the table's unpaid orders (claimed or rejected), or null. */
async function findBillUpiPayment({ cafe, table, orders }) {
  const ids = [...new Set(orders.map((o) => o.upi?.paymentId && String(o.upi.paymentId)).filter(Boolean))];
  if (ids.length === 0) return null;
  const latest = await UpiPayment.findOne({ _id: { $in: ids }, cafeId: cafe._id, tableId: table._id })
    .sort({ createdAt: -1 })
    .lean();
  return latest ? formatUpiPayment(latest) : null;
}

export async function getTableBill({ cafe, table }) {
  const orders = await findOpenBillOrders({ cafe, table });
  const sum = (field) => orders.reduce((total, order) => total + (order[field] || 0), 0);
  const upiPayment = await findBillUpiPayment({ cafe, table, orders });

  return {
    tableNumber: table.number,
    orders: orders.map((order) => ({
      orderNumber: order.orderNumber,
      status: order.status,
      createdAt: order.createdAt,
      items: (order.items || []).map((item) => ({
        name: item.nameSnapshot,
        quantity: item.quantity,
        selectedAddOns: (item.selectedAddOns || []).map((a) => ({ label: a.label })),
        lineTotalPaise: item.lineTotalPaise,
      })),
      subtotalPaise: order.subtotalPaise,
      // Coupon and loyalty-points savings, so subtotal - discount + tax = total
      discountPaise: (order.discountPaise || 0) + (order.loyaltyDiscountPaise || 0),
      taxPaise: order.taxPaise,
      totalPaise: order.totalPaise,
    })),
    subtotalPaise: sum('subtotalPaise'),
    discountPaise: sum('discountPaise') + sum('loyaltyDiscountPaise'),
    taxPaise: sum('taxPaise'),
    totalPaise: sum('totalPaise'),
    upiPayment,
  };
}

/**
 * GET /api/public/:cafeSlug/table-session
 * The calling guest's session and their own orders in it, with each order's tracking token, so
 * a phone that lost its stored orders (or reconnects) gets them back. Other guests' orders are
 * never included: the participant credential decides which orders are returned.
 */
export async function getParticipantSessionView({ cafe, table, rawParticipantToken }) {
  const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken });
  if (!session || !participant) throw sessionEndedError();

  const orders = await Order.find({
    cafeId: cafe._id,
    tableSessionId: session._id,
    participantId: participant.participantId,
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .select('+trackingTokenEncrypted +trackingTokenHash');

  const mine = [];
  for (const order of orders) {
    let trackingToken = null;
    try {
      trackingToken = recoverTrackingTokenForReplay(order, {
        cafe,
        table,
        idempotencyKey: order.idempotencyKey,
      });
    } catch {
      trackingToken = null;
    }
    mine.push({ order: formatPublicOrderSummary(order, cafe), trackingToken });
  }

  return { session: formatSessionForGuest(session, participant), orders: mine };
}
