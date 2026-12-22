import { Order } from '../models/Order.js';

const MIN_SAMPLES = 5;
const SAMPLE_SIZE = 20;
const CACHE_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Recent orders reflect how busy the kitchen is now; the last week is the fallback
const LOOKBACKS_MS = [3 * HOUR_MS, 7 * 24 * HOUR_MS];

const cache = new Map();

/** Median minutes from "kitchen can see it" to "ready". Null until there is enough real data. */
export async function getEstimatedWaitMinutes(cafeId, now = Date.now()) {
  const key = String(cafeId);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.minutes;

  let minutes = null;
  for (const lookback of LOOKBACKS_MS) {
    const orders = await Order.find({
      cafeId,
      'timestampsByStatus.readyAt': { $gte: new Date(now - lookback) },
    })
      .sort({ 'timestampsByStatus.readyAt': -1 })
      .limit(SAMPLE_SIZE)
      .select('timestampsByStatus paidAt paymentMethod createdAt')
      .lean();

    const waits = orders
      .map((order) => {
        const start =
          (order.paymentMethod === 'razorpay' && order.paidAt) ||
          order.timestampsByStatus.receivedAt ||
          order.createdAt;
        return new Date(order.timestampsByStatus.readyAt) - new Date(start);
      })
      .filter((ms) => ms > 0 && ms < 3 * HOUR_MS)
      .sort((a, b) => a - b);

    if (waits.length >= MIN_SAMPLES) {
      minutes = Math.max(1, Math.ceil(waits[Math.floor(waits.length / 2)] / 60000));
      break;
    }
  }

  cache.set(key, { minutes, expiresAt: now + CACHE_MS });
  return minutes;
}
