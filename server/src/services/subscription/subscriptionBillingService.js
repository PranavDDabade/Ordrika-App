import mongoose from 'mongoose';
import { Cafe } from '../../models/Cafe.js';
import { Invoice } from '../../models/Invoice.js';
import { Subscription } from '../../models/Subscription.js';
import { SubscriptionPayment } from '../../models/SubscriptionPayment.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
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

// ─── PLANS ───────────────────────────────────────────────────────────────────

export function formatPublicPlan(plan) {
  return {
    id: plan._id.toString(),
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
  const plans = await SubscriptionPlan.find({ isActive: { $ne: false } }).sort({ monthlyPricePaise: 1 });
  return { plans: plans.map(formatPublicPlan) };
}

async function findSellablePlan(planId) {
  if (!mongoose.Types.ObjectId.isValid(String(planId || ''))) {
    throw createSubscriptionError('Choose a valid subscription plan.', 400);
  }
  const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: { $ne: false } });
  if (!plan) throw createSubscriptionError('Subscription plan not found.', 404);
  return plan;
}

export async function getPublicPlan({ planId }) {
  return { plan: formatPublicPlan(await findSellablePlan(planId)) };
}

// ─── OWNER VIEWS ─────────────────────────────────────────────────────────────

/** Small state any staff screen may read. */
export async function getAccessSummary({ cafeId, access: knownAccess = null }) {
  const [access, settings] = await Promise.all([
    knownAccess || getCafeAccess(cafeId),
    getBillingSettings(),
  ]);
  return {
    hasAccess: access.hasAccess,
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
  const lastPayment = sub.lastPaymentId ? await SubscriptionPayment.findById(sub.lastPaymentId) : null;
  return {
    subscription: {
      ...summary,
      id: sub._id.toString(),
      planId: access.plan?._id?.toString() || null,
      billingCycle: sub.billingCycle || null,
      source: sub.source,
      startDate: sub.startDate,
      expiryDate: sub.renewalDate,
      // Plans are paid one period at a time; this is when the next payment is due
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
    id: p._id.toString(),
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
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 10));
  const [payments, total] = await Promise.all([
    SubscriptionPayment.find({ cafeId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    SubscriptionPayment.countDocuments({ cafeId }),
  ]);
  return {
    payments: payments.map(formatSubscriptionPayment),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

// ─── CHECKOUT ────────────────────────────────────────────────────────────────

/** Validates plan + cycle and works out price and dates. The client never supplies an amount. */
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
  const period = computePurchasedPeriod({ sub, planId: plan._id, billingCycle, pricePaise: amountPaise });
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
      planId: plan._id.toString(),
      planName: plan.name,
      billingCycle: query.billingCycle,
      amountPaise,
      currency: resolveRazorpayConfig().currency,
      ...period,
    },
  };
}

function gatewayFailure(err, message) {
  // Our own "not configured" error is safe to show. SDK errors carry Razorpay's status codes
  // (a 401 for bad keys would sign the owner out), so they become a 502.
  if (err instanceof Error && err.statusCode === 503) return err;
  console.error('[subscriptions] Razorpay error:', err?.error?.description || err?.message);
  return createSubscriptionError(message, 502);
}

export async function createSubscriptionOrder({ cafe, user, body = {}, gatewayOptions = {} }) {
  const { billingCycle } = body;
  const { plan, sub, amountPaise, period } = await prepareQuote({
    cafeId: cafe._id,
    planId: body.planId,
    billingCycle,
  });
  const { razorpayGateway = null, razorpayConfig = {} } = gatewayOptions;
  const { keyId, currency } = resolveRazorpayConfig(razorpayConfig);

  // A double click or a reopened checkout uses the same Razorpay order
  let payment = await SubscriptionPayment.findOne({
    cafeId: cafe._id,
    planId: plan._id,
    billingCycle,
    amountPaise,
    currency,
    status: 'created',
    providerOrderId: { $type: 'string' },
    createdAt: { $gte: new Date(Date.now() - REUSE_ORDER_MS) },
  }).sort({ createdAt: -1 });

  if (!payment) {
    payment = new SubscriptionPayment({
      cafeId: cafe._id,
      ownerId: user._id,
      subscriptionId: sub._id,
      planId: plan._id,
      planSnapshot: { name: plan.name, slug: plan.slug, entitlements: listEntitlements(plan) },
      billingCycle,
      amountPaise,
      currency,
    });
    let order;
    try {
      order = await getRazorpayGateway(razorpayGateway, razorpayConfig).createOrder({
        amount: amountPaise,
        currency,
        receipt: `sub_${payment._id}`,
        notes: { type: 'subscription', cafeId: String(cafe._id), plan: plan.slug, billingCycle },
      });
    } catch (err) {
      throw gatewayFailure(err, 'Unable to start the payment with Razorpay. Please try again.');
    }
    if (!order?.id) throw createSubscriptionError('Razorpay did not return an order.', 502);
    payment.providerOrderId = order.id;
    await payment.save();
  }

  // Without access the subscription waits for this payment; running trials and plans are untouched
  const access = evaluateSubscription(sub);
  if (!access.hasAccess) {
    await expireIfDue(sub);
    await Subscription.updateOne(
      { _id: sub._id, status: { $in: ['Expired', 'Cancelled', 'Payment failed'] } },
      { $set: { status: 'Pending' } }
    );
  }

  return {
    checkout: {
      keyId,
      razorpayOrderId: payment.providerOrderId,
      amount: payment.amountPaise,
      currency: payment.currency,
      paymentId: payment._id.toString(),
      cafeName: cafe.name,
      planName: plan.name,
      billingCycle,
      prefill: { name: user.name, email: user.email },
    },
    quote: { planName: plan.name, billingCycle, amountPaise, currency, ...period },
  };
}

/** Pays for the current plan again, keeping the billing cycle unless another one is given. */
export async function createRenewalOrder({ cafe, user, body = {}, gatewayOptions }) {
  const sub = await getOrCreateSubscription(cafe._id);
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

/**
 * The only place a payment turns into a subscription. Runs in one transaction and only the first
 * caller can move the payment to "captured", so checkout, webhook and the background check can
 * all report the same payment without extending the subscription twice.
 */
async function activateFromPayment({ paymentId, gatewayPayment, signatureVerified = false, webhookEvent = null }) {
  const session = await mongoose.startSession();
  let result = null;
  try {
    await session.withTransaction(async () => {
      result = null;
      const now = new Date();
      const payment = await SubscriptionPayment.findOneAndUpdate(
        { _id: paymentId, status: { $nin: PAID_STATUSES } },
        {
          $set: {
            status: 'captured',
            capturedAt: now,
            failureCode: '',
            failureDescription: '',
            method: gatewayPayment.method || '',
            ...(gatewayPayment.id ? { providerPaymentId: gatewayPayment.id } : {}),
            ...(signatureVerified ? { signatureVerified: true } : {}),
          },
          ...(webhookEvent ? { $push: { webhookEvents: webhookEvent } } : {}),
        },
        { new: true, session }
      );
      if (!payment) return; // already applied

      const [sub, cafe, plan] = await Promise.all([
        Subscription.findById(payment.subscriptionId).session(session),
        Cafe.findById(payment.cafeId).select('name').session(session),
        SubscriptionPlan.findById(payment.planId).session(session),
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

      // Paid while an admin suspended it: the period is stored but access stays off
      if (sub.status === 'Suspended') sub.statusBeforeSuspension = 'Active';
      else sub.status = 'Active';
      if (!(samePlan && extendsCurrent)) sub.startDate = now;
      sub.planId = payment.planId;
      sub.billingCycle = payment.billingCycle;
      sub.renewalDate = periodEnd;
      sub.source = 'payment';
      sub.planSnapshot = {
        name: payment.planSnapshot.name,
        slug: payment.planSnapshot.slug,
        pricePaise: payment.amountPaise,
      };
      sub.lastPaymentId = payment._id;
      sub.cancelledAt = null;
      sub.terminatedAt = null;
      sub.expiredAt = null;
      await sub.save({ session });
      await syncCafeStatus({ sub, session, now });

      const [invoice] = await Invoice.create(
        [
          {
            invoiceNumber: newInvoiceNumber(now),
            cafeId: payment.cafeId,
            subscriptionId: sub._id,
            planNameSnapshot: payment.planSnapshot.name,
            amountPaise: payment.amountPaise,
            status: 'Paid',
            issuedAt: now,
          },
        ],
        { session }
      );
      payment.periodStart = periodStart;
      payment.periodEnd = periodEnd;
      payment.invoiceId = invoice._id;
      await payment.save({ session });

      await recordSubscriptionEvent(
        {
          event: `Subscription payment received for ${plan?.name || payment.planSnapshot.name} (${payment.billingCycle})`,
          action: 'subscription.payment.captured',
          cafe,
          subscriptionId: sub._id,
          previousStatus,
          newStatus: sub.status,
        },
        session
      );
      result = { sub, payment };
    });
  } finally {
    await session.endSession();
  }

  if (!result) return { activated: false, alreadyProcessed: true };
  await notifyCafe({
    sub: result.sub,
    type: 'payment_success',
    severity: 'success',
    message: `Payment successful! Your ${result.payment.planSnapshot.name} subscription is active until ${formatDate(result.sub.renewalDate)}.`,
    dedupeKey: `payment:${result.payment._id}:success`,
  });
  await emitSubscriptionChanged({ subscription: result.sub });
  return { activated: true, alreadyProcessed: false };
}

async function recordPaymentProblem({ payment, status, code = '', description = '', webhookEvent = null }) {
  const updated = await SubscriptionPayment.findOneAndUpdate(
    { _id: payment._id, status: { $in: [...OPEN_STATUSES, ...(status === 'failed' ? ['cancelled'] : [])] } },
    {
      $set: {
        status,
        failureCode: String(code || '').slice(0, 100),
        failureDescription: String(description || '').slice(0, 300),
        failedAt: new Date(),
      },
      ...(webhookEvent ? { $push: { webhookEvents: webhookEvent } } : {}),
    },
    { new: true }
  );
  if (!updated) return false;

  // Only a subscription that was waiting for this payment changes; running ones keep access
  const sub = await Subscription.findOneAndUpdate(
    { _id: payment.subscriptionId, status: 'Pending' },
    { $set: { status: status === 'failed' ? 'Payment failed' : 'Expired' } },
    { new: true }
  );
  if (status === 'failed') {
    const cafe = await Cafe.findById(payment.cafeId).select('name');
    await recordSubscriptionEvent({
      event: `Subscription payment failed for ${payment.planSnapshot.name} (${payment.billingCycle})`,
      action: 'subscription.payment.failed',
      cafe,
      subscriptionId: payment.subscriptionId,
      reason: description,
    });
    await notifyCafe({
      sub: { _id: payment.subscriptionId, cafeId: payment.cafeId },
      type: 'payment_failed',
      severity: 'danger',
      message: 'Payment failed. You were not subscribed. Please try again.',
      dedupeKey: `payment:${payment._id}:failed`,
    });
  }
  if (sub) await emitSubscriptionChanged({ subscription: sub });
  return true;
}

/** Applies what Razorpay says about a payment. Authorized payments are captured first. */
async function settleGatewayPayment({ payment, gatewayPayment, gateway, signatureVerified = false }) {
  assertPaymentMatches(payment, gatewayPayment);
  let current = gatewayPayment;
  if (current.status === 'authorized') {
    try {
      current = await gateway.capturePayment(current.id, payment.amountPaise, payment.currency);
    } catch {
      // Razorpay may have captured it on its own in the meantime
      current = await gateway.fetchPayment(gatewayPayment.id).catch(() => gatewayPayment);
    }
  }
  if (current.status === 'captured') {
    return { state: 'captured', ...(await activateFromPayment({ paymentId: payment._id, gatewayPayment: current, signatureVerified })) };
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
  await SubscriptionPayment.updateOne(
    { _id: payment._id, status: { $nin: PAID_STATUSES } },
    { $set: { status: 'pending', providerPaymentId: current.id, ...(signatureVerified ? { signatureVerified } : {}) } }
  );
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

  // Scoped to the signed-in cafe: another cafe's order looks like it does not exist
  const payment = await SubscriptionPayment.findOne({ cafeId: cafe._id, providerOrderId: razorpayOrderId });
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
  return { paymentState: outcome.state, ...(await getMySubscription({ cafeId: cafe._id })) };
}

/**
 * The browser tells us the checkout was closed or failed. It can only mark an open payment as not
 * completed; if Razorpay later reports the money, that still activates the subscription.
 */
export async function reportPaymentOutcome({ cafe, body = {} }) {
  const outcome = body.outcome === 'failed' ? 'failed' : body.outcome === 'cancelled' ? 'cancelled' : '';
  if (!outcome || typeof body.razorpay_order_id !== 'string') {
    throw createSubscriptionError('razorpay_order_id and outcome (failed or cancelled) are required.', 400);
  }
  const payment = await SubscriptionPayment.findOne({
    cafeId: cafe._id,
    providerOrderId: body.razorpay_order_id.trim(),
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
  return getMySubscription({ cafeId: cafe._id });
}

// ─── WEBHOOK ─────────────────────────────────────────────────────────────────

/**
 * Handles a signature-checked Razorpay event if it belongs to a subscription payment.
 * Returns null when it does not, so the caller can continue with order payments.
 */
export async function handleSubscriptionWebhook({ eventId, eventType, payload }) {
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const refundEntity = payload?.payload?.refund?.entity || null;
  const providerOrderId = paymentEntity?.order_id || orderEntity?.id || '';
  const providerPaymentId = paymentEntity?.id || refundEntity?.payment_id || '';

  const payment = await SubscriptionPayment.findOne(
    providerOrderId ? { providerOrderId } : { providerPaymentId: providerPaymentId || '-' }
  );
  if (!payment) return null;

  const reply = { ok: true, subscription: true, eventType };
  if ((payment.webhookEvents || []).some((e) => e.eventId === eventId)) {
    return { ...reply, duplicate: true };
  }
  const webhookEvent = { eventId, eventType, receivedAt: new Date() };
  const remember = () =>
    SubscriptionPayment.updateOne(
      { _id: payment._id, 'webhookEvents.eventId': { $ne: eventId } },
      { $push: { webhookEvents: webhookEvent } }
    );

  if (eventType === 'refund.processed') {
    await applyRefund({ payment, paymentEntity, refundEntity, webhookEvent });
    return reply;
  }

  assertPaymentMatches(payment, paymentEntity || orderEntity || {});

  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    const result = await activateFromPayment({
      paymentId: payment._id,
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
  // payment.authorized: money is reserved but not received, so nothing is activated
  await SubscriptionPayment.updateOne(
    { _id: payment._id, status: { $in: ['created', 'cancelled', 'failed'] } },
    { $set: { status: 'pending' } }
  );
  await remember();
  return reply;
}

/** Records a refund made in the Razorpay dashboard. Access is left for a super admin to decide. */
async function applyRefund({ payment, paymentEntity, refundEntity, webhookEvent }) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const fresh = await SubscriptionPayment.findById(payment._id).session(session);
      if ((fresh.webhookEvents || []).some((e) => e.eventId === webhookEvent.eventId)) return;
      const reported = Number(
        paymentEntity?.amount_refunded ?? fresh.refundedAmountPaise + Number(refundEntity?.amount || 0)
      );
      const total = Math.min(fresh.amountPaise, Math.max(fresh.refundedAmountPaise, reported || 0));
      const added = total - fresh.refundedAmountPaise;
      fresh.refundedAmountPaise = total;
      fresh.refundedAt = new Date();
      if (total >= fresh.amountPaise) fresh.status = 'refunded';
      fresh.webhookEvents = [...(fresh.webhookEvents || []), webhookEvent];
      await fresh.save({ session });
      if (added > 0) {
        // Income reports subtract "Refunded" invoices from "Paid" ones
        await Invoice.create(
          [
            {
              invoiceNumber: newInvoiceNumber(),
              cafeId: fresh.cafeId,
              subscriptionId: fresh.subscriptionId,
              planNameSnapshot: fresh.planSnapshot.name,
              amountPaise: added,
              status: 'Refunded',
              issuedAt: new Date(),
            },
          ],
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }
}

// ─── CANCEL ──────────────────────────────────────────────────────────────────

export async function cancelMySubscription({ cafe, user, body = {} }) {
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  const current = await getOrCreateSubscription(cafe._id);
  const access = evaluateSubscription(current);
  if (access.isTrial) {
    throw createSubscriptionError('A free trial ends by itself. There is nothing to cancel.', 409);
  }
  if (!access.hasAccess || current.status === 'Cancelled') {
    throw createSubscriptionError('There is no active subscription to cancel.', 409);
  }
  const now = new Date();
  const sub = await Subscription.findOneAndUpdate(
    { _id: current._id, status: current.status, renewalDate: current.renewalDate },
    {
      $set: { status: 'Cancelled', cancelledAt: now },
      $push: {
        cancellations: {
          at: now,
          byUserId: user._id,
          byRole: user.role,
          reason,
          immediate: false,
          accessUntil: current.renewalDate,
        },
      },
    },
    { new: true }
  );
  if (!sub) throw createSubscriptionError('The subscription just changed. Please try again.', 409);
  await recordSubscriptionEvent({
    event: `Owner cancelled the subscription of "${cafe.name}"`,
    action: 'subscription.cancelled',
    cafe,
    user,
    subscriptionId: sub._id,
    reason,
    previousStatus: current.status,
    newStatus: 'Cancelled',
  });
  await notifyCafe({
    sub,
    type: 'subscription_cancelled',
    message: `Your subscription was cancelled. You keep full access until ${formatDate(sub.renewalDate)}.`,
    dedupeKey: `sub:${sub._id}:cancelled:${now.toISOString()}`,
  });
  await emitSubscriptionChanged({ subscription: sub });
  return getMySubscription({ cafeId: cafe._id });
}

// ─── EXPIRY + BACKGROUND CHECKS ──────────────────────────────────────────────

/** Marks an ended subscription as expired. Safe to call from several servers at once. */
export async function expireIfDue(sub, now = new Date()) {
  const timed = ['Trial', 'Active', 'Past due'].includes(sub.status);
  const endedCancellation = sub.status === 'Cancelled' && !sub.expiredAt;
  if (sub.renewalDate.getTime() > now.getTime() || !(timed || endedCancellation)) return false;

  const updated = await Subscription.findOneAndUpdate(
    // Matching the old values means only one caller wins, and a renewal in between is respected
    { _id: sub._id, status: sub.status, renewalDate: sub.renewalDate, expiredAt: null },
    { $set: { status: timed ? 'Expired' : 'Cancelled', expiredAt: now } },
    { new: true }
  );
  if (!updated) return false;

  await syncCafeStatus({ sub: updated, now });
  const cafe = await Cafe.findById(updated.cafeId).select('name');
  if (!cafe) return true;
  const wasTrial = sub.status === 'Trial';
  await recordSubscriptionEvent({
    event: `${wasTrial ? 'Free trial' : 'Subscription'} of "${cafe.name}" ended`,
    action: 'subscription.expired',
    cafe,
    subscriptionId: updated._id,
    previousStatus: sub.status,
    newStatus: updated.status,
  });
  await notifyCafe({
    sub: updated,
    type: wasTrial ? 'trial_expired' : 'subscription_expired',
    severity: 'danger',
    message: `Your ${wasTrial ? 'free trial' : 'subscription'} has expired. Subscribe to continue using CafeFlow.`,
    dedupeKey: `sub:${updated._id}:expired:${updated.renewalDate.toISOString()}`,
  });
  await emitSubscriptionChanged({ subscription: updated });
  return true;
}

/**
 * Asks Razorpay about payments we never heard back about (browser closed, webhook missed).
 * Checkouts older than a day that were not paid are closed.
 */
export async function reconcileOpenPayments({ gatewayOptions = {}, now = new Date() } = {}) {
  const { razorpayGateway = null, razorpayConfig = {} } = gatewayOptions;
  const minutesAgo = (m) => new Date(now.getTime() - m * 60 * 1000);
  const payments = await SubscriptionPayment.find({
    status: { $in: ['created', 'pending', 'failed', 'cancelled'] },
    providerOrderId: { $type: 'string' },
    createdAt: { $gte: minutesAgo(48 * 60), $lte: minutesAgo(2) },
    $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lt: minutesAgo(10) } }],
  })
    .sort({ createdAt: 1 })
    .limit(50);

  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  for (const payment of payments) {
    await SubscriptionPayment.updateOne({ _id: payment._id }, { $set: { lastCheckedAt: now } });
    try {
      const attempts = await gateway.fetchOrderPayments(payment.providerOrderId);
      const paid =
        attempts.find((a) => a.status === 'captured') || attempts.find((a) => a.status === 'authorized');
      if (paid) {
        await settleGatewayPayment({ payment, gatewayPayment: paid, gateway });
      } else if (payment.createdAt < minutesAgo(24 * 60)) {
        await recordPaymentProblem({
          payment,
          status: 'cancelled',
          code: 'ABANDONED',
          description: 'Checkout was not completed',
        });
      }
    } catch (err) {
      // Never close a payment Razorpay could not be asked about; try again next time
      console.error('[subscriptions] Payment check failed:', err?.error?.description || err?.message);
    }
  }
}
