import { Cafe } from '../../models/Cafe.js';
import { Subscription } from '../../models/Subscription.js';
import { ensureDefaultPlans } from './defaultPlans.js';
import { evaluateSubscription, getOrCreateSubscription } from './subscriptionAccessService.js';
import { expireIfDue, reconcileOpenPayments } from './subscriptionBillingService.js';
import { notifyCafe } from './subscriptionNotificationService.js';
import { DAY_MS } from './subscriptionHelpers.js';

const TRIAL_REMINDER_DAYS = [1, 3];
const PAID_REMINDER_DAYS = [1, 3, 7];

/** Gives cafes that existed before subscriptions their one free trial. */
async function addMissingSubscriptions() {
  const withSubscription = await Subscription.distinct('cafeId');
  const missing = await Cafe.find({ _id: { $nin: withSubscription } }).select('_id').limit(500);
  for (const cafe of missing) await getOrCreateSubscription(cafe._id);
  return missing.length;
}

async function expireEnded(now) {
  const ended = await Subscription.find({
    renewalDate: { $lte: now },
    $or: [{ status: { $in: ['Trial', 'Active', 'Past due'] } }, { status: 'Cancelled', expiredAt: null }],
  }).limit(500);
  for (const sub of ended) await expireIfDue(sub, now);
}

async function sendReminders(now) {
  const ending = await Subscription.find({
    status: { $in: ['Trial', 'Active', 'Past due'] },
    renewalDate: { $gt: now, $lte: new Date(now.getTime() + 7 * DAY_MS) },
  }).limit(1000);

  for (const sub of ending) {
    const { daysRemaining, isTrial } = evaluateSubscription(sub, now);
    const threshold = (isTrial ? TRIAL_REMINDER_DAYS : PAID_REMINDER_DAYS).find((d) => daysRemaining <= d);
    if (!threshold) continue;
    const when = daysRemaining <= 1 ? 'in less than 24 hours' : `in ${daysRemaining} days`;
    await notifyCafe({
      sub,
      type: isTrial ? 'trial_ending' : 'subscription_ending',
      severity: threshold === 1 ? 'danger' : 'warning',
      message: isTrial
        ? `Your free trial expires ${when}.${threshold === 1 ? ' Subscribe now to avoid interruption.' : ''}`
        : `Your subscription expires ${when}. Renew now to avoid interruption.`,
      // The end date is part of the key, so the next period gets its own reminders
      dedupeKey: `sub:${sub._id}:reminder:${threshold}:${sub.renewalDate.toISOString()}`,
    });
  }
}

/** One full pass. Every step is idempotent, so overlapping runs and several servers are safe. */
export async function runSubscriptionJobs({ gatewayOptions = {}, now = new Date() } = {}) {
  await addMissingSubscriptions();
  await expireEnded(now);
  await sendReminders(now);
  await reconcileOpenPayments({ gatewayOptions, now });
}

/** Creates the starting plans, then checks subscriptions now and every few minutes. */
export function startSubscriptionJobs({ intervalMs = 5 * 60 * 1000 } = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await ensureDefaultPlans();
      await runSubscriptionJobs();
    } catch (err) {
      console.error('[subscriptions] Background job failed:', err.message);
    } finally {
      running = false;
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
