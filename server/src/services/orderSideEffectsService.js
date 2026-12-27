import { prisma } from '../config/db.js';
import { releaseCouponUse } from './couponService.js';
import { awardLoyaltyPoints } from './loyaltyService.js';
import { notifyOrderStatus } from './notificationService.js';
import { emitMenuUpdated } from '../socket/socketEvents.js';

/**
 * Gives back what an order held when it is rejected or cancelled: stock units (except for
 * items the kitchen reported out of stock), redeemed loyalty points and the coupon use.
 * Runs at most once per order.
 */
export async function releaseOrderResources(order) {
  const orderId = String(order.id || order._id);
  const claimedCount = await prisma.order.updateMany({
    where: {
      id: orderId,
      resourcesReleasedAt: null,
      status: { in: ['rejected', 'cancelled'] },
    },
    data: { resourcesReleasedAt: new Date() },
  });
  if (claimedCount.count !== 1) return false;

  const claimed = await prisma.order.findUnique({ where: { id: orderId } });
  if (!claimed) return false;

  const outOfStock = new Set((claimed.rejection?.outOfStockItems || []).map(String));
  const qtyByItem = new Map();
  for (const line of claimed.items || []) {
    const id = String(line.menuItemId);
    if (outOfStock.has(id)) continue;
    qtyByItem.set(id, (qtyByItem.get(id) || 0) + line.quantity);
  }

  for (const [itemId, qty] of qtyByItem) {
    const item = await prisma.menuItem.findFirst({
      where: { id: itemId, cafeId: claimed.cafeId, stockQuantity: { not: null } },
    });
    if (!item) continue;

    const comeBack = item.soldOutReason === 'Stock ran out';
    const restored = await prisma.menuItem.update({
      where: { id: item.id },
      data: {
        stockQuantity: { increment: qty },
        ...(comeBack ? { availability: 'Available', soldOutReason: '' } : {}),
      },
    });
    emitMenuUpdated({ cafeId: claimed.cafeId, action: 'availability_updated', item: restored });
  }

  if (claimed.loyaltyPointsRedeemed > 0 && claimed.customerDetails?.phone) {
    await prisma.loyaltyAccount.updateMany({
      where: { cafeId: claimed.cafeId, phone: claimed.customerDetails.phone },
      data: { pointsBalance: { increment: claimed.loyaltyPointsRedeemed } },
    });
  }

  if (claimed.couponCode) {
    await releaseCouponUse({ cafeId: claimed.cafeId, code: claimed.couponCode });
  }
  return true;
}

export async function afterOrderStatusChange({ order, cafe = null }) {
  try {
    const cafeDoc =
      cafe || (await prisma.cafe.findUnique({ where: { id: String(order.cafeId) } }));
    if (!cafeDoc) return;

    if (['rejected', 'cancelled'].includes(order.status)) {
      await releaseOrderResources(order);
    }
    if (['served', 'completed'].includes(order.status)) {
      await awardLoyaltyPoints({ cafe: cafeDoc, order });
    }
    void notifyOrderStatus({ cafe: cafeDoc, order });
  } catch (err) {
    console.error('[order-lifecycle] post-status hook failed:', err.message);
  }
}

export async function notifyOrderReceived({ order, cafe = null }) {
  try {
    if (!order?.notifyChannel) return;
    const cafeDoc =
      cafe || (await prisma.cafe.findUnique({ where: { id: String(order.cafeId) } }));
    if (cafeDoc) void notifyOrderStatus({ cafe: cafeDoc, order });
  } catch (err) {
    console.error('[order-lifecycle] received notification failed:', err.message);
  }
}
