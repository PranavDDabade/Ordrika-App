import { LIMITS, amountProblem } from '../utils/limits.js';
import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import { paymentMethodRefusal } from '../utils/paymentOptions.js';
import { formatUpiPayment } from '../utils/formatUpiPayment.js';
import { getNextSequence } from '../models/Counter.js';
import { generateTrackingTokenPair, hashTrackingToken } from '../models/Order.js';
import { encryptTrackingToken, decryptTrackingToken } from '../utils/tokenCrypto.js';
import { getCafeOpenState, resolveCafeBySlug } from './qrService.js';
import { assertCanTakeGuestOrders } from './subscription/subscriptionAccessService.js';
import { consumeCouponUse, resolveApplicableCoupon } from './couponService.js';
import { getLoyaltyConfig, maxRedeemablePoints, verifyLoyaltyToken } from './loyaltyService.js';
import { normalizePhone } from './notificationService.js';
import { recordOfferConsent } from './privacyService.js';
import { notifyOrderReceived } from './orderSideEffectsService.js';
import { mentionsAllergy } from '../utils/allergy.js';
import { emitMenuUpdated, emitOrderCreated, emitTableStatusUpdated } from '../socket/socketEvents.js';
import { formatRejection } from '../utils/formatRejection.js';
import { recordCounterPayment } from './counterPaymentService.js';
import {
  closeOpenSessionForTable,
  formatSessionForGuest,
  lockBillingParties,
  partyDisplayName,
  recordSessionOrder,
  resolveOrderSession,
  resolveParticipant,
  sessionEndedError,
  syncBillingPartyPaymentState,
} from './tableSessionService.js';

export const ALLOWED_PUBLIC_PAYMENT_METHODS = Object.freeze(['pay_at_counter', 'razorpay', 'upi']);

export const STAFF_VISIBLE_PAYMENT_FILTER = Object.freeze({
  OR: [
    { paymentMethod: 'pay_at_counter' },
    // A part refund before serving must not hide the order from the kitchen or the waiters
    { paymentMethod: 'razorpay', paymentStatus: { in: ['Paid', 'Partially refunded', 'Refunded'] } },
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

/** Only dine-in orders have a table. */
export const ORDER_TYPES = Object.freeze(['dine_in', 'takeaway', 'counter']);

export const TERMINAL_ORDER_STATUSES = Object.freeze(['completed', 'cancelled', 'rejected']);

export const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  new: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing', 'rejected', 'cancelled'],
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

export function buildOrderStatusUpdateData(order, nextStatus, { reason = '', waiterId = null } = {}) {
  validateOrderTransition(order.status, nextStatus);
  const now = new Date();
  const timestamps = { ...(order.timestampsByStatus || {}) };
  const tsKey = STATUS_TIMESTAMP_KEYS[nextStatus];
  if (tsKey) {
    timestamps[tsKey] = now.toISOString();
  }

  const data = {
    status: nextStatus,
    timestampsByStatus: timestamps,
  };

  if (nextStatus === 'ready') data.readyAt = now;
  if (nextStatus === 'served') data.servedAt = now;
  if (nextStatus === 'completed') data.completedAt = now;
  if ((nextStatus === 'cancelled' || nextStatus === 'rejected') && reason) {
    data.statusReason = String(reason).trim().slice(0, 250);
  }
  if (waiterId) {
    data.waiterId = String(waiterId);
  }
  return data;
}

export function applyOrderStatusTransition(order, nextStatus, options = {}) {
  const data = buildOrderStatusUpdateData(order, nextStatus, options);
  Object.assign(order, data);
  return order;
}

const UNSERVED_ORDER_STATUSES = Object.freeze(['new', 'accepted', 'preparing', 'ready']);
export const MAX_UNSERVED_ORDERS_PER_TABLE = 20;

export async function reassignTableAfterOrderClosed(
  { cafeId, tableId, closedOrderId },
  tx = null
) {
  if (!tableId) return null; // a takeaway or counter order
  const client = tx || prisma;
  const cid = String(cafeId);
  const tid = String(tableId);
  const closedId = String(closedOrderId);

  const nextOpenOrder = await client.order.findFirst({
    where: {
      cafeId: cid,
      tableId: tid,
      id: { not: closedId },
      OR: [
        { status: { notIn: TERMINAL_ORDER_STATUSES }, ...STAFF_VISIBLE_PAYMENT_FILTER },
        {
          paymentMethod: 'pay_at_counter',
          paymentStatus: 'Pending',
          status: { notIn: ['cancelled', 'rejected'] },
        },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });

  const matchingCount = await client.table.updateMany({
    where: { id: tid, cafeId: cid, activeOrderId: closedId },
    data: nextOpenOrder
      ? { activeOrderId: nextOpenOrder.id, status: 'Occupied' }
      : { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() },
  });

  if (matchingCount.count === 0) return null;

  const updated = await client.table.findUnique({ where: { id: tid } });
  if (updated && !nextOpenOrder) {
    await client.assistanceRequest.updateMany({
      where: { cafeId: cid, tableId: tid, status: { in: ['pending', 'acknowledged'] } },
      data: { status: 'resolved', resolvedAt: new Date() },
    });
    await closeOpenSessionForTable({ cafeId: cid, tableId: tid, reason: 'completed' }, client);
  }
  return updated;
}

export async function releaseTableIfOrderClosed(order, tx = null) {
  if (!TERMINAL_ORDER_STATUSES.includes(order.status)) {
    return null;
  }
  return reassignTableAfterOrderClosed(
    { cafeId: order.cafeId, tableId: order.tableId, closedOrderId: order.id || order._id },
    tx
  );
}

/**
 * A completed order that was still unpaid keeps its table occupied. Once it is paid, hands the
 * table on or frees it. Returns the changed table, or null.
 */
export async function releaseTableForPaidOrders(orders, tx) {
  let table = null;
  for (const order of orders.filter((o) => o.status === 'completed')) {
    table = (await releaseTableIfOrderClosed(order, tx)) || table;
  }
  return table;
}

export function formatPublicOrderSummary(order, cafe) {
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    cafeName: cafe.name,
    cafeSlug: cafe.slug,
    cafeAddress: cafe.address || cafe.location || '',
    cafePhone: cafe.phone || '',
    cafeGstin: cafe.gstin || '',
    taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
    customerName: order.customerDetails?.name || 'Guest',
    items: (order.items || []).map((item) => ({
      menuItemId: item.menuItemId ? String(item.menuItemId) : null,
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
    // Empty until the cafe has issued a tax invoice for this order
    invoiceNumber: order.invoiceNumber || '',
    participantLabel: order.participantLabel || '',
    billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
    billingPartyLabel: order.billingPartyLabel || '',
    // 'staff' when a waiter took the order: guests can see and pay for it, but not cancel it
    source: order.source || 'guest',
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

/** The checks and fields that are the same whoever places the order. */
export function normalizeOrderBasics(payload = {}) {
  const rawKey = payload.idempotencyKey;
  if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length < 8 || rawKey.trim().length > 128) {
    throw createOrderError('A valid idempotencyKey (8–128 characters) is required.', 400);
  }

  return {
    idempotencyKey: rawKey.trim(),
    ...normalizeOrderItems(payload),
    hasAllergy: payload.hasAllergy === true || payload.noteTag === 'ALLERGY',
    noteText: typeof payload.noteText === 'string' ? payload.noteText.trim().slice(0, 250) : '',
  };
}

/** The part of an order that decides its price. */
function normalizeOrderItems(payload) {
  if (!Array.isArray(payload.items) || payload.items.length === 0 || payload.items.length > LIMITS.orderLines) {
    throw createOrderError(`Order must include between 1 and ${LIMITS.orderLines} items.`, 400);
  }

  const items = payload.items.map((entry, idx) => {
    const itemId = entry?.menuItemId || entry?.itemId;
    if (!itemId || !isValidId(String(itemId))) {
      throw createOrderError(`Item at index ${idx} has an invalid menuItemId.`, 400);
    }

    const quantity = Number(entry?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.itemQuantity) {
      throw createOrderError(
        `Item at index ${idx} must have an integer quantity between 1 and ${LIMITS.itemQuantity}.`,
        400
      );
    }

    const selectedAddOns = Array.isArray(entry?.selectedAddOns)
      ? [...new Set(entry.selectedAddOns.map((id) => String(id).trim()).filter(Boolean))]
      : [];

    const specialInstructions =
      typeof entry?.specialInstructions === 'string'
        ? entry.specialInstructions.trim().slice(0, 250)
        : '';

    return {
      menuItemId: String(itemId).trim(),
      quantity,
      selectedAddOns,
      specialInstructions,
    };
  });

  return {
    items,
    couponCode: typeof payload.couponCode === 'string' ? payload.couponCode.trim().toUpperCase() : '',
  };
}

function validateAndNormalizeOrderInput(cafe, payload = {}) {
  if (cafe.preferences?.acceptNewOrders === false) {
    throw createOrderError('This cafe is currently not accepting new orders.', 403);
  }
  if (!getCafeOpenState(cafe).canOrder) {
    throw createOrderError('This cafe is closed right now, so orders cannot be placed.', 403);
  }

  const basics = normalizeOrderBasics(payload);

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

  if (requireDetails && !rawName) {
    throw createOrderError('Customer name is required by this cafe.', 400);
  }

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

  const loyaltyPoints =
    payload.loyaltyPoints === undefined || payload.loyaltyPoints === null ? 0 : Number(payload.loyaltyPoints);
  if (!Number.isInteger(loyaltyPoints) || loyaltyPoints < 0) {
    throw createOrderError('loyaltyPoints must be a whole number.', 400);
  }

  return {
    ...basics,
    paymentMethod,
    upiChosen: requestedMethod === 'upi',
    customerDetails: {
      name: (rawName || 'Guest').slice(0, 120),
      // Nothing uses an email address, so it is not kept, even if an older page still sends one
      email: '',
      phone: customerPhone,
    },
    notifyChannel,
    // Only a ticked box counts, and only with a number to send offers to
    offerConsentLanguage:
      payload.offerConsent === true && customerPhone ? String(payload.offerConsentLanguage || 'en') : null,
    loyaltyPoints,
    loyaltyToken: typeof payload.loyaltyToken === 'string' ? payload.loyaltyToken : '',
  };
}

/** The note for the whole order. A dish's own note stays with that dish, unless it is an allergy. */
function deriveKitchenNote({ hasAllergy, noteText }, itemSnapshots, hasTable) {
  const allergyInstructions = itemSnapshots
    .filter((item) => mentionsAllergy(item.specialInstructions))
    .map((item) => `${item.nameSnapshot}: ${item.specialInstructions}`);

  if (hasAllergy || mentionsAllergy(noteText) || allergyInstructions.length > 0) {
    const text = [noteText, ...allergyInstructions].filter(Boolean).join(' · ');
    return {
      noteTag: 'ALLERGY',
      noteText:
        text ||
        `Customer reported an allergy. Check with the ${hasTable ? 'table' : 'customer'} before preparing.`,
    };
  }

  return { noteTag: noteText ? 'NOTE' : null, noteText: noteText || '' };
}

function recoverTrackingTokenForReplay(existingOrder, { cafe, table, idempotencyKey }) {
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);
  if (String(existingOrder.tableId) !== tableId) {
    throw createOrderError('Idempotency key conflicts with another table order.', 409);
  }

  if (!existingOrder.trackingTokenEncrypted) {
    throw createOrderError('Unable to recover tracking token for this idempotent order.', 500);
  }

  let recoveredToken;
  try {
    recoveredToken = decryptTrackingToken(existingOrder.trackingTokenEncrypted, {
      cafeId,
      tableId,
      idempotencyKey,
    });
  } catch {
    throw createOrderError('Idempotency key verification failed.', 409);
  }

  if (hashTrackingToken(recoveredToken) !== existingOrder.trackingTokenHash) {
    throw createOrderError('Recovered tracking token integrity check failed.', 500);
  }

  return recoveredToken;
}

/** The order an earlier attempt with the same key already placed at this table or counter, or null. */
export async function findRepeatedOrder({
  cafe,
  table,
  orderType = 'dine_in',
  idempotencyKey,
  source,
}) {
  const key = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  if (key.length < 8) return null;
  const existing = await prisma.order.findUnique({
    where: {
      cafeId_idempotencyKey: { cafeId: String(cafe.id || cafe._id), idempotencyKey: key },
    },
  });
  if (!existing) return null;
  const tableId = table ? String(table.id || table._id) : null;
  if (
    existing.source !== source ||
    existing.orderType !== orderType ||
    existing.tableId !== tableId
  ) {
    throw createOrderError(
      `Idempotency key conflicts with another ${table ? 'table ' : ''}order.`,
      409
    );
  }
  return existing;
}

/** A guest's order, placed from the table's QR code. */
export async function createPublicOrder({ cafe, table, payload, participantToken = '' }) {
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);

  const replay = (order) => ({
    created: false,
    idempotentReplay: true,
    order: formatPublicOrderSummary(order, cafe),
    trackingToken: recoverTrackingTokenForReplay(order, {
      cafe,
      table,
      idempotencyKey: order.idempotencyKey,
    }),
  });

  const existing = await findRepeatedOrder({
    cafe,
    table,
    idempotencyKey: payload?.idempotencyKey,
    source: 'guest',
  });
  if (existing) return replay(existing);

  await assertCanTakeGuestOrders(cafeId);
  const input = validateAndNormalizeOrderInput(cafe, payload);

  const unservedCount = await prisma.order.count({
    where: {
      cafeId,
      tableId,
      status: { in: UNSERVED_ORDER_STATUSES },
    },
  });
  if (unservedCount >= MAX_UNSERVED_ORDERS_PER_TABLE) {
    throw createOrderError(
      'This table already has many open orders. Please ask a staff member to help.',
      409
    );
  }

  const placed = await placeOrder({
    cafe,
    table,
    input,
    findSession: () => resolveOrderSession({ cafe, table, rawParticipantToken: participantToken }),
    claimBill: claimGuestBill,
  });
  if (!placed.created) return replay(placed.order);
  return {
    created: true,
    idempotentReplay: false,
    order: formatPublicOrderSummary(placed.order, cafe),
    trackingToken: placed.trackingToken,
  };
}

/** Checks, inside the order's transaction, that the guest is still on a bill that takes orders. */
async function claimGuestBill(tx, link) {
  if (link.billingPartyId) {
    // The bill may have been paid, or this guest may have switched bills, a moment ago
    await lockBillingParties([link.billingPartyId], tx);
    const member = await tx.tableSessionParticipant.findFirst({
      where: {
        sessionId: link.session.id,
        participantId: link.participantId,
        billingPartyId: link.billingPartyId,
      },
      select: { billingParty: { select: { isPaidLocked: true } } },
    });
    if (!member) throw createOrderError('Your bill just changed. Please try again.', 409);
    if (member.billingParty?.isPaidLocked) {
      const err = createOrderError(
        'This bill has already been paid. Start a new bill to place another order.',
        409
      );
      err.code = 'BILLING_PARTY_PAID';
      throw err;
    }
  }
  await recordSessionOrder(link.session.id, tx);
  return link;
}

/**
 * Places an order: prices, tax, stock, coupon, points, number and live updates are the same for
 * guests and staff. The caller has already checked who may order and passes:
 * - `findSession()`: the table's open session, called once the items are known to be orderable
 * - `claimBill(tx, link)`: locks the bill, counts the order on the session and returns
 *   { billingPartyId, billingPartyLabel, participantId, participantLabel }
 * - `placedBy`: the staff member, or null for a guest
 * A takeaway or counter order has no table, session or bill. It passes `orderType` instead, and
 * `settlement` ({ method, amountPaise, handedOver }) when it is paid for on the spot.
 * Returns { created, order, trackingToken }. `created` is false when the same order arrived twice
 * at the same moment; `order` is then the first one.
 */
export async function placeOrder(options) {
  try {
    return await placeNewOrder(options);
  } catch (err) {
    // The second of two identical requests can fail on whatever the first one just used: the
    // key, the last item in stock or the choice of bill. The order itself went through.
    const { cafe, table, orderType, input, placedBy } = options;
    const first = await findRepeatedOrder({
      cafe,
      table,
      orderType,
      idempotencyKey: input.idempotencyKey,
      source: placedBy ? 'staff' : 'guest',
    }).catch((lookupErr) => {
      throw isUniqueViolation(err) ? lookupErr : err;
    });
    if (first) return { created: false, order: first, trackingToken: null };
    throw err;
  }
}

/**
 * What an order costs right now: checks that every dish can be ordered, then applies the coupon,
 * points and tax. Saves nothing.
 */
async function priceOrder({ cafe, input }) {
  const cafeId = String(cafe.id || cafe._id);

  const uniqueIds = [...new Set(input.items.map((i) => i.menuItemId))];
  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: uniqueIds }, cafeId },
  });

  const itemMap = new Map(menuItems.map((m) => [String(m.id), m]));
  if (itemMap.size !== uniqueIds.length) {
    throw createOrderError('One or more selected menu items are invalid for this cafe.', 400);
  }

  const categoryIds = [...new Set(menuItems.map((m) => String(m.categoryId)))];
  const publishedCategories = await prisma.category.findMany({
    where: { id: { in: categoryIds }, cafeId, visibility: 'Published' },
    select: { id: true },
  });
  const publishedCategorySet = new Set(publishedCategories.map((c) => String(c.id)));

  const itemSnapshots = input.items.map((reqItem) => {
    const menuItem = itemMap.get(reqItem.menuItemId);

    if (!publishedCategorySet.has(String(menuItem.categoryId))) {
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
      menuItemId: menuItem.id,
      nameSnapshot: menuItem.name,
      unitPricePaise: menuItem.pricePaise,
      quantity: reqItem.quantity,
      selectedAddOns: resolvedAddOns,
      specialInstructions: reqItem.specialInstructions,
      lineTotalPaise,
    };
  });

  const subtotalPaise = itemSnapshots.reduce((sum, item) => sum + item.lineTotalPaise, 0);

  const sizeProblem = amountProblem(subtotalPaise, LIMITS.orderTotalPaise, 'One order');
  if (sizeProblem) throw createOrderError(sizeProblem, 400);

  let coupon = null;
  let discountPaise = 0;
  if (input.couponCode) {
    const resolved = await resolveApplicableCoupon({ cafeId, code: input.couponCode, subtotalPaise });
    coupon = resolved.coupon;
    discountPaise = resolved.discountPaise;
  }
  const afterCouponPaise = subtotalPaise - discountPaise;

  let loyaltyPhone = '';
  let loyaltyPointsRedeemed = 0;
  if (input.loyaltyPoints > 0) {
    const config = getLoyaltyConfig(cafe);
    if (!config.enabled) throw createOrderError('This cafe does not run a loyalty programme.', 400);
    loyaltyPhone = verifyLoyaltyToken(input.loyaltyToken, cafe);
    const account = await prisma.loyaltyAccount.findUnique({
      where: { cafeId_phone: { cafeId, phone: loyaltyPhone } },
    });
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

  const qtyByItemId = new Map();
  for (const snap of itemSnapshots) {
    const id = String(snap.menuItemId);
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

  return {
    itemMap,
    itemSnapshots,
    qtyByItemId,
    coupon,
    loyaltyPhone,
    loyaltyPointsRedeemed,
    subtotalPaise,
    discountPaise,
    loyaltyDiscountPaise,
    taxPaise,
    totalPaise,
  };
}

/** The exact total for these dishes and coupon, so staff can take payment before sending the order. */
export async function quoteOrder({ cafe, payload }) {
  const input = { ...normalizeOrderItems(payload || {}), loyaltyPoints: 0 };
  const { coupon, subtotalPaise, discountPaise, taxPaise, totalPaise } = await priceOrder({ cafe, input });
  return { couponCode: coupon?.code || '', subtotalPaise, discountPaise, taxPaise, totalPaise };
}

async function placeNewOrder({
  cafe,
  table = null,
  orderType = 'dine_in',
  input,
  placedBy = null,
  findSession = async () => null,
  claimBill = async () => ({}),
  settlement = null,
}) {
  const cafeId = String(cafe.id || cafe._id);
  const tableId = table ? String(table.id || table._id) : null;
  const source = placedBy ? 'staff' : 'guest';

  const {
    itemMap,
    itemSnapshots,
    qtyByItemId,
    coupon,
    loyaltyPhone,
    loyaltyPointsRedeemed,
    subtotalPaise,
    discountPaise,
    loyaltyDiscountPaise,
    taxPaise,
    totalPaise,
  } = await priceOrder({ cafe, input });
  if (settlement && settlement.amountPaise !== totalPaise) {
    // For example, a price changed after the staff member's screen loaded
    const err = createOrderError(
      'The total has changed, so the order was not placed. Check the new total and try again.',
      409
    );
    err.code = 'TOTAL_CHANGED';
    throw err;
  }

  const { noteTag: derivedNoteTag, noteText: derivedNoteText } = deriveKitchenNote(
    input,
    itemSnapshots,
    Boolean(table)
  );

  const sessionLink = await findSession();

  const { rawToken, tokenHash } = generateTrackingTokenPair();
  // Nobody follows an order without a table from their phone, so that token is not kept
  const trackingTokenEncrypted = table
    ? encryptTrackingToken(rawToken, { cafeId, tableId, idempotencyKey: input.idempotencyKey })
    : null;

  let createdOrder = null;
  let updatedTableDoc = null;
  let soldOutItemIds = [];

  await withTransaction(async (tx) => {
    soldOutItemIds = [];
    const bill = await claimBill(tx, sessionLink);

    // Always in the same order, so two orders with the same items can't block each other
    for (const [id, qty] of [...qtyByItemId].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const item = itemMap.get(id);
      if (!Number.isInteger(item.stockQuantity)) continue;
      const takenCount = await tx.menuItem.updateMany({
        where: { id: item.id, cafeId, stockQuantity: { gte: qty } },
        data: { stockQuantity: { decrement: qty } },
      });
      if (takenCount.count !== 1) {
        throw createOrderError(`Not enough "${item.name}" left. Please reduce the quantity.`, 409);
      }
      const taken = await tx.menuItem.findUnique({ where: { id: item.id } });
      if (taken && taken.stockQuantity === 0) {
        await tx.menuItem.updateMany({
          where: { id: item.id, stockQuantity: 0 },
          data: { availability: 'Sold out', soldOutReason: 'Stock ran out' },
        });
        soldOutItemIds.push(item.id);
      }
    }

    if (coupon) {
      await consumeCouponUse(coupon, tx);
    }

    if (loyaltyPointsRedeemed > 0) {
      const spent = await tx.loyaltyAccount.updateMany({
        where: { cafeId, phone: loyaltyPhone, pointsBalance: { gte: loyaltyPointsRedeemed } },
        data: { pointsBalance: { decrement: loyaltyPointsRedeemed } },
      });
      if (spent.count !== 1) throw createOrderError('Not enough loyalty points.', 409);
    }

    const nextOrderNumber = await getNextSequence(cafeId, 'orderNumber', tx, 1000);
    const now = new Date();
    const handedOver = Boolean(settlement?.handedOver);
    const timestamps = { receivedAt: now.toISOString() };
    if (handedOver) {
      timestamps.servedAt = timestamps.receivedAt;
      timestamps.completedAt = timestamps.receivedAt;
    }

    const inserted = await tx.order.create({
      data: {
        cafeId,
        orderNumber: nextOrderNumber,
        orderType,
        tableId,
        tableNumber: table?.number || '',
        tableSessionId: sessionLink?.session.id || null,
        billingPartyId: bill.billingPartyId || null,
        billingPartyLabel: bill.billingPartyLabel || '',
        participantId: bill.participantId || null,
        participantLabel: bill.participantLabel || '',
        source,
        placedById: placedBy ? String(placedBy.id || placedBy._id) : null,
        placedByName: placedBy?.name || '',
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
        upi: {
          chosen: Boolean(input.upiChosen),
          status: 'none',
          paymentId: null,
          reference: '',
          rejectReason: '',
        },
        paymentStatus: settlement ? 'Paid' : 'Pending',
        paidAt: settlement ? now : null,
        status: handedOver ? 'completed' : 'new',
        noteTag: derivedNoteTag,
        noteText: derivedNoteText,
        waiterId: table?.assignedWaiterId || null,
        receivedAt: now,
        servedAt: handedOver ? now : null,
        completedAt: handedOver ? now : null,
        timestampsByStatus: timestamps,
        trackingTokenHash: tokenHash,
        trackingTokenEncrypted,
        idempotencyKey: input.idempotencyKey,
      },
    });

    if (input.offerConsentLanguage) {
      await recordOfferConsent(tx, {
        cafeId,
        phone: input.customerDetails.phone,
        language: input.offerConsentLanguage,
        orderNumber: nextOrderNumber,
      });
    }

    if (settlement) {
      await recordCounterPayment(tx, { order: inserted, method: settlement.method, user: placedBy });
    }

    let occupiedTable = null;
    if (table) {
      const occupied = await tx.table.updateMany({
        where: { id: tableId, cafeId, retiredAt: null },
        data: { status: 'Occupied', activeOrderId: inserted.id },
      });
      if (occupied.count !== 1) {
        throw createOrderError('This table is no longer available. Please ask a staff member.', 409);
      }
      occupiedTable = await tx.table.findUnique({ where: { id: tableId } });
    }

    if (inserted.billingPartyId) {
      await syncBillingPartyPaymentState(inserted.billingPartyId, tx);
    }

    createdOrder = inserted;
    updatedTableDoc = occupiedTable;
  });

  emitOrderCreated({ cafeId, order: createdOrder });
  if (updatedTableDoc) {
    emitTableStatusUpdated({ cafeId, table: updatedTableDoc });
  }
  for (const itemId of soldOutItemIds) {
    emitMenuUpdated({
      cafeId,
      action: 'availability_updated',
      item: { id: itemId, availability: 'Sold out' },
    });
  }
  if (createdOrder.paymentMethod === 'pay_at_counter') {
    void notifyOrderReceived({ order: createdOrder, cafe });
  }

  return { created: true, order: createdOrder, trackingToken: rawToken };
}

export async function verifyCustomerOrderTracking({ cafeSlug, orderNumber, rawTrackingToken }) {
  const cafe = await resolveCafeBySlug(cafeSlug);
  const parsedNumber = toOrderNumber(orderNumber);

  if (!parsedNumber) {
    throw createOrderError('Invalid order number.', 400);
  }

  if (!rawTrackingToken || typeof rawTrackingToken !== 'string' || !rawTrackingToken.trim()) {
    throw createOrderError(
      'Tracking token must be provided in the Authorization Bearer header.',
      401
    );
  }

  const trackingTokenHash = hashTrackingToken(rawTrackingToken.trim());
  const order = await prisma.order.findFirst({
    where: {
      cafeId: cafe.id,
      orderNumber: parsedNumber,
      trackingTokenHash,
    },
  });

  if (!order) {
    throw createOrderError('Invalid tracking token or order not found.', 401);
  }

  return { cafe, order: { ...order, _id: order.id } };
}

const TABLE_BILL_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * Unpaid counter orders on one bill. Without a billing party (a phone that has not joined the
 * session), only orders that belong to no group: never another group's bill.
 */
export async function findOpenBillOrders({ cafe, table, billingPartyId = null }) {
  const windowStart = new Date(Date.now() - TABLE_BILL_WINDOW_MS);
  const sittingStart = table.sittingStartedAt ? new Date(table.sittingStartedAt) : null;
  const since = sittingStart && sittingStart > windowStart ? sittingStart : windowStart;

  return prisma.order.findMany({
    where: {
      cafeId: String(cafe.id || cafe._id),
      tableId: String(table.id || table._id),
      billingPartyId: billingPartyId ? String(billingPartyId) : null,
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Pending',
      status: { notIn: ['cancelled', 'rejected'] },
      createdAt: { gte: since },
    },
    orderBy: [{ createdAt: 'asc' }, { orderNumber: 'asc' }],
  });
}

async function findBillUpiPayment({ cafe, table, orders }) {
  const ids = [...new Set(orders.map((o) => o.upi?.paymentId && String(o.upi.paymentId)).filter(Boolean))];
  if (ids.length === 0) return null;
  const latest = await prisma.upiPayment.findFirst({
    where: {
      id: { in: ids },
      cafeId: String(cafe.id || cafe._id),
      tableId: String(table.id || table._id),
    },
    orderBy: { createdAt: 'desc' },
  });
  return latest ? formatUpiPayment(latest) : null;
}

export async function getTableBill({ cafe, table, billingParty = null }) {
  const orders = await findOpenBillOrders({
    cafe,
    table,
    billingPartyId: billingParty?.id || null,
  });
  const sum = (field) => orders.reduce((total, order) => total + (order[field] || 0), 0);
  const upiPayment = await findBillUpiPayment({ cafe, table, orders });

  return {
    tableNumber: table.number,
    ...(billingParty
      ? {
          billingParty: {
            id: String(billingParty.id),
            partyNumber: billingParty.partyNumber,
            name: partyDisplayName(billingParty),
            kind: billingParty.kind || 'group',
            paymentStatus: billingParty.paymentStatus || 'unpaid',
            isPaidLocked: Boolean(billingParty.isPaidLocked),
            paidAt: billingParty.paidAt || null,
          },
        }
      : {}),
    cafeName: cafe.name,
    cafeAddress: cafe.address || cafe.location || '',
    cafePhone: cafe.phone || '',
    cafeGstin: cafe.gstin || '',
    taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
    orders: orders.map((order) => ({
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      participantLabel: order.participantLabel || '',
      upi: {
        chosen: Boolean(order.upi?.chosen),
        status: order.upi?.status || 'none',
      },
      // Names are only for the group that shares this bill
      customerName: (billingParty && order.customerDetails?.name) || 'Guest',
      createdAt: order.createdAt,
      items: (order.items || []).map((item) => {
        const qty = Math.max(1, Number(item.quantity || 1));
        const unitPricePaise = Number.isInteger(item.unitPricePaise)
          ? item.unitPricePaise
          : Math.round((item.lineTotalPaise || 0) / qty);
        return {
          name: item.nameSnapshot,
          quantity: item.quantity,
          unitPricePaise,
          selectedAddOns: (item.selectedAddOns || []).map((a) => ({ label: a.label })),
          lineTotalPaise: item.lineTotalPaise,
        };
      }),
      subtotalPaise: order.subtotalPaise,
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

export async function getParticipantSessionView({ cafe, table, rawParticipantToken }) {
  const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken });
  if (!session || !participant) throw sessionEndedError();

  const partyId = participant.billingPartyId ? String(participant.billingPartyId) : null;
  const orders = await prisma.order.findMany({
    where: {
      cafeId: String(cafe.id || cafe._id),
      tableSessionId: session.id,
      // The group's orders, plus this guest's own from a bill they have since left
      OR: [
        { participantId: participant.participantId },
        ...(partyId ? [{ billingPartyId: partyId }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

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

  return { session: formatSessionForGuest(session, participant, participant.billingParty), orders: mine };
}
