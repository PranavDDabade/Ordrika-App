import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma, withTransaction } from '../config/db.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import { hashTrackingToken } from '../models/Order.js';
import { handleBillWebhook } from './billPaymentService.js';
import { NOT_COLLECTED } from './counterPaymentService.js';
import { handleSubscriptionWebhook } from './subscription/subscriptionBillingService.js';
import { notifyOrderReceived } from './orderSideEffectsService.js';
import { resolveCafeBySlug } from './qrService.js';
import {
  getRazorpayGateway,
  resolveRazorpayConfig,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from './razorpayClient.js';
import { refundPayment } from './refundService.js';
import { handleOrderRefundWebhook } from './orderRefundService.js';
import { emitPaymentCaptured, emitPaymentFailed } from '../socket/socketEvents.js';
import { lockBillingParties, syncBillingPartyPaymentState } from './tableSessionService.js';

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

  const parsedNumber = toOrderNumber(orderNumber);
  if (!parsedNumber) {
    throw createPaymentError('Invalid order number.', 400);
  }

  if (!rawTrackingToken || typeof rawTrackingToken !== 'string' || !rawTrackingToken.trim()) {
    throw createPaymentError(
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
    throw createPaymentError('Invalid tracking token or order not found.', 401);
  }

  return { cafe, order: { ...order, _id: order.id } };
}

function buildCapturedPaymentAndOrderPatches({ order, payment, gatewayPayment = {} }) {
  const now = new Date();
  const paymentPatch = {
    providerPaymentId: gatewayPayment.id || payment.providerPaymentId,
    method: gatewayPayment.method || payment.method || '',
    signatureVerified: true,
    capturedAt: payment.capturedAt || now,
  };

  if (order.paymentMethod === 'razorpay' && ['Paid', 'Partially refunded', 'Refunded'].includes(order.paymentStatus)) {
    return {
      duplicate: true,
      refund: true,
      newlyPaid: false,
      paymentPatch,
      orderPatch: null,
    };
  }

  paymentPatch.status = 'captured';

  if (
    order.paymentMethod !== 'razorpay' &&
    (order.paymentStatus === 'Paid' ||
      (order.status === 'completed' && order.paymentStatus !== NOT_COLLECTED))
  ) {
    return {
      duplicate: false,
      refund: true,
      newlyPaid: false,
      paymentPatch,
      orderPatch: null,
    };
  }

  const kitchenAlreadyHasOrder = order.paymentMethod !== 'razorpay';
  const orderPatch = {
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    paidAt: order.paidAt || now,
    latestPaymentId: payment.id,
  };

  return {
    duplicate: false,
    refund: ['cancelled', 'rejected'].includes(order.status),
    newlyPaid: !kitchenAlreadyHasOrder,
    paymentPatch,
    orderPatch,
  };
}

async function finishCapture({ order, payment, result, razorpayGateway, razorpayConfig }) {
  if (!result.duplicate) {
    emitPaymentCaptured({ cafeId: order.cafeId, order, payment, newlyPaid: result.newlyPaid });
  }
  if (!result.duplicate && result.newlyPaid && !result.refund) {
    void notifyOrderReceived({ order });
  }
  if (!result.refund) return order;

  const reason = ['cancelled', 'rejected'].includes(order.status)
    ? `Paid after the order was ${order.status}`
    : 'Order was already paid';
  const refunded = await refundPayment({
    paymentId: payment.id,
    reason,
    razorpayGateway,
    razorpayConfig,
  });
  return refunded || order;
}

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
    return gatewayPayment;
  }
}

const IN_PROGRESS_WINDOW_MS = 15 * 60 * 1000;

export async function reconcileOrderPayment({ order, razorpayGateway = null, razorpayConfig = {} }) {
  const orderId = String(order.id || order._id);
  const readOrder = () => prisma.order.findUnique({ where: { id: orderId } });

  if (order.paymentStatus === 'Paid' && order.paymentMethod === 'razorpay') {
    return { state: 'paid', order };
  }

  const attempts = await prisma.payment.findMany({
    where: {
      orderId,
      provider: 'razorpay',
      status: { notIn: FINAL_PAID_PAYMENT_STATUSES },
      refundState: { notIn: ['pending', 'processed', 'failed'] },
    },
    orderBy: { createdAt: 'desc' },
  });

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
        const saved = await saveCapture({ paymentId: payment.id, gatewayPayment });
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

  const fresh = await readOrder();
  if (fresh.paymentMethod === 'razorpay' && fresh.paymentStatus === 'Paid') state = 'paid';
  return { state, order: fresh };
}

async function saveCapture({ paymentId, gatewayPayment }) {
  return withTransaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: String(paymentId) } });
    if (!payment || FINAL_PAID_PAYMENT_STATUSES.includes(payment.status) || payment.capturedAt) {
      return null;
    }
    const order = await tx.order.findUnique({ where: { id: payment.orderId } });
    await lockBillingParties([order?.billingPartyId], tx);
    const result = buildCapturedPaymentAndOrderPatches({ order, payment, gatewayPayment });

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: result.paymentPatch,
    });
    const updatedOrder = result.orderPatch
      ? await tx.order.update({ where: { id: order.id }, data: result.orderPatch })
      : order;
    if (updatedOrder?.billingPartyId) {
      await syncBillingPartyPaymentState(updatedOrder.billingPartyId, tx);
    }

    return { order: updatedOrder, payment: updatedPayment, result };
  });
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

  const cafeId = String(cafe.id);
  const orderId = String(order.id);

  const settledPayment = await prisma.payment.findFirst({
    where: {
      cafeId,
      orderId,
      status: { in: FINAL_PAID_PAYMENT_STATUSES },
    },
    select: { id: true },
  });
  if (settledPayment) {
    throw createPaymentError('Order has already been paid.', 409);
  }

  const existingOpen = await prisma.payment.findFirst({
    where: {
      cafeId,
      orderId,
      provider: 'razorpay',
      status: { in: ACTIVE_PAYMENT_ATTEMPT_STATUSES },
    },
  });

  if (existingOpen) {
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

  const receipt = `cf_${cafe.slug.slice(0, 12)}_${order.orderNumber}_${Date.now().toString(36)}`.slice(
    0,
    40
  );

  let payment;
  try {
    payment = await prisma.payment.create({
      data: {
        cafeId,
        orderId,
        orderNumber: order.orderNumber,
        tableSessionId: order.tableSessionId || null,
        provider: 'razorpay',
        providerOrderId: null,
        amountPaise: order.totalPaise,
        currency,
        status: 'pending',
        receipt,
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const concurrentOpen = await prisma.payment.findFirst({
        where: {
          cafeId,
          orderId,
          provider: 'razorpay',
          status: { in: ACTIVE_PAYMENT_ATTEMPT_STATUSES },
        },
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

  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  let rzpOrder;
  try {
    rzpOrder = await gateway.createOrder({
      amount: order.totalPaise,
      currency,
      receipt,
      notes: {
        cafeId,
        orderId,
        orderNumber: String(order.orderNumber),
      },
    });
    if (!rzpOrder?.id) {
      throw new Error('Gateway did not return a Razorpay order ID');
    }
  } catch (gatewayErr) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'failed',
        failureCode: 'GATEWAY_ORDER_CREATE_FAILED',
        failureDescription: 'Failed to initialize Razorpay order.',
        failedAt: new Date(),
      },
    });
    if (gatewayErr.statusCode) {
      throw gatewayErr;
    }
    throw createPaymentError('Unable to initialize Razorpay payment order. Please retry.', 502);
  }

  const updatedPayment = await prisma.payment.update({
    where: { id: payment.id },
    data: { providerOrderId: rzpOrder.id, status: 'created' },
  });

  await prisma.order.update({
    where: { id: orderId },
    data: { latestPaymentId: updatedPayment.id },
  });

  return {
    reused: false,
    data: buildCheckoutPayload({ keyId, payment: updatedPayment, cafe, order }),
  };
}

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

  const cafeId = String(cafe.id);
  const orderId = String(order.id);

  if (
    order.paymentMethod !== 'razorpay' &&
    !(await prisma.payment.findFirst({ where: { cafeId, orderId }, select: { id: true } }))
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

  const payment = await prisma.payment.findFirst({
    where: {
      cafeId,
      orderId,
      providerOrderId: razorpayOrderId,
    },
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

  let finalResult;
  let postCommitEvent = null;

  try {
    await withTransaction(async (tx) => {
      const freshOrder = await tx.order.findUnique({ where: { id: orderId } });
      await lockBillingParties([freshOrder?.billingPartyId], tx);
      const freshPayment = await tx.payment.findUnique({ where: { id: payment.id } });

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

      let paymentPatch = {
        providerPaymentId: razorpayPaymentId,
        method: gatewayPayment.method || freshPayment.method || '',
        signatureVerified: true,
      };
      let orderPatch = null;

      if (gatewayPayment.status === 'captured') {
        const result = buildCapturedPaymentAndOrderPatches({
          order: freshOrder,
          payment: freshPayment,
          gatewayPayment,
        });
        paymentPatch = { ...paymentPatch, ...result.paymentPatch };
        orderPatch = result.orderPatch;

        const savedPayment = await tx.payment.update({ where: { id: freshPayment.id }, data: paymentPatch });
        const savedOrder = orderPatch
          ? await tx.order.update({ where: { id: freshOrder.id }, data: orderPatch })
          : freshOrder;
        await syncBillingPartyPaymentState(savedOrder.billingPartyId, tx);

        postCommitEvent = { type: 'captured', order: savedOrder, payment: savedPayment, result };
        finalResult = {
          alreadyVerified: false,
          data: {
            orderNumber: savedOrder.orderNumber,
            paymentStatus: savedOrder.paymentStatus,
            paymentState: savedPayment.status,
            verified: savedPayment.signatureVerified,
          },
        };
        return;
      }

      if (gatewayPayment.status === 'authorized') {
        paymentPatch.status = 'authorized';
        postCommitEvent = null;
      } else if (gatewayPayment.status === 'failed') {
        paymentPatch.status = 'failed';
        paymentPatch.failureCode = gatewayPayment.error_code || 'PAYMENT_FAILED';
        paymentPatch.failureDescription = gatewayPayment.error_description || 'Payment failed';
        paymentPatch.failedAt = freshPayment.failedAt || new Date();
      } else {
        paymentPatch.status = 'pending';
        postCommitEvent = null;
      }

      const savedPayment = await tx.payment.update({ where: { id: freshPayment.id }, data: paymentPatch });
      if (gatewayPayment.status === 'failed') {
        postCommitEvent = { type: 'failed', order: freshOrder, payment: savedPayment };
      }

      finalResult = {
        alreadyVerified: false,
        data: {
          orderNumber: freshOrder.orderNumber,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: savedPayment.status,
          verified: savedPayment.signatureVerified,
        },
      };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createPaymentError('Duplicate payment capture or conflicting payment ID.', 409);
    }
    throw err;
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

  if (SUPPORTED_WEBHOOK_EVENTS.has(eventType) || eventType === 'refund.processed') {
    const subscriptionOutcome = await handleSubscriptionWebhook({ eventId, eventType, payload });
    if (subscriptionOutcome) return subscriptionOutcome;
  }
  if (['refund.processed', 'refund.failed'].includes(eventType)) {
    const refundOutcome = await handleOrderRefundWebhook({ eventType, payload });
    if (refundOutcome) return refundOutcome;
  }

  if (!SUPPORTED_WEBHOOK_EVENTS.has(eventType)) {
    return {
      ok: true,
      ignored: true,
      eventType,
    };
  }

  const alreadyProcessed = await prisma.paymentWebhookEvent.findUnique({
    where: { eventId },
    select: { id: true },
  });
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

  const existingPayment = await prisma.payment.findFirst({ where: { providerOrderId } });
  if (!existingPayment) {
    const billOutcome = await handleBillWebhook({
      providerOrderId,
      paymentEntity,
      razorpayGateway,
      razorpayConfig,
    });
    if (billOutcome) return { ...billOutcome, eventType };
    throw createPaymentError('Associated payment record not found.', 404);
  }

  let outcome;
  let postCommitWebhookEvent = null;

  try {
    await withTransaction(async (tx) => {
      const freshPayment = await tx.payment.findUnique({ where: { id: existingPayment.id } });
      const freshOrder = await tx.order.findUnique({ where: { id: freshPayment.orderId } });
      await lockBillingParties([freshOrder?.billingPartyId], tx);

      if (!freshOrder || String(freshOrder.cafeId) !== String(freshPayment.cafeId)) {
        throw createPaymentError('Associated CafeFlow order not found.', 404);
      }

      const dupEvt = await tx.paymentWebhookEvent.findUnique({
        where: { eventId },
        select: { id: true },
      });
      if (dupEvt) {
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

      await tx.paymentWebhookEvent.create({
        data: {
          paymentId: freshPayment.id,
          eventId,
          eventType,
          receivedAt: new Date(),
        },
      });

      if (eventType === 'payment.failed') {
        if (
          FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) ||
          freshOrder.paymentStatus === 'Paid'
        ) {
          outcome = {
            ok: true,
            ignoredStaleFailure: true,
            eventType,
            orderNumber: freshOrder.orderNumber,
          };
          postCommitWebhookEvent = null;
          return;
        }

        const savedPayment = await tx.payment.update({
          where: { id: freshPayment.id },
          data: {
            status: 'failed',
            ...(providerPaymentId ? { providerPaymentId } : {}),
            ...(paymentEntity?.method ? { method: paymentEntity.method } : {}),
            failureCode: paymentEntity?.error_code || 'PAYMENT_FAILED',
            failureDescription: paymentEntity?.error_description || 'Payment failed',
            failedAt: freshPayment.failedAt || new Date(),
          },
        });
        postCommitWebhookEvent = { type: 'failed', order: freshOrder, payment: savedPayment };
        outcome = {
          ok: true,
          eventType,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: savedPayment.status,
          orderNumber: freshOrder.orderNumber,
        };
        return;
      }

      if (eventType === 'payment.authorized') {
        let savedPayment = freshPayment;
        if (['created', 'pending'].includes(freshPayment.status)) {
          savedPayment = await tx.payment.update({
            where: { id: freshPayment.id },
            data: {
              status: 'authorized',
              ...(providerPaymentId ? { providerPaymentId } : {}),
              ...(paymentEntity?.method ? { method: paymentEntity.method } : {}),
            },
          });
        }
        postCommitWebhookEvent = null;
        outcome = {
          ok: true,
          eventType,
          paymentStatus: freshOrder.paymentStatus,
          paymentState: savedPayment.status,
          orderNumber: freshOrder.orderNumber,
        };
        return;
      }

      if (FINAL_PAID_PAYMENT_STATUSES.includes(freshPayment.status) || freshPayment.capturedAt) {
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

      const result = buildCapturedPaymentAndOrderPatches({
        order: freshOrder,
        payment: freshPayment,
        gatewayPayment: { id: providerPaymentId, method: paymentEntity?.method },
      });

      const savedPayment = await tx.payment.update({
        where: { id: freshPayment.id },
        data: result.paymentPatch,
      });
      const savedOrder = result.orderPatch
        ? await tx.order.update({ where: { id: freshOrder.id }, data: result.orderPatch })
        : freshOrder;
      await syncBillingPartyPaymentState(savedOrder.billingPartyId, tx);

      postCommitWebhookEvent = {
        type: 'captured',
        order: savedOrder,
        payment: savedPayment,
        result,
      };
      outcome = {
        ok: true,
        eventType,
        paymentStatus: savedOrder.paymentStatus,
        paymentState: savedPayment.status,
        orderNumber: savedOrder.orderNumber,
      };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const isDuplicateEvent = await prisma.paymentWebhookEvent.findUnique({
        where: { eventId },
        select: { id: true },
      });
      if (isDuplicateEvent) {
        return { ok: true, duplicate: true, eventType };
      }
      throw createPaymentError('Order has already been paid or payment ID is already linked.', 409);
    }
    throw err;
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
      payment: postCommitEventOrNull(postCommitWebhookEvent),
    });
  }

  return outcome;
}

function postCommitEventOrNull(evt) {
  return evt?.payment;
}
