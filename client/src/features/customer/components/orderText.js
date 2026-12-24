/** Guest-facing reason for a rejected order; out-of-stock gets a specific, kinder message. */
export function declineMessage(order, t) {
  if (order?.rejection?.reason === 'out_of_stock' && order.rejection.outOfStockItems?.length) {
    return t('track.outOfStock', { items: order.rejection.outOfStockItems.join(', ') });
  }
  return order?.statusReason ? t('track.reason', { reason: order.statusReason }) : t('confirm.declinedBody');
}
