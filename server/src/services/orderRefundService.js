import { prisma, withTransaction } from '../config/db.js';
import { emitRefundUpdated } from '../socket/socketEvents.js';
import { normalizePhone } from './notificationService.js';
import { COUNTER_PAYMENT_METHODS } from './counterPaymentService.js';
import { getRazorpayGateway } from './razorpayClient.js';

/**
 * Refunds and corrections for orders that can no longer be cancelled (ready, served or completed).
 * Cancelled and rejected orders keep their own flow in refundService.js.
 *
 * The order total and the payment records are never rewritten. Each refund is its own row, and what
 * the cafe kept is the total minus the processed ones.
 */
export const REFUNDABLE_STATUSES = Object.freeze(['ready', 'served', 'completed']);
/** The payment was recorded by mistake and no money was given back. */
export const CORRECTION = 'correction';

const PAID_STATUSES = ['Paid', 'Partially refunded'];
const MIN_REASON = 3;
const MAX_REASON = 200;
/** How long Razorpay may leave us without an answer before a refund counts as not made. */
const NO_ANSWER_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 2 * 60 * 1000;

function refundError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

const sum = (rows) => rows.reduce((total, row) => total + row.amountPaise, 0);

/** What can still be given back. Refunds on their way count as given, failed ones do not. */
export function refundablePaise(order, refunds = order?.refunds || []) {
  if (!REFUNDABLE_STATUSES.includes(order?.status) || !PAID_STATUSES.includes(order.paymentStatus)) {
    return 0;
  }
  return Math.max(0, (order.totalPaise || 0) - sum(refunds.filter((r) => r.status !== 'failed')));
}

function isPaidOnline(order) {
  return order.paymentMethod === 'razorpay' && Boolean(order.latestPaymentId);
}

/** The ways this order's money can go back, best one first. */
export function refundMethods(order) {
  if (isPaidOnline(order)) return ['razorpay', ...COUNTER_PAYMENT_METHODS];
  return [...COUNTER_PAYMENT_METHODS, ...(order.billPaymentId ? ['online'] : []), CORRECTION];
}

export function formatRefund(refund) {
  return {
    id: refund.id,
    amountPaise: refund.amountPaise,
    currency: refund.currency,
    method: refund.method,
    reason: refund.reason,
    status: refund.status,
    failureReason: refund.failureReason || '',
    initiatedByName: refund.initiatedByName || '',
    createdAt: refund.createdAt,
    completedAt: refund.completedAt || null,
  };
}

function parseRefundInput(body = {}) {
  const amountPaise = body.amountPaise;
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) {
    throw refundError('Enter the amount to refund.', 400);
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
    throw refundError(`Give a reason of ${MIN_REASON} to ${MAX_REASON} characters.`, 400);
  }
  const key = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!/^[\w-]{8,128}$/.test(key)) {
    throw refundError('A valid idempotencyKey (8–128 characters) is required.', 400);
  }
  return { amountPaise, reason, idempotencyKey: key, method: String(body.method || '').trim().toLowerCase() };
}

/** Points earned on an order go back when all of its money does. The balance never drops below 0. */
async function takeBackPoints(tx, order) {
  const phone = normalizePhone(order.customerDetails?.phone || '');
  if (!phone || !(order.loyaltyPointsEarned > 0)) return;
  await tx.$executeRaw`
    UPDATE loyalty_accounts
    SET points_balance = GREATEST(0, points_balance - ${order.loyaltyPointsEarned})
    WHERE cafe_id = ${order.cafeId}::uuid AND phone = ${phone}`;
}

/** Puts the outcome of all refunds on the order and its online payment. Needs the order locked. */
async function applyRefundTotals(tx, order) {
  const refunds = await tx.orderRefund.findMany({
    where: { orderId: order.id },
    orderBy: { createdAt: 'asc' },
  });
  const processed = refunds.filter((r) => r.status === 'processed');
  const givenBack = sum(processed);
  const isFull = givenBack >= order.totalPaise;

  let refundStatus = 'none';
  if (refunds.some((r) => r.status === 'pending')) refundStatus = 'pending';
  else if (refunds.at(-1)?.status === 'failed') refundStatus = 'failed';
  else if (processed.length > 0) refundStatus = 'processed';

  let paymentStatus = order.paymentStatus;
  if (givenBack > 0) paymentStatus = isFull ? 'Refunded' : 'Partially refunded';
  if (paymentStatus === 'Refunded' && order.paymentStatus !== 'Refunded') await takeBackPoints(tx, order);

  const online = processed.filter((r) => r.method === 'razorpay');
  if (online.length > 0 && online[0].paymentId) {
    const payment = await tx.payment.findUnique({ where: { id: online[0].paymentId } });
    const refundedAmountPaise = sum(online);
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        refundedAmountPaise,
        refundedAt: new Date(),
        status: refundedAmountPaise >= payment.amountPaise ? 'refunded' : 'partially_refunded',
      },
    });
  }
  return tx.order.update({
    where: { id: order.id },
    data: { refundStatus, paymentStatus },
    include: { refunds: { orderBy: { createdAt: 'asc' } } },
  });
}

async function lockOrder(tx, orderId) {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
  return tx.order.findUnique({
    where: { id: orderId },
    include: { refunds: { orderBy: { createdAt: 'asc' } } },
  });
}

/** Moves a pending refund to its final state, once. Returns the order, or null if it was settled. */
async function settleRefund(refundId, { status, failureReason = '', providerRefundId = null }) {
  const row = await prisma.orderRefund.findUnique({ where: { id: refundId } });
  const order = await withTransaction(async (tx) => {
    const locked = await lockOrder(tx, row.orderId);
    const claimed = await tx.orderRefund.updateMany({
      where: { id: refundId, status: 'pending' },
      data: {
        status,
        failureReason: String(failureReason).slice(0, 250),
        completedAt: new Date(),
        ...(providerRefundId ? { providerRefundId } : {}),
      },
    });
    if (claimed.count !== 1) return null;
    return applyRefundTotals(tx, locked);
  });
  if (!order) return null;

  await prisma.securityEvent.create({
    data: {
      event:
        status === 'processed'
          ? `Razorpay paid the refund for order #${order.orderNumber}`
          : `Refund for order #${order.orderNumber} failed: ${String(failureReason).slice(0, 200)}`,
      action: `admin.order.refund_${status}`,
      userId: null,
      userName: 'Razorpay',
      cafeId: order.cafeId,
      workspaceName: 'Cafe workspace',
      orderId: order.id,
      orderNumber: order.orderNumber,
      tableNumber: order.tableNumber,
      occurredAt: new Date(),
    },
  });
  emitRefundUpdated({ cafeId: order.cafeId, order });
  return order;
}

function gatewayMessage(err) {
  return String(err?.error?.description || err?.message || 'Razorpay did not accept the refund.');
}

/** Razorpay answered with a clear "no" (4xx). Anything else may still have gone through. */
function isClearRefusal(err) {
  const status = Number(err?.statusCode || 0);
  const notConfigured = status === 503 && !err.error;
  return (status >= 400 && status < 500) || notConfigured;
}

async function sendToRazorpay({ refund, payment, razorpayGateway, razorpayConfig }) {
  try {
    const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
    const answer = await gateway.refundPayment(payment.providerPaymentId, {
      amount: refund.amountPaise,
      notes: { orderNumber: String(refund.orderNumber), refundId: refund.id },
    });
    if (answer?.id) {
      await prisma.orderRefund.update({
        where: { id: refund.id },
        data: { providerRefundId: answer.id },
      });
    }
    if (answer?.status === 'processed') await settleRefund(refund.id, { status: 'processed' });
    if (answer?.status === 'failed') {
      await settleRefund(refund.id, {
        status: 'failed',
        failureReason: 'Razorpay reported that the refund failed.',
      });
    }
  } catch (err) {
    // Without a clear refusal the refund stays pending and sweepOrderRefunds asks Razorpay later
    if (isClearRefusal(err)) {
      await settleRefund(refund.id, { status: 'failed', failureReason: gatewayMessage(err) });
    } else {
      console.error(`[refund] No answer for order #${refund.orderNumber}:`, gatewayMessage(err));
    }
  }
}

/** Refunds all or part of a served or completed order. The caller checks that the user is an owner. */
export async function createOrderRefund({
  cafeId,
  workspaceName,
  user,
  orderNumber,
  body,
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const input = parseRefundInput(body);
  const found = await prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId, orderNumber } },
    select: { id: true },
  });
  if (!found) throw refundError('Order not found.', 404);

  const { refund, order, payment, replay } = await withTransaction(async (tx) => {
    const locked = await lockOrder(tx, found.id);
    const existing = await tx.orderRefund.findUnique({
      where: { cafeId_idempotencyKey: { cafeId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) {
      if (existing.orderId !== locked.id || existing.amountPaise !== input.amountPaise) {
        throw refundError('This refund request was already used for something else. Please refresh.', 409);
      }
      return { refund: existing, order: locked, replay: true };
    }

    if (!REFUNDABLE_STATUSES.includes(locked.status)) {
      throw refundError(
        ['cancelled', 'rejected'].includes(locked.status)
          ? 'This order was cancelled. Use the refund on the cancelled order instead.'
          : 'This order can still be cancelled, which also refunds it.',
        409
      );
    }
    if (!PAID_STATUSES.includes(locked.paymentStatus)) {
      throw refundError(
        locked.paymentStatus === 'Refunded'
          ? 'This order was already refunded in full.'
          : 'This order has no payment to refund.',
        409
      );
    }
    if (locked.refunds.some((r) => r.status === 'pending')) {
      throw refundError('Another refund for this order is still being processed. Please wait for it.', 409);
    }

    const methods = refundMethods(locked);
    if (!methods.includes(input.method)) {
      throw refundError(`Choose how the money goes back: ${methods.join(', ')}.`, 400);
    }
    const left = refundablePaise(locked);
    if (input.amountPaise > left) {
      throw refundError(
        `Only ₹${(left / 100).toFixed(2)} of this order can still be refunded.`,
        409,
        'REFUND_TOO_LARGE'
      );
    }

    let paid = null;
    if (input.method === 'razorpay') {
      paid = await tx.payment.findUnique({ where: { id: locked.latestPaymentId } });
      const online = paid ? paid.amountPaise - paid.refundedAmountPaise : 0;
      if (!paid?.providerPaymentId || !['captured', 'partially_refunded'].includes(paid.status)) {
        throw refundError('Razorpay has no payment to refund for this order.', 409);
      }
      if (input.amountPaise > online) {
        throw refundError(
          `Only ₹${(online / 100).toFixed(2)} of the online payment can still be refunded.`,
          409,
          'REFUND_TOO_LARGE'
        );
      }
    }

    const isOnline = input.method === 'razorpay';
    const created = await tx.orderRefund.create({
      data: {
        cafeId,
        orderId: locked.id,
        orderNumber: locked.orderNumber,
        paymentId: paid?.id || null,
        method: input.method,
        amountPaise: input.amountPaise,
        currency: paid?.currency || 'INR',
        reason: input.reason,
        // Staff give counter money back themselves, so it is done once it is recorded
        status: isOnline ? 'pending' : 'processed',
        completedAt: isOnline ? null : new Date(),
        idempotencyKey: input.idempotencyKey,
        initiatedById: String(user.id || user._id),
        initiatedByName: user.name || 'Owner',
      },
    });
    const what = input.method === CORRECTION ? 'Payment correction' : 'Refund';
    await tx.securityEvent.create({
      data: {
        event: `${what} of ₹${(created.amountPaise / 100).toFixed(2)} (${created.method}) for order #${locked.orderNumber}: ${created.reason}`,
        action: 'admin.order.refund_created',
        userId: String(user.id || user._id),
        userName: user.name || 'Owner',
        cafeId,
        workspaceName: workspaceName || 'Cafe workspace',
        orderId: locked.id,
        orderNumber: locked.orderNumber,
        tableNumber: locked.tableNumber,
        occurredAt: new Date(),
      },
    });
    return { refund: created, order: await applyRefundTotals(tx, locked), payment: paid, replay: false };
  });

  if (!replay) {
    emitRefundUpdated({ cafeId, order });
    if (refund.method === 'razorpay') {
      await sendToRazorpay({ refund, payment, razorpayGateway, razorpayConfig });
    }
  }
  return { orderId: order.id, refundId: refund.id, replay };
}

/** Razorpay says how a refund ended. Safe to receive any number of times. */
export async function handleOrderRefundWebhook({ eventType, payload }) {
  const entity = payload?.payload?.refund?.entity;
  if (!entity?.id) return null;
  const refund =
    (await prisma.orderRefund.findUnique({ where: { providerRefundId: entity.id } })) ||
    // The answer to our own request may not have been saved yet
    (/^[0-9a-f-]{36}$/i.test(String(entity.notes?.refundId || ''))
      ? await prisma.orderRefund.findUnique({ where: { id: entity.notes.refundId }, include: { payment: true } })
      : null);
  if (!refund || refund.method !== 'razorpay') return null;
  if (Number(entity.amount) !== refund.amountPaise) return { ok: true, ignored: true, eventType };
  if (refund.payment && refund.payment.providerPaymentId !== entity.payment_id) {
    return { ok: true, ignored: true, eventType };
  }
  const settled = await settleRefund(refund.id, {
    status: eventType === 'refund.failed' ? 'failed' : 'processed',
    failureReason: eventType === 'refund.failed' ? 'Razorpay reported that the refund failed.' : '',
    providerRefundId: entity.id,
  });
  return { ok: true, eventType, duplicate: !settled };
}

/** Asks Razorpay about refunds that have not ended yet. Runs every minute with the order sweep. */
export async function sweepOrderRefunds({ razorpayGateway = null, razorpayConfig = {}, now = new Date() } = {}) {
  const waiting = await prisma.orderRefund.findMany({
    where: {
      status: 'pending',
      method: 'razorpay',
      createdAt: { lt: new Date(now.getTime() - POLL_INTERVAL_MS) },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - POLL_INTERVAL_MS) } }],
    },
    include: { payment: true },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });
  for (const refund of waiting) {
    try {
      await prisma.orderRefund.update({ where: { id: refund.id }, data: { lastCheckedAt: now } });
      const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
      const { providerPaymentId, refundedAmountPaise } = refund.payment;
      if (refund.providerRefundId) {
        const current = await gateway.fetchRefund(providerPaymentId, refund.providerRefundId);
        if (current?.status === 'processed') await settleRefund(refund.id, { status: 'processed' });
        if (current?.status === 'failed') {
          await settleRefund(refund.id, {
            status: 'failed',
            failureReason: 'Razorpay reported that the refund failed.',
          });
        }
        continue;
      }
      // We never heard back. Only one refund runs at a time, so a higher total means this one worked
      const current = await gateway.fetchPayment(providerPaymentId);
      if (Number(current?.amount_refunded || 0) >= refundedAmountPaise + refund.amountPaise) {
        await settleRefund(refund.id, { status: 'processed' });
      } else if (refund.createdAt < new Date(now.getTime() - NO_ANSWER_MS)) {
        await settleRefund(refund.id, {
          status: 'failed',
          failureReason: 'Razorpay did not answer. No money was sent. Try again.',
        });
      }
    } catch (err) {
      console.error(`[refund] Could not check order #${refund.orderNumber}:`, gatewayMessage(err));
    }
  }
}
