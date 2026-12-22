import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { getRazorpayGateway } from './razorpayClient.js';
import { emitRefundUpdated } from '../socket/socketEvents.js';

const MAX_REFUND_ATTEMPTS = 5;
const RETRY_BACKOFF_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 10 * 60 * 1000;
const CLOSED_UNSERVED_STATUSES = ['cancelled', 'rejected'];

function describeGatewayError(err) {
  return String(
    err?.error?.description || err?.message || 'Razorpay did not accept the refund.'
  ).slice(0, 250);
}

/** Copies refund progress to the order, which is what customers and staff see. */
async function updateOrderRefund(payment, refundStatus) {
  let order = await Order.findByIdAndUpdate(
    payment.orderId,
    { $set: { refundStatus } },
    { new: true }
  );
  if (!order) return null;

  // An extra payment can be refunded while the order itself stays paid, so only a closed order
  // whose own payment was returned becomes "Refunded".
  if (
    refundStatus === 'processed' &&
    CLOSED_UNSERVED_STATUSES.includes(order.status) &&
    String(order.latestPaymentId) === String(payment._id)
  ) {
    order = await Order.findByIdAndUpdate(
      order._id,
      { $set: { paymentStatus: 'Refunded' } },
      { new: true }
    );
  }

  emitRefundUpdated({ cafeId: order.cafeId, order });
  return order;
}

async function markProcessed(payment, refundId) {
  const set = {
    refundState: 'processed',
    refundError: '',
    refundedAmountPaise: payment.amountPaise,
    refundedAt: new Date(),
  };
  if (refundId) set.providerRefundId = refundId;
  // Extra captures never held the "captured" status, see applyCapturedPayment
  if (payment.status === 'captured') set.status = 'refunded';
  await Payment.updateOne({ _id: payment._id }, { $set: set });
  return updateOrderRefund(payment, 'processed');
}

async function markFailed(payment, message) {
  await Payment.updateOne(
    { _id: payment._id },
    { $set: { refundState: 'failed', refundError: message } }
  );
  console.error(`[refund] Order #${payment.orderNumber}: ${message}`);
  return updateOrderRefund(payment, 'failed');
}

/**
 * Sends one full refund to Razorpay. Safe to call repeatedly: only one caller can claim the refund,
 * and retries first ask Razorpay whether the money was already returned.
 * Gateway problems are recorded on the payment instead of thrown.
 */
export async function refundPayment({
  paymentId,
  reason = '',
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const payment = await Payment.findOneAndUpdate(
    {
      _id: paymentId,
      providerPaymentId: { $type: 'string' },
      capturedAt: { $ne: null },
      // Payments saved before refunds existed have no refundState
      refundState: { $nin: ['pending', 'processed'] },
      status: { $ne: 'refunded' },
    },
    {
      $set: {
        refundState: 'pending',
        refundReason: String(reason || '').slice(0, 250),
        refundRequestedAt: new Date(),
      },
      $inc: { refundAttempts: 1 },
    },
    { new: true }
  );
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
    await Payment.updateOne({ _id: payment._id }, { $set: { providerRefundId: refund?.id || null } });
    return pendingOrder;
  } catch (err) {
    return markFailed(payment, describeGatewayError(err));
  }
}

/**
 * Refunds the online payment of a cancelled or rejected order.
 * Returns the updated order, or null when there is nothing to refund.
 */
export async function refundCancelledOrder({ orderId, reason, razorpayGateway, razorpayConfig }) {
  const order = await Order.findById(orderId);
  if (!order || !CLOSED_UNSERVED_STATUSES.includes(order.status)) return null;

  const payment = await Payment.findOne({ orderId, provider: 'razorpay', status: 'captured' });
  if (!payment) return null;

  return (
    (await refundPayment({ paymentId: payment._id, reason, razorpayGateway, razorpayConfig })) ||
    Order.findById(orderId)
  );
}

/** Retries failed refunds and follows up on pending ones. Called by the background sweeper. */
export async function sweepRefunds({
  razorpayGateway = null,
  razorpayConfig = {},
  now = new Date(),
} = {}) {
  const retryBefore = new Date(now.getTime() - RETRY_BACKOFF_MS);

  // The server stopped between claiming the refund and saving Razorpay's answer
  await Payment.updateMany(
    { refundState: 'pending', providerRefundId: null, refundRequestedAt: { $lt: retryBefore } },
    { $set: { refundState: 'failed' } }
  );

  const failed = await Payment.find({
    refundState: 'failed',
    refundAttempts: { $lt: MAX_REFUND_ATTEMPTS },
    refundRequestedAt: { $lt: retryBefore },
  }).limit(20);
  for (const payment of failed) {
    await refundPayment({
      paymentId: payment._id,
      reason: payment.refundReason,
      razorpayGateway,
      razorpayConfig,
    });
  }

  const pending = await Payment.find({
    refundState: 'pending',
    providerRefundId: { $ne: null },
    $or: [
      { lastCheckedAt: null },
      { lastCheckedAt: { $lt: new Date(now.getTime() - POLL_INTERVAL_MS) } },
    ],
  }).limit(20);
  for (const payment of pending) {
    try {
      await Payment.updateOne({ _id: payment._id }, { $set: { lastCheckedAt: now } });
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
