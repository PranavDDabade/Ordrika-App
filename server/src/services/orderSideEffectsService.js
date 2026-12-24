import { Cafe } from '../models/Cafe.js';
import { LoyaltyAccount } from '../models/LoyaltyAccount.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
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
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, resourcesReleasedAt: null, status: { $in: ['rejected', 'cancelled'] } },
    { $set: { resourcesReleasedAt: new Date() } },
    { new: true }
  );
  if (!claimed) return false;

  const outOfStock = new Set((claimed.rejection?.outOfStockItems || []).map(String));
  const qtyByItem = new Map();
  for (const line of claimed.items || []) {
    const id = String(line.menuItemId);
    if (outOfStock.has(id)) continue;
    qtyByItem.set(id, (qtyByItem.get(id) || 0) + line.quantity);
  }
  for (const [itemId, qty] of qtyByItem) {
    const restored = await MenuItem.findOneAndUpdate(
      { _id: itemId, cafeId: claimed.cafeId, stockQuantity: { $ne: null } },
      [
        {
          $set: {
            stockQuantity: { $add: ['$stockQuantity', qty] },
            // Items that only sold out because stock hit zero come back automatically
            availability: {
              $cond: [{ $eq: ['$soldOutReason', 'Stock ran out'] }, 'Available', '$availability'],
            },
            soldOutReason: {
              $cond: [{ $eq: ['$soldOutReason', 'Stock ran out'] }, '', '$soldOutReason'],
            },
          },
        },
      ],
      { new: true }
    );
    if (restored) emitMenuUpdated({ cafeId: claimed.cafeId, action: 'availability_updated', item: restored });
  }

  if (claimed.loyaltyPointsRedeemed > 0 && claimed.customerDetails?.phone) {
    await LoyaltyAccount.updateOne(
      { cafeId: claimed.cafeId, phone: claimed.customerDetails.phone },
      { $inc: { pointsBalance: claimed.loyaltyPointsRedeemed } }
    );
  }

  if (claimed.couponCode) {
    await releaseCouponUse({ cafeId: claimed.cafeId, code: claimed.couponCode });
  }
  return true;
}

/**
 * Side effects after an order changes status (called once the change is committed).
 * Never throws: a failed text message must not undo a kitchen or waiter action.
 */
export async function afterOrderStatusChange({ order, cafe = null }) {
  try {
    const cafeDoc = cafe || (await Cafe.findById(order.cafeId));
    if (!cafeDoc) return;

    if (['rejected', 'cancelled'].includes(order.status)) {
      await releaseOrderResources(order);
    }
    if (['served', 'completed'].includes(order.status)) {
      await awardLoyaltyPoints({ cafe: cafeDoc, order });
    }
    // Messages go out in the background so a slow SMS provider never delays staff screens
    void notifyOrderStatus({ cafe: cafeDoc, order });
  } catch (err) {
    console.error('[order-lifecycle] post-status hook failed:', err.message);
  }
}

/** "We got your order" message: at creation for counter orders, after capture for online ones. */
export async function notifyOrderReceived({ order, cafe = null }) {
  try {
    if (!order?.notifyChannel) return;
    const cafeDoc = cafe || (await Cafe.findById(order.cafeId));
    if (cafeDoc) void notifyOrderStatus({ cafe: cafeDoc, order });
  } catch (err) {
    console.error('[order-lifecycle] received notification failed:', err.message);
  }
}
