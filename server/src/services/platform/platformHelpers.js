import mongoose from 'mongoose';
import { SecurityEvent } from '../../models/SecurityEvent.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';

export const SENSITIVE_PLATFORM_ACTION_PREFIXES = ['platform.user.', 'platform.revenue.', 'platform.plan.', 'platform.subscription.', 'platform.billing.', 'platform.cafe.status'];

export function createPlatformError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function toObjectId(id, label = 'ID') {
  const str = String(id || '').trim();
  if (!mongoose.Types.ObjectId.isValid(str)) {
    throw createPlatformError(`Invalid ${label}.`, 400);
  }
  return new mongoose.Types.ObjectId(str);
}

export function parsePagination(query = {}, defaultLimit = 20, maxLimit = 100) {
  const rawPage = query.page === undefined ? '1' : String(query.page).trim();
  const rawLimit = query.limit === undefined ? String(defaultLimit) : String(query.limit).trim();
  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (!Number.isInteger(page) || page < 1) {
    throw createPlatformError('Invalid page parameter. Must be an integer >= 1.', 400);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw createPlatformError(
      `Invalid limit parameter. Must be an integer between 1 and ${maxLimit}.`,
      400
    );
  }

  return { page, limit, skip: (page - 1) * limit };
}

export function parsePlatformDateRange(query = {}, defaultDays = 30, maxDays = 365) {
  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone('UTC');

  const parseDateStr = (raw, label) => {
    const str = String(raw || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      throw createPlatformError(`Invalid ${label} format. Expected YYYY-MM-DD.`, 400);
    }
    const probe = new Date(`${str}T12:00:00.000Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== str) {
      throw createPlatformError(`Invalid calendar ${label}.`, 400);
    }
    return getDayBoundsInTimezone('UTC', probe);
  };

  let start;
  let end;

  if (query.startDate) {
    start = parseDateStr(query.startDate, 'startDate').start;
  } else {
    const ref = new Date(todayStart.getTime() - (defaultDays - 1) * 24 * 60 * 60 * 1000);
    start = getDayBoundsInTimezone('UTC', ref).start;
  }

  if (query.endDate) {
    end = parseDateStr(query.endDate, 'endDate').end;
  } else {
    end = todayEnd;
  }

  if (start.getTime() > end.getTime()) {
    throw createPlatformError('startDate cannot be after endDate.', 400);
  }

  const diffDays = (end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000);
  if (diffDays > maxDays) {
    throw createPlatformError(`Date range cannot exceed ${maxDays} days.`, 400);
  }

  return { start, end };
}

export function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isSensitivePlatformAction(action) {
  const act = String(action || '');
  return SENSITIVE_PLATFORM_ACTION_PREFIXES.some((prefix) => act.startsWith(prefix));
}

export async function recordPlatformAudit({
  user,
  action,
  event,
  cafeId = null,
  workspaceName = 'CafeFlow',
  previousStatus = '',
  newStatus = '',
  reason = '',
  subscriptionId = null,
}, session = null) {
  const doc = {
    event,
    action,
    userId: user._id,
    userName: user.name,
    cafeId: cafeId ? new mongoose.Types.ObjectId(cafeId) : null,
    workspaceName: workspaceName || 'CafeFlow',
    previousStatus,
    newStatus,
    reason,
    subscriptionId,
    occurredAt: new Date(),
  };

  if (session) {
    const [created] = await SecurityEvent.create([doc], { session });
    return created;
  }
  return SecurityEvent.create(doc);
}
