import { prisma, withTransaction } from '../../config/db.js';
import { deliverInviteEmail } from '../inviteEmailService.js';
import { generateRandomToken } from '../../models/User.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import {
  createPlatformError,
  isSensitivePlatformAction,
  parsePagination,
  recordPlatformAudit,
  toObjectId,
} from './platformHelpers.js';
import { disconnectStaffSockets, emitPlatformCafeStatusUpdated } from '../../socket/socketEvents.js';

const ALLOWED_CAFE_TRANSITIONS = Object.freeze({
  Active: ['Suspended'],
  Trial: ['Active', 'Suspended'],
  'Past due': ['Active', 'Suspended'],
  Suspended: ['Active'],
});

const SUPPORT_VISIBLE_USER_ROLES = ['owner', 'manager', 'kitchen', 'waiter', 'support_admin'];

export function computeVerifiedRefundPaise(payment) {
  const gross = payment.amountPaise || 0;
  const raw = payment.refundedAmountPaise || 0;
  if (payment.status === 'refunded') {
    return raw > 0 ? raw : gross;
  }
  return Math.min(gross, raw);
}

export async function aggregateCapturedPayments(extraWhere = {}) {
  const rows = await prisma.payment.findMany({
    where: {
      status: { in: ['captured', 'partially_refunded', 'refunded'] },
      ...extraWhere,
    },
    select: {
      orderId: true,
      amountPaise: true,
      status: true,
      refundedAmountPaise: true,
    },
  });

  const byOrder = new Map();
  for (const row of rows) {
    const key = String(row.orderId);
    if (!byOrder.has(key)) byOrder.set(key, row);
  }

  let capturedCount = 0;
  let grossCapturedPaise = 0;
  let verifiedRefundedPaise = 0;

  for (const p of byOrder.values()) {
    capturedCount += 1;
    grossCapturedPaise += p.amountPaise || 0;
    verifiedRefundedPaise += computeVerifiedRefundPaise(p);
  }

  return {
    capturedCount,
    grossCapturedPaise,
    verifiedRefundedPaise,
    netCapturedPaise: Math.max(0, grossCapturedPaise - verifiedRefundedPaise),
  };
}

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
    prisma.cafe.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.user.count(),
    prisma.user.count({ where: { status: { in: ['Active', 'On shift', 'Off shift'] } } }),
    prisma.order.count(),
    prisma.order.count({ where: { createdAt: { gte: todayStart, lte: todayEnd } } }),
    prisma.subscription.groupBy({ by: ['planId'], _count: { _all: true } }),
    prisma.cafe.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, name: true, slug: true, status: true, location: true, createdAt: true },
    }),
    prisma.securityEvent.findMany({ orderBy: { occurredAt: 'desc' }, take: 15 }),
  ]);

  const cafeCounts = { Active: 0, Suspended: 0, Trial: 0, 'Past due': 0 };
  let totalCafes = 0;
  for (const row of cafeStatusAgg) {
    cafeCounts[row.status] = row._count._all;
    totalCafes += row._count._all;
  }

  const plans = await prisma.subscriptionPlan.findMany({
    select: { id: true, name: true, slug: true, monthlyPricePaise: true },
  });
  const planMap = new Map(plans.map((p) => [String(p.id), p]));
  const subscriptionsByPlan = subByPlanAgg.map((row) => {
    const plan = row.planId ? planMap.get(String(row.planId)) : null;
    return {
      planId: row.planId ? String(row.planId) : null,
      planName: plan?.name || 'Unknown',
      planSlug: plan?.slug || '',
      count: row._count._all,
    };
  });

  const visibleEvents = (isSuperAdmin
    ? recentEventsRaw
    : recentEventsRaw.filter((e) => !isSensitivePlatformAction(e.action))
  )
    .slice(0, 10)
    .map((e) => ({
      id: e.id,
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
      id: c.id,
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
      aggregateCapturedPayments({ capturedAt: { gte: todayStart, lte: todayEnd } }),
    ]);
    response.totalCapturedVolume = totalVol;
    response.todaysCapturedVolume = todayVol;
  }

  return response;
}

export async function listPlatformCafes({ query = {} }) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const where = {};

  if (query.search && String(query.search).trim() !== '') {
    const term = String(query.search).trim();
    where.OR = [
      { name: { contains: term, mode: 'insensitive' } },
      { slug: { contains: term, mode: 'insensitive' } },
    ];
  }

  if (query.status && String(query.status).trim() !== '') {
    const status = String(query.status).trim();
    if (!['Active', 'Trial', 'Past due', 'Suspended'].includes(status)) {
      throw createPlatformError(`Invalid cafe status filter "${status}".`, 400);
    }
    where.status = status;
  }

  if (query.subscriptionStatus || query.planSlug) {
    const subWhere = {};
    if (query.subscriptionStatus) {
      subWhere.status = String(query.subscriptionStatus).trim();
    }
    if (query.planSlug) {
      const plan = await prisma.subscriptionPlan.findUnique({
        where: { slug: String(query.planSlug).trim().toLowerCase() },
        select: { id: true },
      });
      if (!plan) {
        return {
          cafes: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        };
      }
      subWhere.planId = plan.id;
    }
    where.subscription = { is: subWhere };
  }

  const sortDir = query.sort === 'oldest' ? 'asc' : 'desc';

  const [cafes, total] = await Promise.all([
    prisma.cafe.findMany({
      where,
      orderBy: { createdAt: sortDir },
      skip,
      take: limit,
      include: {
        subscription: {
          include: {
            plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true } },
          },
        },
        _count: { select: { users: true, orders: true } },
      },
    }),
    prisma.cafe.count({ where }),
  ]);

  return {
    cafes: cafes.map((cafe) => {
      const sub = cafe.subscription || null;
      const plan = sub?.plan || null;
      return {
        id: cafe.id,
        name: cafe.name,
        slug: cafe.slug,
        status: cafe.status,
        contactEmail: cafe.contactEmail,
        location: cafe.location || '',
        registeredAt: cafe.createdAt,
        subscription: sub
          ? {
              id: sub.id,
              status: sub.status,
              planName: plan?.name || null,
              planSlug: plan?.slug || null,
              renewalDate: sub.renewalDate,
            }
          : null,
        userCount: cafe._count?.users || 0,
        orderCount: cafe._count?.orders || 0,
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
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({
    where: { id: cafeUuid },
    include: {
      subscription: {
        include: {
          plan: { select: { id: true, name: true, slug: true, monthlyPricePaise: true } },
        },
      },
    },
  });

  if (!cafe) {
    throw createPlatformError('Cafe not found.', 404);
  }

  const [staffCount, orderCount, recentEvents] = await Promise.all([
    prisma.user.count({ where: { cafeId: cafe.id } }),
    prisma.order.count({ where: { cafeId: cafe.id } }),
    prisma.securityEvent.findMany({
      where: { cafeId: cafe.id },
      orderBy: { occurredAt: 'desc' },
      take: 10,
    }),
  ]);

  const sub = cafe.subscription || null;

  return {
    cafe: {
      id: cafe.id,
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
            id: sub.id,
            status: sub.status,
            planName: sub.plan?.name || null,
            planSlug: sub.plan?.slug || null,
            monthlyPricePaise: sub.plan?.monthlyPricePaise ?? null,
            startDate: sub.startDate,
            renewalDate: sub.renewalDate,
          }
        : null,
      staffCount,
      orderCount,
      recentActivity: recentEvents.map((e) => ({
        id: e.id,
        event: e.event,
        action: e.action || '',
        occurredAt: e.occurredAt,
      })),
    },
  };
}

export async function updatePlatformCafeStatus({ cafeId, actor, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

  if (!['Active', 'Suspended'].includes(nextStatus)) {
    throw createPlatformError(
      'Invalid target cafe status. Allowed platform transitions target Active or Suspended.',
      400
    );
  }

  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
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
  let updatedCafe = cafe;

  await withTransaction(async (tx) => {
    const updateData =
      nextStatus === 'Suspended'
        ? { status: nextStatus, suspensionReason: reason, suspendedAt: new Date() }
        : { status: nextStatus, suspensionReason: '', suspendedAt: null };

    updatedCafe = await tx.cafe.update({ where: { id: cafe.id }, data: updateData });

    if (nextStatus === 'Suspended') {
      await tx.user.updateMany({
        where: { cafeId: cafe.id },
        data: { activeSessions: [], tokenVersion: { increment: 1 } },
      });
    }

    await recordPlatformAudit(
      {
        user: actor,
        action: 'platform.cafe.status_updated',
        event: `Platform changed cafe "${updatedCafe.name}" status: ${prevStatus} -> ${nextStatus}`,
        cafeId: updatedCafe.id,
        workspaceName: updatedCafe.name,
        previousStatus: prevStatus,
        newStatus: nextStatus,
      },
      tx
    );
  });

  if (nextStatus === 'Suspended') disconnectStaffSockets({ cafeId: updatedCafe.id });
  emitPlatformCafeStatusUpdated({ cafe: updatedCafe });

  return getPlatformCafeDetails({ cafeId: updatedCafe.id });
}

function formatPlatformUser(userDoc, { restricted = false } = {}) {
  const cafe = userDoc.cafe || null;
  const out = {
    id: String(userDoc.id || userDoc._id),
    name: userDoc.name,
    email: userDoc.email,
    role: userDoc.role,
    cafeId: cafe ? cafe.id : userDoc.cafeId ? String(userDoc.cafeId) : null,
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
  const where = {};

  if (restricted) {
    where.role = { in: SUPPORT_VISIBLE_USER_ROLES };
  }

  if (query.role && String(query.role).trim() !== '') {
    const role = String(query.role).trim().toLowerCase();
    if (restricted && role === 'super_admin') {
      throw createPlatformError('Access denied for super_admin user records.', 403);
    }
    where.role = role;
  }

  if (query.status && String(query.status).trim() !== '') {
    where.status = String(query.status).trim();
  }

  if (query.search && String(query.search).trim() !== '') {
    const term = String(query.search).trim();
    where.OR = [
      { name: { contains: term, mode: 'insensitive' } },
      { email: { contains: term, mode: 'insensitive' } },
    ];
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: { cafe: { select: { id: true, name: true, slug: true } } },
    }),
    prisma.user.count({ where }),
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

  const user = await prisma.user.findUnique({
    where: { id: targetId },
    include: { cafe: { select: { id: true, name: true, slug: true } } },
  });
  if (!user) {
    throw createPlatformError('User not found.', 404);
  }

  if (restricted && user.role === 'super_admin') {
    throw createPlatformError('Access denied: super_admin details are restricted.', 403);
  }

  return { user: formatPlatformUser(user, { restricted }) };
}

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

  const existing = await prisma.user.findFirst({
    where: { email, cafeId: null },
    select: { id: true },
  });
  if (existing) {
    throw createPlatformError('A platform user with this email already exists.', 409);
  }

  const { rawToken, tokenHash } = generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const created = await prisma.user.create({
    data: {
      name,
      email,
      role: 'support_admin',
      cafeId: null,
      status: 'Invite pending',
      inviteTokenHash: tokenHash,
      inviteExpiresAt,
    },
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

export async function updatePlatformUserStatus({ actor, userId, body = {} }) {
  const targetId = toObjectId(userId, 'userId');
  const status = typeof body.status === 'string' ? body.status.trim() : '';

  if (!['Active', 'Suspended'].includes(status)) {
    throw createPlatformError('Invalid user status. Allowed values: Active, Suspended.', 400);
  }

  const target = await prisma.user.findUnique({
    where: { id: targetId },
    include: { cafe: { select: { id: true, name: true, slug: true } } },
  });
  if (!target) {
    throw createPlatformError('User not found.', 404);
  }

  if (String(target.id) === String(actor.id || actor._id)) {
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
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: {
      status,
      ...(status === 'Suspended'
        ? { activeSessions: [], tokenVersion: { increment: 1 } }
        : {}),
    },
    include: { cafe: { select: { id: true, name: true, slug: true } } },
  });
  if (status === 'Suspended') disconnectStaffSockets({ userId: updated.id });

  await recordPlatformAudit({
    user: actor,
    action: 'platform.user.status_updated',
    event: `Platform changed user ${updated.email} status: ${prevStatus} -> ${status}`,
    cafeId: updated.cafe?.id || updated.cafeId || null,
    workspaceName: updated.cafe?.name || 'CafeFlow',
    previousStatus: prevStatus,
    newStatus: status,
  });

  return { user: formatPlatformUser(updated) };
}
