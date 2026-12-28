import { DAY_MS } from './subscriptionHelpers.js';

/**
 * What a cafe can still do as its trial or subscription ends. Every check in the app goes through
 * this file; nothing else decides it.
 *
 *   full         the trial or paid period is running
 *   grace        the period ended a few days ago: everything still works, the owner is warned
 *   finish_only  the grace days are over: nothing new, but orders already placed can be cooked,
 *                served, billed and refunded, and past records can be read
 *   none         this cafe never had a trial or plan, so there is nothing to finish
 */
export const ACCESS_LEVELS = ['full', 'grace', 'finish_only', 'none'];

const DEFAULT_GRACE_DAYS = 3;
const MAX_GRACE_DAYS = 14;

/** Days after the end in which everything keeps working (SUBSCRIPTION_GRACE_DAYS, 0 to 14). */
export function graceDays(env = process.env) {
  const raw = String(env.SUBSCRIPTION_GRACE_DAYS ?? '').trim();
  const days = raw === '' ? DEFAULT_GRACE_DAYS : Number(raw);
  return Number.isInteger(days) && days >= 0 && days <= MAX_GRACE_DAYS ? days : DEFAULT_GRACE_DAYS;
}

const IN_PERIOD_STATUSES = ['Trial', 'Active', 'Past due', 'Cancelled'];
/** A cancelled or suspended subscription gets no extra days: somebody chose to end it. */
const GRACE_STATUSES = ['Trial', 'Active', 'Past due', 'Expired', 'Pending', 'Payment failed'];

/**
 * The grace days always count from the end of the last period, never from today, so nothing the
 * cafe does (opening a checkout, failing a payment, signing in again) can make them longer.
 */
export function readAccessLevel(sub, now = new Date()) {
  const endsAt = new Date(sub.renewalDate);
  const inPeriod =
    endsAt > now && !sub.terminatedAt && IN_PERIOD_STATUSES.includes(sub.status);
  if (inPeriod) return { level: 'full', graceEndsAt: null };

  const neverStarted = sub.source === 'trial' && !sub.trial?.startedAt;
  if (neverStarted) return { level: 'none', graceEndsAt: null };

  const graceEndsAt = new Date(endsAt.getTime() + graceDays() * DAY_MS);
  const inGrace =
    endsAt <= now && graceEndsAt > now && !sub.terminatedAt && GRACE_STATUSES.includes(sub.status);
  return inGrace ? { level: 'grace', graceEndsAt } : { level: 'finish_only', graceEndsAt: null };
}

/**
 * Changes that only finish, bill or correct orders that already exist, or protect people's data.
 * Anything missing here stops when the grace days end, so a new route is blocked until it is added.
 */
const FINISHING_ROUTES = [
  // Kitchen
  ['PATCH', '/api/kitchen/orders/:id/status'],
  ['PATCH', '/api/kitchen/orders/:id/reject'],
  // Waiter
  ['PATCH', '/api/waiter/orders/:id/serve'],
  ['PATCH', '/api/waiter/orders/:id/complete'],
  ['PATCH', '/api/waiter/orders/:id/cancel'],
  ['POST', '/api/waiter/tables/:id/clear'],
  ['POST', '/api/waiter/tables/:id/parties/:id/pay'],
  ['POST', '/api/waiter/tables/:id/session/close'],
  ['POST', '/api/waiter/tables/:id/session/closing'],
  ['PATCH', '/api/waiter/assistance/:id/acknowledge'],
  ['PATCH', '/api/waiter/assistance/:id/resolve'],
  ['POST', '/api/waiter/upi-payments/:id/confirm'],
  ['POST', '/api/waiter/upi-payments/:id/reject'],
  // Owner and manager
  ['PATCH', '/api/admin/orders/:id/status'],
  ['POST', '/api/admin/orders/:id/refund'],
  ['POST', '/api/admin/orders/:id/counter-refund'],
  ['POST', '/api/admin/orders/:id/refunds'],
  ['POST', '/api/admin/upi-payments/:id/confirm'],
  ['POST', '/api/admin/upi-payments/:id/reject'],
  ['POST', '/api/admin/counter/orders/:id/pay'],
  ['POST', '/api/admin/counter/orders/:id/hand-over'],
  ['POST', '/api/admin/tables/:id/parties/:id/pay'],
  ['POST', '/api/admin/tables/:id/session/close'],
  ['POST', '/api/admin/tables/:id/session/closing'],
  ['POST', '/api/admin/tables/:id/qr-code/revoke'],
  ['POST', '/api/admin/privacy/guests/find'],
  ['POST', '/api/admin/privacy/guests/stop-offers'],
  ['POST', '/api/admin/privacy/guests/delete'],
  ['DELETE', '/api/admin/privacy/orders/:id'],
].map(([method, path]) => ({
  method,
  pattern: new RegExp(`^${path.replaceAll(':id', '[^/]+')}/?$`, 'i'),
}));

/** Whether a signed-in cafe may make this request at its access level. Reading is always allowed. */
export function levelAllowsRequest(level, { method, path }) {
  if (level === 'full' || level === 'grace') return true;
  if (level !== 'finish_only') return false;
  if (method === 'GET' || method === 'HEAD') return true;
  return FINISHING_ROUTES.some((r) => r.method === method && r.pattern.test(path));
}
