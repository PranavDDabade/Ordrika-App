import mongoose from 'mongoose';
import { Feedback } from '../models/Feedback.js';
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
    await Feedback.create({
      cafeId: order.cafeId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      tableNumber: order.tableNumber,
      rating,
      comment,
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw createFeedbackError('You have already rated this order. Thank you!', 409);
    }
    throw err;
  }
  return { rating, comment };
}

/** GET /api/admin/feedback — average, spread and latest comments */
export async function getAdminFeedback({ cafeId }) {
  const cafeObjectId = new mongoose.Types.ObjectId(String(cafeId));
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [groups, recent] = await Promise.all([
    Feedback.aggregate([
      { $match: { cafeId: cafeObjectId, createdAt: { $gte: since } } },
      { $group: { _id: '$rating', count: { $sum: 1 } } },
    ]),
    Feedback.find({ cafeId: cafeObjectId }).sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const group of groups) counts[group._id] = group.count;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const points = Object.entries(counts).reduce((sum, [rating, n]) => sum + rating * n, 0);

  return {
    periodDays: 30,
    total,
    averageRating: total > 0 ? Math.round((points / total) * 10) / 10 : null,
    counts,
    recent: recent.map((f) => ({
      id: f._id.toString(),
      orderNumber: f.orderNumber,
      tableNumber: f.tableNumber,
      rating: f.rating,
      comment: f.comment,
      createdAt: f.createdAt,
    })),
  };
}
