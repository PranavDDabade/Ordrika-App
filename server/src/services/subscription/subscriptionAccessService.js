import { prisma } from '../../config/db.js';
import { isValidId } from '../../utils/id.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { getBillingSettings } from '../../models/BillingSettings.js';
import {
  levelSatisfies,
  listEntitlements,
  listFullAccessEntitlements,
} from '../../utils/planFeatures.js';
import { createSubscriptionError, DAY_MS } from './subscriptionHelpers.js';
import { readAccessLevel } from './subscriptionAccessPolicy.js';

const STATUS_CODES = {
  Trial: 'TRIAL',
  Active: 'ACTIVE',
  'Past due': 'PAST_DUE',
  Pending: 'PENDING',
  'Payment failed': 'PAYMENT_FAILED',
  Cancelled: 'CANCELLED',
  Expired: 'EXPIRED',
  Suspended: 'SUSPENDED',
  'Grace period': 'GRACE_PERIOD',
};
const TIMED_STATUSES = ['Trial', 'Active', 'Past due'];

export function evaluateSubscription(sub, now = new Date()) {
  const renewalDate = new Date(sub.renewalDate);
  const remainingMs = renewalDate.getTime() - now.getTime();
  const inPeriod = remainingMs > 0;
  const { level, graceEndsAt } = readAccessLevel(sub, now);
  const status =
    level === 'grace'
      ? 'Grace period'
      : TIMED_STATUSES.includes(sub.status) && !inPeriod
        ? 'Expired'
        : sub.status;

  return {
    // Everything works, including new orders
    hasAccess: level === 'full' || level === 'grace',
    // The trial or paid period itself is still running
    inPeriod: level === 'full',
    accessLevel: level,
    graceEndsAt,
    status,
    statusCode: STATUS_CODES[status],
    isTrial: status === 'Trial',
    endsAt: renewalDate,
    daysRemaining: level === 'full' ? Math.ceil(remainingMs / DAY_MS) : 0,
    graceDaysRemaining: graceEndsAt ? Math.ceil((graceEndsAt.getTime() - now.getTime()) / DAY_MS) : 0,
  };
}

export async function syncCafeStatus({ sub, session = null, now = new Date() }) {
  const client = session || prisma;
  const access = evaluateSubscription(sub, now);
  const status = !access.inPeriod ? 'Past due' : access.isTrial ? 'Trial' : 'Active';
  await client.cafe.updateMany({
    where: { id: String(sub.cafeId), status: { not: 'Suspended' } },
    data: { status, subscriptionId: String(sub.id || sub._id) },
  });
}

export async function createSignupSubscription({ cafe, ownerEmail, session, now = new Date() }) {
  const client = session || prisma;
  const email = ownerEmail.trim().toLowerCase();
  const usedTrial = await client.subscription.findFirst({
    where: { trialOwnerEmail: email },
    select: { id: true },
  });
  const { trialDays } = await getBillingSettings(client);
  const endsAt = usedTrial ? now : new Date(now.getTime() + trialDays * DAY_MS);

  const sub = await client.subscription.create({
    data: {
      cafeId: String(cafe.id || cafe._id),
      status: usedTrial ? 'Expired' : 'Trial',
      source: 'trial',
      startDate: now,
      renewalDate: endsAt,
      ...(usedTrial
        ? { expiredAt: now }
        : {
            trialOwnerEmail: email,
            trial: { startedAt: now.toISOString(), endsAt: endsAt.toISOString(), ownerEmail: email },
          }),
      billingDetails: { contactEmail: email, cardLast4: '', brand: '', autoRetry: true },
    },
  });

  await client.cafe.update({
    where: { id: String(cafe.id || cafe._id) },
    data: {
      subscriptionId: sub.id,
      status: usedTrial ? 'Past due' : 'Trial',
    },
  });

  return sub;
}

export async function getOrCreateSubscription(cafeId) {
  const cid = String(cafeId);
  const existing = await prisma.subscription.findUnique({
    where: { cafeId: cid },
    include: { plan: true },
  });
  if (existing) return existing;

  const cafe = await prisma.cafe.findUnique({
    where: { id: cid },
    select: { id: true, contactEmail: true },
  });
  if (!cafe) throw createSubscriptionError('Cafe not found.', 404);

  const { trialDays } = await getBillingSettings();
  const now = new Date();
  const endsAt = new Date(now.getTime() + trialDays * DAY_MS);
  try {
    const sub = await prisma.subscription.create({
      data: {
        cafeId: cafe.id,
        status: 'Trial',
        source: 'trial',
        startDate: now,
        renewalDate: endsAt,
        trial: { startedAt: now.toISOString(), endsAt: endsAt.toISOString() },
        billingDetails: { contactEmail: cafe.contactEmail || '', cardLast4: '', brand: '', autoRetry: true },
      },
      include: { plan: true },
    });
    await prisma.cafe.update({
      where: { id: cafe.id },
      data: { subscriptionId: sub.id },
    });
    return sub;
  } catch (err) {
    if (isUniqueViolation(err)) {
      return prisma.subscription.findUnique({
        where: { cafeId: cid },
        include: { plan: true },
      });
    }
    throw err;
  }
}

async function loadSubscriptionWithPlan(cafeId) {
  if (!isValidId(String(cafeId || ''))) return null;
  const sub = await prisma.subscription.findUnique({
    where: { cafeId: String(cafeId).trim() },
    include: { plan: true },
  });
  if (!sub) return null;
  const { plan, ...subFields } = sub;
  return {
    subscription: { ...subFields, _id: subFields.id },
    plan: plan ? { ...plan, _id: plan.id } : null,
  };
}

export async function getCafeAccess(cafeId, now = new Date(), prefetched = null) {
  let sub;
  let plan;
  if (prefetched?.subscription && String(prefetched.subscription.cafeId) === String(cafeId)) {
    sub = prefetched.subscription;
    plan = prefetched.plan || null;
  } else {
    const loaded = await loadSubscriptionWithPlan(cafeId);
    if (loaded) {
      ({ subscription: sub, plan } = loaded);
    } else {
      const created = await getOrCreateSubscription(cafeId);
      const { plan: p, ...rest } = created;
      sub = { ...rest, _id: rest.id };
      plan = p ? { ...p, _id: p.id } : null;
    }
  }
  const state = evaluateSubscription(sub, now);
  // A trial has every feature, and keeps them while its last orders are finished
  const onTrial = state.isTrial || (sub.source === 'trial' && !plan);
  const entitlements = onTrial ? listFullAccessEntitlements() : listEntitlements(plan);
  return {
    ...state,
    subscription: sub,
    plan,
    planName: state.isTrial || (state.graceEndsAt && onTrial) ? 'Free trial' : plan?.name || sub.planSnapshot?.name || '',
    entitlements,
    limits: {
      maxTables: onTrial ? null : plan?.limits?.maxTables ?? null,
      maxStaff: onTrial ? null : plan?.limits?.maxStaff ?? null,
    },
  };
}

export function accessAllows(access, featureKey, level = 'on') {
  const found = access.entitlements.find((e) => e.key === featureKey);
  return Boolean(found) && levelSatisfies(found.level, level);
}

export function subscriptionBlockedError(access) {
  const messages = {
    SUSPENDED: 'This cafe’s subscription is suspended. Contact CafeFlow support.',
    CANCELLED: 'This cafe’s subscription was cancelled. Subscribe to continue using CafeFlow.',
  };
  return createSubscriptionError(
    messages[access.statusCode] ||
      (access.accessLevel === 'finish_only'
        ? 'Your subscription has expired. You can finish and bill the orders you already have. Subscribe to do anything new.'
        : 'Your subscription has expired. Subscribe to continue using CafeFlow.'),
    402,
    'SUBSCRIPTION_REQUIRED',
    { status: access.statusCode, endedAt: access.endsAt }
  );
}

export async function canTakeGuestOrders(cafeId) {
  const access = await getCafeAccess(cafeId);
  return access.hasAccess && accessAllows(access, 'qr_ordering');
}

export async function assertCanTakeGuestOrders(cafeId) {
  if (!(await canTakeGuestOrders(cafeId))) {
    throw createSubscriptionError(
      'This cafe is not taking online orders right now. Please order with a staff member.',
      403,
      'ORDERING_UNAVAILABLE'
    );
  }
}
