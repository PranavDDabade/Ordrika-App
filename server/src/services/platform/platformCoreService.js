import mongoose from 'mongoose';
import { deliverInviteEmail } from '../inviteEmailService.js';
import { Cafe } from '../../models/Cafe.js';
import { Order } from '../../models/Order.js';
import { Payment } from '../../models/Payment.js';
import { SecurityEvent } from '../../models/SecurityEvent.js';
import { Subscription } from '../../models/Subscription.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
import { User } from '../../models/User.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import {
  createPlatformError,
  isSensitivePlatformAction,
  parsePagination,
  recordPlatformAudit,
  toObjectId,
} from './platformHelpers.js';
import { emitPlatformCafeStatusUpdated } from '../../socket/socketEvents.js';

const ALLOWED_CAFE_TRANSITIONS = Object.freeze({
  Active: ['Suspended'],
  Trial: ['Active', 'Suspended'],
  'Past due': ['Active', 'Suspended'],
  Suspended: ['Active'],
});

const SUPPORT_VISIBLE_USER_ROLES = ['owner', 'manager', 'kitchen', 'waiter', 'support_admin'];

/**
 * Aggregates deduplicated captured Razorpay volume & refunds from Payment records.
 */
export async function aggregateCapturedPayments(matchFilter = {}) {
  const rows = await Payment.aggregate([
    {
      $match: {
        status: { $in: ['captured', 'partially_refunded', 'refunded'] },
        ...matchFilter,
      },
    },
    // Deduplicate per orderId so no order can ever be double-counted
    {
      $group: {
        _id: '$orderId',
        grossPaise: { $first: '$amountPaise' },
        status: { $first: '$status' },
        rawRefundedPaise: { $first: '$refundedAmountPaise' },
      },
    },
    {
      $project: {
        grossPaise: 1,
        verifiedRefundPaise: {
          $cond: [
            { $eq: ['$status', 'refunded'] },
            {
              $cond: [
                { $gt: ['$rawRefundedPaise', 0] },
                '$rawRefundedPaise',
                '$grossPaise',
              ],
            },
            {
              $min: ['$grossPaise', { $ifNull: ['$rawRefundedPaise', 0] }],
            },
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        capturedCount: { $sum: 1 },
        grossCapturedPaise: { $sum: '$grossPaise' },
        verifiedRefundedPaise: { $sum: '$verifiedRefundPaise' },
      },
    },
  ]);

  const summary = rows[0] || {
    capturedCount: 0,
    grossCapturedPaise: 0,
    verifiedRefundedPaise: 0,
  };

  return {
    capturedCount: summary.capturedCount,
    grossCapturedPaise: summary.grossCapturedPaise,
    verifiedRefundedPaise: summary.verifiedRefundedPaise,
    netCapturedPaise: Math.max(0, summary.grossCapturedPaise - summary.verifiedRefundedPaise),
  };
}

// ─── PLATFORM OVERVIEW ────────────────────────────────────────────────────────

export async function getPlatformOverview({ actor, now = new Date() }) {
  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone('UTC', now);
  const isSuperAdmin = actor.role === 'super_admin';

  const [
    cafeStatusAgg,
    totalUsers,
    activeUsers,
    totalOrders,
    todaysOrders,
    subByPlanAgg,
    recentCafes,
    recentEventsRaw,
  ] = await Promise.all([
    Cafe.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    User.countDocuments(),
    User.countDocuments({ status: { $in: ['Active', 'On shift', 'Off shift'] } }),
    // Total from collection metadata: instant, instead of counting every order
    Order.estimatedDocumentCount(),
    Order.countDocuments({ createdAt: { $gte: todayStart, $lte: todayEnd } }),
    Subscription.aggregate([
      { $group: { _id: '$planId', count: { $sum: 1 } } },
    ]),
    Cafe.find().sort({ createdAt: -1 }).limit(5).select('name slug status location createdAt'),
    SecurityEvent.find().sort({ occurredAt: -1 }).limit(15),
  ]);

  const cafeCounts = { Active: 0, Suspended: 0, Trial: 0, 'Past due': 0 };
  let totalCafes = 0;
  for (const row of cafeStatusAgg) {
    cafeCounts[row._id] = row.count;
    totalCafes += row.count;
  }

  const plans = await SubscriptionPlan.find().select('_id name slug monthlyPricePaise');
  const planMap = new Map(plans.map((p) => [p._id.toString(), p]));
  const subscriptionsByPlan = subByPlanAgg.map((row) => {
    const plan = row._id ? planMap.get(row._id.toString()) : null;
    return {
      planId: row._id ? row._id.toString() : null,
      planName: plan?.name || 'Unknown',
      planSlug: plan?.slug || '',
      count: row.count,
    };
  });

  const visibleEvents = (isSuperAdmin
    ? recentEventsRaw
    : recentEventsRaw.filter((e) => !isSensitivePlatformAction(e.action))
  )
    .slice(0, 10)
    .map((e) => ({
      id: e._id.toString(),
      event: e.event,
      action: e.action || '',
      workspaceName: e.workspaceName,
      occurredAt: e.occurredAt,
    }));

  const response = {
    totalCafes,
    activeCafes: cafeCounts.Active,
    suspendedCafes: cafeCounts.Suspended,
    trialCafes: cafeCounts.Trial,
    pastDueCafes: cafeCounts['Past due'],
    totalUsers,
    activeUsers,
    totalOrders,
    todaysOrders,
    subscriptionsByPlan,
    recentCafes: recentCafes.map((c) => ({
      id: c._id.toString(),
      name: c.name,
      slug: c.slug,
      status: c.status,
      location: c.location || '',
      createdAt: c.createdAt,
    })),
    recentActivity: visibleEvents,
    financialAccess: isSuperAdmin,
  };

  if (isSuperAdmin) {
    const [totalVol, todayVol] = await Promise.all([
      aggregateCapturedPayments({}),
      aggregateCapturedPayments({ capturedAt: { $gte: todayStart, $lte: todayEnd } }),
    ]);
    response.totalCapturedVolume = totalVol;
    response.todaysCapturedVolume = todayVol;
  }

  return response;
}

// ─── CAFE MANAGEMENT ──────────────────────────────────────────────────────────

export async function listPlatformCafes({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const filter = {};

  if (query.search && String(query.search).trim() !== '') {
    const escaped = String(query.search)
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { slug: { $regex: escaped, $options: 'i' } },
    ];
  }

  if (query.status && String(query.status).trim() !== '') {
    const status = String(query.status).trim();
    if (!['Active', 'Trial', 'Past due', 'Suspended'].includes(status)) {
      throw createPlatformError(`Invalid cafe status filter "${status}".`, 400);
    }
    filter.status = status;
  }

  if (query.subscriptionStatus || query.planSlug) {
    const subFilter = {};
    if (query.subscriptionStatus) {
      subFilter.status = String(query.subscriptionStatus).trim();
    }
    if (query.planSlug) {
      const plan = await SubscriptionPlan.findOne({
        slug: String(query.planSlug).trim().toLowerCase(),
      }).select('_id');
      if (!plan) {
        return {
          cafes: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        };
      }
      subFilter.planId = plan._id;
    }
    const matchingSubs = await Subscription.find(subFilter).select('cafeId');
    filter._id = { $in: matchingSubs.map((s) => s.cafeId) };
  }

  const sortDir = query.sort === 'oldest' ? 1 : -1;

  const [cafes, total] = await Promise.all([
    Cafe.find(filter)
      .sort({ createdAt: sortDir })
      .skip(skip)
      .limit(limit)
      .populate({
        path: 'subscriptionId',
        select: 'status renewalDate planId',
        populate: { path: 'planId', select: 'name slug monthlyPricePaise' },
      }),
    Cafe.countDocuments(filter),
  ]);

  const cafeIds = cafes.map((c) => c._id);
  const [userCountsAgg, orderCountsAgg] = await Promise.all([
    User.aggregate([
      { $match: { cafeId: { $in: cafeIds } } },
      { $group: { _id: '$cafeId', count: { $sum: 1 } } },
    ]),
    // Counted from the {cafeId, ...} index alone, without reading the orders themselves
    Order.aggregate([
      { $match: { cafeId: { $in: cafeIds } } },
      { $project: { _id: 0, cafeId: 1 } },
      { $group: { _id: '$cafeId', count: { $sum: 1 } } },
    ]),
  ]);

  const userCountMap = new Map(userCountsAgg.map((r) => [r._id.toString(), r.count]));
  const orderCountMap = new Map(orderCountsAgg.map((r) => [r._id.toString(), r.count]));

  return {
    cafes: cafes.map((cafe) => {
      const sub =
        cafe.subscriptionId && typeof cafe.subscriptionId === 'object' ? cafe.subscriptionId : null;
      const plan = sub?.planId && typeof sub.planId === 'object' ? sub.planId : null;
      return {
        id: cafe._id.toString(),
        name: cafe.name,
        slug: cafe.slug,
        status: cafe.status,
        contactEmail: cafe.contactEmail,
        location: cafe.location || '',
        registeredAt: cafe.createdAt,
        subscription: sub
          ? {
              id: sub._id.toString(),
              status: sub.status,
              planName: plan?.name || null,
              planSlug: plan?.slug || null,
              renewalDate: sub.renewalDate,
            }
          : null,
        userCount: userCountMap.get(cafe._id.toString()) || 0,
        orderCount: orderCountMap.get(cafe._id.toString()) || 0,
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getPlatformCafeDetails({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId).populate({
    path: 'subscriptionId',
    select: 'status startDate renewalDate planId',
    populate: { path: 'planId', select: 'name slug monthlyPricePaise' },
  });

  if (!cafe) {
    throw createPlatformError('Cafe not found.', 404);
  }

  const [staffCount, orderCount, recentEvents] = await Promise.all([
    User.countDocuments({ cafeId: cafe._id }),
    Order.countDocuments({ cafeId: cafe._id }),
    SecurityEvent.find({ cafeId: cafe._id }).sort({ occurredAt: -1 }).limit(10),
  ]);

  const sub =
    cafe.subscriptionId && typeof cafe.subscriptionId === 'object' ? cafe.subscriptionId : null;

  return {
    cafe: {
      id: cafe._id.toString(),
      name: cafe.name,
      slug: cafe.slug,
      status: cafe.status,
      suspensionReason: cafe.suspensionReason || '',
      suspendedAt: cafe.suspendedAt || null,
      contactEmail: cafe.contactEmail,
      phone: cafe.phone || '',
      location: cafe.location || '',
      address: cafe.address || '',
      timezone: cafe.timezone,
      registeredAt: cafe.createdAt,
      subscription: sub
        ? {
            id: sub._id.toString(),
            status: sub.status,
            planName: sub.planId?.name || null,
            planSlug: sub.planId?.slug || null,
            monthlyPricePaise: sub.planId?.monthlyPricePaise ?? null,
            startDate: sub.startDate,
            renewalDate: sub.renewalDate,
          }
        : null,
      staffCount,
      orderCount,
      recentActivity: recentEvents.map((e) => ({
        id: e._id.toString(),
        event: e.event,
        action: e.action || '',
        occurredAt: e.occurredAt,
      })),
    },
  };
}

/**
 * PATCH /api/platform/cafes/:cafeId/status (super_admin only)
 * Transitions cafe status cleanly and revokes cafe staff active sessions when suspended.
 */
export async function updatePlatformCafeStatus({ cafeId, actor, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

  if (!['Active', 'Suspended'].includes(nextStatus)) {
    throw createPlatformError(
      'Invalid target cafe status. Allowed platform transitions target Active or Suspended.',
      400
    );
  }

  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createPlatformError('Cafe not found.', 404);
  }

  const allowed = ALLOWED_CAFE_TRANSITIONS[cafe.status] || [];
  if (!allowed.includes(nextStatus)) {
    throw createPlatformError(
      `Invalid cafe status transition from "${cafe.status}" to "${nextStatus}".`,
      409
    );
  }

  if (nextStatus === 'Suspended' && !reason) {
    throw createPlatformError('A reason is required when suspending a cafe.', 400);
  }

  const prevStatus = cafe.status;
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      cafe.status = nextStatus;
      if (nextStatus === 'Suspended') {
        cafe.suspensionReason = reason;
        cafe.suspendedAt = new Date();
        // Immediately revoke active staff sessions for this cafe without deleting cafe data
        await User.updateMany(
          { cafeId: cafe._id },
          { $set: { activeSessions: [] }, $inc: { tokenVersion: 1 } },
          { session }
        );
      } else {
        cafe.suspensionReason = '';
        cafe.suspendedAt = null;
      }

      await cafe.save({ session });

      await recordPlatformAudit(
        {
          user: actor,
          action: 'platform.cafe.status_updated',
          event: `Platform changed cafe "${cafe.name}" status: ${prevStatus} -> ${nextStatus}`,
          cafeId: cafe._id,
          workspaceName: cafe.name,
          previousStatus: prevStatus,
          newStatus: nextStatus,
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  emitPlatformCafeStatusUpdated({ cafe });

  return getPlatformCafeDetails({ cafeId: cafe._id.toString() });
}

// ─── PLATFORM USER MANAGEMENT ─────────────────────────────────────────────────

function formatPlatformUser(userDoc, { restricted = false } = {}) {
  const cafe = userDoc.cafeId && typeof userDoc.cafeId === 'object' ? userDoc.cafeId : null;
  const out = {
    id: userDoc._id.toString(),
    name: userDoc.name,
    email: userDoc.email,
    role: userDoc.role,
    cafeId: cafe ? cafe._id.toString() : userDoc.cafeId ? userDoc.cafeId.toString() : null,
    workspaceName: cafe ? cafe.name : 'CafeFlow',
    status: userDoc.status,
    createdAt: userDoc.createdAt,
  };
  if (!restricted) {
    out.lastLoginAt = userDoc.lastLoginAt || null;
  }
  return out;
}

export async function listPlatformUsers({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const restricted = actor.role === 'support_admin';
  const filter = {};

  if (restricted) {
    // Support admin sees restricted user set (excludes super_admin accounts)
    filter.role = { $in: SUPPORT_VISIBLE_USER_ROLES };
  }

  if (query.role && String(query.role).trim() !== '') {
    const role = String(query.role).trim().toLowerCase();
    if (restricted && role === 'super_admin') {
      throw createPlatformError('Access denied for super_admin user records.', 403);
    }
    filter.role = role;
  }

  if (query.status && String(query.status).trim() !== '') {
    filter.status = String(query.status).trim();
  }

  if (query.search && String(query.search).trim() !== '') {
    const escaped = String(query.search)
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('cafeId', '_id name slug'),
    User.countDocuments(filter),
  ]);

  return {
    users: users.map((u) => formatPlatformUser(u, { restricted })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getPlatformUserDetails({ actor, userId }) {
  const targetId = toObjectId(userId, 'userId');
  const restricted = actor.role === 'support_admin';

  const user = await User.findById(targetId).populate('cafeId', '_id name slug');
  if (!user) {
    throw createPlatformError('User not found.', 404);
  }

  if (restricted && user.role === 'super_admin') {
    throw createPlatformError('Access denied: super_admin details are restricted.', 403);
  }

  return { user: formatPlatformUser(user, { restricted }) };
}

/**
 * POST /api/platform/users/invitations (super_admin only)
 * Permits inviting platform support_admin users only; blocks owner/cafe-staff or unauthorized super_admin escalation.
 */
export async function invitePlatformUser({ actor, body = {} }) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : '';

  if (!name || name.length > 120) {
    throw createPlatformError('Name is required (1–120 characters).', 400);
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw createPlatformError('A valid email address is required.', 400);
  }

  if (['owner', 'manager', 'kitchen', 'waiter'].includes(role)) {
    throw createPlatformError('Platform invitations cannot assign cafe-level roles.', 403);
  }
  if (role === 'super_admin') {
    throw createPlatformError(
      'Cannot invite super_admin accounts via standard user invitations.',
      403
    );
  }
  if (role !== 'support_admin') {
    throw createPlatformError('Invalid platform role. Allowed role: support_admin.', 400);
  }

  const existing = await User.findOne({ email, cafeId: null });
  if (existing) {
    throw createPlatformError('A platform user with this email already exists.', 409);
  }

  const { rawToken, tokenHash } = User.generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const created = await User.create({
    name,
    email,
    role: 'support_admin',
    cafeId: null,
    status: 'Invite pending',
    inviteTokenHash: tokenHash,
    inviteExpiresAt,
  });

  await recordPlatformAudit({
    user: actor,
    action: 'platform.user.invited',
    event: `Invited platform user ${created.email} (${created.role})`,
  });

  const delivery = await deliverInviteEmail({
    user: created,
    rawToken,
    expiresAt: inviteExpiresAt,
    workspaceName: 'the CafeFlow platform team',
    inviterName: actor?.name,
  });

  return {
    user: formatPlatformUser(created),
    ...delivery,
    inviteToken: rawToken,
    inviteExpiresAt,
  };
}

/**
 * PATCH /api/platform/users/:userId/status (super_admin only)
 */
export async function updatePlatformUserStatus({ actor, userId, body = {} }) {
  const targetId = toObjectId(userId, 'userId');
  const status = typeof body.status === 'string' ? body.status.trim() : '';

  if (!['Active', 'Suspended'].includes(status)) {
    throw createPlatformError('Invalid user status. Allowed values: Active, Suspended.', 400);
  }

  const target = await User.findById(targetId)
    .select('+activeSessions')
    .populate('cafeId', '_id name slug');
  if (!target) {
    throw createPlatformError('User not found.', 404);
  }

  if (String(target._id) === String(actor._id)) {
    throw createPlatformError('You cannot suspend or modify your own account status.', 403);
  }

  if (target.role === 'super_admin') {
    throw createPlatformError(
      'Protected super_admin accounts cannot be modified through ordinary user endpoints.',
      403
    );
  }

  if (target.status === 'Invite pending') {
    throw createPlatformError('Cannot change status while invitation is pending acceptance.', 409);
  }

  const prevStatus = target.status;
  target.status = status;
  if (status === 'Suspended') {
    target.revokeAllSessions();
  }
  await target.save();

  await recordPlatformAudit({
    user: actor,
    action: 'platform.user.status_updated',
    event: `Platform changed user ${target.email} status: ${prevStatus} -> ${status}`,
    cafeId: target.cafeId?._id || target.cafeId || null,
    workspaceName: target.cafeId?.name || 'CafeFlow',
    previousStatus: prevStatus,
    newStatus: status,
  });

  return { user: formatPlatformUser(target) };
}
