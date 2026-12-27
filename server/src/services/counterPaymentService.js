import { isUniqueViolation } from '../utils/prismaErrors.js';

/** How staff can take money. Older app versions send no method, which is kept as "unspecified". */
export const COUNTER_PAYMENT_METHODS = Object.freeze(['cash', 'card', 'upi']);
export const UNSPECIFIED_METHOD = 'unspecified';

/** Order payment status when an owner or manager closes an order that was never paid. */
export const NOT_COLLECTED = 'Not collected';

function counterError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

export function parseCounterMethod(raw, { required = false, allowed = COUNTER_PAYMENT_METHODS } = {}) {
  const method = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!method && (raw === undefined || raw === null || raw === '')) {
    if (required) throw counterError(`Choose how it was paid: ${allowed.join(', ')}.`, 400);
    return UNSPECIFIED_METHOD;
  }
  if (!allowed.includes(method)) {
    throw counterError(`Payment method must be one of: ${allowed.join(', ')}.`, 400);
  }
  return method;
}

export function needsPaymentAtCounter(order) {
  return order.paymentMethod === 'pay_at_counter' && order.paymentStatus === 'Pending';
}

/** Taking cash while a UPI payment waits for a check could charge the guest twice. */
export function assertNoUpiClaim(orders) {
  if (orders.some((order) => order.upi?.status === 'claimed')) {
    throw counterError(
      'This guest says they paid by UPI. Confirm or reject that payment first.',
      409,
      'UPI_CHECK_PENDING'
    );
  }
}

/**
 * Completing an unpaid counter order needs an answer about the money: collected (and how), or
 * never paid, which needs a reason and does not count as sales. Null when nothing is due.
 */
export function resolveCompletionPayment(order, body, reason, { requireMethod = false } = {}) {
  if (!needsPaymentAtCounter(order)) return null;
  assertNoUpiClaim([order]);
  if (body.paymentCollected === true) {
    const method = parseCounterMethod(body.paymentMethod, { required: requireMethod });
    return { collected: true, method };
  }
  if (body.notCollected === true) {
    if (reason.length < 3) {
      throw counterError('Give a reason for closing this order without payment.', 400);
    }
    return { collected: false };
  }
  throw counterError(
    `Order #${order.orderNumber} is not paid yet. Confirm the payment, or close it as not collected.`,
    409,
    'PAYMENT_NOT_CONFIRMED'
  );
}

async function record(tx, { kind, order, method, user, upiPaymentId = null, note = '' }) {
  try {
    return await tx.counterPayment.create({
      data: {
        cafeId: order.cafeId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber || '',
        kind,
        method,
        amountPaise: order.totalPaise || 0,
        upiPaymentId,
        note: String(note || '').slice(0, 200),
        recordedById: user?.id ? String(user.id) : null,
        recordedByName: user?.name || 'Staff',
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw counterError(
        `A ${kind} for order #${order.orderNumber} was already recorded. Please refresh.`,
        409
      );
    }
    throw err;
  }
}

/** Call in the same transaction that marks the order as paid. */
export function recordCounterPayment(tx, details) {
  return record(tx, { ...details, kind: 'payment' });
}

export function recordCounterRefund(tx, details) {
  return record(tx, { ...details, kind: 'refund' });
}

/** A cancelled or rejected order whose money the cafe still holds outside Razorpay's order payments. */
export function isCounterRefundDue(order) {
  return (
    ['cancelled', 'rejected'].includes(order.status) &&
    order.paymentMethod === 'pay_at_counter' &&
    order.paymentStatus === 'Paid'
  );
}

/** Call in the transaction that cancels the order. Returns the order, updated if a refund is due. */
export async function markCounterRefundDue(tx, order) {
  if (!order || !isCounterRefundDue(order)) return order;
  return tx.order.update({ where: { id: order.id }, data: { refundStatus: 'pending' } });
}
