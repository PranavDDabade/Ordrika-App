import { prisma } from '../../config/db.js';
import { ensureDefaultPlans } from './defaultPlans.js';
import { evaluateSubscription, getOrCreateSubscription } from './subscriptionAccessService.js';
import { endGrace, expireIfDue, reconcileOpenPayments } from './subscriptionBillingService.js';
import { graceDays } from './subscriptionAccessPolicy.js';
import { notifyCafe } from './subscriptionNotificationService.js';
import { DAY_MS } from './subscriptionHelpers.js';

const TRIAL_REMINDER_DAYS = [1, 3];
const PAID_REMINDER_DAYS = [1, 3, 7];

async function addMissingSubscriptions() {
  const missing = await prisma.cafe.findMany({
    where: { subscription: { is: null } },
    select: { id: true },
    take: 500,
  });
  for (const cafe of missing) await getOrCreateSubscription(cafe.id);
  return missing.length;
}

async function expireEnded(now) {
  const ended = await prisma.subscription.findMany({
    where: {
      renewalDate: { lte: now },
      OR: [
        { status: { in: ['Trial', 'Active', 'Past due'] } },
        { status: 'Cancelled', expiredAt: null },
      ],
    },
    take: 500,
  });
  for (const sub of ended) await expireIfDue(sub, now);
}

/** Tells the cafe once when its grace days are over and new orders stop. */
async function endGracePeriods(now) {
  const cutoff = now.getTime() - graceDays() * DAY_MS;
  const over = await prisma.subscription.findMany({
    where: {
      status: { in: ['Expired', 'Pending', 'Payment failed'] },
      terminatedAt: null,
      expiredAt: { not: null },
      // Jobs run every few minutes; a week covers a server that was off for a while
      renewalDate: { lte: new Date(cutoff), gt: new Date(cutoff - 7 * DAY_MS) },
    },
    take: 500,
  });
  for (const sub of over) await endGrace(sub, now);
}

async function sendReminders(now) {
  const ending = await prisma.subscription.findMany({
    where: {
      status: { in: ['Trial', 'Active', 'Past due'] },
      renewalDate: { gt: now, lte: new Date(now.getTime() + 7 * DAY_MS) },
    },
    take: 1000,
  });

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
      dedupeKey: `sub:${sub.id}:reminder:${threshold}:${new Date(sub.renewalDate).toISOString()}`,
    });
  }
}

export async function runSubscriptionJobs({ gatewayOptions = {}, now = new Date() } = {}) {
  await addMissingSubscriptions();
  await expireEnded(now);
  await endGracePeriods(now);
  await sendReminders(now);
  await reconcileOpenPayments({ gatewayOptions, now });
}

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
