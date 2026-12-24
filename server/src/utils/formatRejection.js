/**
 * API shape of an order's rejection. Item ids stay internal-facing (`outOfStockItemIds`);
 * `outOfStockItems` carries the dish names guests and staff read.
 */
export function formatRejection(order) {
  if (!order?.rejection?.reason) return null;
  const ids = (order.rejection.outOfStockItems || []).map(String);
  const names = [
    ...new Set(
      (order.items || [])
        .filter((i) => ids.includes(String(i.menuItemId)))
        .map((i) => i.nameSnapshot || i.name)
        .filter(Boolean)
    ),
  ];
  return { reason: order.rejection.reason, outOfStockItems: names, outOfStockItemIds: ids };
}
