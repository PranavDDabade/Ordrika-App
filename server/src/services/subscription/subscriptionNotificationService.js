import { SubscriptionNotification } from '../../models/SubscriptionNotification.js';

/** Saves a notification once per dedupeKey. Returns true only when it was new. */
export async function notifyCafe({ sub, type, severity = 'info', message, dedupeKey }) {
  try {
    const result = await SubscriptionNotification.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          cafeId: sub.cafeId?._id || sub.cafeId,
          subscriptionId: sub._id,
          type,
          severity,
          message,
          dedupeKey,
        },
      },
      { upsert: true }
    );
    return result.upsertedCount === 1;
  } catch (err) {
    if (err?.code === 11000) return false; // another process saved it first
    throw err;
  }
}

export async function listNotifications({ cafeId, limit = 20 }) {
  const [items, unreadCount] = await Promise.all([
    SubscriptionNotification.find({ cafeId }).sort({ createdAt: -1 }).limit(limit),
    SubscriptionNotification.countDocuments({ cafeId, readAt: null }),
  ]);
  return {
    unreadCount,
    notifications: items.map((n) => ({
      id: n._id.toString(),
      type: n.type,
      severity: n.severity,
      message: n.message,
      read: Boolean(n.readAt),
      createdAt: n.createdAt,
    })),
  };
}

export async function markNotificationsRead({ cafeId }) {
  await SubscriptionNotification.updateMany({ cafeId, readAt: null }, { $set: { readAt: new Date() } });
  return listNotifications({ cafeId });
}
