import { LIMITS, amountProblem } from '../../utils/limits.js';
import crypto from 'node:crypto';
import { prisma, withTransaction } from '../../config/db.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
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
import { aggregateCapturedPayments, computeVerifiedRefundPaise } from './platformCoreService.js';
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
    id: String(plan.id || plan._id),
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

export async function listSubscriptionPlans({ query = {} }) {
  const where = query.includeInactive !== 'true' ? { isActive: true } : {};
  const plans = await prisma.subscriptionPlan.findMany({
    where,
    orderBy: { monthlyPricePaise: 'asc' },
  });
  return { plans: plans.map(formatPlan) };
}

export async function getSubscriptionPlan({ planId }) {
  const planUuid = toObjectId(planId, 'planId');
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planUuid } });
  if (!plan) {
    throw createPlatformError('Subscription plan not found.', 404);
  }
  return { plan: formatPlan(plan) };
}

function readPlanExtras(body) {
  const extras = {};
  if (body.yearlyPricePaise !== undefined) {
    const price = body.yearlyPricePaise === null ? null : Number(body.yearlyPricePaise);
    const problem = price === null ? '' : amountProblem(price, LIMITS.planPricePaise, 'The yearly price');
    if (problem) throw createPlatformError(problem, 400);
    extras.yearlyPricePaise = price;
  }
  if (body.description !== undefined) {
    extras.description = String(body.description || '').trim().slice(0, 500);
  }
  if (body.entitlements !== undefined) extras.entitlements = normalizeEntitlements(body.entitlements);
  if (body.limits && typeof body.limits === 'object') {
    const limits = {};
    for (const key of ['maxTables', 'maxStaff']) {
      const raw = body.limits[key];
      const value = raw === undefined || raw === null || raw === '' ? null : Number(raw);
      if (value !== null && (!Number.isInteger(value) || value < 1)) {
        throw createPlatformError(`limits.${key} must be a positive integer or null.`, 400);
      }
      limits[key] = value;
    }
    extras.limits = limits;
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
  const priceProblem = amountProblem(monthlyPricePaise, LIMITS.planPricePaise, 'The monthly price');
  if (priceProblem) throw createPlatformError(priceProblem, 400);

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
    const plan = await prisma.subscriptionPlan.create({
      data: {
        name,
        slug,
        monthlyPricePaise,
        billingIntervalDays,
        tagline: typeof body.tagline === 'string' ? body.tagline.trim() : '',
        features,
        ...extras,
        isFeatured: Boolean(body.isFeatured),
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      },
    });

    await recordPlatformAudit({
      user: actor,
      action: 'platform.plan.created',
      event: `Created subscription plan "${plan.name}"`,
    });

    emitPlatformSubscriptionPlanUpdated({ plan });

    return { plan: formatPlan(plan) };
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createPlatformError('A subscription plan with this name or slug already exists.', 409);
    }
    throw err;
  }
}

export async function updateSubscriptionPlan({ actor, planId, body = {} }) {
  const planUuid = toObjectId(planId, 'planId');
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planUuid } });
  if (!plan) {
    throw createPlatformError('Subscription plan not found.', 404);
  }

  const data = {};
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw createPlatformError('Plan name cannot be empty.', 400);
    data.name = name;
  }
  if (body.monthlyPricePaise !== undefined) {
    const price = Number(body.monthlyPricePaise);
    const problem = amountProblem(price, LIMITS.planPricePaise, 'The monthly price');
    if (problem) throw createPlatformError(problem, 400);
    data.monthlyPricePaise = price;
  }
  if (body.billingIntervalDays !== undefined) {
    const days = Number(body.billingIntervalDays);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw createPlatformError('billingIntervalDays must be an integer between 1 and 3650.', 400);
    }
    data.billingIntervalDays = days;
  }
  if (body.tagline !== undefined) data.tagline = String(body.tagline || '').trim();
  if (body.features !== undefined) {
    if (!Array.isArray(body.features)) throw createPlatformError('features must be an array.', 400);
    data.features = body.features.map((f) => String(f || '').trim()).filter(Boolean);
  }
  if (body.isFeatured !== undefined) data.isFeatured = Boolean(body.isFeatured);
  Object.assign(data, readPlanExtras(body));
  const changed = Object.keys(data);

  let updated;
  try {
    updated = await prisma.subscriptionPlan.update({ where: { id: plan.id }, data });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createPlatformError('Plan name or slug already exists.', 409);
    }
    throw err;
  }

  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.updated',
    event: `Updated subscription plan "${updated.name}"${changed.length ? ` (${changed.join(', ')})` : ''}`,
  });

  emitPlatformSubscriptionPlanUpdated({ plan: updated });

  return { plan: formatPlan(updated) };
}

export async function deleteSubscriptionPlan({ actor, planId }) {
  const id = toObjectId(planId, 'planId');
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
  if (!plan) throw createPlatformError('Subscription plan not found.', 404);
  const [subscribed, paid] = await Promise.all([
    prisma.subscription.findFirst({ where: { planId: id }, select: { id: true } }),
    prisma.subscriptionPayment.findFirst({ where: { planId: id }, select: { id: true } }),
  ]);
  if (subscribed || paid) {
    throw createPlatformError(
      'This plan has subscribers or payments. Deactivate it instead, so their history stays intact.',
      409
    );
  }
  await prisma.subscriptionPlan.delete({ where: { id } });
  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.deleted',
    event: `Deleted subscription plan "${plan.name}"`,
  });
  emitPlatformSubscriptionPlanUpdated({ plan });
  return { deleted: true, planId: id };
}

export async function updateSubscriptionPlanStatus({ actor, planId, isActive }) {
  if (typeof isActive !== 'boolean') {
    throw createPlatformError('isActive boolean is required.', 400);
  }
  const planUuid = toObjectId(planId, 'planId');
  const existing = await prisma.subscriptionPlan.findUnique({ where: { id: planUuid } });
  if (!existing) {
    throw createPlatformError('Subscription plan not found.', 404);
  }
  const plan = await prisma.subscriptionPlan.update({
    where: { id: planUuid },
    data: { isActive },
  });

  await recordPlatformAudit({
    user: actor,
    action: 'platform.plan.status_updated',
    event: `${isActive ? 'Activated' : 'Deactivated'} subscription plan "${plan.name}"`,
  });

  emitPlatformSubscriptionPlanUpdated({ plan });

  return { plan: formatPlan(plan) };
}

export async function getSubscriptionDetails({ subscriptionId }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const sub = await prisma.subscription.findUnique({
    where: { id: subId },
    include: {
      cafe: { select: { id: true, name: true, slug: true, contactEmail: true } },
      plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true, yearlyPricePaise: true } },
    },
  });
  if (!sub) {
    throw createPlatformError('Subscription not found.', 404);
  }
  const [invoices, payments, owner] = await Promise.all([
    prisma.invoice.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { issuedAt: 'desc' },
      take: 10,
    }),
    prisma.subscriptionPayment.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    sub.cafe
      ? prisma.user.findFirst({
          where: { cafeId: sub.cafe.id, role: 'owner' },
          orderBy: { createdAt: 'asc' },
          select: { name: true, email: true },
        })
      : Promise.resolve(null),
  ]);
  return {
    subscription: formatSubscription(sub, { owner, lastPayment: payments[0] }),
    payments: payments.map(formatSubscriptionPayment),
    invoices: invoices.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      planNameSnapshot: inv.planNameSnapshot,
      amountPaise: inv.amountPaise,
      status: inv.status,
      issuedAt: inv.issuedAt,
    })),
  };
}

export async function assignCafeSubscription({ cafeId, actor, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const planUuid = toObjectId(body.planId, 'planId');
  const initialStatus = body.status || 'Active';

  if (!['Active', 'Trial'].includes(initialStatus)) {
    throw createPlatformError('Initial subscription status must be "Active" or "Trial".', 400);
  }

  const [cafe, plan] = await Promise.all([
    prisma.cafe.findUnique({ where: { id: cafeUuid } }),
    prisma.subscriptionPlan.findUnique({ where: { id: planUuid } }),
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
    planId: plan.id,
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

  let savedSub = null;
  let createdInvoice = null;

  try {
    await withTransaction(async (tx) => {
      const existing = await tx.subscription.findUnique({ where: { cafeId: cafe.id } });
      const running =
        existing &&
        (existing.status === 'Suspended' ||
          (existing.status !== 'Cancelled' && evaluateSubscription(existing).inPeriod));
      if (running && existing.planId) {
        throw createPlatformError(
          'Cafe already has an active subscription. Use subscription update or extension instead.',
          409
        );
      }

      if (existing) {
        savedSub = await tx.subscription.update({
          where: { id: existing.id },
          data: assigned,
        });
      } else {
        savedSub = await tx.subscription.create({
          data: {
            cafeId: cafe.id,
            ...assigned,
            billingDetails: {
              contactEmail: cafe.contactEmail,
              cardLast4: '',
              brand: '',
              autoRetry: true,
            },
          },
        });
      }

      await tx.cafe.update({
        where: { id: cafe.id },
        data: { subscriptionId: savedSub.id, status: initialStatus },
      });

      if (initialStatus === 'Active' && pricePaise > 0) {
        const invNum = `INV-${startDate.getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        createdInvoice = await tx.invoice.create({
          data: {
            invoiceNumber: invNum,
            cafeId: cafe.id,
            subscriptionId: savedSub.id,
            planNameSnapshot: plan.name,
            amountPaise: pricePaise,
            status: 'Pending',
            issuedAt: startDate,
          },
        });
      }

      await recordPlatformAudit(
        {
          user: actor,
          action: 'platform.subscription.assigned',
          event: `Assigned plan "${plan.name}" (${initialStatus}) to cafe "${cafe.name}"`,
          cafeId: cafe.id,
          workspaceName: cafe.name,
          newStatus: initialStatus,
        },
        tx
      );
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createPlatformError('Cafe already has a subscription record.', 409);
    }
    throw err;
  }

  const populated = await prisma.subscription.findUnique({
    where: { id: savedSub.id },
    include: {
      cafe: { select: { id: true, name: true, slug: true, contactEmail: true } },
      plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true, yearlyPricePaise: true } },
    },
  });

  await emitSubscriptionChanged({ subscription: populated });

  return {
    subscription: formatSubscription(populated),
    invoice: createdInvoice
      ? {
          id: createdInvoice.id,
          invoiceNumber: createdInvoice.invoiceNumber,
          amountPaise: createdInvoice.amountPaise,
          status: createdInvoice.status,
        }
      : null,
  };
}

export async function updateSubscription({ subscriptionId, actor, body = {} }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const sub = await prisma.subscription.findUnique({ where: { id: subId } });
  if (!sub) throw createPlatformError('Subscription not found.', 404);

  if (['Cancelled', 'Expired'].includes(sub.status)) {
    throw createPlatformError(`Cannot modify a ${sub.status} subscription.`, 409);
  }

  const data = {};
  if (body.planId !== undefined) {
    const newPlanId = toObjectId(body.planId, 'planId');
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: newPlanId } });
    if (!plan || plan.isActive === false) {
      throw createPlatformError('Target subscription plan is invalid or inactive.', 400);
    }
    data.planId = plan.id;
    data.planSnapshot = {
      name: plan.name,
      slug: plan.slug,
      pricePaise: sub.planSnapshot?.pricePaise || 0,
    };
  }

  if (body.extendDays !== undefined) {
    const extendDays = Number(body.extendDays);
    if (!Number.isInteger(extendDays) || extendDays < 1 || extendDays > 365) {
      throw createPlatformError('extendDays must be an integer between 1 and 365.', 400);
    }
    const baseMs = Math.max(Date.now(), new Date(sub.renewalDate).getTime());
    data.renewalDate = new Date(baseMs + extendDays * 24 * 60 * 60 * 1000);
    data.expiredAt = null;
  }

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data,
    include: {
      cafe: { select: { id: true, name: true, slug: true, contactEmail: true } },
      plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true, yearlyPricePaise: true } },
    },
  });

  await recordPlatformAudit({
    user: actor,
    action: 'platform.subscription.updated',
    event: `Updated subscription for cafe "${updated.cafe?.name}"`,
    cafeId: updated.cafe?.id,
    workspaceName: updated.cafe?.name || 'CafeFlow',
  });

  await emitSubscriptionChanged({ subscription: updated });

  return { subscription: formatSubscription(updated) };
}

export async function updateSubscriptionStatus({ subscriptionId, actor, body = {} }) {
  const subId = toObjectId(subscriptionId, 'subscriptionId');
  const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';

  const sub = await prisma.subscription.findUnique({ where: { id: subId } });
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
  let updatedSub = null;

  await withTransaction(async (tx) => {
    const now = new Date();
    const data = { status: nextStatus };
    if (nextStatus === 'Expired') data.expiredAt = now;
    if (nextStatus === 'Cancelled') {
      data.cancelledAt = now;
      data.cancellations = [
        ...(Array.isArray(sub.cancellations) ? sub.cancellations : []),
        {
          at: now.toISOString(),
          byUserId: String(actor.id || actor._id),
          byRole: actor.role,
          accessUntil: new Date(sub.renewalDate).toISOString(),
        },
      ];
    }

    updatedSub = await tx.subscription.update({ where: { id: sub.id }, data });

    const cafe = await tx.cafe.findUnique({ where: { id: updatedSub.cafeId } });
    if (cafe && cafe.status !== 'Suspended' && ['Active', 'Trial', 'Past due'].includes(nextStatus)) {
      await tx.cafe.update({ where: { id: cafe.id }, data: { status: nextStatus } });
    } else {
      await syncCafeStatus({ sub: updatedSub, session: tx, now });
    }

    await recordPlatformAudit(
      {
        user: actor,
        action: 'platform.subscription.status_updated',
        event: `Subscription status: ${prevStatus} -> ${nextStatus}`,
        cafeId: cafe?.id || updatedSub.cafeId,
        workspaceName: cafe?.name || 'CafeFlow',
        previousStatus: prevStatus,
        newStatus: nextStatus,
      },
      tx
    );
  });

  const populated = await prisma.subscription.findUnique({
    where: { id: updatedSub.id },
    include: {
      cafe: { select: { id: true, name: true, slug: true, contactEmail: true } },
      plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true, yearlyPricePaise: true } },
    },
  });

  await emitSubscriptionChanged({ subscription: populated });

  return { subscription: formatSubscription(populated) };
}

export async function getPlatformRevenueOverview({ query = {} }) {
  const { start, end } = parsePlatformDateRange(query, 30, 365);
  const groupBy = query.groupBy === 'month' ? 'month' : 'day';

  const dateWhere = { createdAt: { gte: start, lte: end } };

  const [capturedVolume, statusCountsAgg, capturedRows, invoiceAgg] = await Promise.all([
    aggregateCapturedPayments(dateWhere),
    prisma.payment.groupBy({
      by: ['status'],
      where: dateWhere,
      _count: { _all: true },
    }),
    prisma.payment.findMany({
      where: {
        status: { in: ['captured', 'partially_refunded', 'refunded'] },
        ...dateWhere,
      },
      select: {
        orderId: true,
        amountPaise: true,
        status: true,
        refundedAmountPaise: true,
        createdAt: true,
      },
    }),
    prisma.invoice.groupBy({
      by: ['status'],
      where: { issuedAt: { gte: start, lte: end } },
      _sum: { amountPaise: true },
      _count: { _all: true },
    }),
  ]);

  const byOrder = new Map();
  for (const r of capturedRows) {
    const key = String(r.orderId);
    if (!byOrder.has(key)) byOrder.set(key, r);
  }

  const seriesMap = new Map();
  for (const p of byOrder.values()) {
    const iso = new Date(p.createdAt).toISOString();
    const bucket = groupBy === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);
    const cur = seriesMap.get(bucket) || {
      period: bucket,
      grossCapturedPaise: 0,
      verifiedRefundedPaise: 0,
      capturedCount: 0,
    };
    cur.grossCapturedPaise += p.amountPaise || 0;
    cur.verifiedRefundedPaise += computeVerifiedRefundPaise(p);
    cur.capturedCount += 1;
    seriesMap.set(bucket, cur);
  }
  const series = Array.from(seriesMap.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((row) => ({
      ...row,
      netCapturedPaise: Math.max(0, row.grossCapturedPaise - row.verifiedRefundedPaise),
    }));

  const countsByStatus = {};
  for (const r of statusCountsAgg) countsByStatus[r.status] = r._count._all;

  const invByStatus = {};
  for (const r of invoiceAgg) {
    invByStatus[r.status] = {
      totalPaise: r._sum.amountPaise || 0,
      count: r._count._all,
    };
  }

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
      byPeriod: series,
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

  const rows = await prisma.payment.findMany({
    where: {
      status: { in: ['captured', 'partially_refunded', 'refunded'] },
      createdAt: { gte: start, lte: end },
    },
    select: {
      orderId: true,
      cafeId: true,
      amountPaise: true,
      status: true,
      refundedAmountPaise: true,
    },
  });

  const byOrder = new Map();
  for (const r of rows) {
    const key = String(r.orderId);
    if (!byOrder.has(key)) byOrder.set(key, r);
  }

  const byCafe = new Map();
  for (const p of byOrder.values()) {
    const cid = String(p.cafeId);
    const cur = byCafe.get(cid) || {
      cafeId: cid,
      grossCapturedPaise: 0,
      verifiedRefundedPaise: 0,
      capturedCount: 0,
    };
    cur.grossCapturedPaise += p.amountPaise || 0;
    cur.verifiedRefundedPaise += computeVerifiedRefundPaise(p);
    cur.capturedCount += 1;
    byCafe.set(cid, cur);
  }

  const grouped = Array.from(byCafe.values()).sort(
    (a, b) => b.grossCapturedPaise - a.grossCapturedPaise
  );

  const total = grouped.length;
  const pageSlice = grouped.slice(skip, skip + limit);
  const cafes = pageSlice.length
    ? await prisma.cafe.findMany({
        where: { id: { in: pageSlice.map((r) => r.cafeId) } },
        select: { id: true, name: true, slug: true },
      })
    : [];
  const cafeMap = new Map(cafes.map((c) => [c.id, c]));

  return {
    cafes: pageSlice.map((row) => {
      const c = cafeMap.get(row.cafeId);
      return {
        cafeId: row.cafeId,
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
  const where = { createdAt: { gte: start, lte: end } };

  if (query.cafeId) {
    where.cafeId = toObjectId(query.cafeId, 'cafeId');
  }
  if (query.status) {
    where.status = String(query.status).trim().toLowerCase();
  }

  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: { cafe: { select: { id: true, name: true, slug: true } } },
    }),
    prisma.payment.count({ where }),
  ]);

  return {
    payments: payments.map((p) => ({
      id: p.id,
      cafeId: p.cafe?.id || p.cafeId,
      cafeName: p.cafe?.name || null,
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

export async function listPlatformAuditLogs({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const isSuperAdmin = actor.role === 'super_admin';
  const where = {};

  if (query.startDate || query.endDate) {
    const { start, end } = parsePlatformDateRange(query, 30, 365);
    where.occurredAt = { gte: start, lte: end };
  }

  if (query.action && String(query.action).trim() !== '') {
    const action = String(query.action).trim();
    if (!isSuperAdmin && isSensitivePlatformAction(action)) {
      throw createPlatformError('Access denied for sensitive platform audit actions.', 403);
    }
    where.action = action;
  } else if (!isSuperAdmin) {
    where.NOT = SENSITIVE_PLATFORM_ACTION_PREFIXES.map((prefix) => ({
      action: { startsWith: prefix },
    }));
  }

  if (query.cafeId) where.cafeId = toObjectId(query.cafeId, 'cafeId');
  if (query.userId) where.userId = toObjectId(query.userId, 'userId');

  const [events, total] = await Promise.all([
    prisma.securityEvent.findMany({
      where,
      orderBy: { occurredAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.securityEvent.count({ where }),
  ]);

  return {
    logs: events.map((e) => ({
      id: e.id,
      event: e.event,
      action: e.action || '',
      userId: e.userId ? String(e.userId) : null,
      userName: e.userName,
      cafeId: e.cafeId ? String(e.cafeId) : null,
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
  const event = await prisma.securityEvent.findUnique({ where: { id: evtId } });
  if (!event) {
    throw createPlatformError('Audit log event not found.', 404);
  }

  if (actor.role !== 'super_admin' && isSensitivePlatformAction(event.action)) {
    throw createPlatformError('Access denied for sensitive platform audit event.', 403);
  }

  return {
    log: {
      id: event.id,
      event: event.event,
      action: event.action || '',
      userId: event.userId ? String(event.userId) : null,
      userName: event.userName,
      cafeId: event.cafeId ? String(event.cafeId) : null,
      workspaceName: event.workspaceName,
      orderNumber: event.orderNumber ?? null,
      tableNumber: event.tableNumber || '',
      previousStatus: event.previousStatus || '',
      newStatus: event.newStatus || '',
      occurredAt: event.occurredAt,
    },
  };
}
