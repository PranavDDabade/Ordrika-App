import { prisma } from '../../config/db.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { appUrl, isEmailConfigured, sendEmail } from '../emailService.js';
import { subscriptionEmail } from '../emailTemplates.js';

/** Notices that also go to the owner's inbox. A failed checkout is on their screen already. */
const EMAIL_SUBJECTS = {
  trial_ending: 'Your free trial is ending',
  subscription_ending: 'Your subscription is ending',
  trial_expired: 'Your free trial has ended',
  subscription_expired: 'Your subscription has ended',
  grace_ended: 'New orders have stopped',
  payment_success: 'Payment received',
  subscription_cancelled: 'Subscription cancelled',
};
const ACTION_TYPES = ['trial_ending', 'subscription_ending', 'trial_expired', 'subscription_expired', 'grace_ended'];

async function emailOwners({ cafeId, type, message, dedupeKey }) {
  if (!EMAIL_SUBJECTS[type] || !isEmailConfigured()) return;
  const owners = await prisma.user.findMany({
    where: { cafeId, role: 'owner', status: 'Active' },
    select: { id: true, name: true, email: true, cafe: { select: { name: true } } },
  });
  for (const owner of owners) {
    await sendEmail({
      to: owner.email,
      ...subscriptionEmail({
        ownerName: owner.name,
        cafeName: owner.cafe.name,
        subject: EMAIL_SUBJECTS[type],
        message,
        url: appUrl('/subscription'),
        isAction: ACTION_TYPES.includes(type),
      }),
      tags: [{ name: 'category', value: 'subscription' }],
      idempotencyKey: `${dedupeKey}:${owner.id}`,
    });
  }
}

export async function notifyCafe({ sub, type, severity = 'info', message, dedupeKey }) {
  try {
    const existing = await prisma.subscriptionNotification.findUnique({
      where: { dedupeKey },
      select: { id: true },
    });
    if (existing) return false;

    const cafeId = String(sub.cafe?.id || sub.cafeId?.id || sub.cafeId?._id || sub.cafeId);
    await prisma.subscriptionNotification.create({
      data: {
        cafeId,
        subscriptionId: String(sub.id || sub._id),
        type,
        severity,
        message,
        dedupeKey,
      },
    });
    // Not waited for: a slow mail service must not hold up a payment or the reminders
    emailOwners({ cafeId, type, message, dedupeKey }).catch((err) =>
      console.error(`[subscriptions] Could not email the owner: ${err.message}`)
    );
    return true;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

export async function listNotifications({ cafeId, limit = 20 }) {
  const cid = String(cafeId);
  const [items, unreadCount] = await Promise.all([
    prisma.subscriptionNotification.findMany({
      where: { cafeId: cid },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
    prisma.subscriptionNotification.count({ where: { cafeId: cid, readAt: null } }),
  ]);
  return {
    unreadCount,
    notifications: items.map((n) => ({
      id: n.id,
      type: n.type,
      severity: n.severity,
      message: n.message,
      read: Boolean(n.readAt),
      createdAt: n.createdAt,
    })),
  };
}

export async function markNotificationsRead({ cafeId }) {
  await prisma.subscriptionNotification.updateMany({
    where: { cafeId: String(cafeId), readAt: null },
    data: { readAt: new Date() },
  });
  return listNotifications({ cafeId });
}
