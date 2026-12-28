import crypto from 'node:crypto';
import { prisma, withTransaction } from '../../config/db.js';
import { isValidId } from '../../utils/id.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { getBillingSettings } from '../../models/BillingSettings.js';
import { listEntitlements } from '../../utils/planFeatures.js';
import { emitSubscriptionChanged } from '../../socket/socketEvents.js';
import {
  getRazorpayGateway,
  resolveRazorpayConfig,
  verifyCheckoutSignature,
} from '../razorpayClient.js';
import {
  evaluateSubscription,
  getCafeAccess,
  getOrCreateSubscription,
  syncCafeStatus,
} from './subscriptionAccessService.js';
import { readAccessLevel } from './subscriptionAccessPolicy.js';
import { notifyCafe } from './subscriptionNotificationService.js';
import {
  computePurchasedPeriod,
  createSubscriptionError,
  cyclePricePaise,
  newInvoiceNumber,
  recordSubscriptionEvent,
} from './subscriptionHelpers.js';

const PAID_STATUSES = ['captured', 'refunded'];
const OPEN_STATUSES = ['created', 'pending'];
const REUSE_ORDER_MS = 30 * 60 * 1000;

const formatDate = (date) =>
  new Date(date).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

export function formatPublicPlan(plan) {
  return {
    id: String(plan.id || plan._id),
    name: plan.name,
    slug: plan.slug,
    tagline: plan.tagline || '',
    description: plan.description || '',
    monthlyPricePaise: plan.monthlyPricePaise,
    yearlyPricePaise: plan.yearlyPricePaise ?? null,
    features: plan.features || [],
    entitlements: listEntitlements(plan),
    limits: { maxTables: plan.limits?.maxTables ?? null, maxStaff: plan.limits?.maxStaff ?? null },
    isFeatured: Boolean(plan.isFeatured),
  };
}

export async function listPublicPlans() {
  const plans = await prisma.subscriptionPlan.findMany({
    where: { isActive: true },
    orderBy: { monthlyPricePaise: 'asc' },
  });
  return { plans: plans.map(formatPublicPlan) };
}

async function findSellablePlan(planId) {
  if (!isValidId(String(planId || ''))) {
    throw createSubscriptionError('Choose a valid subscription plan.', 400);
  }
  const plan = await prisma.subscriptionPlan.findFirst({
    where: { id: String(planId).trim(), isActive: true },
  });
  if (!plan) throw createSubscriptionError('Subscription plan not found.', 404);
  return plan;
}

export async function getPublicPlan({ planId }) {
  return { plan: formatPublicPlan(await findSellablePlan(planId)) };
}

/** Orders still to be cooked, served or paid for. Shown while a cafe finishes up. */
function countOpenOrders(cafeId) {
  return prisma.order.count({
    where: {
      cafeId: String(cafeId),
      status: { in: ['new', 'accepted', 'preparing', 'ready', 'served'] },
    },
  });
}

export async function getAccessSummary({ cafeId, access: knownAccess = null }) {
  const [access, settings] = await Promise.all([
    knownAccess || getCafeAccess(cafeId),
    getBillingSettings(),
  ]);
  return {
    hasAccess: access.hasAccess,
    accessLevel: access.accessLevel,
    graceEndsAt: access.graceEndsAt,
    graceDaysRemaining: access.graceDaysRemaining,
    openOrders: access.accessLevel === 'finish_only' ? await countOpenOrders(cafeId) : null,
    status: access.status,
    statusCode: access.statusCode,
    isTrial: access.isTrial,
    trialUsed: Boolean(access.subscription.trial?.startedAt),
    planName: access.planName,
    endsAt: access.endsAt,
    daysRemaining: access.daysRemaining,
    entitlements: access.entitlements,
    supportEmail: settings.supportEmail,
    serverTime: new Date(),
  };
}

export async function getMySubscription({ cafeId }) {
  const access = await getCafeAccess(cafeId);
  const summary = await getAccessSummary({ cafeId, access });
  const sub = access.subscription;
  const lastPayment = sub.lastPaymentId
    ? await prisma.subscriptionPayment.findUnique({ where: { id: sub.lastPaymentId } })
    : null;
  return {
    subscription: {
      ...summary,
      id: String(sub.id || sub._id),
      planId: access.plan ? String(access.plan.id || access.plan._id) : null,
      billingCycle: sub.billingCycle || null,
      source: sub.source,
      startDate: sub.startDate,
      expiryDate: sub.renewalDate,
      nextBillingDate:
        access.hasAccess && ['Active', 'Past due'].includes(access.status) ? sub.renewalDate : null,
      amountPaidPaise: lastPayment ? lastPayment.amountPaise : null,
      trial: { startedAt: sub.trial?.startedAt || null, endsAt: sub.trial?.endsAt || null },
      cancelledAt: sub.cancelledAt || null,
      limits: access.limits,
      canCancel: access.hasAccess && ['Active', 'Past due'].includes(access.status),
      canPurchase: access.status !== 'Suspended',
    },
  };
}

export function formatSubscriptionPayment(p) {
  return {
    id: String(p.id || p._id),
    planName: p.planSnapshot?.name || '',
    billingCycle: p.billingCycle,
    amountPaise: p.amountPaise,
    currency: p.currency,
    status: p.status,
    method: p.method || '',
    razorpayOrderId: p.providerOrderId,
    razorpayPaymentId: p.providerPaymentId,
    failureDescription: p.failureDescription || '',
    refundedAmountPaise: p.refundedAmountPaise || 0,
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    paidAt: p.capturedAt,
    createdAt: p.createdAt,
  };
}

export async function getPaymentHistory({ cafeId, query = {} }) {
  const cid = String(cafeId);
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 10));
  const [payments, total] = await Promise.all([
    prisma.subscriptionPayment.findMany({
      where: { cafeId: cid },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.subscriptionPayment.count({ where: { cafeId: cid } }),
  ]);
  return {
    payments: payments.map(formatSubscriptionPayment),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function prepareQuote({ cafeId, planId, billingCycle }) {
  if (!['monthly', 'yearly'].includes(billingCycle)) {
    throw createSubscriptionError('billingCycle must be "monthly" or "yearly".', 400);
  }
  const [plan, sub] = await Promise.all([findSellablePlan(planId), getOrCreateSubscription(cafeId)]);
  const amountPaise = cyclePricePaise(plan, billingCycle);
  if (!Number.isInteger(amountPaise) || amountPaise < 100) {
    throw createSubscriptionError(`${plan.name} cannot be bought with ${billingCycle} billing.`, 400);
  }
  if (sub.status === 'Suspended') {
    throw createSubscriptionError(
      'This subscription is suspended. Contact CafeFlow support before paying.',
      403
    );
  }
  const period = computePurchasedPeriod({ sub, planId: plan.id, billingCycle, pricePaise: amountPaise });
  return { plan, sub, amountPaise, period };
}

export async function getQuote({ cafeId, query = {} }) {
  const { plan, amountPaise, period } = await prepareQuote({
    cafeId,
    planId: query.planId,
    billingCycle: query.billingCycle,
  });
  return {
    quote: {
      planId: plan.id,
      planName: plan.name,
      billingCycle: query.billingCycle,
      amountPaise,
      currency: resolveRazorpayConfig().currency,
      ...period,
    },
  };
}

function gatewayFailure(err, message) {
  if (err instanceof Error && err.statusCode === 503) return err;
  console.error('[subscriptions] Razorpay error:', err?.error?.description || err?.message);
  return createSubscriptionError(message, 502);
}

export async function createSubscriptionOrder({ cafe, user, body = {}, gatewayOptions = {} }) {
  const cafeId = String(cafe.id || cafe._id);
  const ownerId = String(user.id || user._id);
  const { billingCycle } = body;
  const { plan, sub, amountPaise, period } = await prepareQuote({
    cafeId,
    planId: body.planId,
    billingCycle,
  });
  const { razorpayGateway = null, razorpayConfig = {} } = gatewayOptions;
  const { keyId, currency } = resolveRazorpayConfig(razorpayConfig);

  let payment = await prisma.subscriptionPayment.findFirst({
    where: {
      cafeId,
      planId: plan.id,
      billingCycle,
      amountPaise,
      currency,
      status: 'created',
      providerOrderId: { not: null },
      createdAt: { gte: new Date(Date.now() - REUSE_ORDER_MS) },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!payment) {
    const newId = crypto.randomUUID();
    let order;
    try {
      order = await getRazorpayGateway(razorpayGateway, razorpayConfig).createOrder({
        amount: amountPaise,
        currency,
        receipt: `sub_${newId}`,
        notes: { type: 'subscription', cafeId, plan: plan.slug, billingCycle },
      });
    } catch (err) {
      throw gatewayFailure(err, 'Unable to start the payment with Razorpay. Please try again.');
    }
    if (!order?.id) throw createSubscriptionError('Razorpay did not return an order.', 502);

    payment = await prisma.subscriptionPayment.create({
      data: {
        id: newId,
        cafeId,
        ownerId,
        subscriptionId: sub.id,
        planId: plan.id,
        planSnapshot: { name: plan.name, slug: plan.slug, entitlements: listEntitlements(plan) },
        billingCycle,
        amountPaise,
        currency,
        providerOrderId: order.id,
      },
    });
  }

  const access = evaluateSubscription(sub);
  if (!access.hasAccess) {
    await expireIfDue(sub);
    await prisma.subscription.updateMany({
      where: {
        id: sub.id,
        status: { in: ['Expired', 'Cancelled', 'Payment failed'] },
      },
      data: { status: 'Pending' },
    });
  }

  return {
    checkout: {
      keyId,
      razorpayOrderId: payment.providerOrderId,
      amount: payment.amountPaise,
      currency: payment.currency,
      paymentId: payment.id,
      cafeName: cafe.name,
      planName: plan.name,
      billingCycle,
      prefill: { name: user.name, email: user.email },
    },
    quote: { planName: plan.name, billingCycle, amountPaise, currency, ...period },
  };
}

export async function createRenewalOrder({ cafe, user, body = {}, gatewayOptions }) {
  const sub = await getOrCreateSubscription(cafe.id || cafe._id);
  if (!sub.planId) throw createSubscriptionError('Choose a plan first.', 400);
  return createSubscriptionOrder({
    cafe,
    user,
    gatewayOptions,
    body: { planId: sub.planId, billingCycle: body.billingCycle || sub.billingCycle || 'monthly' },
  });
}

function assertPaymentMatches(payment, { amount, currency }) {
  if (Number(amount) !== payment.amountPaise) {
    throw createSubscriptionError('Payment amount does not match the subscription order.', 400);
  }
  if (String(currency || '').toUpperCase() !== payment.currency) {
    throw createSubscriptionError('Payment currency does not match the subscription order.', 400);
  }
}

async function activateFromPayment({
  paymentId,
  gatewayPayment,
  signatureVerified = false,
  webhookEvent = null,
}) {
  const pid = String(paymentId);
  const result = await withTransaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.subscriptionPayment.updateMany({
      where: { id: pid, status: { notIn: PAID_STATUSES } },
      data: {
        status: 'captured',
        capturedAt: now,
        failureCode: '',
        failureDescription: '',
        method: gatewayPayment.method || '',
        ...(gatewayPayment.id ? { providerPaymentId: gatewayPayment.id } : {}),
        ...(signatureVerified ? { signatureVerified: true } : {}),
      },
    });
    if (claimed.count !== 1) return null;

    if (webhookEvent) {
      try {
        await tx.subscriptionPaymentWebhookEvent.create({
          data: {
            subscriptionPaymentId: pid,
            eventId: webhookEvent.eventId,
            eventType: webhookEvent.eventType,
            receivedAt: webhookEvent.receivedAt || now,
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }

    const payment = await tx.subscriptionPayment.findUnique({ where: { id: pid } });
    const [sub, cafe, plan] = await Promise.all([
      tx.subscription.findUnique({ where: { id: payment.subscriptionId } }),
      tx.cafe.findUnique({ where: { id: payment.cafeId }, select: { id: true, name: true } }),
      tx.subscriptionPlan.findUnique({ where: { id: payment.planId } }),
    ]);

    const previousStatus = sub.status;
    const samePlan = sub.planId && String(sub.planId) === String(payment.planId);
    const { periodStart, periodEnd, extendsCurrent } = computePurchasedPeriod({
      sub,
      planId: payment.planId,
      billingCycle: payment.billingCycle,
      pricePaise: payment.amountPaise,
      now,
    });

    const nextSubData = {
      ...(sub.status === 'Suspended' ? { statusBeforeSuspension: 'Active' } : { status: 'Active' }),
      ...(!(samePlan && extendsCurrent) ? { startDate: now } : {}),
      planId: payment.planId,
      billingCycle: payment.billingCycle,
      renewalDate: periodEnd,
      source: 'payment',
      planSnapshot: {
        name: payment.planSnapshot.name,
        slug: payment.planSnapshot.slug,
        pricePaise: payment.amountPaise,
      },
      lastPaymentId: payment.id,
      cancelledAt: null,
      terminatedAt: null,
      expiredAt: null,
    };

    const updatedSub = await tx.subscription.update({
      where: { id: sub.id },
      data: nextSubData,
    });
    await syncCafeStatus({ sub: updatedSub, session: tx, now });

    const invoice = await tx.invoice.create({
      data: {
        invoiceNumber: newInvoiceNumber(now),
        cafeId: payment.cafeId,
        subscriptionId: updatedSub.id,
        planNameSnapshot: payment.planSnapshot.name,
        amountPaise: payment.amountPaise,
        status: 'Paid',
        issuedAt: now,
      },
    });

    const updatedPayment = await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        periodStart,
        periodEnd,
        invoiceId: invoice.id,
      },
    });

    await recordSubscriptionEvent(
      {
        event: `Subscription payment received for ${plan?.name || payment.planSnapshot.name} (${payment.billingCycle})`,
        action: 'subscription.payment.captured',
        cafe,
        subscriptionId: updatedSub.id,
        previousStatus,
        newStatus: updatedSub.status,
      },
      tx
    );

    return { sub: updatedSub, payment: updatedPayment };
  });

  if (!result) return { activated: false, alreadyProcessed: true };
  await notifyCafe({
    sub: result.sub,
    type: 'payment_success',
    severity: 'success',
    message: `Payment successful! Your ${result.payment.planSnapshot.name} subscription is active until ${formatDate(result.sub.renewalDate)}.`,
    dedupeKey: `payment:${result.payment.id}:success`,
  });
  await emitSubscriptionChanged({ subscription: result.sub });
  return { activated: true, alreadyProcessed: false };
}

async function recordPaymentProblem({ payment, status, code = '', description = '', webhookEvent = null }) {
  const allowedFrom = [...OPEN_STATUSES, ...(status === 'failed' ? ['cancelled'] : [])];
  const claimed = await prisma.subscriptionPayment.updateMany({
    where: { id: payment.id, status: { in: allowedFrom } },
    data: {
      status,
      failureCode: String(code || '').slice(0, 100),
      failureDescription: String(description || '').slice(0, 300),
      failedAt: new Date(),
    },
  });
  if (claimed.count !== 1) return false;

  if (webhookEvent) {
    try {
      await prisma.subscriptionPaymentWebhookEvent.create({
        data: {
          subscriptionPaymentId: payment.id,
          eventId: webhookEvent.eventId,
          eventType: webhookEvent.eventType,
          receivedAt: webhookEvent.receivedAt || new Date(),
        },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }

  const pendingSub = await prisma.subscription.updateMany({
    where: { id: payment.subscriptionId, status: 'Pending' },
    data: { status: status === 'failed' ? 'Payment failed' : 'Expired' },
  });
  const sub =
    pendingSub.count > 0
      ? await prisma.subscription.findUnique({ where: { id: payment.subscriptionId } })
      : null;

  if (status === 'failed') {
    const cafe = await prisma.cafe.findUnique({
      where: { id: payment.cafeId },
      select: { id: true, name: true },
    });
    await recordSubscriptionEvent({
      event: `Subscription payment failed for ${payment.planSnapshot.name} (${payment.billingCycle})`,
      action: 'subscription.payment.failed',
      cafe,
      subscriptionId: payment.subscriptionId,
      reason: description,
    });
    await notifyCafe({
      sub: { id: payment.subscriptionId, cafeId: payment.cafeId },
      type: 'payment_failed',
      severity: 'danger',
      message: 'Payment failed. You were not subscribed. Please try again.',
      dedupeKey: `payment:${payment.id}:failed`,
    });
  }
  if (sub) await emitSubscriptionChanged({ subscription: sub });
  return true;
}

async function settleGatewayPayment({ payment, gatewayPayment, gateway, signatureVerified = false }) {
  assertPaymentMatches(payment, gatewayPayment);
  let current = gatewayPayment;
  if (current.status === 'authorized') {
    try {
      current = await gateway.capturePayment(current.id, payment.amountPaise, payment.currency);
    } catch {
      current = await gateway.fetchPayment(gatewayPayment.id).catch(() => gatewayPayment);
    }
  }
  if (current.status === 'captured') {
    return {
      state: 'captured',
      ...(await activateFromPayment({ paymentId: payment.id, gatewayPayment: current, signatureVerified })),
    };
  }
  if (current.status === 'failed') {
    await recordPaymentProblem({
      payment,
      status: 'failed',
      code: current.error_code,
      description: current.error_description || 'Payment failed',
    });
    return { state: 'failed', activated: false };
  }
  await prisma.subscriptionPayment.updateMany({
    where: { id: payment.id, status: { notIn: PAID_STATUSES } },
    data: {
      status: 'pending',
      providerPaymentId: current.id,
      ...(signatureVerified ? { signatureVerified } : {}),
    },
  });
  return { state: 'pending', activated: false };
}

export async function verifySubscriptionPayment({ cafe, body = {}, gatewayOptions = {} }) {
  const read = (key) => (typeof body[key] === 'string' ? body[key].trim() : '');
  const razorpayOrderId = read('razorpay_order_id');
  const razorpayPaymentId = read('razorpay_payment_id');
  const razorpaySignature = read('razorpay_signature');
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw createSubscriptionError(
      'razorpay_order_id, razorpay_payment_id and razorpay_signature are required.',
      400
    );
  }
  const { razorpayGateway = null, razorpayConfig = {} } = gatewayOptions;
  const cafeId = String(cafe.id || cafe._id);

  const payment = await prisma.subscriptionPayment.findFirst({
    where: { cafeId, providerOrderId: razorpayOrderId },
  });
  if (!payment) throw createSubscriptionError('Subscription payment not found.', 404);

  const signatureOk = verifyCheckoutSignature(
    { razorpayOrderId, razorpayPaymentId, razorpaySignature },
    razorpayConfig
  );
  if (!signatureOk) throw createSubscriptionError('Invalid Razorpay payment signature.', 400);

  let outcome = { state: 'captured', activated: false, alreadyProcessed: true };
  if (!PAID_STATUSES.includes(payment.status)) {
    const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
    let gatewayPayment;
    try {
      gatewayPayment = await gateway.fetchPayment(razorpayPaymentId);
    } catch (err) {
      throw gatewayFailure(err, 'Unable to confirm the payment with Razorpay yet. We will keep checking.');
    }
    if (gatewayPayment?.id !== razorpayPaymentId || gatewayPayment.order_id !== razorpayOrderId) {
      throw createSubscriptionError('Payment does not match this subscription order.', 400);
    }
    outcome = await settleGatewayPayment({ payment, gatewayPayment, gateway, signatureVerified: true });
  }
  return { paymentState: outcome.state, ...(await getMySubscription({ cafeId })) };
}

export async function reportPaymentOutcome({ cafe, body = {} }) {
  const outcome = body.outcome === 'failed' ? 'failed' : body.outcome === 'cancelled' ? 'cancelled' : '';
  if (!outcome || typeof body.razorpay_order_id !== 'string') {
    throw createSubscriptionError('razorpay_order_id and outcome (failed or cancelled) are required.', 400);
  }
  const cafeId = String(cafe.id || cafe._id);
  const payment = await prisma.subscriptionPayment.findFirst({
    where: { cafeId, providerOrderId: body.razorpay_order_id.trim() },
  });
  if (!payment) throw createSubscriptionError('Subscription payment not found.', 404);
  await recordPaymentProblem({
    payment,
    status: outcome,
    code: outcome === 'failed' ? 'CHECKOUT_FAILED' : 'CHECKOUT_CLOSED',
    description:
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : outcome === 'failed'
          ? 'Payment failed'
          : 'Checkout was closed before paying',
  });
  return getMySubscription({ cafeId });
}

export async function handleSubscriptionWebhook({ eventId, eventType, payload }) {
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const refundEntity = payload?.payload?.refund?.entity || null;
  const providerOrderId = paymentEntity?.order_id || orderEntity?.id || '';
  const providerPaymentId = paymentEntity?.id || refundEntity?.payment_id || '';

  const payment = await prisma.subscriptionPayment.findFirst({
    where: providerOrderId
      ? { providerOrderId }
      : { providerPaymentId: providerPaymentId || '-' },
  });
  if (!payment) return null;

  const reply = { ok: true, subscription: true, eventType };
  const alreadyProcessed = await prisma.subscriptionPaymentWebhookEvent.findUnique({
    where: { eventId },
    select: { id: true },
  });
  if (alreadyProcessed) {
    return { ...reply, duplicate: true };
  }

  const webhookEvent = { eventId, eventType, receivedAt: new Date() };
  const remember = async () => {
    try {
      await prisma.subscriptionPaymentWebhookEvent.create({
        data: {
          subscriptionPaymentId: payment.id,
          eventId,
          eventType,
          receivedAt: webhookEvent.receivedAt,
        },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  };

  if (eventType === 'refund.processed') {
    await applyRefund({ payment, paymentEntity, refundEntity, webhookEvent });
    return reply;
  }

  assertPaymentMatches(payment, paymentEntity || orderEntity || {});

  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    const result = await activateFromPayment({
      paymentId: payment.id,
      gatewayPayment: { id: paymentEntity?.id, method: paymentEntity?.method },
      webhookEvent,
    });
    if (result.alreadyProcessed) {
      await remember();
      return { ...reply, duplicate: true };
    }
    return reply;
  }
  if (eventType === 'payment.failed') {
    const recorded = await recordPaymentProblem({
      payment,
      status: 'failed',
      code: paymentEntity?.error_code || 'PAYMENT_FAILED',
      description: paymentEntity?.error_description || 'Payment failed',
      webhookEvent,
    });
    if (!recorded) {
      await remember();
      return { ...reply, ignoredStaleFailure: true };
    }
    return reply;
  }

  await prisma.subscriptionPayment.updateMany({
    where: { id: payment.id, status: { in: ['created', 'cancelled', 'failed'] } },
    data: { status: 'pending' },
  });
  await remember();
  return reply;
}

async function applyRefund({ payment, paymentEntity, refundEntity, webhookEvent }) {
  await withTransaction(async (tx) => {
    const fresh = await tx.subscriptionPayment.findUnique({ where: { id: payment.id } });
    const dup = await tx.subscriptionPaymentWebhookEvent.findUnique({
      where: { eventId: webhookEvent.eventId },
      select: { id: true },
    });
    if (!fresh || dup) return;

    const reported = Number(
      paymentEntity?.amount_refunded ?? fresh.refundedAmountPaise + Number(refundEntity?.amount || 0)
    );
    const total = Math.min(fresh.amountPaise, Math.max(fresh.refundedAmountPaise, reported || 0));
    const added = total - fresh.refundedAmountPaise;

    await tx.subscriptionPayment.update({
      where: { id: fresh.id },
      data: {
        refundedAmountPaise: total,
        refundedAt: new Date(),
        ...(total >= fresh.amountPaise ? { status: 'refunded' } : {}),
      },
    });
    await tx.subscriptionPaymentWebhookEvent.create({
      data: {
        subscriptionPaymentId: fresh.id,
        eventId: webhookEvent.eventId,
        eventType: webhookEvent.eventType,
        receivedAt: webhookEvent.receivedAt,
      },
    });
    if (added > 0) {
      await tx.invoice.create({
        data: {
          invoiceNumber: newInvoiceNumber(),
          cafeId: fresh.cafeId,
          subscriptionId: fresh.subscriptionId,
          planNameSnapshot: fresh.planSnapshot.name,
          amountPaise: added,
          status: 'Refunded',
          issuedAt: new Date(),
        },
      });
    }
  });
}

export async function cancelMySubscription({ cafe, user, body = {} }) {
  const cafeId = String(cafe.id || cafe._id);
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  const current = await getOrCreateSubscription(cafeId);
  const access = evaluateSubscription(current);
  if (access.isTrial) {
    throw createSubscriptionError('A free trial ends by itself. There is nothing to cancel.', 409);
  }
  if (!access.inPeriod || current.status === 'Cancelled') {
    throw createSubscriptionError('There is no active subscription to cancel.', 409);
  }
  const now = new Date();
  const nextCancellations = [
    ...(Array.isArray(current.cancellations) ? current.cancellations : []),
    {
      at: now.toISOString(),
      byUserId: String(user.id || user._id),
      byRole: user.role,
      reason,
      immediate: false,
      accessUntil: new Date(current.renewalDate).toISOString(),
    },
  ];

  const claimed = await prisma.subscription.updateMany({
    where: {
      id: current.id,
      status: current.status,
      renewalDate: new Date(current.renewalDate),
    },
    data: {
      status: 'Cancelled',
      cancelledAt: now,
      cancellations: nextCancellations,
    },
  });
  if (claimed.count !== 1) {
    throw createSubscriptionError('The subscription just changed. Please try again.', 409);
  }

  const sub = await prisma.subscription.findUnique({ where: { id: current.id } });
  await recordSubscriptionEvent({
    event: `Owner cancelled the subscription of "${cafe.name}"`,
    action: 'subscription.cancelled',
    cafe,
    user,
    subscriptionId: sub.id,
    reason,
    previousStatus: current.status,
    newStatus: 'Cancelled',
  });
  await notifyCafe({
    sub,
    type: 'subscription_cancelled',
    message: `Your subscription was cancelled. You keep full access until ${formatDate(sub.renewalDate)}.`,
    dedupeKey: `sub:${sub.id}:cancelled:${now.toISOString()}`,
  });
  await emitSubscriptionChanged({ subscription: sub });
  return getMySubscription({ cafeId });
}

export async function expireIfDue(sub, now = new Date()) {
  const timed = ['Trial', 'Active', 'Past due'].includes(sub.status);
  const endedCancellation = sub.status === 'Cancelled' && !sub.expiredAt;
  const renewalDate = new Date(sub.renewalDate);
  if (renewalDate.getTime() > now.getTime() || !(timed || endedCancellation)) return false;

  const claimed = await prisma.subscription.updateMany({
    where: {
      id: String(sub.id || sub._id),
      status: sub.status,
      renewalDate,
      expiredAt: null,
    },
    data: {
      status: timed ? 'Expired' : 'Cancelled',
      expiredAt: now,
    },
  });
  if (claimed.count !== 1) return false;

  const updated = await prisma.subscription.findUnique({
    where: { id: String(sub.id || sub._id) },
  });
  await syncCafeStatus({ sub: updated, now });
  const cafe = await prisma.cafe.findUnique({
    where: { id: updated.cafeId },
    select: { id: true, name: true },
  });
  if (!cafe) return true;
  const wasTrial = sub.status === 'Trial';
  await recordSubscriptionEvent({
    event: `${wasTrial ? 'Free trial' : 'Subscription'} of "${cafe.name}" ended`,
    action: 'subscription.expired',
    cafe,
    subscriptionId: updated.id,
    previousStatus: sub.status,
    newStatus: updated.status,
  });
  const { level, graceEndsAt } = readAccessLevel(updated, now);
  if (level === 'grace') {
    await recordSubscriptionEvent({
      event: `Grace period of "${cafe.name}" started and runs until ${graceEndsAt.toISOString()}`,
      action: 'subscription.grace_started',
      cafe,
      subscriptionId: updated.id,
      previousStatus: sub.status,
      newStatus: 'Grace period',
    });
  }
  const endedWhat = wasTrial ? 'free trial' : 'subscription';
  await notifyCafe({
    sub: updated,
    type: wasTrial ? 'trial_expired' : 'subscription_expired',
    severity: 'danger',
    message:
      level === 'grace'
        ? `Your ${endedWhat} has ended. Everything keeps working until ${formatDate(graceEndsAt)}. Subscribe before then to keep taking new orders.`
        : `Your ${endedWhat} has expired. Subscribe to continue using CafeFlow.`,
    dedupeKey: `sub:${updated.id}:expired:${updated.renewalDate.toISOString()}`,
  });
  await emitSubscriptionChanged({ subscription: updated });
  return true;
}

/** Records once that the grace days are over, and moves staff screens to finishing up. */
export async function endGrace(sub, now = new Date()) {
  const { level } = readAccessLevel(sub, now);
  if (level !== 'finish_only') return false;
  const first = await notifyCafe({
    sub,
    type: 'grace_ended',
    severity: 'danger',
    message:
      'New orders have stopped because your CafeFlow plan ended. You can still finish and bill the orders you already have. Subscribe to take new orders again.',
    dedupeKey: `sub:${sub.id}:grace-ended:${new Date(sub.renewalDate).toISOString()}`,
  });
  if (!first) return false;
  const cafe = await prisma.cafe.findUnique({
    where: { id: sub.cafeId },
    select: { id: true, name: true },
  });
  await recordSubscriptionEvent({
    event: `Grace period of "${cafe.name}" ended`,
    action: 'subscription.grace_ended',
    cafe,
    subscriptionId: sub.id,
    previousStatus: 'Grace period',
    newStatus: sub.status,
  });
  await emitSubscriptionChanged({ subscription: sub });
  return true;
}

export async function reconcileOpenPayments({ gatewayOptions = {}, now = new Date() } = {}) {
  const { razorpayGateway = null, razorpayConfig = {} } = gatewayOptions;
  const minutesAgo = (m) => new Date(now.getTime() - m * 60 * 1000);
  const payments = await prisma.subscriptionPayment.findMany({
    where: {
      status: { in: ['created', 'pending', 'failed', 'cancelled'] },
      providerOrderId: { not: null },
      createdAt: { gte: minutesAgo(48 * 60), lte: minutesAgo(2) },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: minutesAgo(10) } }],
    },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });

  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  for (const payment of payments) {
    await prisma.subscriptionPayment.update({
      where: { id: payment.id },
      data: { lastCheckedAt: now },
    });
    try {
      const attempts = await gateway.fetchOrderPayments(payment.providerOrderId);
      const paid =
        attempts.find((a) => a.status === 'captured') || attempts.find((a) => a.status === 'authorized');
      if (paid) {
        await settleGatewayPayment({ payment, gatewayPayment: paid, gateway });
      } else if (new Date(payment.createdAt) < minutesAgo(24 * 60)) {
        await recordPaymentProblem({
          payment,
          status: 'cancelled',
          code: 'ABANDONED',
          description: 'Checkout was not completed',
        });
      }
    } catch (err) {
      console.error('[subscriptions] Payment check failed:', err?.error?.description || err?.message);
    }
  }
}
