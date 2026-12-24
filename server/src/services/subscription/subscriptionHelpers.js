import crypto from 'node:crypto';
import { SecurityEvent } from '../../models/SecurityEvent.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
const CYCLE_DAYS = { monthly: 365 / 12, yearly: 365 };

export function createSubscriptionError(message, statusCode, code = '', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  if (details) err.details = details;
  return err;
}

/** Adds one calendar month or year in UTC. 31 Jan + 1 month is the last day of February. */
export function addBillingCycle(date, cycle) {
  const months = cycle === 'yearly' ? 12 : 1;
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

export function cyclePricePaise(plan, cycle) {
  if (cycle === 'monthly') return plan.monthlyPricePaise;
  if (cycle === 'yearly') return Number.isInteger(plan.yearlyPricePaise) ? plan.yearlyPricePaise : null;
  return null;
}

const LIVE_STATUSES = ['Trial', 'Active', 'Past due', 'Cancelled', 'Suspended'];

/**
 * The period a purchase buys.
 *  - During a trial, or renewing the same plan: the new period starts when the current one ends.
 *  - Switching from another paid plan: starts now, and the unused value of the old plan is
 *    turned into extra days on the new one.
 *  - Otherwise: starts now.
 */
export function computePurchasedPeriod({ sub, planId, billingCycle, pricePaise, now = new Date() }) {
  const live =
    LIVE_STATUSES.includes(sub.status) && !sub.terminatedAt && sub.renewalDate.getTime() > now.getTime();
  const samePlan = live && sub.planId && String(sub.planId) === String(planId);

  if (samePlan || (live && sub.source === 'trial')) {
    return {
      periodStart: sub.renewalDate,
      periodEnd: addBillingCycle(sub.renewalDate, billingCycle),
      creditDays: 0,
      extendsCurrent: true,
    };
  }

  let creditMs = 0;
  const oldPrice = sub.planSnapshot?.pricePaise || 0;
  if (live && sub.source === 'payment' && oldPrice > 0 && sub.billingCycle && pricePaise > 0) {
    const remainingMs = sub.renewalDate.getTime() - now.getTime();
    const oldRate = oldPrice / CYCLE_DAYS[sub.billingCycle];
    const newRate = pricePaise / CYCLE_DAYS[billingCycle];
    creditMs = Math.floor((remainingMs * oldRate) / newRate);
  }
  return {
    periodStart: now,
    periodEnd: new Date(addBillingCycle(now, billingCycle).getTime() + creditMs),
    creditDays: Math.floor(creditMs / DAY_MS),
    extendsCurrent: false,
  };
}

export function newInvoiceNumber(now = new Date()) {
  return `INV-${now.getUTCFullYear()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

/** Audit entry for something the owner or the system did to a subscription. */
export async function recordSubscriptionEvent(
  { event, action, cafe, user = null, subscriptionId, reason = '', previousStatus = '', newStatus = '' },
  session = null
) {
  await SecurityEvent.create(
    [
      {
        event,
        action,
        userId: user?._id || null,
        userName: user?.name || 'CafeFlow system',
        cafeId: cafe._id,
        workspaceName: cafe.name || 'Cafe',
        subscriptionId,
        reason: String(reason || '').slice(0, 300),
        previousStatus,
        newStatus,
      },
    ],
    { session }
  );
}
