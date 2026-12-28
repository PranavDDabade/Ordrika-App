import { prisma, withTransaction } from '../../config/db.js';
import { getBillingSettings } from '../../models/BillingSettings.js';
import { emitSubscriptionChanged } from '../../socket/socketEvents.js';
import { FEATURE_CATALOG } from '../../utils/planFeatures.js';
import { evaluateSubscription, syncCafeStatus } from '../subscription/subscriptionAccessService.js';
import { formatSubscriptionPayment } from '../subscription/subscriptionBillingService.js';
import { notifyCafe } from '../subscription/subscriptionNotificationService.js';
import {
  addBillingCycle,
  cyclePricePaise,
  DAY_MS,
} from '../subscription/subscriptionHelpers.js';
import {
  createPlatformError,
  parsePagination,
  recordPlatformAudit,
  toObjectId,
} from './platformHelpers.js';

const LIVE = ['Trial', 'Active', 'Past due'];

export function formatSubscription(sub, { owner = null, lastPayment = null } = {}) {
  const cafe = sub.cafe?.name ? sub.cafe : null;
  const plan = sub.plan?.name ? sub.plan : null;
  const access = evaluateSubscription(sub);
  return {
    id: String(sub.id || sub._id),
    cafeId: String(cafe?.id || sub.cafeId || ''),
    cafeName: cafe?.name || null,
    cafeSlug: cafe?.slug || null,
    ownerName: owner?.name || null,
    ownerEmail: owner?.email || cafe?.contactEmail || null,
    planId: plan ? plan.id : sub.planId ? String(sub.planId) : null,
    planName: plan?.name || sub.planSnapshot?.name || (sub.source === 'trial' ? 'Free trial' : null),
    planSlug: plan?.slug || null,
    monthlyPricePaise: plan?.monthlyPricePaise ?? null,
    pricePaise: sub.planSnapshot?.pricePaise ?? null,
    billingCycle: sub.billingCycle || null,
    source: sub.source,
    status: access.status,
    statusCode: access.statusCode,
    hasAccess: access.hasAccess,
    accessLevel: access.accessLevel,
    graceEndsAt: access.graceEndsAt,
    daysRemaining: access.daysRemaining,
    paymentStatus:
      sub.source === 'complimentary' ? 'complimentary' : lastPayment?.status || null,
    startDate: sub.startDate,
    renewalDate: sub.renewalDate,
    cancelledAt: sub.cancelledAt || null,
    terminatedAt: sub.terminatedAt || null,
    suspendedAt: sub.suspendedAt || null,
    cancellations: (sub.cancellations || []).map((c) => ({
      at: c.at,
      byRole: c.byRole,
      reason: c.reason,
      immediate: c.immediate,
      accessUntil: c.accessUntil,
    })),
    createdAt: sub.createdAt,
    updatedAt: sub.updatedAt,
  };
}

const includeForFormat = {
  cafe: { select: { id: true, name: true, slug: true, contactEmail: true } },
  plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true, yearlyPricePaise: true } },
};

async function addOwnersAndPayments(subs) {
  const cafeIds = [...new Set(subs.map((s) => s.cafe?.id || s.cafeId).filter(Boolean).map(String))];
  if (cafeIds.length === 0) return [];
  const [owners, payments] = await Promise.all([
    prisma.user.findMany({
      where: { cafeId: { in: cafeIds }, role: 'owner' },
      orderBy: { createdAt: 'desc' },
      select: { name: true, email: true, cafeId: true },
    }),
    prisma.subscriptionPayment.findMany({
      where: { cafeId: { in: cafeIds } },
      orderBy: { createdAt: 'desc' },
      select: { cafeId: true, status: true },
    }),
  ]);
  const ownerByCafe = new Map();
  for (const o of owners) {
    if (!ownerByCafe.has(String(o.cafeId))) ownerByCafe.set(String(o.cafeId), o);
  }
  const paymentByCafe = new Map();
  for (const p of payments) {
    if (!paymentByCafe.has(String(p.cafeId))) paymentByCafe.set(String(p.cafeId), p);
  }
  return subs.map((sub) => {
    const cid = String(sub.cafe?.id || sub.cafeId);
    return formatSubscription(sub, {
      owner: ownerByCafe.get(cid),
      lastPayment: paymentByCafe.get(cid),
    });
  });
}

async function findCafeIds(search) {
  const term = String(search || '').slice(0, 80);
  const [cafes, owners] = await Promise.all([
    prisma.cafe.findMany({
      where: {
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { slug: { contains: term, mode: 'insensitive' } },
          { contactEmail: { contains: term, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
      take: 1000,
    }),
    prisma.user.findMany({
      where: {
        role: 'owner',
        cafeId: { not: null },
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } },
        ],
      },
      select: { cafeId: true },
      take: 1000,
    }),
  ]);
  return [...new Set([...cafes.map((c) => c.id), ...owners.map((o) => o.cafeId).filter(Boolean)])];
}

function statusFilter(status, now) {
  if (LIVE.includes(status)) return { status, renewalDate: { gt: now } };
  if (status === 'Expired') {
    return {
      OR: [{ status: 'Expired' }, { status: { in: LIVE }, renewalDate: { lte: now } }],
    };
  }
  return { status };
}

export async function listSubscriptions({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const where = {};
  if (query.status) Object.assign(where, statusFilter(String(query.status).trim(), new Date()));
  if (query.planId) where.planId = toObjectId(query.planId, 'planId');
  if (['monthly', 'yearly'].includes(query.billingCycle)) where.billingCycle = query.billingCycle;
  if (typeof query.search === 'string' && query.search.trim()) {
    where.cafeId = { in: await findCafeIds(query.search.trim()) };
  }
  const [subs, total] = await Promise.all([
    prisma.subscription.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: includeForFormat,
    }),
    prisma.subscription.count({ where }),
  ]);
  return {
    subscriptions: await addOwnersAndPayments(subs.filter((s) => s.cafe)),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getSubscriptionOverview({ now = new Date() } = {}) {
  const inPeriod = { renewalDate: { gt: now } };
  const [
    totalCafes,
    activeTrials,
    activeSubscriptions,
    expiredSubscriptions,
    cancelledSubscriptions,
    suspendedSubscriptions,
    recurringSubs,
    paidSubPayments,
    failedPayments,
    upcoming,
  ] = await Promise.all([
    prisma.cafe.count(),
    prisma.subscription.count({ where: { status: 'Trial', ...inPeriod } }),
    prisma.subscription.count({ where: { status: { in: ['Active', 'Past due'] }, ...inPeriod } }),
    prisma.subscription.count({
      where: {
        OR: [
          { status: { in: ['Expired', 'Pending', 'Payment failed'] } },
          { status: { in: LIVE }, renewalDate: { lte: now } },
        ],
      },
    }),
    prisma.subscription.count({ where: { status: 'Cancelled' } }),
    prisma.subscription.count({ where: { status: 'Suspended' } }),
    prisma.subscription.findMany({
      where: { status: { in: ['Active', 'Past due'] }, source: 'payment', ...inPeriod },
      select: { billingCycle: true, planSnapshot: true },
    }),
    prisma.subscriptionPayment.findMany({
      where: { status: { in: ['captured', 'refunded'] } },
      select: { amountPaise: true, refundedAmountPaise: true },
    }),
    prisma.subscriptionPayment.count({ where: { status: 'failed' } }),
    prisma.subscription.findMany({
      where: {
        status: { in: [...LIVE, 'Cancelled'] },
        terminatedAt: null,
        renewalDate: { gt: now, lte: new Date(now.getTime() + 7 * DAY_MS) },
      },
      orderBy: { renewalDate: 'asc' },
      take: 10,
      include: includeForFormat,
    }),
  ]);

  let mrr = 0;
  for (const s of recurringSubs) {
    const price = Number(s.planSnapshot?.pricePaise || 0);
    mrr += s.billingCycle === 'yearly' ? price / 12 : price;
  }

  let totalRevenuePaise = 0;
  for (const p of paidSubPayments) {
    totalRevenuePaise += (p.amountPaise || 0) - (p.refundedAmountPaise || 0);
  }

  return {
    totalCafes,
    activeTrials,
    activeSubscriptions,
    expiredSubscriptions,
    cancelledSubscriptions,
    suspendedSubscriptions,
    monthlyRecurringRevenuePaise: Math.round(mrr),
    annualRecurringRevenuePaise: Math.round(mrr * 12),
    totalRevenuePaise,
    failedPayments,
    upcomingExpirations: upcoming.filter((s) => s.cafe).map((s) => formatSubscription(s)),
  };
}

const PAYMENT_FILTERS = {
  successful: ['captured'],
  failed: ['failed'],
  pending: ['created', 'pending'],
  refunded: ['refunded'],
  cancelled: ['cancelled'],
};

export async function listSubscriptionPayments({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const where = {};
  if (query.status) {
    const statuses = PAYMENT_FILTERS[query.status];
    if (!statuses) throw createPlatformError('Unknown payment status filter.', 400);
    where.status = { in: statuses };
  }
  if (query.cafeId) where.cafeId = toObjectId(query.cafeId, 'cafeId');
  if (typeof query.search === 'string' && query.search.trim()) {
    const text = query.search.trim();
    const matchedCafeIds = await findCafeIds(text);
    where.OR = [
      { providerOrderId: text },
      { providerPaymentId: text },
      ...(matchedCafeIds.length ? [{ cafeId: { in: matchedCafeIds } }] : []),
    ];
  }
  const [payments, total] = await Promise.all([
    prisma.subscriptionPayment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: {
        cafe: { select: { name: true } },
        owner: { select: { name: true, email: true } },
      },
    }),
    prisma.subscriptionPayment.count({ where }),
  ]);
  return {
    payments: payments.map((p) => ({
      ...formatSubscriptionPayment(p),
      cafeName: p.cafe?.name || 'Removed cafe',
      ownerName: p.owner?.name || '',
      ownerEmail: p.owner?.email || '',
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function listSubscriptionAuditLogs({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const where = {
    OR: [
      { action: { startsWith: 'platform.subscription.' } },
      { action: { startsWith: 'platform.plan.' } },
      { action: { startsWith: 'platform.billing.' } },
      { action: { startsWith: 'subscription.' } },
    ],
  };
  if (query.cafeId) where.cafeId = toObjectId(query.cafeId, 'cafeId');
  const [logs, total] = await Promise.all([
    prisma.securityEvent.findMany({
      where,
      orderBy: { occurredAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.securityEvent.count({ where }),
  ]);
  return {
    logs: logs.map((log) => ({
      id: log.id,
      action: log.action,
      event: log.event,
      adminId: log.userId ? String(log.userId) : null,
      adminName: log.userName,
      cafeName: log.cafeId ? log.workspaceName : '',
      reason: log.reason || '',
      previousStatus: log.previousStatus || '',
      newStatus: log.newStatus || '',
      occurredAt: log.occurredAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function readBillingSettings() {
  return { settings: await getBillingSettings(), featureCatalog: FEATURE_CATALOG };
}

export async function updateBillingSettings({ actor, body = {} }) {
  const update = {};
  if (body.trialDays !== undefined) {
    const days = Number(body.trialDays);
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      throw createPlatformError('Trial length must be a whole number from 1 to 90 days.', 400);
    }
    update.trialDays = days;
  }
  if (body.supportEmail !== undefined) {
    const email = String(body.supportEmail || '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw createPlatformError('Enter a valid support email address.', 400);
    }
    update.supportEmail = email;
  }
  if (!Object.keys(update).length) throw createPlatformError('Nothing to update.', 400);
  const before = await getBillingSettings();
  await prisma.billingSettings.upsert({
    where: { key: 'billing' },
    create: { key: 'billing', ...update },
    update,
  });
  const changes = Object.entries(update).map(([k, v]) => `${k}: ${before[k] || '-'} -> ${v || '-'}`);
  await recordPlatformAudit({
    user: actor,
    action: 'platform.billing.settings_updated',
    event: `Updated billing settings (${changes.join(', ')})`,
  });
  return readBillingSettings();
}

function readReason(body) {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 300) {
    throw createPlatformError('A reason (3-300 characters) is required.', 400);
  }
  return reason;
}

function readDays(value, label = 'days') {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw createPlatformError(`${label} must be a whole number from 1 to 3650.`, 400);
  }
  return days;
}

async function findActivePlan(planId, tx) {
  const plan = await tx.subscriptionPlan.findUnique({ where: { id: toObjectId(planId, 'planId') } });
  if (!plan || plan.isActive === false) {
    throw createPlatformError('The chosen plan does not exist or is inactive.', 400);
  }
  return plan;
}

const snapshotOf = (plan, pricePaise) => ({ name: plan.name, slug: plan.slug, pricePaise });

async function adminChange({ subscriptionId, actor, body = {}, action, change }) {
  const id = toObjectId(subscriptionId, 'subscriptionId');
  const reason = readReason(body);
  let sub;
  let event;
  let auditId;

  await withTransaction(async (tx) => {
    const now = new Date();
    const existing = await tx.subscription.findUnique({ where: { id } });
    if (!existing) throw createPlatformError('Subscription not found.', 404);
    const cafe = await tx.cafe.findUnique({
      where: { id: existing.cafeId },
      select: { id: true, name: true },
    });
    if (!cafe) throw createPlatformError('The cafe of this subscription no longer exists.', 404);

    const previousStatus = existing.status;
    const access = evaluateSubscription(existing, now);
    const draft = {
      ...existing,
      trial: { ...(existing.trial || {}) },
      cancellations: [...(Array.isArray(existing.cancellations) ? existing.cancellations : [])],
    };
    event = await change({ sub: draft, access, now, session: tx, reason });

    const {
      id: _id,
      cafeId: _cid,
      createdAt: _c,
      updatedAt: _u,
      ...updateFields
    } = draft;

    sub = await tx.subscription.update({
      where: { id: existing.id },
      data: updateFields,
    });
    await syncCafeStatus({ sub, session: tx, now });

    const audit = await recordPlatformAudit(
      {
        user: actor,
        action: `platform.subscription.${action}`,
        event: `${event} for cafe "${cafe.name}"`,
        cafeId: cafe.id,
        workspaceName: cafe.name,
        previousStatus,
        newStatus: sub.status,
        reason,
        subscriptionId: sub.id,
      },
      tx
    );
    auditId = audit.id;
  });

  await notifyCafe({
    sub,
    type: 'subscription_changed',
    message: `CafeFlow support updated your subscription: ${event}.`,
    dedupeKey: `audit:${auditId}`,
  });
  await emitSubscriptionChanged({ subscription: sub });
  const fresh = await prisma.subscription.findUnique({
    where: { id: sub.id },
    include: includeForFormat,
  });
  const [subscription] = await addOwnersAndPayments([fresh]);
  return { subscription };
}

function assertNotSuspended(sub) {
  if (sub.status === 'Suspended') {
    throw createPlatformError('This subscription is suspended. Reactivate it first.', 409);
  }
}

function clearEndMarks(sub) {
  sub.cancelledAt = null;
  sub.terminatedAt = null;
  sub.expiredAt = null;
}

export function extendSubscription({ body = {}, ...args }) {
  return adminChange({
    ...args,
    body,
    action: 'extended',
    change({ sub, access, now }) {
      const days = readDays(body.days);
      if (sub.terminatedAt) {
        throw createPlatformError('This subscription was terminated. Activate a plan instead.', 409);
      }
      sub.renewalDate = new Date(
        Math.max(now.getTime(), new Date(sub.renewalDate).getTime()) + days * DAY_MS
      );
      if (!access.inPeriod && !['Suspended', 'Cancelled'].includes(sub.status)) {
        sub.status = sub.planId ? 'Active' : 'Trial';
      }
      if (sub.status === 'Trial') {
        sub.trial = { ...(sub.trial || {}), endsAt: sub.renewalDate.toISOString() };
      }
      sub.expiredAt = null;
      return `Extended by ${days} day${days === 1 ? '' : 's'}`;
    },
  });
}

export function activateSubscription({ body = {}, ...args }) {
  return adminChange({
    ...args,
    body,
    action: 'activated',
    async change({ sub, now, session }) {
      assertNotSuspended(sub);
      const cycle = body.billingCycle || sub.billingCycle || 'monthly';
      if (!['monthly', 'yearly'].includes(cycle)) {
        throw createPlatformError('billingCycle must be "monthly" or "yearly".', 400);
      }
      if (!body.planId && !sub.planId) throw createPlatformError('Choose a plan to activate.', 400);
      const plan = await findActivePlan(body.planId || sub.planId, session);
      sub.planId = plan.id;
      sub.status = 'Active';
      sub.source = 'admin';
      sub.billingCycle = cycle;
      sub.planSnapshot = snapshotOf(plan, cyclePricePaise(plan, cycle) || 0);
      sub.startDate = now;
      sub.renewalDate = addBillingCycle(now, cycle);
      clearEndMarks(sub);
      return `Activated ${plan.name} (${cycle}) without an online payment`;
    },
  });
}

export function changeSubscriptionPlan({ body = {}, ...args }) {
  return adminChange({
    ...args,
    body,
    action: 'plan_changed',
    async change({ sub, access, session }) {
      if (!access.inPeriod || access.isTrial) {
        throw createPlatformError('Only a running paid subscription can change plan. Activate it instead.', 409);
      }
      const plan = await findActivePlan(body.planId, session);
      const from = sub.planSnapshot?.name || 'Free trial';
      sub.planId = plan.id;
      sub.planSnapshot = snapshotOf(plan, sub.planSnapshot?.pricePaise || 0);
      return `Changed plan from ${from} to ${plan.name}`;
    },
  });
}

export function cancelSubscription({ body = {}, actor, ...args }) {
  return adminChange({
    ...args,
    actor,
    body,
    action: 'cancelled',
    change({ sub, access, now, reason }) {
      const immediate = body.immediate === true;
      if (!access.inPeriod || (sub.status === 'Cancelled' && !immediate)) {
        throw createPlatformError('This subscription is not running.', 409);
      }
      sub.status = 'Cancelled';
      sub.cancelledAt = now;
      if (immediate) {
        sub.terminatedAt = now;
        sub.expiredAt = now;
      }
      sub.cancellations.push({
        at: now.toISOString(),
        byUserId: String(actor.id || actor._id),
        byRole: actor.role,
        reason,
        immediate,
        accessUntil: (immediate ? now : new Date(sub.renewalDate)).toISOString(),
      });
      return immediate ? 'Cancelled and ended access now' : 'Cancelled at the end of the paid period';
    },
  });
}

export function suspendSubscription(args) {
  return adminChange({
    ...args,
    action: 'suspended',
    change({ sub, now }) {
      if (sub.status === 'Suspended') {
        throw createPlatformError('This subscription is already suspended.', 409);
      }
      sub.statusBeforeSuspension = sub.status;
      sub.status = 'Suspended';
      sub.suspendedAt = now;
      return 'Suspended access';
    },
  });
}

export function reactivateSubscription(args) {
  return adminChange({
    ...args,
    action: 'reactivated',
    change({ sub }) {
      if (sub.status !== 'Suspended') {
        throw createPlatformError('Only a suspended subscription can be reactivated.', 409);
      }
      sub.status = sub.statusBeforeSuspension || 'Active';
      sub.statusBeforeSuspension = '';
      sub.suspendedAt = null;
      return 'Lifted the suspension';
    },
  });
}

export function grantComplimentary({ body = {}, ...args }) {
  return adminChange({
    ...args,
    body,
    action: 'complimentary_granted',
    async change({ sub, access, now, session }) {
      assertNotSuspended(sub);
      const days = readDays(body.days);
      const plan = await findActivePlan(body.planId, session);
      const base = access.inPeriod ? new Date(sub.renewalDate).getTime() : now.getTime();
      sub.planId = plan.id;
      sub.status = 'Active';
      sub.source = 'complimentary';
      sub.billingCycle = null;
      sub.planSnapshot = snapshotOf(plan, 0);
      if (!access.inPeriod) sub.startDate = now;
      sub.renewalDate = new Date(base + days * DAY_MS);
      clearEndMarks(sub);
      return `Granted ${days} complimentary day${days === 1 ? '' : 's'} of ${plan.name}`;
    },
  });
}
