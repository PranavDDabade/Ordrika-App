import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Cafe } from '../../models/Cafe.js';
import { Invoice } from '../../models/Invoice.js';
import { Payment } from '../../models/Payment.js';
import { SecurityEvent } from '../../models/SecurityEvent.js';
import { Subscription } from '../../models/Subscription.js';
import { SubscriptionPayment } from '../../models/SubscriptionPayment.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
import { User } from '../../models/User.js';
import { listEntitlements, normalizeEntitlements } from '../../utils/planFeatures.js';
import { evaluateSubscription, syncCafeStatus } from '../subscription/subscriptionAccessService.js';
import { addBillingCycle, cyclePricePaise } from '../subscription/subscriptionHelpers.js';
import { formatSubscriptionPayment } from '../subscription/subscriptionBillingService.js';
import { formatSubscription } from './platformSubscriptionService.js';
import {
  createPlatformError,
  isSensitivePlatformAction,
  parsePagination,
  parsePlatformDateRange,
  recordPlatformAudit,
  SENSITIVE_PLATFORM_ACTION_PREFIXES,
  slugify,
  toObjectId,
} from './platformHelpers.js';
import { aggregateCapturedPayments } from './platformCoreService.js';
import {
  emitPlatformSubscriptionPlanUpdated,
  emitSubscriptionChanged,
} from '../../socket/socketEvents.js';

const SUBSCRIPTION_TRANSITIONS = Object.freeze({
  Trial: ['Active', 'Past due', 'Cancelled', 'Expired'],
  Active: ['Past due', 'Cancelled', 'Expired'],
  'Past due': ['Active', 'Cancelled', 'Expired'],
  Cancelled: [],
  Expired: [],
});

function formatPlan(plan) {
  return {
    id: plan._id.toString(),
    name: plan.name,
    slug: plan.slug,
    monthlyPricePaise: plan.monthlyPricePaise,
    billingIntervalDays: plan.billingIntervalDays || 30,
    yearlyPricePaise: plan.yearlyPricePaise ?? null,
    tagline: plan.tagline || '',
    description: plan.description || '',
    entitlements: listEntitlements(plan),
    features: Array.isArray(plan.features) ? plan.features : [],
    limits: plan.limits || { maxTables: null, maxStaff: null },
    isFeatured: Boolean(plan.isFeatured),
    isActive: plan.isActive !== false,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

// ─── SUBSCRIPTION PLAN MANAGEMENT ─────────────────────────────────────────────

export async function listSubscriptionPlans({ query = {} }) {
  const filter = {};
  if (query.includeInactive !== 'true') {
    filter.isActive = { $ne: false };
  }
  const plans = await SubscriptionPlan.find(filter).sort({ monthlyPricePaise: 1 });
  return { plans: plans.map(formatPlan) };
}

export async function getSubscriptionPlan({ planId }) {
  const planObjectId = toObjectId(planId, 'planId');
  const plan = await SubscriptionPlan.findById(planObjectId);
  if (!plan) {
    throw createPlatformError('Subscription plan not found.', 404);
  }
  return { plan: formatPlan(plan) };
}

/** Reads the optional plan fields shared by create and update. Missing fields are left out. */
function readPlanExtras(body) {
  const extras = {};
  if (body.yearlyPricePaise !== undefined) {
    const price = body.yearlyPricePaise === null ? null : Number(body.yearlyPricePaise);
    if (price !== null && (!Number.isInteger(price) || price < 0)) {
      throw createPlatformError('yearlyPricePaise must be a non-negative integer or null.', 400);
    }
    extras.yearlyPricePaise = price;
  }
  if (body.description !== undefined) {
    extras.description = String(body.description || '').trim().slice(0, 500);
  }
  if (body.entitlements !== undefined) extras.entitlements = normalizeEntitlements(body.entitlements);
  if (body.limits && typeof body.limits === 'object') {
    extras.limits = {};
    for (const key of ['maxTables', 'maxStaff']) {
      const raw = body.limits[key];
      const value = raw === undefined || raw === null || raw === '' ? null : Number(raw);
      if (value !== null && (!Number.isInteger(value) || value < 1)) {
        throw createPlatformError(`limits.${key} must be a positive integer or null.`, 400);
      }
      extras.limits[key] = value;
    }
  }
  return extras;
}

export async function createSubscriptionPlan({ actor, body = {} }) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw createPlatformError('Plan name is required.', 400);

  const slug = body.slug ? String(body.slug).trim().toLowerCase() : slugify(name);
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
    throw createPlatformError('Invalid plan slug.', 400);
  }

  const monthlyPricePaise = Number(body.monthlyPricePaise);
  if (!Number.isInteger(monthlyPricePaise) || monthlyPricePaise < 0) {
    throw createPlatformError('monthlyPricePaise must be a non-negative integer.', 400);
  }

  const billingIntervalDays =
    body.billingIntervalDays === undefined ? 30 : Number(body.billingIntervalDays);
  if (!Number.isInteger(billingIntervalDays) || billingIntervalDays < 1 || billingIntervalDays > 3650) {
    throw createPlatformError('billingIntervalDays must be an integer between 1 and 3650.', 400);
  }

  const features = Array.isArray(body.features)
    ? body.features.map((f) => String(f || '').trim()).filter(Boolean)
    : [];

  const extras = readPlanExtras(body);

  try {
    const plan = await SubscriptionPlan.create({
      name,
      slug,
      monthlyPricePaise,
      billingIntervalDays,
      tagline: typeof body.tagline === 'string' ? body.tagline.trim() : '',
      features,
      ...extras,
      isFeatured: Boolean(body.isFeatured),
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
    });

    await recordPlatformAudit({
      user: actor,
      action: 'platform.plan.created',
      event: `Created subscription plan "${plan.name}"`,
    });

    emitPlatformSubscriptionPlanUpdated({ plan });

    return { plan: formatPlan(plan) };
  } catch (err) {
    if (err?.code === 11000) {
      throw createPlatformError('A subscription plan with this name or slug already exists.', 409);
    }
    throw err;
  }
}

export async function updateSubscriptionPlan({ actor, planId, body = {} }) {
  const planObjectId = toObjectId(planId, 'planId');
  const plan = await SubscriptionPlan.findById(planObjectId);
  if (!plan) {
    throw createPlatformError('Subscription plan not found.', 404);
  }

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw createPlatformError('Plan name cannot be empty.', 400);
    plan.name = name;
  }
  if (body.monthlyPricePaise !== undefined) {
    const price = Number(body.monthlyPricePaise);
    if (!Number.isInteger(price) || price < 0) {
      throw createPlatformError('monthlyPricePaise must be a non-negative integer.', 400);
    }
    plan.monthlyPricePaise = price;
  }
  if (body.billingIntervalDays !== undefined) {
    const days = Number(body.billingIntervalDays);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw createPlatformError('billingIntervalDays must be an integer between 1 and 3650.', 400);
    }
    plan.billingIntervalDays = days;
  }
  if (body.tagline !== undefined) plan.tagline = String(body.tagline || '').trim();
  if (body.features !== undefined) {
    if (!Array.isArray(body.features)) throw createPlatformError('features must be an array.', 400);
    plan.features = body.features.map((f) => String(f || '').trim()).filter(Boolean);
  }
  if (body.isFeatured !== undefined) plan.isFeatured = Boolean(body.isFeatured);
  plan.set(readPlanExtras(body));
  const changed = plan.modifiedPaths({ directModifiedOnly: true });

  try {
    await plan.save();
  } catch (err) {
    if (err?.code === 11000) {
      throw createPlatformError('Plan name or slug already exists.', 409);
    }
    throw err;
  }

  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.updated',
    event: `Updated subscription plan "${plan.name}"${changed.length ? ` (${changed.join(', ')})` : ''}`,
  });

  emitPlatformSubscriptionPlanUpdated({ plan });

  return { plan: formatPlan(plan) };
}

/** Deletes a plan nobody ever used. Plans with history can only be deactivated. */
export async function deleteSubscriptionPlan({ actor, planId }) {
  const id = toObjectId(planId, 'planId');
  const plan = await SubscriptionPlan.findById(id);
  if (!plan) throw createPlatformError('Subscription plan not found.', 404);
  const [subscribed, paid] = await Promise.all([
    Subscription.exists({ planId: id }),
    SubscriptionPayment.exists({ planId: id }),
  ]);
  if (subscribed || paid) {
    throw createPlatformError(
      'This plan has subscribers or payments. Deactivate it instead, so their history stays intact.',
      409
    );
  }
  await SubscriptionPlan.deleteOne({ _id: id });
  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.deleted',
    event: `Deleted subscription plan "${plan.name}"`,
  });
  emitPlatformSubscriptionPlanUpdated({ plan });
  return { deleted: true, planId: id.toString() };
}

export async function updateSubscriptionPlanStatus({ actor, planId, isActive }) {
  if (typeof isActive !== 'boolean') {
    throw createPlatformError('isActive boolean is required.', 400);
  }
  const planObjectId = toObjectId(planId, 'planId');
  const plan = await SubscriptionPlan.findByIdAndUpdate(
    planObjectId,
    { $set: { isActive } },
    { new: true }
  );
  if (!plan) {
    throw createPlatformError('Subscription plan not found.', 404);
  }

  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.status_updated',
    event: `${isActive ? 'Activated' : 'Deactivated'} subscription plan "${plan.name}"`,
  });

  emitPlatformSubscriptionPlanUpdated({ plan });

  return { plan: formatPlan(plan) };
}

// ─── CAFE SUBSCRIPTION MANAGEMENT ─────────────────────────────────────────────

export async function getSubscriptionDetails({ subscriptionId }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const sub = await Subscription.findById(subId)
    .populate('cafeId', '_id name slug')
    .populate('planId', '_id name slug monthlyPricePaise');
  if (!sub) {
    throw createPlatformError('Subscription not found.', 404);
  }
  const [invoices, payments, owner] = await Promise.all([
    Invoice.find({ subscriptionId: sub._id }).sort({ issuedAt: -1 }).limit(10),
    SubscriptionPayment.find({ subscriptionId: sub._id }).sort({ createdAt: -1 }).limit(20),
    User.findOne({ cafeId: sub.cafeId?._id, role: 'owner' }).sort({ createdAt: 1 }).select('name email'),
  ]);
  return {
    subscription: formatSubscription(sub, { owner, lastPayment: payments[0] }),
    payments: payments.map(formatSubscriptionPayment),
    invoices: invoices.map((inv) => ({
      id: inv._id.toString(),
      invoiceNumber: inv.invoiceNumber,
      planNameSnapshot: inv.planNameSnapshot,
      amountPaise: inv.amountPaise,
      status: inv.status,
      issuedAt: inv.issuedAt,
    })),
  };
}

/**
 * POST /api/platform/cafes/:cafeId/subscription (super_admin only)
 * Assigns a plan cleanly in a MongoDB transaction, prevents duplicate active subscriptions,
 * updates Cafe.subscriptionId, and records a Pending invoice (never Paid).
 */
export async function assignCafeSubscription({ cafeId, actor, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const planObjectId = toObjectId(body.planId, 'planId');
  const initialStatus = body.status || 'Active';

  if (!['Active', 'Trial'].includes(initialStatus)) {
    throw createPlatformError('Initial subscription status must be "Active" or "Trial".', 400);
  }

  const [cafe, plan] = await Promise.all([
    Cafe.findById(cafeObjectId),
    SubscriptionPlan.findById(planObjectId),
  ]);

  if (!cafe) throw createPlatformError('Cafe not found.', 404);
  if (cafe.status === 'Suspended') {
    throw createPlatformError('Cannot assign a subscription to a suspended cafe.', 409);
  }
  if (!plan) throw createPlatformError('Subscription plan not found.', 404);
  if (plan.isActive === false) {
    throw createPlatformError('Cannot assign an inactive/archived subscription plan.', 400);
  }

  const billingCycle = ['monthly', 'yearly'].includes(body.billingCycle) ? body.billingCycle : null;
  const intervalDays = plan.billingIntervalDays || 30;
  const startDate = new Date();
  const renewalDate = billingCycle
    ? addBillingCycle(startDate, billingCycle)
    : new Date(startDate.getTime() + intervalDays * 24 * 60 * 60 * 1000);
  const pricePaise = cyclePricePaise(plan, billingCycle || 'monthly') || 0;
  const assigned = {
    planId: plan._id,
    status: initialStatus,
    startDate,
    renewalDate,
    billingCycle,
    source: initialStatus === 'Trial' ? 'trial' : 'admin',
    planSnapshot: { name: plan.name, slug: plan.slug, pricePaise },
    cancelledAt: null,
    terminatedAt: null,
    expiredAt: null,
  };

  const session = await mongoose.startSession();
  let savedSub = null;
  let createdInvoice = null;

  try {
    await session.withTransaction(async () => {
      const existing = await Subscription.findOne({ cafeId: cafe._id }).session(session);
      // The automatic free trial (no plan attached) may be replaced; anything else running may not
      const running =
        existing &&
        (existing.status === 'Suspended' ||
          (existing.status !== 'Cancelled' && evaluateSubscription(existing).hasAccess));
      if (running && existing.planId) {
        throw createPlatformError(
          'Cafe already has an active subscription. Use subscription update or extension instead.',
          409
        );
      }

      if (existing) {
        existing.set(assigned);
        await existing.save({ session });
        savedSub = existing;
      } else {
        const [inserted] = await Subscription.create(
          [
            {
              cafeId: cafe._id,
              ...assigned,
              billingDetails: {
                contactEmail: cafe.contactEmail,
              },
            },
          ],
          { session }
        );
        savedSub = inserted;
      }

      cafe.subscriptionId = savedSub._id;
      cafe.status = initialStatus;
      await cafe.save({ session });

      // Issue Pending invoice (never Paid) when assigning a billable Active plan
      if (initialStatus === 'Active' && pricePaise > 0) {
        const invNum = `INV-${startDate.getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const [inv] = await Invoice.create(
          [
            {
              invoiceNumber: invNum,
              cafeId: cafe._id,
              subscriptionId: savedSub._id,
              planNameSnapshot: plan.name,
              amountPaise: pricePaise,
              status: 'Pending',
              issuedAt: startDate,
            },
          ],
          { session }
        );
        createdInvoice = inv;
      }

      await recordPlatformAudit(
        {
          user: actor,
          action: 'platform.subscription.assigned',
          event: `Assigned plan "${plan.name}" (${initialStatus}) to cafe "${cafe.name}"`,
          cafeId: cafe._id,
          workspaceName: cafe.name,
          newStatus: initialStatus,
        },
        session
      );
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw createPlatformError('Cafe already has a subscription record.', 409);
    }
    throw err;
  } finally {
    await session.endSession();
  }

  await savedSub.populate('cafeId', '_id name slug');
  await savedSub.populate('planId', '_id name slug monthlyPricePaise');

  await emitSubscriptionChanged({ subscription: savedSub });

  return {
    subscription: formatSubscription(savedSub),
    invoice: createdInvoice
      ? {
          id: createdInvoice._id.toString(),
          invoiceNumber: createdInvoice.invoiceNumber,
          amountPaise: createdInvoice.amountPaise,
          status: createdInvoice.status,
        }
      : null,
  };
}

export async function updateSubscription({ subscriptionId, actor, body = {} }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const sub = await Subscription.findById(subId);
  if (!sub) throw createPlatformError('Subscription not found.', 404);

  if (['Cancelled', 'Expired'].includes(sub.status)) {
    throw createPlatformError(`Cannot modify a ${sub.status} subscription.`, 409);
  }

  if (body.planId !== undefined) {
    const newPlanId = toObjectId(body.planId, 'planId');
    const plan = await SubscriptionPlan.findById(newPlanId);
    if (!plan || plan.isActive === false) {
      throw createPlatformError('Target subscription plan is invalid or inactive.', 400);
    }
    sub.planId = plan._id;
    sub.planSnapshot = { name: plan.name, slug: plan.slug, pricePaise: sub.planSnapshot?.pricePaise || 0 };
  }

  if (body.extendDays !== undefined) {
    const extendDays = Number(body.extendDays);
    if (!Number.isInteger(extendDays) || extendDays < 1 || extendDays > 365) {
      throw createPlatformError('extendDays must be an integer between 1 and 365.', 400);
    }
    const baseMs = Math.max(Date.now(), sub.renewalDate.getTime());
    sub.renewalDate = new Date(baseMs + extendDays * 24 * 60 * 60 * 1000);
    sub.expiredAt = null;
  }

  await sub.save();
  await sub.populate('cafeId', '_id name slug');
  await sub.populate('planId', '_id name slug monthlyPricePaise');

  await recordPlatformAudit({
    user: actor,
    action: 'platform.subscription.updated',
    event: `Updated subscription for cafe "${sub.cafeId?.name}"`,
    cafeId: sub.cafeId?._id,
    workspaceName: sub.cafeId?.name || 'CafeFlow',
  });

  await emitSubscriptionChanged({ subscription: sub });

  return { subscription: formatSubscription(sub) };
}

export async function updateSubscriptionStatus({ subscriptionId, actor, body = {} }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';

  const sub = await Subscription.findById(subId);
  if (!sub) throw createPlatformError('Subscription not found.', 404);

  const allowed = SUBSCRIPTION_TRANSITIONS[sub.status] || [];
  if (!allowed.includes(nextStatus)) {
    throw createPlatformError(
      `Invalid subscription status transition from "${sub.status}" to "${nextStatus}".`,
      409
    );
  }

  if (nextStatus === 'Active' && !sub.planId) {
    throw createPlatformError('Choose a plan before activating this subscription.', 409);
  }

  const prevStatus = sub.status;
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const now = new Date();
      sub.status = nextStatus;
      if (nextStatus === 'Expired') sub.expiredAt = now;
      if (nextStatus === 'Cancelled') {
        sub.cancelledAt = now;
        sub.cancellations.push({
          at: now,
          byUserId: actor._id,
          byRole: actor.role,
          accessUntil: sub.renewalDate,
        });
      }
      await sub.save({ session });

      const cafe = await Cafe.findById(sub.cafeId).session(session);
      if (cafe && cafe.status !== 'Suspended' && ['Active', 'Trial', 'Past due'].includes(nextStatus)) {
        cafe.status = nextStatus;
        await cafe.save({ session });
      } else {
        await syncCafeStatus({ sub, session, now });
      }

      await recordPlatformAudit(
        {
          user: actor,
          action: 'platform.subscription.status_updated',
          event: `Subscription status: ${prevStatus} -> ${nextStatus}`,
          cafeId: cafe?._id || sub.cafeId,
          workspaceName: cafe?.name || 'CafeFlow',
          previousStatus: prevStatus,
          newStatus: nextStatus,
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  await sub.populate('cafeId', '_id name slug');
  await sub.populate('planId', '_id name slug monthlyPricePaise');

  await emitSubscriptionChanged({ subscription: sub });

  return { subscription: formatSubscription(sub) };
}

// ─── PLATFORM REVENUE & CUSTOMER PAYMENT VOLUME (super_admin ONLY) ────────────

export async function getPlatformRevenueOverview({ query = {} }) {
  const { start, end } = parsePlatformDateRange(query, 30, 365);
  const groupBy = query.groupBy === 'month' ? 'month' : 'day';
  const dateFormat = groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';

  const [
    capturedVolume,
    statusCountsAgg,
    seriesAgg,
    invoiceAgg,
  ] = await Promise.all([
    aggregateCapturedPayments({ createdAt: { $gte: start, $lte: end } }),
    Payment.aggregate([
      { $match: { createdAt: { $gte: start, $lte: end } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Payment.aggregate([
      {
        $match: {
          status: { $in: ['captured', 'partially_refunded', 'refunded'] },
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: '$orderId',
          grossPaise: { $first: '$amountPaise' },
          status: { $first: '$status' },
          rawRefundedPaise: { $first: '$refundedAmountPaise' },
          createdAt: { $first: '$createdAt' },
        },
      },
      {
        $project: {
          bucket: { $dateToString: { format: dateFormat, date: '$createdAt' } },
          grossPaise: 1,
          refundedPaise: {
            $cond: [
              { $eq: ['$status', 'refunded'] },
              { $cond: [{ $gt: ['$rawRefundedPaise', 0] }, '$rawRefundedPaise', '$grossPaise'] },
              { $min: ['$grossPaise', { $ifNull: ['$rawRefundedPaise', 0] }] },
            ],
          },
        },
      },
      {
        $group: {
          _id: '$bucket',
          grossCapturedPaise: { $sum: '$grossPaise' },
          verifiedRefundedPaise: { $sum: '$refundedPaise' },
          capturedCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Invoice.aggregate([
      { $match: { issuedAt: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: '$status',
          totalPaise: { $sum: '$amountPaise' },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const countsByStatus = {};
  for (const r of statusCountsAgg) countsByStatus[r._id] = r.count;

  const invByStatus = {};
  for (const r of invoiceAgg) invByStatus[r._id] = r;

  const paidSubIncome = invByStatus.Paid?.totalPaise || 0;
  const refundedSub = invByStatus.Refunded?.totalPaise || 0;

  return {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    groupBy,
    customerPaymentVolume: {
      grossCapturedPaise: capturedVolume.grossCapturedPaise,
      verifiedRefundedPaise: capturedVolume.verifiedRefundedPaise,
      netCapturedPaise: capturedVolume.netCapturedPaise,
      capturedCount: capturedVolume.capturedCount,
      failedCount: countsByStatus.failed || 0,
      pendingCount: (countsByStatus.created || 0) + (countsByStatus.pending || 0),
      authorizedCount: countsByStatus.authorized || 0,
      byPeriod: seriesAgg.map((row) => ({
        period: row._id,
        grossCapturedPaise: row.grossCapturedPaise,
        verifiedRefundedPaise: row.verifiedRefundedPaise,
        netCapturedPaise: Math.max(0, row.grossCapturedPaise - row.verifiedRefundedPaise),
        capturedCount: row.capturedCount,
      })),
    },
    platformSubscriptionIncome: {
      paidSubscriptionIncomePaise: Math.max(0, paidSubIncome - refundedSub),
      paidInvoicesCount: invByStatus.Paid?.count || 0,
      pendingInvoicesPaise: invByStatus.Pending?.totalPaise || 0,
      failedInvoicesPaise: invByStatus.Failed?.totalPaise || 0,
    },
  };
}

export async function getPlatformRevenueByCafe({ query = {} }) {
  const { start, end } = parsePlatformDateRange(query, 30, 365);
  const { page, limit, skip } = parsePagination(query, 20, 100);

  const grouped = await Payment.aggregate([
    {
      $match: {
        status: { $in: ['captured', 'partially_refunded', 'refunded'] },
        createdAt: { $gte: start, $lte: end },
      },
    },
    {
      $group: {
        _id: '$orderId',
        cafeId: { $first: '$cafeId' },
        grossPaise: { $first: '$amountPaise' },
        status: { $first: '$status' },
        rawRefundedPaise: { $first: '$refundedAmountPaise' },
      },
    },
    {
      $project: {
        cafeId: 1,
        grossPaise: 1,
        refundedPaise: {
          $cond: [
            { $eq: ['$status', 'refunded'] },
            { $cond: [{ $gt: ['$rawRefundedPaise', 0] }, '$rawRefundedPaise', '$grossPaise'] },
            { $min: ['$grossPaise', { $ifNull: ['$rawRefundedPaise', 0] }] },
          ],
        },
      },
    },
    {
      $group: {
        _id: '$cafeId',
        grossCapturedPaise: { $sum: '$grossPaise' },
        verifiedRefundedPaise: { $sum: '$refundedPaise' },
        capturedCount: { $sum: 1 },
      },
    },
    { $sort: { grossCapturedPaise: -1 } },
  ]);

  const total = grouped.length;
  const pageSlice = grouped.slice(skip, skip + limit);
  const cafes = await Cafe.find({ _id: { $in: pageSlice.map((r) => r._id) } }).select('name slug');
  const cafeMap = new Map(cafes.map((c) => [c._id.toString(), c]));

  return {
    cafes: pageSlice.map((row) => {
      const c = cafeMap.get(row._id.toString());
      return {
        cafeId: row._id.toString(),
        cafeName: c?.name || 'Unknown Cafe',
        cafeSlug: c?.slug || '',
        grossCapturedPaise: row.grossCapturedPaise,
        verifiedRefundedPaise: row.verifiedRefundedPaise,
        netCapturedPaise: Math.max(0, row.grossCapturedPaise - row.verifiedRefundedPaise),
        capturedCount: row.capturedCount,
      };
    }),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function listPlatformPayments({ query = {} }) {
  const { start, end } = parsePlatformDateRange(query, 30, 365);
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const filter = { createdAt: { $gte: start, $lte: end } };

  if (query.cafeId) {
    filter.cafeId = toObjectId(query.cafeId, 'cafeId');
  }
  if (query.status) {
    filter.status = String(query.status).trim().toLowerCase();
  }

  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('cafeId', '_id name slug')
      .select('-webhookEvents'),
    Payment.countDocuments(filter),
  ]);

  return {
    payments: payments.map((p) => ({
      id: p._id.toString(),
      cafeId: p.cafeId?._id?.toString() || p.cafeId?.toString(),
      cafeName: p.cafeId?.name || null,
      orderNumber: p.orderNumber,
      provider: p.provider,
      providerOrderId: p.providerOrderId,
      providerPaymentId: p.providerPaymentId,
      amountPaise: p.amountPaise,
      currency: p.currency,
      status: p.status,
      method: p.method || '',
      refundStatus: p.refundStatus,
      refundedAmountPaise: p.refundedAmountPaise || 0,
      capturedAt: p.capturedAt || null,
      failedAt: p.failedAt || null,
      createdAt: p.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

// ─── PLATFORM AUDIT LOGS ──────────────────────────────────────────────────────

export async function listPlatformAuditLogs({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const isSuperAdmin = actor.role === 'super_admin';
  const filter = {};

  if (query.startDate || query.endDate) {
    const { start, end } = parsePlatformDateRange(query, 30, 365);
    filter.occurredAt = { $gte: start, $lte: end };
  }

  if (query.action && String(query.action).trim() !== '') {
    const action = String(query.action).trim();
    if (!isSuperAdmin && isSensitivePlatformAction(action)) {
      throw createPlatformError('Access denied for sensitive platform audit actions.', 403);
    }
    filter.action = action;
  } else if (!isSuperAdmin) {
    filter.action = {
      $not: new RegExp(`^(${SENSITIVE_PLATFORM_ACTION_PREFIXES.map((p) => p.replace('.', '\\.')).join('|')})`),
    };
  }

  if (query.cafeId) filter.cafeId = toObjectId(query.cafeId, 'cafeId');
  if (query.userId) filter.userId = toObjectId(query.userId, 'userId');

  const [events, total] = await Promise.all([
    SecurityEvent.find(filter).sort({ occurredAt: -1 }).skip(skip).limit(limit),
    SecurityEvent.countDocuments(filter),
  ]);

  return {
    logs: events.map((e) => ({
      id: e._id.toString(),
      event: e.event,
      action: e.action || '',
      userId: e.userId ? e.userId.toString() : null,
      userName: e.userName,
      cafeId: e.cafeId ? e.cafeId.toString() : null,
      workspaceName: e.workspaceName,
      orderNumber: e.orderNumber ?? null,
      tableNumber: e.tableNumber || '',
      previousStatus: e.previousStatus || '',
      newStatus: e.newStatus || '',
      occurredAt: e.occurredAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getPlatformAuditLogDetails({ actor, eventId }) {
  const evtId = toObjectId(eventId, 'eventId');
  const event = await SecurityEvent.findById(evtId);
  if (!event) {
    throw createPlatformError('Audit log event not found.', 404);
  }

  if (actor.role !== 'super_admin' && isSensitivePlatformAction(event.action)) {
    throw createPlatformError('Access denied for sensitive platform audit event.', 403);
  }

  return {
    log: {
      id: event._id.toString(),
      event: event.event,
      action: event.action || '',
      userId: event.userId ? event.userId.toString() : null,
      userName: event.userName,
      cafeId: event.cafeId ? event.cafeId.toString() : null,
      workspaceName: event.workspaceName,
      orderNumber: event.orderNumber ?? null,
      tableNumber: event.tableNumber || '',
      previousStatus: event.previousStatus || '',
      newStatus: event.newStatus || '',
      occurredAt: event.occurredAt,
    },
  };
}
