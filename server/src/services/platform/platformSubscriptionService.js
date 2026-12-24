import mongoose from 'mongoose';
import { BillingSettings, getBillingSettings } from '../../models/BillingSettings.js';
import { Cafe } from '../../models/Cafe.js';
import { SecurityEvent } from '../../models/SecurityEvent.js';
import { Subscription } from '../../models/Subscription.js';
import { SubscriptionPayment } from '../../models/SubscriptionPayment.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
import { User } from '../../models/User.js';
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
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── FORMAT + LIST ───────────────────────────────────────────────────────────

export function formatSubscription(sub, { owner = null, lastPayment = null } = {}) {
  const cafe = sub.cafeId?.name ? sub.cafeId : null;
  const plan = sub.planId?.name ? sub.planId : null;
  const access = evaluateSubscription(sub);
  return {
    id: sub._id.toString(),
    cafeId: String(cafe?._id || sub.cafeId || ''),
    cafeName: cafe?.name || null,
    cafeSlug: cafe?.slug || null,
    ownerName: owner?.name || null,
    ownerEmail: owner?.email || cafe?.contactEmail || null,
    planId: plan ? plan._id.toString() : sub.planId ? String(sub.planId) : null,
    planName: plan?.name || sub.planSnapshot?.name || (sub.source === 'trial' ? 'Free trial' : null),
    planSlug: plan?.slug || null,
    monthlyPricePaise: plan?.monthlyPricePaise ?? null,
    // Price of the current period, which may differ from today's plan price
    pricePaise: sub.planSnapshot?.pricePaise ?? null,
    billingCycle: sub.billingCycle || null,
    source: sub.source,
    status: access.status,
    statusCode: access.statusCode,
    hasAccess: access.hasAccess,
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

const populateForFormat = (query) =>
  query
    .populate('cafeId', '_id name slug contactEmail')
    .populate('planId', '_id name slug monthlyPricePaise yearlyPricePaise');

async function addOwnersAndPayments(subs) {
  const cafeIds = subs.map((s) => s.cafeId?._id || s.cafeId).filter(Boolean);
  const [owners, payments] = await Promise.all([
    User.find({ cafeId: { $in: cafeIds }, role: 'owner' }).sort({ createdAt: -1 }).select('name email cafeId'),
    SubscriptionPayment.aggregate([
      { $match: { cafeId: { $in: cafeIds } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$cafeId', status: { $first: '$status' } } },
    ]),
  ]);
  const ownerByCafe = new Map(owners.map((o) => [String(o.cafeId), o]));
  const paymentByCafe = new Map(payments.map((p) => [String(p._id), p]));
  return subs.map((sub) => {
    const cafeId = String(sub.cafeId?._id || sub.cafeId);
    return formatSubscription(sub, {
      owner: ownerByCafe.get(cafeId),
      lastPayment: paymentByCafe.get(cafeId),
    });
  });
}

/** Cafe ids whose name, slug, contact email or owner matches the search text. */
async function findCafeIds(search) {
  const regex = new RegExp(escapeRegex(search.slice(0, 80)), 'i');
  const [cafes, owners] = await Promise.all([
    Cafe.find({ $or: [{ name: regex }, { slug: regex }, { contactEmail: regex }] }).select('_id').limit(1000),
    User.find({ role: 'owner', cafeId: { $ne: null }, $or: [{ name: regex }, { email: regex }] })
      .select('cafeId')
      .limit(1000),
  ]);
  return [...cafes.map((c) => c._id), ...owners.map((o) => o.cafeId)];
}

/** Matches what admins see: an ended period counts as Expired even before the job has run. */
function statusFilter(status, now) {
  if (LIVE.includes(status)) return { status, renewalDate: { $gt: now } };
  if (status === 'Expired') {
    return { $or: [{ status: 'Expired' }, { status: { $in: LIVE }, renewalDate: { $lte: now } }] };
  }
  return { status };
}

export async function listSubscriptions({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const filter = {};
  if (query.status) Object.assign(filter, statusFilter(String(query.status).trim(), new Date()));
  if (query.planId) filter.planId = toObjectId(query.planId, 'planId');
  if (['monthly', 'yearly'].includes(query.billingCycle)) filter.billingCycle = query.billingCycle;
  if (typeof query.search === 'string' && query.search.trim()) {
    filter.cafeId = { $in: await findCafeIds(query.search.trim()) };
  }
  const [subs, total] = await Promise.all([
    populateForFormat(Subscription.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)),
    Subscription.countDocuments(filter),
  ]);
  return {
    // A cafe removed directly in the database leaves nothing to show
    subscriptions: await addOwnersAndPayments(subs.filter((s) => s.cafeId)),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

// ─── OVERVIEW ────────────────────────────────────────────────────────────────

export async function getSubscriptionOverview({ now = new Date() } = {}) {
  const inPeriod = { renewalDate: { $gt: now } };
  const [
    totalCafes, activeTrials, activeSubscriptions, expiredSubscriptions, cancelledSubscriptions,
    suspendedSubscriptions, recurring, revenue, failedPayments, upcoming,
  ] = await Promise.all([
    Cafe.countDocuments(),
    Subscription.countDocuments({ status: 'Trial', ...inPeriod }),
    Subscription.countDocuments({ status: { $in: ['Active', 'Past due'] }, ...inPeriod }),
    Subscription.countDocuments({
      $or: [
        { status: { $in: ['Expired', 'Pending', 'Payment failed'] } },
        { status: { $in: LIVE }, renewalDate: { $lte: now } },
      ],
    }),
    Subscription.countDocuments({ status: 'Cancelled' }),
    Subscription.countDocuments({ status: 'Suspended' }),
    // Recurring revenue: subscriptions paid through Razorpay that have not been cancelled
    Subscription.aggregate([
      { $match: { status: { $in: ['Active', 'Past due'] }, source: 'payment', ...inPeriod } },
      {
        $group: {
          _id: null,
          mrr: {
            $sum: {
              $cond: [
                { $eq: ['$billingCycle', 'yearly'] },
                { $divide: ['$planSnapshot.pricePaise', 12] },
                '$planSnapshot.pricePaise',
              ],
            },
          },
        },
      },
    ]),
    SubscriptionPayment.aggregate([
      { $match: { status: { $in: ['captured', 'refunded'] } } },
      { $group: { _id: null, total: { $sum: { $subtract: ['$amountPaise', '$refundedAmountPaise'] } } } },
    ]),
    SubscriptionPayment.countDocuments({ status: 'failed' }),
    populateForFormat(
      Subscription.find({
        status: { $in: [...LIVE, 'Cancelled'] },
        terminatedAt: null,
        renewalDate: { $gt: now, $lte: new Date(now.getTime() + 7 * DAY_MS) },
      })
        .sort({ renewalDate: 1 })
        .limit(10)
    ),
  ]);
  const mrr = recurring[0]?.mrr || 0;
  return {
    totalCafes,
    activeTrials,
    activeSubscriptions,
    expiredSubscriptions,
    cancelledSubscriptions,
    suspendedSubscriptions,
    monthlyRecurringRevenuePaise: Math.round(mrr),
    annualRecurringRevenuePaise: Math.round(mrr * 12),
    totalRevenuePaise: revenue[0]?.total || 0,
    failedPayments,
    upcomingExpirations: upcoming.filter((s) => s.cafeId).map((s) => formatSubscription(s)),
  };
}

// ─── PAYMENTS + AUDIT ────────────────────────────────────────────────────────

const PAYMENT_FILTERS = {
  successful: ['captured'],
  failed: ['failed'],
  pending: ['created', 'pending'],
  refunded: ['refunded'],
  cancelled: ['cancelled'],
};

export async function listSubscriptionPayments({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const filter = {};
  if (query.status) {
    const statuses = PAYMENT_FILTERS[query.status];
    if (!statuses) throw createPlatformError('Unknown payment status filter.', 400);
    filter.status = { $in: statuses };
  }
  if (query.cafeId) filter.cafeId = toObjectId(query.cafeId, 'cafeId');
  if (typeof query.search === 'string' && query.search.trim()) {
    const text = query.search.trim();
    filter.$or = [
      { providerOrderId: text },
      { providerPaymentId: text },
      { cafeId: { $in: await findCafeIds(text) } },
    ];
  }
  const [payments, total] = await Promise.all([
    SubscriptionPayment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('cafeId', 'name')
      .populate('ownerId', 'name email'),
    SubscriptionPayment.countDocuments(filter),
  ]);
  return {
    payments: payments.map((p) => ({
      ...formatSubscriptionPayment(p),
      cafeName: p.cafeId?.name || 'Removed cafe',
      ownerName: p.ownerId?.name || '',
      ownerEmail: p.ownerId?.email || '',
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function listSubscriptionAuditLogs({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const filter = { action: /^(platform\.(subscription|plan|billing)|subscription)\./ };
  if (query.cafeId) filter.cafeId = toObjectId(query.cafeId, 'cafeId');
  const [logs, total] = await Promise.all([
    SecurityEvent.find(filter).sort({ occurredAt: -1 }).skip(skip).limit(limit),
    SecurityEvent.countDocuments(filter),
  ]);
  return {
    logs: logs.map((log) => ({
      id: log._id.toString(),
      action: log.action,
      event: log.event,
      adminId: log.userId ? log.userId.toString() : null,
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

// ─── SETTINGS ────────────────────────────────────────────────────────────────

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
  await BillingSettings.updateOne(
    { key: 'billing' },
    { $set: update },
    { upsert: true, setDefaultsOnInsert: true }
  );
  const changes = Object.entries(update).map(([k, v]) => `${k}: ${before[k] || '-'} -> ${v || '-'}`);
  await recordPlatformAudit({
    user: actor,
    action: 'platform.billing.settings_updated',
    event: `Updated billing settings (${changes.join(', ')})`,
  });
  return readBillingSettings();
}

// ─── MANUAL ACTIONS (super admin) ────────────────────────────────────────────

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

async function findActivePlan(planId, session) {
  const plan = await SubscriptionPlan.findById(toObjectId(planId, 'planId')).session(session);
  if (!plan || plan.isActive === false) {
    throw createPlatformError('The chosen plan does not exist or is inactive.', 400);
  }
  return plan;
}

const snapshotOf = (plan, pricePaise) => ({ name: plan.name, slug: plan.slug, pricePaise });

/**
 * Runs one admin change: requires a reason, saves the subscription, the cafe status and the audit
 * entry together, then informs the cafe. `change` edits the document and returns a description.
 */
async function adminChange({ subscriptionId, actor, body = {}, action, change }) {
  const id = toObjectId(subscriptionId, 'subscriptionId');
  const reason = readReason(body);
  const session = await mongoose.startSession();
  let sub;
  let event;
  let auditId;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      sub = await Subscription.findById(id).session(session);
      if (!sub) throw createPlatformError('Subscription not found.', 404);
      const cafe = await Cafe.findById(sub.cafeId).select('name').session(session);
      if (!cafe) throw createPlatformError('The cafe of this subscription no longer exists.', 404);
      const previousStatus = sub.status;
      const access = evaluateSubscription(sub, now);
      event = await change({ sub, access, now, session, reason });
      await sub.save({ session });
      await syncCafeStatus({ sub, session, now });
      const audit = await recordPlatformAudit(
        {
          user: actor,
          action: `platform.subscription.${action}`,
          event: `${event} for cafe "${cafe.name}"`,
          cafeId: cafe._id,
          workspaceName: cafe.name,
          previousStatus,
          newStatus: sub.status,
          reason,
          subscriptionId: sub._id,
        },
        session
      );
      auditId = audit._id;
    });
  } finally {
    await session.endSession();
  }

  await notifyCafe({
    sub,
    type: 'subscription_changed',
    message: `CafeFlow support updated your subscription: ${event}.`,
    dedupeKey: `audit:${auditId}`,
  });
  await emitSubscriptionChanged({ subscription: sub });
  const fresh = await populateForFormat(Subscription.findById(sub._id));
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
      sub.renewalDate = new Date(Math.max(now.getTime(), sub.renewalDate.getTime()) + days * DAY_MS);
      if (!access.hasAccess && !['Suspended', 'Cancelled'].includes(sub.status)) {
        sub.status = sub.planId ? 'Active' : 'Trial';
      }
      if (sub.status === 'Trial') sub.trial.endsAt = sub.renewalDate;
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
      sub.planId = plan._id;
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
      if (!access.hasAccess || access.isTrial) {
        throw createPlatformError('Only a running paid subscription can change plan. Activate it instead.', 409);
      }
      const plan = await findActivePlan(body.planId, session);
      const from = sub.planSnapshot?.name || 'Free trial';
      sub.planId = plan._id;
      // The end date and the price already paid stay the same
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
      if (!access.hasAccess || (sub.status === 'Cancelled' && !immediate)) {
        throw createPlatformError('This subscription is not running.', 409);
      }
      sub.status = 'Cancelled';
      sub.cancelledAt = now;
      if (immediate) {
        sub.terminatedAt = now;
        sub.expiredAt = now;
      }
      sub.cancellations.push({
        at: now,
        byUserId: actor._id,
        byRole: actor.role,
        reason,
        immediate,
        accessUntil: immediate ? now : sub.renewalDate,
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

/** Lifts a suspension. The end date is not moved; use extend to give days back. */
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
      // Never shortens time the cafe already has
      const base = access.hasAccess ? sub.renewalDate.getTime() : now.getTime();
      sub.planId = plan._id;
      sub.status = 'Active';
      sub.source = 'complimentary';
      sub.billingCycle = null;
      sub.planSnapshot = snapshotOf(plan, 0);
      if (!access.hasAccess) sub.startDate = now;
      sub.renewalDate = new Date(base + days * DAY_MS);
      clearEndMarks(sub);
      return `Granted ${days} complimentary day${days === 1 ? '' : 's'} of ${plan.name}`;
    },
  });
}
