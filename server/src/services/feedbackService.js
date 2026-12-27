import { prisma } from '../config/db.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import { toObjectId } from './admin/adminHelpers.js';
import { resolveAuthorizedCustomerOrder } from './paymentService.js';

function createFeedbackError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/** POST /api/public/:cafeSlug/orders/:orderNumber/feedback — one per served order */
export async function submitOrderFeedback({ payload = {}, ...auth }) {
  const { order } = await resolveAuthorizedCustomerOrder(auth);
  if (!['served', 'completed'].includes(order.status)) {
    throw createFeedbackError('Feedback opens once your order has been served.', 409);
  }

  const rating = payload?.rating;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw createFeedbackError('rating must be a whole number from 1 to 5.', 400);
  }
  const comment = typeof payload.comment === 'string' ? payload.comment.trim().slice(0, 500) : '';

  try {
    await prisma.feedback.create({
      data: {
        cafeId: order.cafeId,
        orderId: order.id || order._id,
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber,
        rating,
        comment,
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createFeedbackError('You have already rated this order. Thank you!', 409);
    }
    throw err;
  }
  return { rating, comment };
}

/** GET /api/admin/feedback — average, spread and latest comments */
export async function getAdminFeedback({ cafeId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [groups, recent] = await Promise.all([
    prisma.feedback.groupBy({
      by: ['rating'],
      where: { cafeId: cafeUuid, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.feedback.findMany({
      where: { cafeId: cafeUuid },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const group of groups) counts[group.rating] = group._count._all;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const points = Object.entries(counts).reduce((sum, [rating, n]) => sum + Number(rating) * n, 0);

  return {
    periodDays: 30,
    total,
    averageRating: total > 0 ? Math.round((points / total) * 10) / 10 : null,
    counts,
    recent: recent.map((f) => ({
      id: f.id,
      orderNumber: f.orderNumber,
      tableNumber: f.tableNumber,
      rating: f.rating,
      comment: f.comment,
      createdAt: f.createdAt,
    })),
  };
}
