import { prisma } from '../../config/db.js';
import { getEnv } from '../../config/env.js';
import { generateRandomToken } from '../../models/User.js';
import {
  isGuestOnlinePaymentOn,
  PAYMENT_METHOD_OPTIONS,
  UPI_VPA_PATTERN,
} from '../../utils/paymentOptions.js';
import { formatBranding } from '../brandingService.js';
import { getLoyaltyConfig } from '../loyaltyService.js';
import { isMessagingConfigured } from '../notificationService.js';
import { isValidIanaTimezone, resolveIanaTimezone } from '../../utils/timezone.js';
import {
  createAdminError,
  isEligibleOrderRevenue,
  parseDateRangeInTimezone,
  recordAdminAudit,
  toObjectId,
} from './adminHelpers.js';
import { computeEligibleRevenueForMatch } from './adminOperationsService.js';
import { disconnectStaffSockets, emitCafeSettingsUpdated } from '../../socket/socketEvents.js';
import { getCafeBasics } from '../../utils/cafeBasics.js';
import { deliverInviteEmail } from '../inviteEmailService.js';
import { ORDER_TYPES } from '../orderService.js';
import { updateInvoiceSettings } from '../taxInvoiceService.js';
import { buildOverviewExcelBuffer, formatOverviewCsv } from './reportExportService.js';

const INVITABLE_STAFF_ROLES = ['manager', 'kitchen', 'waiter'];
const ASSIGNABLE_STAFF_ROLES = ['manager', 'kitchen', 'waiter'];
const STAFF_STATUSES = ['Active', 'On shift', 'Off shift', 'Invite pending', 'Suspended'];

function formatStaffMember(userDoc) {
  return {
    id: String(userDoc.id || userDoc._id),
    name: userDoc.name,
    email: userDoc.email,
    role: userDoc.role,
    status: userDoc.status,
    shiftDetails: userDoc.shiftDetails || { floor: '', shiftHours: '' },
    lastLoginAt: userDoc.lastLoginAt || null,
    createdAt: userDoc.createdAt,
  };
}

export async function listAdminStaff({ cafeId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const members = await prisma.user.findMany({
    where: { cafeId: cafeUuid },
    orderBy: { createdAt: 'asc' },
  });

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
  const cafeUuid = toObjectId(cafeId, 'cafeId');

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

  const existing = await prisma.user.findUnique({
    where: { email_cafeId: { email, cafeId: cafeUuid } },
    select: { id: true },
  });
  if (existing) {
    throw createAdminError('A staff member with this email already exists in your cafe.', 409);
  }

  const { rawToken, tokenHash } = generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const created = await prisma.user.create({
    data: {
      name,
      email,
      role,
      cafeId: cafeUuid,
      status: 'Invite pending',
      shiftDetails: {
        floor: typeof body.floor === 'string' ? body.floor.trim() : '',
        shiftHours: typeof body.shiftHours === 'string' ? body.shiftHours.trim() : '',
      },
      inviteTokenHash: tokenHash,
      inviteExpiresAt,
    },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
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
    inviteToken: rawToken,
    inviteExpiresAt,
  };
}

export async function resendCafeStaffInvite({ cafeId, workspaceName, actor, userId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const targetUuid = toObjectId(userId, 'userId');
  const target = await prisma.user.findFirst({ where: { id: targetUuid, cafeId: cafeUuid } });
  if (!target) throw createAdminError('Staff member not found.', 404);
  if (target.status !== 'Invite pending') {
    throw createAdminError('This person has already accepted their invitation.', 409);
  }
  if (actor.role === 'manager' && target.role === 'manager') {
    throw createAdminError('Only cafe owners can manage manager invitations.', 403);
  }

  const { rawToken, tokenHash } = generateRandomToken(32);
  const inviteExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  await prisma.user.update({
    where: { id: target.id },
    data: { inviteTokenHash: tokenHash, inviteExpiresAt },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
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
  if (String(target.id || target._id) === String(actor.id || actor._id)) {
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
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const targetUuid = toObjectId(userId, 'userId');

  const target = await prisma.user.findFirst({ where: { id: targetUuid, cafeId: cafeUuid } });
  if (!target) {
    throw createAdminError('Staff member not found.', 404);
  }

  assertStaffMutationAllowed(actor, target);

  const data = {};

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
    data.role = nextRole;
  }

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 120) {
      throw createAdminError('Staff name must be 1–120 characters.', 400);
    }
    data.name = cleanName;
  }

  if (body.shiftDetails && typeof body.shiftDetails === 'object') {
    data.shiftDetails = {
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

  const updated = await prisma.user.update({ where: { id: target.id }, data });
  // The old role's screen must stop getting live orders
  if (updated.role !== target.role) disconnectStaffSockets({ userId: updated.id });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user: actor,
    action: 'admin.staff.updated',
    event: `Updated staff member ${updated.email}`,
  });

  return { staff: formatStaffMember(updated) };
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

  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const targetUuid = toObjectId(userId, 'userId');

  const target = await prisma.user.findFirst({ where: { id: targetUuid, cafeId: cafeUuid } });
  if (!target) {
    throw createAdminError('Staff member not found.', 404);
  }

  assertStaffMutationAllowed(actor, target);

  const prevStatus = target.status;
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: {
      status,
      ...(status === 'Suspended'
        ? { activeSessions: [], tokenVersion: { increment: 1 } }
        : {}),
    },
  });
  if (status === 'Suspended') disconnectStaffSockets({ userId: updated.id });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user: actor,
    action: 'admin.staff.status_updated',
    event: `Changed staff status for ${updated.email}: ${prevStatus} -> ${status}`,
    previousStatus: prevStatus,
    newStatus: status,
  });

  return { staff: formatStaffMember(updated) };
}

// ─── REPORTING APIs ───────────────────────────────────────────────────────────

export async function getAdminReportsOverview({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const [revSummary, menuItems, categories] = await Promise.all([
    computeEligibleRevenueForMatch(cafeUuid, {
      createdAt: { gte: start, lte: end },
    }),
    prisma.menuItem.findMany({
      where: { cafeId: cafeUuid },
      select: { id: true, categoryId: true },
    }),
    prisma.category.findMany({
      where: { cafeId: cafeUuid },
      select: { id: true, name: true },
    }),
  ]);

  const netSalesPaise = revSummary.revenuePaise;
  const ordersCount = revSummary.orderCount;
  const averageOrderValuePaise = ordersCount > 0 ? Math.round(netSalesPaise / ordersCount) : 0;

  const dailyMap = new Map();
  for (const ord of revSummary.orders) {
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ord.createdAt));
    const refunded = revSummary.refundByOrderId?.get(String(ord.id)) || 0;
    const net = Math.max(0, ord.totalPaise - refunded);
    const cur = dailyMap.get(dayKey) || {
      date: dayKey,
      ordersCount: 0,
      grossSalesPaise: 0,
      refundedPaise: 0,
      netSalesPaise: 0,
    };
    cur.ordersCount += 1;
    cur.grossSalesPaise += ord.totalPaise;
    cur.refundedPaise += ord.totalPaise - net;
    cur.netSalesPaise += net;
    dailyMap.set(dayKey, cur);
  }

  const salesByOrderType = ORDER_TYPES.map((orderType) => ({ orderType, ordersCount: 0, netSalesPaise: 0 }));
  for (const ord of revSummary.orders) {
    const row = salesByOrderType.find((entry) => entry.orderType === ord.orderType);
    row.ordersCount += 1;
    row.netSalesPaise += Math.max(0, ord.totalPaise - (revSummary.refundByOrderId.get(String(ord.id)) || 0));
  }

  const dailyBreakdown = Array.from(dailyMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const catByItemId = new Map(menuItems.map((m) => [String(m.id), String(m.categoryId)]));
  const catNameMap = new Map(categories.map((c) => [String(c.id), c.name]));
  const catAgg = new Map();

  for (const ord of revSummary.orders) {
    for (const line of ord.items || []) {
      const catId = line.menuItemId ? catByItemId.get(String(line.menuItemId)) || null : null;
      const key = catId || 'uncategorized';
      const cur = catAgg.get(key) || {
        categoryId: catId,
        categoryName: catId ? catNameMap.get(catId) || 'Uncategorized' : 'Uncategorized',
        unitsSold: 0,
        grossSalesPaise: 0,
      };
      cur.unitsSold += line.quantity || 0;
      cur.grossSalesPaise += line.lineTotalPaise || 0;
      catAgg.set(key, cur);
    }
  }

  const salesByCategory = Array.from(catAgg.values()).sort(
    (a, b) => b.grossSalesPaise - a.grossSalesPaise
  );

  const payload = {
    cafeName: cafe?.name || 'Ordrika',
    timezone: timeZone,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    summary: {
      grossSalesPaise: revSummary.grossPaise,
      refundedPaise: revSummary.refundedPaise,
      refundedOrdersCount: revSummary.refundedOrderCount,
      netSalesPaise,
      ordersCount,
      averageOrderValuePaise,
    },
    salesByOrderType,
    salesByCategory,
    dailyBreakdown,
  };

  if (query.format === 'csv') {
    return { csv: formatOverviewCsv(payload), overview: payload };
  }

  if (query.format === 'xlsx') {
    const [allOrders, totalTables, occupiedTables] = await Promise.all([
      prisma.order.findMany({
        where: { cafeId: cafeUuid, createdAt: { gte: start, lte: end } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          orderNumber: true,
          orderType: true,
          tableNumber: true,
          status: true,
          paymentMethod: true,
          paymentStatus: true,
          upi: true,
          billPaymentId: true,
          counterPayments: { select: { kind: true, method: true } },
          subtotalPaise: true,
          discountPaise: true,
          loyaltyDiscountPaise: true,
          taxPaise: true,
          totalPaise: true,
          items: true,
          createdAt: true,
        },
      }),
      prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null } }),
      prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null, status: 'Occupied' } }),
    ]);

    const { buffer, filename } = await buildOverviewExcelBuffer({
      cafe,
      overview: payload,
      allOrders,
      eligibleOrders: allOrders.filter(isEligibleOrderRevenue),
      refundByOrderId: revSummary.refundByOrderId,
      categoryByItemId: catByItemId,
      categoryNameById: catNameMap,
      tableUtilization: {
        totalTables,
        occupiedTables,
        availableTables: Math.max(0, totalTables - occupiedTables),
      },
    });

    return { xlsxBuffer: buffer, filename, overview: payload };
  }

  return payload;
}

export async function getAdminRevenueReport({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);
  const groupBy = query.groupBy === 'hour' ? 'hour' : 'day';

  const revSummary = await computeEligibleRevenueForMatch(cafeUuid, {
    createdAt: { gte: start, lte: end },
  });

  const bucketMap = new Map();
  for (const ord of revSummary.orders) {
    const key =
      groupBy === 'hour'
        ? new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: true })
            .format(new Date(ord.createdAt))
            .toLowerCase()
            .replace(/\s+/g, '')
        : new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(ord.createdAt));

    const refunded = revSummary.refundByOrderId?.get(String(ord.id)) || 0;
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
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const dateWhere = { cafeId: cafeUuid, createdAt: { gte: start, lte: end } };
  const [statusRows, methodRows, totalTables, occupiedTables] = await Promise.all([
    prisma.order.groupBy({
      by: ['status'],
      where: dateWhere,
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ['paymentMethod'],
      where: dateWhere,
      _count: { _all: true },
    }),
    prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null } }),
    prisma.table.count({ where: { cafeId: cafeUuid, retiredAt: null, status: 'Occupied' } }),
  ]);

  const byStatus = {};
  for (const r of statusRows) byStatus[r.status] = r._count._all;

  const byPaymentMethod = {};
  for (const r of methodRows) byPaymentMethod[r.paymentMethod] = r._count._all;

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
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);
  const { timeZone, start, end } = parseDateRangeInTimezone(query, cafe?.timezone);

  const rawLimit = query.limit === undefined ? 10 : Number(query.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw createAdminError('limit must be an integer between 1 and 50.', 400);
  }

  const revSummary = await computeEligibleRevenueForMatch(cafeUuid, {
    createdAt: { gte: start, lte: end },
  });

  const itemTotals = new Map();
  for (const ord of revSummary.orders) {
    for (const line of ord.items || []) {
      const name = line.nameSnapshot || '';
      if (!name) continue;
      const cur = itemTotals.get(name) || { name, unitsSold: 0, grossRevenuePaise: 0 };
      cur.unitsSold += line.quantity || 0;
      cur.grossRevenuePaise += line.lineTotalPaise || 0;
      itemTotals.set(name, cur);
    }
  }

  const items = Array.from(itemTotals.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.grossRevenuePaise - a.grossRevenuePaise)
    .slice(0, rawLimit);

  return {
    timezone: timeZone,
    items,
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
      gstin: cafe.gstin || '',
      location: cafe.location || '',
      address: cafe.address || '',
      timezone: cafe.timezone,
      resolvedTimezone: resolveIanaTimezone(cafe.timezone),
      wifiName: cafe.wifiName || '',
      openUntilLabel: cafe.openUntilLabel || '',
    },
    businessHours: cafe.businessHours || { weekday: '', weekend: '' },
    preferences: cafe.preferences || {},
    // Whether guests can use the Razorpay checkout; a server setting, not the cafe's
    onlineCheckoutAvailable: isGuestOnlinePaymentOn(),
    upi: {
      enabled: Boolean(cafe.upi?.enabled),
      vpa: cafe.upi?.vpa || '',
      payeeName: cafe.upi?.payeeName || '',
      qrUrl: cafe.upi?.qrAssetId ? `/api/assets/${String(cafe.upi.qrAssetId)}` : '',
    },
    taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
    invoiceMode: cafe.invoiceMode || 'off',
    branding: formatBranding(cafe),
    loyalty: getLoyaltyConfig(cafe),
    notifications: {
      whatsappEnabled: Boolean(cafe.notifications?.whatsappEnabled),
      smsEnabled: Boolean(cafe.notifications?.smsEnabled),
      whatsappAvailable: getEnv().whatsappMessages,
      whatsappConfigured: isMessagingConfigured('whatsapp'),
      smsConfigured: isMessagingConfigured('sms'),
    },
  };
}

export async function updateAdminLoyaltySettings({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) throw createAdminError('Cafe not found.', 404);

  const loyalty = {
    enabled: false,
    pointsPer100Rupees: 5,
    minRedeemPoints: 50,
    maxRedeemPercent: 20,
    ...(cafe.loyalty || {}),
  };

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw createAdminError('enabled must be a boolean.', 400);
    loyalty.enabled = body.enabled;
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
    loyalty[key] = n;
  }

  const updated = await prisma.cafe.update({ where: { id: cafe.id }, data: { loyalty } });
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.loyalty_updated',
    event: 'Updated loyalty programme',
  });
  return { settings: formatCafeSettings(updated) };
}

export async function updateAdminNotificationSettings({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) throw createAdminError('Cafe not found.', 404);

  const notifications = { whatsappEnabled: false, smsEnabled: false, ...(cafe.notifications || {}) };
  let changed = 0;
  for (const key of ['whatsappEnabled', 'smsEnabled']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') throw createAdminError(`${key} must be a boolean.`, 400);
    if (key === 'whatsappEnabled' && body[key] && !getEnv().whatsappMessages) {
      throw createAdminError('WhatsApp updates are coming soon.', 409);
    }
    notifications[key] = body[key];
    changed += 1;
  }
  if (!changed) throw createAdminError('Send whatsappEnabled and/or smsEnabled.', 400);

  const updated = await prisma.cafe.update({ where: { id: cafe.id }, data: { notifications } });
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.notifications_updated',
    event: 'Updated guest message settings',
  });
  return { settings: formatCafeSettings(updated) };
}

export async function listAdminLoyaltyMembers({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const [members, total] = await Promise.all([
    prisma.loyaltyAccount.findMany({
      where: { cafeId: cafeUuid },
      orderBy: { lifetimePoints: 'desc' },
      take: limit,
    }),
    prisma.loyaltyAccount.count({ where: { cafeId: cafeUuid } }),
  ]);
  return {
    total,
    members: members.map((m) => ({
      id: m.id,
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
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }
  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminProfileSettings({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const data = {};

  if (body.name !== undefined) {
    const clean = typeof body.name === 'string' ? body.name.trim() : '';
    if (!clean || clean.length > 120) {
      throw createAdminError('Cafe name must be 1–120 characters.', 400);
    }
    data.name = clean;
  }

  if (body.contactEmail !== undefined) {
    const email = typeof body.contactEmail === 'string' ? body.contactEmail.trim().toLowerCase() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw createAdminError('A valid contactEmail is required.', 400);
    }
    data.contactEmail = email;
  }

  if (body.timezone !== undefined) {
    if (!isValidIanaTimezone(body.timezone)) {
      throw createAdminError(`Invalid IANA timezone "${body.timezone}".`, 400);
    }
    data.timezone = String(body.timezone).trim();
  }

  if (body.publicUrl !== undefined) data.publicUrl = String(body.publicUrl || '').trim();
  if (body.phone !== undefined) data.phone = String(body.phone || '').trim();
  if (body.gstin !== undefined) {
    const cleanGstin = String(body.gstin || '').trim().toUpperCase();
    if (
      cleanGstin &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(cleanGstin)
    ) {
      throw createAdminError(
        'Enter a valid 15-character GSTIN (e.g. 27AABCU9603R1ZM) or leave blank.',
        400
      );
    }
    if (!cleanGstin && cafe.invoiceMode !== 'off') {
      throw createAdminError('Turn off tax invoices before you remove the GSTIN.', 409);
    }
    data.gstin = cleanGstin;
  }
  if (body.location !== undefined) data.location = String(body.location || '').trim();
  if (body.address !== undefined) data.address = String(body.address || '').trim();
  if (body.wifiName !== undefined) data.wifiName = String(body.wifiName || '').trim();
  if (body.openUntilLabel !== undefined) data.openUntilLabel = String(body.openUntilLabel || '').trim();

  const updated = await prisma.cafe.update({ where: { id: cafe.id }, data });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.profile_updated',
    event: 'Updated cafe profile settings',
  });

  return { settings: formatCafeSettings(updated) };
}

export async function updateAdminBusinessHours({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const businessHours = { ...(cafe.businessHours || {}) };

  if (body.weekday !== undefined) {
    const weekday = typeof body.weekday === 'string' ? body.weekday.trim() : '';
    if (!weekday) throw createAdminError('weekday business hours cannot be empty.', 400);
    businessHours.weekday = weekday;
  }

  if (body.weekend !== undefined) {
    const weekend = typeof body.weekend === 'string' ? body.weekend.trim() : '';
    if (!weekend) throw createAdminError('weekend business hours cannot be empty.', 400);
    businessHours.weekend = weekend;
  }

  const updated = await prisma.cafe.update({ where: { id: cafe.id }, data: { businessHours } });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.business_hours_updated',
    event: 'Updated cafe business hours',
  });

  return { settings: formatCafeSettings(updated) };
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

async function applyUpiSettings(cafe, upi) {
  if (!upi || typeof upi !== 'object' || Array.isArray(upi)) {
    throw createAdminError('upi must be an object.', 400);
  }
  const current = cafe.upi || {};
  const next = {
    enabled: upi.enabled === undefined ? Boolean(current.enabled) : upi.enabled,
    vpa: upi.vpa === undefined ? current.vpa || '' : upi.vpa,
    payeeName: upi.payeeName === undefined ? current.payeeName || '' : upi.payeeName,
    qrAssetId: current.qrAssetId || null,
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

  if (upi.qrAssetId !== undefined) {
    if (upi.qrAssetId === null || upi.qrAssetId === '') {
      next.qrAssetId = null;
    } else {
      const assetId = toObjectId(upi.qrAssetId, 'upi.qrAssetId');
      const asset = await prisma.asset.findFirst({
        where: { id: assetId, cafeId: cafe.id, kind: 'upi_qr' },
        select: { id: true },
      });
      if (!asset) throw createAdminError('UPI QR image not found. Upload it again.', 400);
      next.qrAssetId = asset.id;
    }
  }
  return { upi: next, count: 1 };
}

export async function updateAdminPreferences({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const preferences = { ...(cafe.preferences || {}) };
  let updatedCount = 0;

  for (const key of ALLOWED_PREFERENCE_KEYS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') {
        throw createAdminError(`Preference "${key}" must be a boolean.`, 400);
      }
      preferences[key] = body[key];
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
    preferences.paymentMethods = body.paymentMethods;
    updatedCount += 1;
  }

  let nextUpi;
  if (body.upi !== undefined) {
    const res = await applyUpiSettings(cafe, body.upi);
    nextUpi = res.upi;
    updatedCount += res.count;
  }

  if (updatedCount === 0) {
    throw createAdminError('At least one valid preference field is required.', 400);
  }

  const updated = await prisma.cafe.update({
    where: { id: cafe.id },
    data: {
      preferences,
      ...(nextUpi ? { upi: nextUpi } : {}),
    },
  });
  emitCafeSettingsUpdated({ cafeId: updated.id });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.preferences_updated',
    event: 'Updated cafe ordering preferences',
  });

  return { settings: formatCafeSettings(updated) };
}

export async function updateAdminInvoiceSettings({ cafeId, user, body = {} }) {
  await updateInvoiceSettings({ cafeId, user, body });
  const cafe = await prisma.cafe.findUnique({ where: { id: toObjectId(cafeId, 'cafeId') } });
  return { settings: formatCafeSettings(cafe) };
}

export async function updateAdminTaxSettings({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const taxRateBps = Number(body.taxRateBps);
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 5000) {
    throw createAdminError('taxRateBps must be an integer between 0 and 5000 (0%–50%).', 400);
  }

  const updated = await prisma.cafe.update({
    where: { id: cafe.id },
    data: { taxRateBps },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.tax_updated',
    event: `Updated cafe taxRateBps to ${taxRateBps}`,
  });

  return { settings: formatCafeSettings(updated) };
}
