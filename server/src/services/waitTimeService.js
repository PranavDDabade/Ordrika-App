import { prisma } from '../config/db.js';

const MIN_SAMPLES = 5;
const SAMPLE_SIZE = 20;
const CACHE_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const LOOKBACKS_MS = [3 * HOUR_MS, 7 * 24 * HOUR_MS];

const cache = new Map();

/** Median minutes from "kitchen can see it" to "ready". Null until there is enough real data. */
export async function getEstimatedWaitMinutes(cafeId, now = Date.now()) {
  const key = String(cafeId);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.minutes;

  let minutes = null;
  for (const lookback of LOOKBACKS_MS) {
    const orders = await prisma.order.findMany({
      where: {
        cafeId: key,
        readyAt: { gte: new Date(now - lookback) },
      },
      orderBy: { readyAt: 'desc' },
      take: SAMPLE_SIZE,
      select: {
        timestampsByStatus: true,
        readyAt: true,
        receivedAt: true,
        paidAt: true,
        paymentMethod: true,
        createdAt: true,
      },
    });

    const waits = orders
      .map((order) => {
        const ts = order.timestampsByStatus || {};
        const start =
          (order.paymentMethod === 'razorpay' && order.paidAt) ||
          ts.receivedAt ||
          order.receivedAt ||
          order.createdAt;
        const readyAt = ts.readyAt || order.readyAt;
        return new Date(readyAt) - new Date(start);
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
