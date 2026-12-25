import { handleBillWebhook } from './billPaymentService.js';
import { handleSubscriptionWebhook } from './subscription/subscriptionBillingService.js';
import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { notifyOrderReceived } from './orderSideEffectsService.js';
import { resolveCafeBySlug } from './qrService.js';
import {
  getRazorpayGateway,
  resolveRazorpayConfig,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from './razorpayClient.js';
import { refundPayment } from './refundService.js';
import { emitPaymentCaptured, emitPaymentFailed } from '../socket/socketEvents.js';

const TERMINAL_ORDER_STATUSES = ['completed', 'cancelled', 'rejected'];
const ACTIVE_PAYMENT_ATTEMPT_STATUSES = ['created', 'pending', 'authorized'];
const FINAL_PAID_PAYMENT_STATUSES = ['captured', 'refunded', 'partially_refunded'];

function createPaymentError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export async function resolveAuthorizedCustomerOrder({ cafeSlug, orderNumber, rawTrackingToken }) {
  const cafe = await resolveCafeBySlug(cafeSlug);

  const parsedNumber = Number(String(orderNumber || '').trim());
  if (!Number.isInteger(parsedNumber) || parsedNumber < 1) {
    throw createPaymentError('Invalid order number.', 400);
  }

  if (!rawTrackingToken || typeof rawTrackingToken !== 'string' || !rawTrackingToken.trim()) {
    throw createPaymentError(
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
    throw createPaymentError('Invalid tracking token or order not found.', 401);
  }

  return { cafe, order };
}

/**
 * Applies a captured Razorpay payment to the order. Call inside a transaction and save both after.
 * `refund` is true when the money must go back: the order was already paid another way, or closed.
 */
function applyCapturedPayment({ order, payment, gatewayPayment = {} }) {
  payment.providerPaymentId = gatewayPayment.id || payment.providerPaymentId;
  payment.method = gatewayPayment.method || payment.method || '';
  payment.signatureVerified = true;
  payment.capturedAt = payment.capturedAt || new Date();

  // Second online payment for the same order. The order keeps its first payment, and a unique
  // index allows one "captured" payment per order, so this one is only marked for refund.
  if (order.paymentMethod === 'razorpay' && ['Paid', 'Refunded'].includes(order.paymentStatus)) {
    return { duplicate: true, refund: true, newlyPaid: false };
  }

  payment.status = 'captured';

  // Paid at the counter after switching away from online payment
  if (
    order.paymentMethod !== 'razorpay' &&
    (order.paymentStatus === 'Paid' || order.status === 'completed')
  ) {
    return { duplicate: false, refund: true, newlyPaid: false };
  }

  const kitchenAlreadyHasOrder = order.paymentMethod !== 'razorpay';
  order.paymentMethod = 'razorpay';
  order.paymentStatus = 'Paid';
  order.paidAt = order.paidAt || new Date();
  order.latestPaymentId = payment._id;
  return {
    duplicate: false,
    refund: ['cancelled', 'rejected'].includes(order.status),
    newlyPaid: !kitchenAlreadyHasOrder,
  };
}

/** Notifies screens after a capture is committed, and starts a refund when one is due. */
async function finishCapture({ order, payment, result, razorpayGateway, razorpayConfig }) {
  if (!result.duplicate) {
    emitPaymentCaptured({ cafeId: order.cafeId, order, payment, newlyPaid: result.newlyPaid });
  }
  // The kitchen only sees online orders once paid, so that is when the guest hears "order received"
  if (!result.duplicate && result.newlyPaid && !result.refund) {
    void notifyOrderReceived({ order });
  }
  if (!result.refund) return order;

  const reason = ['cancelled', 'rejected'].includes(order.status)
    ? `Paid after the order was ${order.status}`
    : 'Order was already paid';
  const refunded = await refundPayment({
    paymentId: payment._id,
    reason,
    razorpayGateway,
    razorpayConfig,
  });
  return refunded || order;
}

/** Captures an authorised payment, but only while the order can still be served. */
async function captureIfAuthorized({ gateway, gatewayPayment, order, payment }) {
  if (
    gatewayPayment?.status !== 'authorized' ||
    typeof gateway.capturePayment !== 'function' ||
    TERMINAL_ORDER_STATUSES.includes(order.status) ||
    order.paymentStatus === 'Paid'
  ) {
    return gatewayPayment;
  }
  try {
    const captured = await gateway.capturePayment(
      gatewayPayment.id,
      payment.amountPaise,
      payment.currency
    );
    return captured?.status === 'captured' ? { ...gatewayPayment, ...captured } : gatewayPayment;
  } catch {
    return gatewayPayment; // Stays authorised; checked again later
  }
}

// A payment Razorpay has only just created is probably still being approved in the UPI app
const IN_PROGRESS_WINDOW_MS = 15 * 60 * 1000;

/**
 * Asks Razorpay whether an order has really been paid and saves the answer. Needed because the
 * browser can close before it reports a payment, and webhooks can be missing or late.
 * state: 'paid' | 'processing' | 'unpaid' | 'unknown' (Razorpay could not be asked)
 */
export async function reconcileOrderPayment({ order, razorpayGateway = null, razorpayConfig = {} }) {
  const readOrder = () => Order.findById(order._id);
  if (order.paymentStatus === 'Paid' && order.paymentMethod === 'razorpay') {
    return { state: 'paid', order };
  }

  const attempts = await Payment.find({
    orderId: order._id,
    provider: 'razorpay',
    status: { $nin: FINAL_PAID_PAYMENT_STATUSES },
    refundState: { $nin: ['pending', 'processed', 'failed'] },
  }).sort({ createdAt: -1 });

  let state = 'unpaid';
  for (const payment of attempts) {
    if (!payment.providerOrderId) continue;

    let gateway;
    let gatewayPayments;
    try {
      gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
      gatewayPayments = await gateway.fetchOrderPayments(payment.providerOrderId);
    } catch (err) {
      console.error(
        `[payment] Could not check order #${order.orderNumber}:`,
        err?.error?.description || err?.message
      );
      if (state === 'unpaid') state = 'unknown';
      continue;
    }

    for (const candidate of gatewayPayments) {
      const matches =
        Number(candidate.amount) === payment.amountPaise &&
        String(candidate.currency || '').toUpperCase() === payment.currency;
      if (!matches) continue;

      const gatewayPayment = await captureIfAuthorized({
        gateway,
        gatewayPayment: candidate,
        order,
        payment,
      });

      if (gatewayPayment.status === 'captured') {
        const saved = await saveCapture({ paymentId: payment._id, gatewayPayment });
        const fresh = saved
          ? await finishCapture({ ...saved, razorpayGateway, razorpayConfig })
          : await readOrder();
        return { state: 'paid', order: fresh };
      }

      const startedAt = Number(candidate.created_at || 0) * 1000;
      if (
        gatewayPayment.status === 'authorized' ||
        (gatewayPayment.status === 'created' && Date.now() - startedAt < IN_PROGRESS_WINDOW_MS)
      ) {
        state = 'processing';
      }
    }
  }

  // The order may have been paid through the webhook while Razorpay was being asked
  const fresh = await readOrder();
  if (fresh.paymentMethod === 'razorpay' && fresh.paymentStatus === 'Paid') state = 'paid';
  return { state, order: fresh };
}

/** Returns null when another request already recorded this capture. */
async function saveCapture({ paymentId, gatewayPayment }) {
  const session = await mongoose.startSession();
  let saved = null;
  try {
    await session.withTransaction(async () => {
      saved = null;
      const payment = await Payment.findById(paymentId).session(session);
      if (FINAL_PAID_PAYMENT_STATUSES.includes(payment.status) || payment.capturedAt) return;
      const order = await Order.findById(payment.orderId).session(session);
      const result = applyCapturedPayment({ order, payment, gatewayPayment });
      await payment.save({ session });
      await order.save({ session });
      saved = { order, payment, result };
    });
  } finally {
    await session.endSession();
  }
  return saved;
}

function buildCheckoutPayload({ keyId, payment, cafe, order }) {
  return {
    keyId,
    razorpayOrderId: payment.providerOrderId,
    amount: payment.amountPaise,
    currency: payment.currency,
    cafeName: cafe.name,
    orderNumber: order.orderNumber,
  };
}

/**
 * POST /api/public/:cafeSlug/orders/:orderNumber/payment/razorpay
 * Creates (or safely reuses) a Razorpay order using persisted Order.totalPaise.
 * Does NOT hold a MongoDB transaction open during external Razorpay API calls.
 */
export async function createRazorpayOrderForCustomer({
  cafeSlug,
  orderNumber,
  rawTrackingToken,
  razorpayGateway = null,
  razorpayConfig = {},
} = {}) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder({
    cafeSlug,
    orderNumber,
    rawTrackingToken,
  });

  if (order.paymentMethod !== 'razorpay') {
    throw createPaymentError(
      'Online Razorpay checkout is only available for orders with paymentMethod "razorpay".',
      400
    );
  }

  if (order.paymentStatus === 'Paid') {
    throw createPaymentError('Order has already been paid.', 409);
  }

  if (TERMINAL_ORDER_STATUSES.includes(order.status)) {
    throw createPaymentError(`Cannot initiate payment for a ${order.status} order.`, 409);
  }

  if (!Number.isInteger(order.totalPaise) || order.totalPaise <= 0) {
    throw createPaymentError('Order total must be greater than zero for online payment.', 400);
  }

  const { keyId, currency } = resolveRazorpayConfig(razorpayConfig);
  if (!keyId) {
    throw createPaymentError('Razorpay payment gateway is not configured.', 503);
  }

  // Reject if a captured/refunded Payment already exists for this order
  const settledPayment = await Payment.findOne({
    cafeId: cafe._id,
    orderId: order._id,
    status: { $in: FINAL_PAID_PAYMENT_STATUSES },
  });
  if (settledPayment) {
    throw createPaymentError('Order has already been paid.', 409);
  }

  // Reuse an existing open usable Razorpay order rather than creating duplicates
  const existingOpen = await Payment.findOne({
    cafeId: cafe._id,
    orderId: order._id,
    provider: 'razorpay',
    status: { $in: ACTIVE_PAYMENT_ATTEMPT_STATUSES },
  });

  if (existingOpen) {
    // The customer may have paid already without the browser reporting it
    if (existingOpen.providerOrderId) {
      const { state } = await reconcileOrderPayment({ order, razorpayGateway, razorpayConfig });
      if (state === 'paid') {
        throw createPaymentError('Order has already been paid.', 409);
      }
      if (state === 'processing') {
        throw createPaymentError(
          'Your payment is still being confirmed. Please wait a minute before paying again.',
          409
        );
      }
    }
    if (!existingOpen.providerOrderId) {
      throw createPaymentError('Payment initialization is already in progress. Please retry.', 409);
    }
    if (existingOpen.amountPaise === order.totalPaise && existingOpen.currency === currency) {
      return {
        reused: true,
        data: buildCheckoutPayload({ keyId, payment: existingOpen, cafe, order }),
      };
    }
  }

  // Reserve a provisional attempt outside any transaction before calling external Razorpay SDK
  const receipt = `cf_${cafe.slug.slice(0, 12)}_${order.orderNumber}_${Date.now().toString(36)}`.slice(
    0,
    40
  );

  let payment;
  try {
    payment = await Payment.create({
      cafeId: cafe._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      tableSessionId: order.tableSessionId || null,
      provider: 'razorpay',
      providerOrderId: null,
      amountPaise: order.totalPaise,
      currency,
      status: 'pending',
      receipt,
    });
  } catch (err) {
    if (err?.code === 11000) {
      const concurrentOpen = await Payment.findOne({
        cafeId: cafe._id,
        orderId: order._id,
        provider: 'razorpay',
        status: { $in: ACTIVE_PAYMENT_ATTEMPT_STATUSES },
      });
      if (concurrentOpen?.providerOrderId) {
        return {
          reused: true,
          data: buildCheckoutPayload({ keyId, payment: concurrentOpen, cafe, order }),
        };
      }
      throw createPaymentError('Payment initialization is already in progress. Please retry.', 409);
    }
    throw err;
  }

  // External Razorpay network request runs outside DB transactions
  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  let rzpOrder;
  try {
    rzpOrder = await gateway.createOrder({
      amount: order.totalPaise,
      currency,
      receipt,
      notes: {
        cafeId: cafe._id.toString(),
        orderId: order._id.toString(),
        orderNumber: String(order.orderNumber),
      },
    });
    if (!rzpOrder?.id) {
      throw new Error('Gateway did not return a Razorpay order ID');
    }
  } catch (gatewayErr) {
    await Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: 'failed',
          failureCode: 'GATEWAY_ORDER_CREATE_FAILED',
          failureDescription: 'Failed to initialize Razorpay order.',
          failedAt: new Date(),
        },
      }
    );
    if (gatewayErr.statusCode) {
      throw gatewayErr;
    }
    throw createPaymentError('Unable to initialize Razorpay payment order. Please retry.', 502);
  }

  payment.providerOrderId = rzpOrder.id;
  payment.status = 'created';
  await payment.save();

  await Order.updateOne(
    { _id: order._id, cafeId: cafe._id },
    { $set: { latestPaymentId: payment._id } }
  );

  return {
    reused: false,
    data: buildCheckoutPayload({ keyId, payment, cafe, order }),
  };
}

/**
 * POST /api/public/:cafeSlug/orders/:orderNumber/payment/verify
 * Verifies HMAC-SHA256 checkout signature, fetches authoritative Razorpay payment state,
 * checks amount/currency/orderId, and marks CafeFlow order Paid only when captured.
 */
export async function verifyRazorpayCheckoutPayment({
  cafeSlug,
  orderNumber,
  rawTrackingToken,
  payload = {},
  razorpayGateway = null,
  razorpayConfig = {},
} = {}) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder({
    cafeSlug,
    orderNumber,
    rawTrackingToken,
  });

  // An order switched to the counter can still receive the online payment that was in progress
  if (
    order.paymentMethod !== 'razorpay' &&
    !(await Payment.exists({ cafeId: cafe._id, orderId: order._id }))
  ) {
    throw createPaymentError('Payment verification is only applicable to razorpay orders.', 400);
  }

  const razorpayOrderId =
    typeof payload.razorpay_order_id === 'string' ? payload.razorpay_order_id.trim() : '';
  const razorpayPaymentId =
    typeof payload.razorpay_payment_id === 'string' ? payload.razorpay_payment_id.trim() : '';
  const razorpaySignature =
    typeof payload.razorpay_signature === 'string' ? payload.razorpay_signature.trim() : '';

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw createPaymentError(
      'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.',
      400
    );
  }

  const payment = await Payment.findOne({
    cafeId: cafe._id,
    orderId: order._id,
    providerOrderId: razorpayOrderId,
  });

  if (!payment) {
    throw createPaymentError('Matching Razorpay payment order not found for this order.', 404);
  }

  const signatureOk = verifyCheckoutSignature(
    {
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    },
    razorpayConfig
  );

  if (!signatureOk) {
    throw createPaymentError('Invalid Razorpay payment signature.', 400);
  }

  // Idempotent return if this exact payment was already verified and captured (or refunded since)
  if (
    FINAL_PAID_PAYMENT_STATUSES.includes(payment.status) &&
    payment.providerPaymentId === razorpayPaymentId
  ) {
    return {
      alreadyVerified: true,
      data: {
        orderNumber: order.orderNumber,
        paymentStatus: order.paymentStatus,
        paymentState: payment.status,
        verified: true,
      },
    };
  }

  // Fetch authoritative payment state from Razorpay server-side API (outside transaction)
  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  let gatewayPayment;
  try {
    gatewayPayment = await gateway.fetchPayment(razorpayPaymentId);
  } catch (err) {
    if (err.statusCode) throw err;
    throw createPaymentError('Unable to verify payment status with Razorpay.', 502);
  }

  if (!gatewayPayment || gatewayPayment.id !== razorpayPaymentId) {
    throw createPaymentError('Payment record mismatch from Razorpay.', 400);
  }

  if (gatewayPayment.order_id !== razorpayOrderId) {
    throw createPaymentError('Razorpay payment does not match the specified Razorpay order ID.', 400);
  }

  if (
    Number(gatewayPayment.amount) !== order.totalPaise ||
    Number(gatewayPayment.amount) !== payment.amountPaise
  ) {
    throw createPaymentError('Payment amount does not match the persisted order total.', 400);
  }

  if (String(gatewayPayment.currency || '').toUpperCase() !== payment.currency) {
    throw createPaymentError('Payment currency does not match the expected currency.', 400);
  }

  gatewayPayment = await captureIfAuthorized({ gateway, gatewayPayment, order, payment });

  const session = await mongoose.startSession();
  let finalResult;
  let postCommitEvent = null;

  try {
    await session.withTransaction(async () => {
      const freshOrder = await Order.findById(order._id).session(session);
      const freshPayment = await Payment.findById(payment._id).session(session);

      if (
        FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) &&
        freshPayment.providerPaymentId === razorpayPaymentId
      ) {
        finalResult = {
          alreadyVerified: true,
          data: {
            orderNumber: freshOrder.orderNumber,
            paymentStatus: freshOrder.paymentStatus,
            paymentState: freshPayment.status,
            verified: true,
          },
        };
        postCommitEvent = null;
        return;
      }
      if (
        FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) ||
        (freshOrder.paymentMethod === 'razorpay' &&
          freshOrder.paymentStatus === 'Paid' &&
          (gatewayPayment.status !== 'captured' || freshPayment.capturedAt))
      ) {
        throw createPaymentError('Order has already been paid by another verified payment.', 409);
      }

      freshPayment.providerPaymentId = razorpayPaymentId;
      freshPayment.method = gatewayPayment.method || freshPayment.method || '';
      freshPayment.signatureVerified = true;

      if (gatewayPayment.status === 'captured') {
        const result = applyCapturedPayment({
          order: freshOrder,
          payment: freshPayment,
          gatewayPayment,
        });
        postCommitEvent = { type: 'captured', order: freshOrder, payment: freshPayment, result };
      } else if (gatewayPayment.status === 'authorized') {
        // Authorized is NOT captured: keep CafeFlow order unpaid/pending
        freshPayment.status = 'authorized';
        postCommitEvent = null;
      } else if (gatewayPayment.status === 'failed') {
        freshPayment.status = 'failed';
        freshPayment.failureCode = gatewayPayment.error_code || 'PAYMENT_FAILED';
        freshPayment.failureDescription = gatewayPayment.error_description || 'Payment failed';
        freshPayment.failedAt = freshPayment.failedAt || new Date();
        postCommitEvent = { type: 'failed', order: freshOrder, payment: freshPayment };
      } else {
        freshPayment.status = 'pending';
        postCommitEvent = null;
      }

      await freshPayment.save({ session });
      await freshOrder.save({ session });

      finalResult = {
        alreadyVerified: false,
        data: {
          orderNumber: freshOrder.orderNumber,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: freshPayment.status,
          verified: freshPayment.signatureVerified,
        },
      };
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw createPaymentError('Duplicate payment capture or conflicting payment ID.', 409);
    }
    throw err;
  } finally {
    await session.endSession();
  }

  if (postCommitEvent?.type === 'captured') {
    const settledOrder = await finishCapture({
      ...postCommitEvent,
      razorpayGateway,
      razorpayConfig,
    });
    if (postCommitEvent.result.duplicate) {
      throw createPaymentError(
        'Order has already been paid. This extra payment is being refunded.',
        409
      );
    }
    finalResult.data.paymentStatus = settledOrder.paymentStatus;
    finalResult.data.refundStatus = settledOrder.refundStatus;
  } else if (postCommitEvent?.type === 'failed') {
    emitPaymentFailed({
      cafeId: postCommitEvent.order.cafeId,
      order: postCommitEvent.order,
      payment: postCommitEvent.payment,
    });
  }

  return finalResult;
}

const SUPPORTED_WEBHOOK_EVENTS = new Set([
  'payment.captured',
  'payment.failed',
  'order.paid',
  'payment.authorized',
]);

/**
 * POST /api/webhooks/razorpay
 * Verifies raw-body X-Razorpay-Signature, deduplicates event IDs via unique index,
 * validates amount/currency, and handles out-of-order / late-capture webhook events atomically.
 */
export async function processRazorpayWebhook({
  rawBodyBuffer,
  signature,
  eventIdHeader,
  razorpayGateway = null,
  razorpayConfig = {},
} = {}) {
  if (!Buffer.isBuffer(rawBodyBuffer) || rawBodyBuffer.length === 0) {
    throw createPaymentError('Missing raw webhook request body.', 400);
  }

  const signatureOk = verifyWebhookSignature(rawBodyBuffer, signature, razorpayConfig);
  if (!signatureOk) {
    throw createPaymentError('Invalid Razorpay webhook signature.', 401);
  }

  let payload;
  try {
    payload = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch {
    throw createPaymentError('Invalid JSON webhook payload.', 400);
  }

  const eventType = String(payload?.event || '').trim();
  const eventId = String(eventIdHeader || payload?.id || '').trim();

  if (!eventType || !eventId) {
    throw createPaymentError('Webhook payload missing event type or event ID.', 400);
  }

  // Subscription payments have their own records (and are the only ones that need refund events)
  if (SUPPORTED_WEBHOOK_EVENTS.has(eventType) || eventType === 'refund.processed') {
    const subscriptionOutcome = await handleSubscriptionWebhook({ eventId, eventType, payload });
    if (subscriptionOutcome) return subscriptionOutcome;
  }

  if (!SUPPORTED_WEBHOOK_EVENTS.has(eventType)) {
    return {
      ok: true,
      ignored: true,
      eventType,
    };
  }

  // Fast-path idempotency check
  const alreadyProcessed = await Payment.exists({ 'webhookEvents.eventId': eventId });
  if (alreadyProcessed) {
    return {
      ok: true,
      duplicate: true,
      eventType,
    };
  }

  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const providerOrderId = paymentEntity?.order_id || orderEntity?.id || '';
  const providerPaymentId = paymentEntity?.id || null;

  if (!providerOrderId) {
    throw createPaymentError('Webhook payload missing Razorpay order ID.', 400);
  }

  const existingPayment = await Payment.findOne({ providerOrderId });
  if (!existingPayment) {
    // Whole-table bill payments have their own records
    const billOutcome = await handleBillWebhook({
      providerOrderId,
      paymentEntity,
      razorpayGateway,
      razorpayConfig,
    });
    if (billOutcome) return { ...billOutcome, eventType };
    throw createPaymentError('Associated payment record not found.', 404);
  }

  const session = await mongoose.startSession();
  let outcome;
  let postCommitWebhookEvent = null;

  try {
    await session.withTransaction(async () => {
      const freshPayment = await Payment.findById(existingPayment._id).session(session);
      const freshOrder = await Order.findById(freshPayment.orderId).session(session);

      if (!freshOrder || String(freshOrder.cafeId) !== String(freshPayment.cafeId)) {
        throw createPaymentError('Associated CafeFlow order not found.', 404);
      }

      if (freshPayment.webhookEvents.some((evt) => evt.eventId === eventId)) {
        outcome = { ok: true, duplicate: true, eventType };
        postCommitWebhookEvent = null;
        return;
      }

      const entityAmount = paymentEntity?.amount ?? orderEntity?.amount;
      const entityCurrency = paymentEntity?.currency ?? orderEntity?.currency;

      if (entityAmount !== undefined && Number(entityAmount) !== freshOrder.totalPaise) {
        throw createPaymentError('Webhook payment amount mismatch.', 400);
      }

      if (entityCurrency && String(entityCurrency).toUpperCase() !== freshPayment.currency) {
        throw createPaymentError('Webhook payment currency mismatch.', 400);
      }

      freshPayment.webhookEvents.push({
        eventId,
        eventType,
        receivedAt: new Date(),
      });

      if (eventType === 'payment.failed') {
        // Out-of-order protection: never allow an older failure event to overwrite an already-captured payment
        if (
          FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) ||
          freshOrder.paymentStatus === 'Paid'
        ) {
          await freshPayment.save({ session });
          outcome = {
            ok: true,
            ignoredStaleFailure: true,
            eventType,
            orderNumber: freshOrder.orderNumber,
          };
          postCommitWebhookEvent = null;
          return;
        }

        freshPayment.status = 'failed';
        if (providerPaymentId) {
          freshPayment.providerPaymentId = providerPaymentId;
        }
        if (paymentEntity?.method) {
          freshPayment.method = paymentEntity.method;
        }
        freshPayment.failureCode = paymentEntity?.error_code || 'PAYMENT_FAILED';
        freshPayment.failureDescription = paymentEntity?.error_description || 'Payment failed';
        freshPayment.failedAt = freshPayment.failedAt || new Date();

        await freshPayment.save({ session });
        postCommitWebhookEvent = { type: 'failed', order: freshOrder, payment: freshPayment };
        outcome = {
          ok: true,
          eventType,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: freshPayment.status,
          orderNumber: freshOrder.orderNumber,
        };
        return;
      }

      if (eventType === 'payment.authorized') {
        // Authorized alone does NOT mark the CafeFlow order Paid
        if (['created', 'pending'].includes(freshPayment.status)) {
          freshPayment.status = 'authorized';
          if (providerPaymentId) {
            freshPayment.providerPaymentId = providerPaymentId;
          }
          if (paymentEntity?.method) {
            freshPayment.method = paymentEntity.method;
          }
        }
        await freshPayment.save({ session });
        postCommitWebhookEvent = null;
        outcome = {
          ok: true,
          eventType,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: freshPayment.status,
          orderNumber: freshOrder.orderNumber,
        };
        return;
      }

      // Handle payment.captured / order.paid
      if (FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) || freshPayment.capturedAt) {
        await freshPayment.save({ session });
        postCommitWebhookEvent = null;
        outcome = {
          ok: true,
          duplicate: true,
          eventType,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: freshPayment.status,
          orderNumber: freshOrder.orderNumber,
        };
        return;
      }

      // Late capture after a prior failed state is also handled cleanly here
      const result = applyCapturedPayment({
        order: freshOrder,
        payment: freshPayment,
        gatewayPayment: { id: providerPaymentId, method: paymentEntity?.method },
      });

      await freshPayment.save({ session });
      await freshOrder.save({ session });

      postCommitWebhookEvent = {
        type: 'captured',
        order: freshOrder,
        payment: freshPayment,
        result,
      };
      outcome = {
        ok: true,
        eventType,
        paymentStatus: freshOrder.paymentStatus,
        paymentState: freshPayment.status,
        orderNumber: freshOrder.orderNumber,
      };
    });
  } catch (err) {
    if (err?.code === 11000) {
      // Distinguish duplicate webhook event vs duplicate captured payment attempt
      const isDuplicateEvent = await Payment.exists({ 'webhookEvents.eventId': eventId });
      if (isDuplicateEvent) {
        return { ok: true, duplicate: true, eventType };
      }
      throw createPaymentError('Order has already been paid or payment ID is already linked.', 409);
    }
    throw err;
  } finally {
    await session.endSession();
  }

  if (postCommitWebhookEvent?.type === 'captured') {
    const settledOrder = await finishCapture({
      ...postCommitWebhookEvent,
      razorpayGateway,
      razorpayConfig,
    });
    if (postCommitWebhookEvent.result.duplicate) {
      throw createPaymentError('Order has already been paid by another payment attempt.', 409);
    }
    outcome.paymentStatus = settledOrder.paymentStatus;
  } else if (postCommitWebhookEvent?.type === 'failed') {
    emitPaymentFailed({
      cafeId: postCommitWebhookEvent.order.cafeId,
      order: postCommitWebhookEvent.order,
      payment: postCommitWebhookEvent.payment,
    });
  }

  return outcome;
}
