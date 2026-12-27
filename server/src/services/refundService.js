import { prisma } from '../config/db.js';
import { getRazorpayGateway } from './razorpayClient.js';
import { emitRefundUpdated } from '../socket/socketEvents.js';
import { isCounterRefundDue } from './counterPaymentService.js';

const MAX_REFUND_ATTEMPTS = 5;
const RETRY_BACKOFF_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 10 * 60 * 1000;
const CLOSED_UNSERVED_STATUSES = ['cancelled', 'rejected'];

function describeGatewayError(err) {
  return String(
    err?.error?.description || err?.message || 'Razorpay did not accept the refund.'
  ).slice(0, 250);
}

async function updateOrderRefund(payment, refundStatus) {
  const current = await prisma.order.findUnique({ where: { id: payment.orderId } });
  // This online payment was an extra one. The counter money is still owed, so keep showing that.
  if (current && isCounterRefundDue(current)) return current;

  let order = await prisma.order.update({
    where: { id: payment.orderId },
    data: { refundStatus },
  }).catch(() => null);
  if (!order) return null;

  if (
    refundStatus === 'processed' &&
    CLOSED_UNSERVED_STATUSES.includes(order.status) &&
    String(order.latestPaymentId) === String(payment.id)
  ) {
    order = await prisma.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'Refunded' },
    });
  }

  emitRefundUpdated({ cafeId: order.cafeId, order });
  return order;
}

async function markProcessed(payment, refundId) {
  const data = {
    refundState: 'processed',
    refundError: '',
    refundedAmountPaise: payment.amountPaise,
    refundedAt: new Date(),
  };
  if (refundId) data.providerRefundId = refundId;
  if (payment.status === 'captured') data.status = 'refunded';
  await prisma.payment.update({ where: { id: payment.id }, data });
  return updateOrderRefund(payment, 'processed');
}

async function markFailed(payment, message) {
  await prisma.payment.update({
    where: { id: payment.id },
    data: { refundState: 'failed', refundError: message },
  });
  console.error(`[refund] Order #${payment.orderNumber}: ${message}`);
  return updateOrderRefund(payment, 'failed');
}

export async function refundPayment({
  paymentId,
  reason = '',
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const pid = String(paymentId);
  const claimed = await prisma.payment.updateMany({
    where: {
      id: pid,
      providerPaymentId: { not: null },
      capturedAt: { not: null },
      refundState: { notIn: ['pending', 'processed'] },
      status: { not: 'refunded' },
    },
    data: {
      refundState: 'pending',
      refundReason: String(reason || '').slice(0, 250),
      refundRequestedAt: new Date(),
      refundAttempts: { increment: 1 },
    },
  });
  if (claimed.count !== 1) return null;

  const payment = await prisma.payment.findUnique({ where: { id: pid } });
  if (!payment) return null;

  const pendingOrder = await updateOrderRefund(payment, 'pending');

  try {
    const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
    if (typeof gateway.refundPayment !== 'function') {
      throw new Error('Refunds are not supported by the configured gateway.');
    }

    if (payment.refundAttempts > 1) {
      const current = await gateway.fetchPayment(payment.providerPaymentId);
      if (Number(current?.amount_refunded || 0) >= payment.amountPaise) {
        return await markProcessed(payment, null);
      }
    }

    const refund = await gateway.refundPayment(payment.providerPaymentId, {
      amount: payment.amountPaise,
      notes: { orderNumber: String(payment.orderNumber), reason: payment.refundReason },
    });
    if (refund?.status === 'failed') {
      return await markFailed(payment, 'Razorpay reported that the refund failed.');
    }
    if (refund?.status === 'processed') {
      return await markProcessed(payment, refund.id);
    }
    await prisma.payment.update({
      where: { id: payment.id },
      data: { providerRefundId: refund?.id || null },
    });
    return pendingOrder;
  } catch (err) {
    return markFailed(payment, describeGatewayError(err));
  }
}

export async function refundCancelledOrder({ orderId, reason, razorpayGateway, razorpayConfig }) {
  const oid = String(orderId);
  const order = await prisma.order.findUnique({ where: { id: oid } });
  if (!order || !CLOSED_UNSERVED_STATUSES.includes(order.status)) return null;

  const payment = await prisma.payment.findFirst({
    where: { orderId: oid, provider: 'razorpay', status: 'captured' },
  });
  if (!payment) {
    // Paid at the counter, by direct UPI or on a group bill: staff give this money back themselves
    if (!isCounterRefundDue(order)) return null;
    emitRefundUpdated({ cafeId: order.cafeId, order });
    return order;
  }

  return (
    (await refundPayment({ paymentId: payment.id, reason, razorpayGateway, razorpayConfig })) ||
    prisma.order.findUnique({ where: { id: oid } })
  );
}

export async function sweepRefunds({
  razorpayGateway = null,
  razorpayConfig = {},
  now = new Date(),
} = {}) {
  const retryBefore = new Date(now.getTime() - RETRY_BACKOFF_MS);

  await prisma.payment.updateMany({
    where: {
      refundState: 'pending',
      providerRefundId: null,
      refundRequestedAt: { lt: retryBefore },
    },
    data: { refundState: 'failed' },
  });

  const failed = await prisma.payment.findMany({
    where: {
      refundState: 'failed',
      refundAttempts: { lt: MAX_REFUND_ATTEMPTS },
      refundRequestedAt: { lt: retryBefore },
    },
    take: 20,
  });
  for (const payment of failed) {
    await refundPayment({
      paymentId: payment.id,
      reason: payment.refundReason,
      razorpayGateway,
      razorpayConfig,
    });
  }

  const pending = await prisma.payment.findMany({
    where: {
      refundState: 'pending',
      providerRefundId: { not: null },
      OR: [
        { lastCheckedAt: null },
        { lastCheckedAt: { lt: new Date(now.getTime() - POLL_INTERVAL_MS) } },
      ],
    },
    take: 20,
  });
  for (const payment of pending) {
    try {
      await prisma.payment.update({ where: { id: payment.id }, data: { lastCheckedAt: now } });
      const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
      const refund = await gateway.fetchRefund(payment.providerPaymentId, payment.providerRefundId);
      if (refund?.status === 'processed') await markProcessed(payment, refund.id);
      else if (refund?.status === 'failed') {
        await markFailed(payment, 'Razorpay reported that the refund failed.');
      }
    } catch (err) {
      console.error(`[refund] Could not check order #${payment.orderNumber}:`, describeGatewayError(err));
    }
  }
}
