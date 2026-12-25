import { PAYMENT_METHOD_OPTIONS, UPI_VPA_PATTERN } from '../../utils/paymentOptions.js';
import { Asset } from '../../models/Asset.js';
import { Cafe } from '../../models/Cafe.js';
import { Category } from '../../models/Category.js';
import { Order } from '../../models/Order.js';
import { Table } from '../../models/Table.js';
import { User } from '../../models/User.js';
import { formatBranding } from '../brandingService.js';
import { getLoyaltyConfig } from '../loyaltyService.js';
import { isMessagingConfigured } from '../notificationService.js';
import { LoyaltyAccount } from '../../models/LoyaltyAccount.js';
import { isValidIanaTimezone, resolveIanaTimezone } from '../../utils/timezone.js';
import {
  ELIGIBLE_REVENUE_FILTER,
  createAdminError,
  parseDateRangeInTimezone,
  recordAdminAudit,
  toObjectId,
} from './adminHelpers.js';
import { computeEligibleRevenueForMatch } from './adminOperationsService.js';
import { emitCafeSettingsUpdated } from '../../socket/socketEvents.js';
import { getCafeBasics } from '../../utils/cafeBasics.js';
import { deliverInviteEmail } from '../inviteEmailService.js';

const INVITABLE_STAFF_ROLES = ['manager', 'kitchen', 'waiter'];
const ASSIGNABLE_STAFF_ROLES = ['manager', 'kitchen', 'waiter'];
const STAFF_STATUSES = ['Active', 'On shift', 'Off shift', 'Invite pending', 'Suspended'];

function formatStaffMember(userDoc) {
  return {
    id: userDoc._id.toString(),
    name: userDoc.name,
    email: userDoc.email,
    role: userDoc.role,
    status: userDoc.status,
    shiftDetails: userDoc.shiftDetails || { floor: '', shiftHours: '' },
    lastLoginAt: userDoc.lastLoginAt || null,
    createdAt: userDoc.createdAt,
  };
}

// ─── STAFF MANAGEMENT ─────────────────────────────────────────────────────────

export async function listAdminStaff({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const members = await User.find({ cafeId: cafeObjectId }).sort({ createdAt: 1 });

  let managers = 0;
  let kitchen = 0;
  let waiters = 0;

  for (const m of members) {
    if (m.role === 'owner' || m.role === 'manager') managers += 1;
    else if (m.role === 'kitchen') kitchen += 1;
    else if (m.role === 'waiter') waiters += 1;
  }

  return {
    staff: members.map(formatStaffMember),
    counts: { managers, kitchen, waiters },
  };
}

export async function inviteCafeStaff({ cafeId, workspaceName, actor, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : '';

  if (!name || name.length > 120) {
    throw createAdminError('Staff name is required (1–120 characters).', 400);
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw createAdminError('A valid email address is required.', 400);
  }

  if (['owner', 'super_admin', 'support_admin'].includes(role)) {
    throw createAdminError('Owner and platform roles cannot be assigned via invitations.', 403);
  }
  if (!INVITABLE_STAFF_ROLES.includes(role)) {
    throw createAdminError(
      `Invalid staff role "${role}". Allowed: ${INVITABLE_STAFF_ROLES.join(', ')}.`,
      400
    );
  }

  if (actor.role === 'manager' && role === 'manager') {
    throw createAdminError('Only cafe owners can invite managers.', 403);
  }

  const existing = await User.findOne({ email, cafeId: cafeObjectId });
  if (existing) {
    throw createAdminError('A staff member with this email already exists in your cafe.', 409);
  }

  const { rawToken, tokenHash } = User.generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const created = await User.create({
    name,
    email,
    role,
    cafeId: cafeObjectId,
    status: 'Invite pending',
    shiftDetails: {
      floor: typeof body.floor === 'string' ? body.floor.trim() : '',
      shiftHours: typeof body.shiftHours === 'string' ? body.shiftHours.trim() : '',
    },
    inviteTokenHash: tokenHash,
    inviteExpiresAt,
  });

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user: actor,
    action: 'admin.staff.invited',
    event: `Invited ${created.email} as ${created.role}`,
  });

  const delivery = await deliverInviteEmail({
    user: created,
    rawToken,
    expiresAt: inviteExpiresAt,
    workspaceName,
    inviterName: actor?.name,
  });

  return {
    staff: formatStaffMember(created),
    ...delivery,
    // Still returned so the owner can copy the link if the email doesn't arrive
    inviteToken: rawToken,
    inviteExpiresAt,
  };
}

/**
 * POST /api/admin/staff/:userId/invitation/resend
 * A fresh link (the old one stops working) for staff who haven't accepted yet, emailed again.
 */
export async function resendCafeStaffInvite({ cafeId, workspaceName, actor, userId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const target = await User.findOne({ _id: toObjectId(userId, 'userId'), cafeId: cafeObjectId });
  if (!target) throw createAdminError('Staff member not found.', 404);
  if (target.status !== 'Invite pending') {
    throw createAdminError('This person has already accepted their invitation.', 409);
  }
  if (actor.role === 'manager' && target.role === 'manager') {
    throw createAdminError('Only cafe owners can manage manager invitations.', 403);
  }

  const { rawToken, tokenHash } = User.generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  await User.updateOne(
    { _id: target._id },
    { $set: { inviteTokenHash: tokenHash, inviteExpiresAt } }
  );

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user: actor,
    action: 'admin.staff.invite_resent',
    event: `Sent a new invitation to ${target.email}`,
  });

  const delivery = await deliverInviteEmail({
    user: target,
    rawToken,
    expiresAt: inviteExpiresAt,
    workspaceName,
    inviterName: actor?.name,
  });

  return {
    staff: formatStaffMember(target),
    ...delivery,
    inviteToken: rawToken,
    inviteExpiresAt,
  };
}

function assertStaffMutationAllowed(actor, target) {
  if (String(target._id) === String(actor._id)) {
    throw createAdminError('You cannot modify your own role or account status.', 403);
  }
  if (target.role === 'owner') {
    throw createAdminError('Cafe owner accounts cannot be modified via staff management.', 403);
  }
  if (actor.role === 'manager' && target.role === 'manager') {
    throw createAdminError('Managers cannot modify owner or other manager accounts.', 403);
  }
}

export async function updateAdminStaffMember({ cafeId, workspaceName, actor, userId, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const targetObjectId = toObjectId(userId, 'userId');

  const target = await User.findOne({ _id: targetObjectId, cafeId: cafeObjectId }).select(
    '+activeSessions'
  );
  if (!target) {
    throw createAdminError('Staff member not found.', 404);
  }

  assertStaffMutationAllowed(actor, target);

  if (body.role !== undefined) {
    const nextRole = String(body.role || '').trim().toLowerCase();
    if (['owner', 'super_admin', 'support_admin'].includes(nextRole)) {
      throw createAdminError('Cannot promote or assign owner or platform roles.', 403);
    }
    if (!ASSIGNABLE_STAFF_ROLES.includes(nextRole)) {
      throw createAdminError(`Invalid staff role "${nextRole}".`, 400);
    }
    if (actor.role === 'manager' && nextRole === 'manager') {
      throw createAdminError('Only cafe owners can promote staff to manager.', 403);
    }
    target.role = nextRole;
  }

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 120) {
      throw createAdminError('Staff name must be 1–120 characters.', 400);
    }
    target.name = cleanName;
  }

  if (body.shiftDetails && typeof body.shiftDetails === 'object') {
    target.shiftDetails = {
      floor:
        body.shiftDetails.floor !== undefined
          ? String(body.shiftDetails.floor || '').trim()
          : target.shiftDetails?.floor || '',
      shiftHours:
        body.shiftDetails.shiftHours !== undefined
          ? String(body.shiftDetails.shiftHours || '').trim()
          : target.shiftDetails?.shiftHours || '',
    };
  }

  await target.save();

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user: actor,
    action: 'admin.staff.updated',
    event: `Updated staff member ${target.email}`,
  });

  return { staff: formatStaffMember(target) };
}

export async function updateAdminStaffStatus({
  cafeId,
  workspaceName,
  actor,
  userId,
  status,
}) {
  if (!STAFF_STATUSES.includes(status) || status === 'Invite pending') {
    throw createAdminError(
      'Invalid target staff status. Allowed: Active, On shift, Off shift, Suspended.',
      400
    );
  }

  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const targetObjectId = toObjectId(userId, 'userId');

  const target = await User.findOne({ _id: targetObjectId, cafeId: cafeObjectId }).select(
    '+activeSessions'
  );
  if (!target) {
    throw createAdminError('Staff member not found.', 404);
  }

  assertStaffMutationAllowed(actor, target);

  const prevStatus = target.status;
  target.status = status;
  if (status === 'Suspended') {
    target.revokeAllSessions();
  }
  await target.save();

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user: actor,
    action: 'admin.staff.status_updated',
    event: `Changed staff status for ${target.email}: ${prevStatus} -> ${status}`,
    previousStatus: prevStatus,
    newStatus: status,
  });

  return { staff: formatStaffMember(target) };
}

// ─── REPORTING APIs ───────────────────────────────────────────────────────────

function formatOverviewCsv(overview) {
  const lines = [
    'metric,value',
    `timezone,${overview.timezone}`,
    `startDate,${overview.startDate}`,
    `endDate,${overview.endDate}`,
    `netSalesPaise,${overview.summary.netSalesPaise}`,
    `ordersCount,${overview.summary.ordersCount}`,
    `averageOrderValuePaise,${overview.summary.averageOrderValuePaise}`,
    '',
    'date,ordersCount,netSalesPaise',
    ...overview.dailyBreakdown.map(
      (row) => `${row.date},${row.ordersCount},${row.netSalesPaise}`
    ),
  ];
  return lines.join('\n');
}

export async function getAdminReportsOverview({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const revSummary = await computeEligibleRevenueForMatch(cafeObjectId, {
    createdAt: { $gte: start, $lte: end },
  });

  const netSalesPaise = revSummary.revenuePaise;
  const ordersCount = revSummary.orderCount;
  const averageOrderValuePaise = ordersCount > 0 ? Math.round(netSalesPaise / ordersCount) : 0;

  // Daily breakdown in cafe timezone
  const dailyMap = new Map();
  for (const ord of revSummary.orders) {
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(ord.createdAt);
    const refunded = revSummary.refundByOrderId?.get(ord._id.toString()) || 0;
    const net = Math.max(0, ord.totalPaise - refunded);
    const cur = dailyMap.get(dayKey) || { date: dayKey, ordersCount: 0, netSalesPaise: 0 };
    cur.ordersCount += 1;
    cur.netSalesPaise += net;
    dailyMap.set(dayKey, cur);
  }

  const dailyBreakdown = Array.from(dailyMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  // Category breakdown from MenuItem -> Category join
  const categoryAgg = await Order.aggregate([
    {
      $match: {
        cafeId: cafeObjectId,
        createdAt: { $gte: start, $lte: end },
        ...ELIGIBLE_REVENUE_FILTER,
      },
    },
    { $unwind: '$items' },
    {
      $lookup: {
        from: 'menuitems',
        localField: 'items.menuItemId',
        foreignField: '_id',
        as: 'menuItemDoc',
      },
    },
    { $unwind: { path: '$menuItemDoc', preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: '$menuItemDoc.categoryId',
        unitsSold: { $sum: '$items.quantity' },
        grossSalesPaise: { $sum: '$items.lineTotalPaise' },
      },
    },
    { $sort: { grossSalesPaise: -1 } },
  ]);

  const categories = await Category.find({ cafeId: cafeObjectId }).select('_id name');
  const catNameMap = new Map(categories.map((c) => [c._id.toString(), c.name]));

  const salesByCategory = categoryAgg.map((row) => ({
    categoryId: row._id ? row._id.toString() : null,
    categoryName: row._id ? catNameMap.get(row._id.toString()) || 'Uncategorized' : 'Uncategorized',
    unitsSold: row.unitsSold,
    grossSalesPaise: row.grossSalesPaise,
  }));

  const payload = {
    timezone: timeZone,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    summary: {
      netSalesPaise,
      ordersCount,
      averageOrderValuePaise,
    },
    salesByCategory,
    dailyBreakdown,
  };

  if (query.format === 'csv') {
    return { csv: formatOverviewCsv(payload), overview: payload };
  }

  return payload;
}

export async function getAdminRevenueReport({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);
  const groupBy = query.groupBy === 'hour' ? 'hour' : 'day';

  const revSummary = await computeEligibleRevenueForMatch(cafeObjectId, {
    createdAt: { $gte: start, $lte: end },
  });

  const bucketMap = new Map();
  for (const ord of revSummary.orders) {
    const key =
      groupBy === 'hour'
        ? new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: true })
            .format(ord.createdAt)
            .toLowerCase()
            .replace(/\s+/g, '')
        : new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(ord.createdAt);

    const refunded = revSummary.refundByOrderId?.get(ord._id.toString()) || 0;
    const net = Math.max(0, ord.totalPaise - refunded);
    const cur = bucketMap.get(key) || { bucket: key, revenuePaise: 0, ordersCount: 0 };
    cur.revenuePaise += net;
    cur.ordersCount += 1;
    bucketMap.set(key, cur);
  }

  return {
    timezone: timeZone,
    groupBy,
    totalRevenuePaise: revSummary.revenuePaise,
    ordersCount: revSummary.orderCount,
    series: Array.from(bucketMap.values()),
  };
}

export async function getAdminOrdersReport({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const [agg, totalTables, occupiedTables] = await Promise.all([
    Order.aggregate([
      { $match: { cafeId: cafeObjectId, createdAt: { $gte: start, $lte: end } } },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          byPaymentMethod: [{ $group: { _id: '$paymentMethod', count: { $sum: 1 } } }],
        },
      },
    ]),
    Table.countDocuments({ cafeId: cafeObjectId }),
    Table.countDocuments({ cafeId: cafeObjectId, status: 'Occupied' }),
  ]);

  const byStatus = {};
  for (const r of agg[0]?.byStatus || []) byStatus[r._id] = r.count;

  const byPaymentMethod = {};
  for (const r of agg[0]?.byPaymentMethod || []) byPaymentMethod[r._id] = r.count;

  return {
    timezone: timeZone,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    byStatus,
    byPaymentMethod,
    tableUtilization: {
      totalTables,
      occupiedTables,
      availableTables: Math.max(0, totalTables - occupiedTables),
    },
  };
}

export async function getAdminPopularItemsReport({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const rawLimit = query.limit === undefined ? 10 : Number(query.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw createAdminError('limit must be an integer between 1 and 50.', 400);
  }

  const items = await Order.aggregate([
    {
      $match: {
        cafeId: cafeObjectId,
        createdAt: { $gte: start, $lte: end },
        ...ELIGIBLE_REVENUE_FILTER,
      },
    },
    { $unwind: '$items' },
    {
      $group: {
        _id: '$items.nameSnapshot',
        unitsSold: { $sum: '$items.quantity' },
        grossRevenuePaise: { $sum: '$items.lineTotalPaise' },
      },
    },
    { $sort: { unitsSold: -1, grossRevenuePaise: -1 } },
    { $limit: rawLimit },
  ]);

  return {
    timezone: timeZone,
    items: items.map((row) => ({
      name: row._id,
      unitsSold: row.unitsSold,
      grossRevenuePaise: row.grossRevenuePaise,
    })),
  };
}

// ─── CAFE SETTINGS APIs ───────────────────────────────────────────────────────

function formatCafeSettings(cafe) {
  return {
    profile: {
      name: cafe.name,
      slug: cafe.slug,
      publicUrl: cafe.publicUrl || '',
      contactEmail: cafe.contactEmail,
      phone: cafe.phone || '',
      location: cafe.location || '',
      address: cafe.address || '',
      timezone: cafe.timezone,
      resolvedTimezone: resolveIanaTimezone(cafe.timezone),
      wifiName: cafe.wifiName || '',
      openUntilLabel: cafe.openUntilLabel || '',
    },
    businessHours: cafe.businessHours || { weekday: '', weekend: '' },
    preferences: cafe.preferences || {},
    upi: {
      enabled: Boolean(cafe.upi?.enabled),
      vpa: cafe.upi?.vpa || '',
      payeeName: cafe.upi?.payeeName || '',
      qrUrl: cafe.upi?.qrAssetId ? `/api/assets/${cafe.upi.qrAssetId.toString()}` : '',
    },
    taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
    branding: formatBranding(cafe),
    loyalty: getLoyaltyConfig(cafe),
    notifications: {
      whatsappEnabled: Boolean(cafe.notifications?.whatsappEnabled),
      smsEnabled: Boolean(cafe.notifications?.smsEnabled),
      whatsappConfigured: isMessagingConfigured('whatsapp'),
      smsConfigured: isMessagingConfigured('sms'),
    },
  };
}

export async function updateAdminLoyaltySettings({ cafeId, user, body = {} }) {
  const cafe = await Cafe.findById(toObjectId(cafeId, 'cafeId'));
  if (!cafe) throw createAdminError('Cafe not found.', 404);
  if (!cafe.loyalty) cafe.loyalty = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw createAdminError('enabled must be a boolean.', 400);
    cafe.loyalty.enabled = body.enabled;
  }
  const ranges = {
    pointsPer100Rupees: [0, 100],
    minRedeemPoints: [1, 100000],
    maxRedeemPercent: [1, 100],
  };
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (body[key] === undefined) continue;
    const n = Number(body[key]);
    if (!Number.isInteger(n) || n < min || n > max) {
      throw createAdminError(`${key} must be a whole number between ${min} and ${max}.`, 400);
    }
    cafe.loyalty[key] = n;
  }
  cafe.markModified('loyalty');
  await cafe.save();
  await recordAdminAudit({ cafeId, workspaceName: cafe.name, user, action: 'admin.settings.loyalty_updated', event: 'Updated loyalty programme' });
  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminNotificationSettings({ cafeId, user, body = {} }) {
  const cafe = await Cafe.findById(toObjectId(cafeId, 'cafeId'));
  if (!cafe) throw createAdminError('Cafe not found.', 404);
  if (!cafe.notifications) cafe.notifications = {};
  let changed = 0;
  for (const key of ['whatsappEnabled', 'smsEnabled']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') throw createAdminError(`${key} must be a boolean.`, 400);
    cafe.notifications[key] = body[key];
    changed += 1;
  }
  if (!changed) throw createAdminError('Send whatsappEnabled and/or smsEnabled.', 400);
  cafe.markModified('notifications');
  await cafe.save();
  await recordAdminAudit({ cafeId, workspaceName: cafe.name, user, action: 'admin.settings.notifications_updated', event: 'Updated guest message settings' });
  return { settings: formatCafeSettings(cafe) };
}

export async function listAdminLoyaltyMembers({ cafeId, query = {} }) {
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const members = await LoyaltyAccount.find({ cafeId: toObjectId(cafeId, 'cafeId') })
    .sort({ lifetimePoints: -1 })
    .limit(limit);
  const total = await LoyaltyAccount.countDocuments({ cafeId: toObjectId(cafeId, 'cafeId') });
  return {
    total,
    members: members.map((m) => ({
      id: m._id.toString(),
      // Only the last 4 digits are shown to staff
      phoneMasked: `•••• ${m.phone.slice(-4)}`,
      name: m.name || '',
      pointsBalance: m.pointsBalance,
      lifetimePoints: m.lifetimePoints,
      visits: m.visits,
      lastVisitAt: m.lastVisitAt,
    })),
  };
}

export async function getAdminSettings({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }
  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminProfileSettings({ cafeId, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  if (body.name !== undefined) {
    const clean = typeof body.name === 'string' ? body.name.trim() : '';
    if (!clean || clean.length > 120) {
      throw createAdminError('Cafe name must be 1–120 characters.', 400);
    }
    cafe.name = clean;
  }

  if (body.contactEmail !== undefined) {
    const email = typeof body.contactEmail === 'string' ? body.contactEmail.trim().toLowerCase() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw createAdminError('A valid contactEmail is required.', 400);
    }
    cafe.contactEmail = email;
  }

  if (body.timezone !== undefined) {
    if (!isValidIanaTimezone(body.timezone)) {
      throw createAdminError(`Invalid IANA timezone "${body.timezone}".`, 400);
    }
    cafe.timezone = String(body.timezone).trim();
  }

  if (body.publicUrl !== undefined) cafe.publicUrl = String(body.publicUrl || '').trim();
  if (body.phone !== undefined) cafe.phone = String(body.phone || '').trim();
  if (body.location !== undefined) cafe.location = String(body.location || '').trim();
  if (body.address !== undefined) cafe.address = String(body.address || '').trim();
  if (body.wifiName !== undefined) cafe.wifiName = String(body.wifiName || '').trim();
  if (body.openUntilLabel !== undefined) cafe.openUntilLabel = String(body.openUntilLabel || '').trim();

  await cafe.save();

  await recordAdminAudit({
    cafeId,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.profile_updated',
    event: 'Updated cafe profile settings',
  });

  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminBusinessHours({ cafeId, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  if (body.weekday !== undefined) {
    const weekday = typeof body.weekday === 'string' ? body.weekday.trim() : '';
    if (!weekday) throw createAdminError('weekday business hours cannot be empty.', 400);
    cafe.businessHours.weekday = weekday;
  }

  if (body.weekend !== undefined) {
    const weekend = typeof body.weekend === 'string' ? body.weekend.trim() : '';
    if (!weekend) throw createAdminError('weekend business hours cannot be empty.', 400);
    cafe.businessHours.weekend = weekend;
  }

  await cafe.save();

  await recordAdminAudit({
    cafeId,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.business_hours_updated',
    event: 'Updated cafe business hours',
  });

  return { settings: formatCafeSettings(cafe) };
}

const ALLOWED_PREFERENCE_KEYS = [
  'acceptNewOrders',
  'acceptOrdersOutsideHours',
  'tableService',
  'guestCheckout',
  'requireCustomerDetails',
  'payBeforeCooking',
  'kitchenAutoAccept',
  'soundAlerts',
  'dailySummary',
];

/** Validates and stores the cafe's own UPI ID for direct guest payments. */
async function applyUpiSettings(cafe, upi) {
  if (!upi || typeof upi !== 'object' || Array.isArray(upi)) {
    throw createAdminError('upi must be an object.', 400);
  }
  if (!cafe.upi) cafe.upi = {};
  const next = {
    enabled: upi.enabled === undefined ? Boolean(cafe.upi.enabled) : upi.enabled,
    vpa: upi.vpa === undefined ? cafe.upi.vpa || '' : upi.vpa,
    payeeName: upi.payeeName === undefined ? cafe.upi.payeeName || '' : upi.payeeName,
  };
  if (typeof next.enabled !== 'boolean') throw createAdminError('upi.enabled must be a boolean.', 400);
  if (typeof next.vpa !== 'string' || typeof next.payeeName !== 'string') {
    throw createAdminError('UPI ID and name must be text.', 400);
  }
  next.vpa = next.vpa.trim().toLowerCase();
  next.payeeName = next.payeeName.trim();
  if (next.vpa && !UPI_VPA_PATTERN.test(next.vpa)) {
    throw createAdminError('Enter a valid UPI ID, like yourcafe@okaxis.', 400);
  }
  if (next.payeeName.length > 60) throw createAdminError('UPI name must be 60 characters or fewer.', 400);
  if (next.enabled && !next.vpa) throw createAdminError('Add your UPI ID before turning on UPI payments.', 400);
  cafe.upi.enabled = next.enabled;
  cafe.upi.vpa = next.vpa;
  cafe.upi.payeeName = next.payeeName;
  if (upi.qrAssetId !== undefined) {
    if (upi.qrAssetId === null || upi.qrAssetId === '') {
      cafe.upi.qrAssetId = null;
    } else {
      const assetId = toObjectId(upi.qrAssetId, 'upi.qrAssetId');
      const asset = await Asset.findOne({ _id: assetId, cafeId: cafe._id, kind: 'upi_qr' }).select('_id');
      if (!asset) throw createAdminError('UPI QR image not found. Upload it again.', 400);
      cafe.upi.qrAssetId = asset._id;
    }
  }
  return 1;
}

export async function updateAdminPreferences({ cafeId, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  let updatedCount = 0;
  for (const key of ALLOWED_PREFERENCE_KEYS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') {
        throw createAdminError(`Preference "${key}" must be a boolean.`, 400);
      }
      cafe.preferences[key] = body[key];
      updatedCount += 1;
    }
  }

  if (body.paymentMethods !== undefined) {
    if (!PAYMENT_METHOD_OPTIONS.includes(body.paymentMethods)) {
      throw createAdminError(
        `paymentMethods must be one of: ${PAYMENT_METHOD_OPTIONS.join(', ')}.`,
        400
      );
    }
    cafe.preferences.paymentMethods = body.paymentMethods;
    updatedCount += 1;
  }

  if (body.upi !== undefined) {
    updatedCount += await applyUpiSettings(cafe, body.upi);
  }

  if (updatedCount === 0) {
    throw createAdminError('At least one valid preference field is required.', 400);
  }

  await cafe.save();
  emitCafeSettingsUpdated({ cafeId: cafe._id });

  await recordAdminAudit({
    cafeId,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.preferences_updated',
    event: 'Updated cafe ordering preferences',
  });

  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminTaxSettings({ cafeId, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const taxRateBps = Number(body.taxRateBps);
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 5000) {
    throw createAdminError('taxRateBps must be an integer between 0 and 5000 (0%–50%).', 400);
  }

  cafe.taxRateBps = taxRateBps;
  await cafe.save();

  await recordAdminAudit({
    cafeId,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.tax_updated',
    event: `Updated cafe taxRateBps to ${taxRateBps}`,
  });

  return { settings: formatCafeSettings(cafe) };
}
