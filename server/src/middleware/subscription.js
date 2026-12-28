import { prisma } from '../config/db.js';
import {
  accessAllows,
  getCafeAccess,
  subscriptionBlockedError,
} from '../services/subscription/subscriptionAccessService.js';
import { levelAllowsRequest } from '../services/subscription/subscriptionAccessPolicy.js';
import { createSubscriptionError, DAY_MS } from '../services/subscription/subscriptionHelpers.js';

/**
 * Blocks a cafe workspace route the cafe may not use any more. Once a trial or subscription and its
 * grace days are over, only finishing existing orders and reading stay open (subscriptionAccessPolicy).
 * Use after protect + requireCafeAccess. Sets req.subscriptionAccess for the checks below.
 */
export async function requireSubscription(req, _res, next) {
  try {
    const access = await getCafeAccess(req.cafeId, new Date(), req.prefetchedSubscription);
    const allowed = levelAllowsRequest(access.accessLevel, {
      method: req.method,
      path: `${req.baseUrl}${req.path}`,
    });
    if (!allowed) return next(subscriptionBlockedError(access));
    req.subscriptionAccess = access;
    return next();
  } catch (err) {
    return next(err);
  }
}

function featureError(access, key, level) {
  const label = access.entitlements.find((e) => e.key === key)?.label || key;
  const wanted = level === 'advanced' ? `Advanced ${label.toLowerCase()}` : label;
  return createSubscriptionError(
    `${wanted} is not included in your ${access.planName || 'current'} plan. Upgrade to use it.`,
    403,
    'FEATURE_NOT_IN_PLAN',
    { feature: key, level }
  );
}

/** Blocks a route unless the plan includes the feature at the given level or higher. */
export function requireFeature(key, level = 'basic') {
  return (req, _res, next) =>
    accessAllows(req.subscriptionAccess, key, level)
      ? next()
      : next(featureError(req.subscriptionAccess, key, level));
}

/** Basic sales reports reach back 31 days; older dates need advanced reports. */
export function limitBasicReportRange(req, _res, next) {
  if (accessAllows(req.subscriptionAccess, 'sales_reports', 'advanced')) return next();
  const start = req.query?.startDate ? new Date(`${req.query.startDate}T00:00:00Z`).getTime() : NaN;
  if (Number.isFinite(start) && start < Date.now() - 32 * DAY_MS) {
    return next(featureError(req.subscriptionAccess, 'sales_reports', 'advanced'));
  }
  return next();
}

const LIMIT_COUNTERS = {
  maxTables: {
    label: 'tables',
    count: (cafeId) => prisma.table.count({ where: { cafeId: String(cafeId), retiredAt: null } }),
  },
  maxStaff: {
    label: 'staff members',
    count: (cafeId) =>
      prisma.user.count({
        where: { cafeId: String(cafeId), role: { not: 'owner' }, status: { not: 'Suspended' } },
      }),
  },
};

/** Stops adding more tables or staff than the plan allows. Existing ones are never removed. */
export function enforcePlanLimit(key) {
  return async (req, _res, next) => {
    try {
      const max = req.subscriptionAccess.limits[key];
      if (max === null || max === undefined) return next();
      const { label, count } = LIMIT_COUNTERS[key];
      if ((await count(req.user.cafeId)) < max) return next();
      return next(
        createSubscriptionError(
          `Your plan allows up to ${max} ${label}. Upgrade to add more.`,
          403,
          'PLAN_LIMIT_REACHED',
          { limit: key, max }
        )
      );
    } catch (err) {
      return next(err);
    }
  };
}
