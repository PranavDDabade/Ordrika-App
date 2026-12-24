import { Cafe } from '../../models/Cafe.js';
import mongoose from 'mongoose';
import { Subscription } from '../../models/Subscription.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
import { getBillingSettings } from '../../models/BillingSettings.js';
import {
  levelSatisfies,
  listEntitlements,
  listFullAccessEntitlements,
} from '../../utils/planFeatures.js';
import { createSubscriptionError, DAY_MS } from './subscriptionHelpers.js';

const STATUS_CODES = {
  Trial: 'TRIAL',
  Active: 'ACTIVE',
  'Past due': 'PAST_DUE',
  Pending: 'PENDING',
  'Payment failed': 'PAYMENT_FAILED',
  Cancelled: 'CANCELLED',
  Expired: 'EXPIRED',
  Suspended: 'SUSPENDED',
};
const TIMED_STATUSES = ['Trial', 'Active', 'Past due'];

/**
 * Decides access from the stored record and the server clock only, so an ended subscription
 * is blocked at once even if the background job has not run yet.
 */
export function evaluateSubscription(sub, now = new Date()) {
  const remainingMs = sub.renewalDate.getTime() - now.getTime();
  const inPeriod = remainingMs > 0;
  const status = TIMED_STATUSES.includes(sub.status) && !inPeriod ? 'Expired' : sub.status;
  const hasAccess =
    inPeriod && !sub.terminatedAt && (TIMED_STATUSES.includes(sub.status) || sub.status === 'Cancelled');

  return {
    hasAccess,
    status,
    statusCode: STATUS_CODES[status],
    isTrial: status === 'Trial',
    endsAt: sub.renewalDate,
    daysRemaining: hasAccess ? Math.ceil(remainingMs / DAY_MS) : 0,
  };
}

/** Status changes for a cafe record that mirrors its subscription. Suspended cafes stay suspended. */
export async function syncCafeStatus({ sub, session = null, now = new Date() }) {
  const access = evaluateSubscription(sub, now);
  const status = !access.hasAccess ? 'Past due' : access.isTrial ? 'Trial' : 'Active';
  await Cafe.updateOne(
    { _id: sub.cafeId, status: { $ne: 'Suspended' } },
    { $set: { status, subscriptionId: sub._id } },
    { session }
  );
}

/**
 * Creates the subscription of a newly registered cafe, inside the signup transaction.
 * An email gets one free trial: a second cafe has to pick a plan first.
 */
export async function createSignupSubscription({ cafe, ownerEmail, session, now = new Date() }) {
  const email = ownerEmail.trim().toLowerCase();
  const usedTrial = await Subscription.exists({ 'trial.ownerEmail': email }).session(session);
  const { trialDays } = await getBillingSettings(session);
  const endsAt = usedTrial ? now : new Date(now.getTime() + trialDays * DAY_MS);

  const [sub] = await Subscription.create(
    [
      {
        cafeId: cafe._id,
        status: usedTrial ? 'Expired' : 'Trial',
        source: 'trial',
        startDate: now,
        renewalDate: endsAt,
        ...(usedTrial
          ? { expiredAt: now }
          : { trial: { startedAt: now, endsAt, ownerEmail: email } }),
        billingDetails: { contactEmail: email },
      },
    ],
    { session }
  );
  cafe.subscriptionId = sub._id;
  cafe.status = usedTrial ? 'Past due' : 'Trial';
  await cafe.save({ session });
  return sub;
}

/**
 * Returns the cafe's subscription. Cafes created before subscriptions existed get one trial the
 * first time they are seen. The unique cafeId index guarantees this happens only once per cafe.
 */
export async function getOrCreateSubscription(cafeId) {
  const existing = await Subscription.findOne({ cafeId });
  if (existing) return existing;

  const cafe = await Cafe.findById(cafeId).select('contactEmail');
  if (!cafe) throw createSubscriptionError('Cafe not found.', 404);
  const { trialDays } = await getBillingSettings();
  const now = new Date();
  const endsAt = new Date(now.getTime() + trialDays * DAY_MS);
  try {
    const sub = await Subscription.create({
      cafeId: cafe._id,
      status: 'Trial',
      source: 'trial',
      startDate: now,
      renewalDate: endsAt,
      trial: { startedAt: now, endsAt },
      billingDetails: { contactEmail: cafe.contactEmail || '' },
    });
    await Cafe.updateOne({ _id: cafe._id }, { $set: { subscriptionId: sub._id } });
    return sub;
  } catch (err) {
    if (err?.code === 11000) return Subscription.findOne({ cafeId });
    throw err;
  }
}

/** The cafe's subscription and its plan in one database round trip, or null when it has none. */
async function loadSubscriptionWithPlan(cafeId) {
  if (!mongoose.Types.ObjectId.isValid(String(cafeId))) return null;
  const [row] = await Subscription.aggregate([
    { $match: { cafeId: new mongoose.Types.ObjectId(String(cafeId)) } },
    { $limit: 1 },
    {
      $lookup: {
        from: SubscriptionPlan.collection.name,
        localField: 'planId',
        foreignField: '_id',
        as: 'planDocs',
      },
    },
  ]);
  if (!row) return null;
  const { planDocs, ...subDoc } = row;
  return {
    subscription: Subscription.hydrate(subDoc),
    plan: planDocs?.[0] ? SubscriptionPlan.hydrate(planDocs[0]) : null,
  };
}

/** Everything the access checks need: the state, the feature levels and the plan limits. */
export async function getCafeAccess(cafeId, now = new Date(), prefetched = null) {
  let sub;
  let plan;
  if (prefetched?.subscription && String(prefetched.subscription.cafeId) === String(cafeId)) {
    // Loaded together with the signed-in user (see authVerificationService)
    sub = prefetched.subscription;
    plan = prefetched.plan || null;
  } else {
    const loaded = await loadSubscriptionWithPlan(cafeId);
    if (loaded) {
      ({ subscription: sub, plan } = loaded);
    } else {
      sub = await getOrCreateSubscription(cafeId);
      await sub.populate('planId');
      plan = sub.planId || null;
    }
  }
  const state = evaluateSubscription(sub, now);
  // The trial opens everything, whichever plan is attached to it
  const entitlements = state.isTrial ? listFullAccessEntitlements() : listEntitlements(plan);
  return {
    ...state,
    subscription: sub,
    plan,
    planName: state.isTrial ? 'Free trial' : plan?.name || sub.planSnapshot?.name || '',
    entitlements,
    limits: {
      maxTables: state.isTrial ? null : plan?.limits?.maxTables ?? null,
      maxStaff: state.isTrial ? null : plan?.limits?.maxStaff ?? null,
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
      'Your subscription has expired. Subscribe to continue using CafeFlow.',
    402,
    'SUBSCRIPTION_REQUIRED',
    { status: access.statusCode, endedAt: access.endsAt }
  );
}

/** Guests can order only while the cafe has access and its plan includes QR ordering. */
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
