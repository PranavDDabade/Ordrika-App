import { prisma } from '../../config/db.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';

export async function notifyCafe({ sub, type, severity = 'info', message, dedupeKey }) {
  try {
    const existing = await prisma.subscriptionNotification.findUnique({
      where: { dedupeKey },
      select: { id: true },
    });
    if (existing) return false;

    await prisma.subscriptionNotification.create({
      data: {
        cafeId: String(sub.cafe?.id || sub.cafeId?.id || sub.cafeId?._id || sub.cafeId),
        subscriptionId: String(sub.id || sub._id),
        type,
        severity,
        message,
        dedupeKey,
      },
    });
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
