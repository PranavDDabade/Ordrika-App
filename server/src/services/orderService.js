import mongoose from 'mongoose';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { Counter } from '../models/Counter.js';
import { Table } from '../models/Table.js';
import { encryptTrackingToken, decryptTrackingToken } from '../utils/tokenCrypto.js';
import { resolveCafeBySlug } from './qrService.js';
import { emitOrderCreated, emitTableStatusUpdated } from '../socket/socketEvents.js';

export const ALLOWED_PUBLIC_PAYMENT_METHODS = Object.freeze(['pay_at_counter', 'razorpay']);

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
export const FEEDBACK_ELIGIBLE_STATUSES = Object.freeze(['served', 'completed']);

export const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  new: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing', 'rejected', 'cancelled'],
  preparing: ['ready', 'cancelled'],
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

/**
 * Maximum number of simultaneously open (non-terminal) orders a single table may hold.
 * Guests can order in rounds (e.g. mains, then dessert) without waiting for staff to close
 * the previous order, while abandoned/spam orders are still bounded.
 */
export const MAX_OPEN_ORDERS_PER_TABLE = 6;

/**
 * Re-points or releases a table after `closedOrderId` reaches a terminal status.
 * If another open, staff-visible order remains on the table (counter orders, or paid Razorpay
 * orders), the table stays Occupied and its activeOrderId moves to the oldest such order;
 * otherwise it becomes Available. Abandoned unpaid Razorpay orders never hold a table.
 * Only touches the table when it still references the closed order (or no order).
 */
export async function reassignTableAfterOrderClosed(
  { cafeId, tableId, closedOrderId },
  session = null
) {
  const opts = session ? { session } : {};
  const nextOpen = await Order.findOne(
    {
      cafeId,
      tableId,
      _id: { $ne: closedOrderId },
      status: { $nin: TERMINAL_ORDER_STATUSES },
      ...STAFF_VISIBLE_PAYMENT_FILTER,
    },
    { _id: 1 },
    opts
  ).sort({ createdAt: 1, orderNumber: 1 });

  const filter = {
    _id: tableId,
    cafeId,
    activeOrderId: { $in: [closedOrderId, null] },
  };

  const update = nextOpen
    ? { $set: { activeOrderId: nextOpen._id, status: 'Occupied' } }
    : { $set: { activeOrderId: null, status: 'Available' } };

  return Table.findOneAndUpdate(filter, update, { new: true, ...opts });
}

/**
 * Releases (or re-points) a table lock when an order transitions to a terminal status.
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
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    status: order.status,
    statusReason: order.statusReason || '',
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
    feedback: order.feedback?.submittedAt
      ? {
          rating: order.feedback.rating,
          comment: order.feedback.comment || '',
          submittedAt: order.feedback.submittedAt,
        }
      : null,
    canLeaveFeedback:
      FEEDBACK_ELIGIBLE_STATUSES.includes(order.status) && !order.feedback?.submittedAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function validateAndNormalizeOrderInput(cafe, payload = {}) {
  if (cafe.preferences?.acceptNewOrders === false) {
    throw createOrderError('This cafe is currently not accepting new orders.', 403);
  }

  const rawKey = payload.idempotencyKey;
  if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length < 8 || rawKey.trim().length > 128) {
    throw createOrderError('A valid idempotencyKey (8–128 characters) is required.', 400);
  }
  const idempotencyKey = rawKey.trim();

  const paymentMethod = payload.paymentMethod === undefined ? 'pay_at_counter' : payload.paymentMethod;
  if (typeof paymentMethod !== 'string' || !ALLOWED_PUBLIC_PAYMENT_METHODS.includes(paymentMethod)) {
    throw createOrderError(
      `Unsupported paymentMethod. Allowed values: ${ALLOWED_PUBLIC_PAYMENT_METHODS.join(', ')}.`,
      400
    );
  }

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

  const noteTag = ['ALLERGY', 'NOTE'].includes(payload.noteTag) ? payload.noteTag : null;
  const noteText =
    typeof payload.noteText === 'string' ? payload.noteText.trim().slice(0, 250) : '';

  return {
    idempotencyKey,
    paymentMethod,
    customerDetails: {
      name: (rawName || 'Guest').slice(0, 120),
      email: rawEmail.slice(0, 160),
    },
    items: normalizedItems,
    noteTag: noteText ? noteTag || 'NOTE' : null,
    noteText,
  };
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
export async function createPublicOrder({ cafe, table, payload }) {
  const input = validateAndNormalizeOrderInput(cafe, payload);

  // Fast-path idempotency check
  const existing = await Order.findOne({
    cafeId: cafe._id,
    idempotencyKey: input.idempotencyKey,
  }).select('+trackingTokenEncrypted +trackingTokenHash');

  if (existing) {
    const recoveredToken = recoverTrackingTokenForReplay(existing, {
      cafe,
      table,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      created: false,
      idempotentReplay: true,
      order: formatPublicOrderSummary(existing, cafe),
      trackingToken: recoveredToken,
    };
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
  const taxRateBps = Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0;
  const taxPaise = Math.round((subtotalPaise * taxRateBps) / 10000);
  const totalPaise = subtotalPaise + taxPaise;

  let derivedNoteTag = input.noteTag;
  let derivedNoteText = input.noteText;
  if (!derivedNoteText) {
    const firstInstruction = itemSnapshots.find((i) => i.specialInstructions)?.specialInstructions;
    if (firstInstruction) {
      derivedNoteTag = 'NOTE';
      derivedNoteText = firstInstruction;
    }
  }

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

  try {
    await session.withTransaction(async () => {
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
            customerDetails: input.customerDetails,
            items: itemSnapshots,
            subtotalPaise,
            taxPaise,
            totalPaise,
            paymentMethod: input.paymentMethod,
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

      // Bound the number of open orders per table (rounds are allowed, spam is not)
      const openOrderCount = await Order.countDocuments(
        {
          cafeId: cafe._id,
          tableId: table._id,
          status: { $nin: TERMINAL_ORDER_STATUSES },
        },
        { session }
      );

      if (openOrderCount > MAX_OPEN_ORDERS_PER_TABLE) {
        throw createOrderError(
          `This table already has ${MAX_OPEN_ORDERS_PER_TABLE} open orders. Please ask a waiter for help.`,
          409
        );
      }

      // Mark the table Occupied; keep the existing activeOrderId (oldest open order) if present
      const claimedTable = await Table.findOneAndUpdate(
        { _id: table._id, cafeId: cafe._id },
        [
          {
            $set: {
              status: 'Occupied',
              activeOrderId: { $ifNull: ['$activeOrderId', inserted._id] },
            },
          },
        ],
        { new: true, session }
      );

      if (!claimedTable) {
        throw createOrderError('Table not found for this cafe.', 404);
      }

      createdOrder = inserted;
      updatedTableDoc = claimedTable;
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

/**
 * Stores one-time guest feedback (1–5 rating + optional comment) for a served/completed order.
 * Authorization is the order's tracking token, same as public tracking.
 */
export async function submitCustomerOrderFeedback({
  cafeSlug,
  orderNumber,
  rawTrackingToken,
  payload = {},
}) {
  const { cafe, order } = await verifyCustomerOrderTracking({
    cafeSlug,
    orderNumber,
    rawTrackingToken,
  });

  const rating = Number(payload.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw createOrderError('Rating must be a whole number between 1 and 5.', 400);
  }

  const comment =
    typeof payload.comment === 'string' ? payload.comment.trim().slice(0, 500) : '';

  if (!FEEDBACK_ELIGIBLE_STATUSES.includes(order.status)) {
    throw createOrderError('Feedback can be shared once your order has been served.', 409);
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, cafeId: cafe._id, 'feedback.submittedAt': null },
    {
      $set: {
        'feedback.rating': rating,
        'feedback.comment': comment,
        'feedback.submittedAt': new Date(),
      },
    },
    { new: true }
  );

  if (!updated) {
    throw createOrderError('Feedback has already been submitted for this order.', 409);
  }

  return { cafe, order: updated };
}
