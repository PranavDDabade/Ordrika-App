const CLOSED = ['completed', 'cancelled', 'rejected'];

export const isOrderClosed = (order) => Boolean(order && CLOSED.includes(order.status));

export const isAwaitingOnlinePayment = (order) =>
  Boolean(
    order &&
      order.paymentMethod === 'razorpay' &&
      order.paymentStatus !== 'Paid' &&
      !isOrderClosed(order)
  );

/** `t` is the guest-language translator from useT(). */
export function describeRefund(order, t) {
  // Money paid at the counter or by direct UPI is given back by the staff, not by the bank
  if (order?.paymentMethod === 'pay_at_counter' && ['cancelled', 'rejected'].includes(order.status)) {
    if (order.refundStatus === 'pending') return t('refund.counterPending');
    if (order.refundStatus === 'processed') return t('refund.counterProcessed');
  }
  const extra = !['cancelled', 'rejected'].includes(order?.status) ? 'Extra' : '';
  switch (order?.refundStatus) {
    case 'processed':
      return t(`refund.processed${extra}`);
    case 'pending':
      return t(`refund.pending${extra}`);
    case 'failed':
      return t(`refund.failed${extra}`);
    default:
      return '';
  }
}

export function describeWait(order, t) {
  const minutes = order?.estimatedWaitMinutes;
  if (!minutes || isAwaitingOnlinePayment(order)) return '';
  if (!['new', 'accepted', 'preparing'].includes(order.status)) return '';
  return t('wait.usual', { n: minutes });
}

export const ORDER_TYPE_NAMES = Object.freeze({ takeaway: 'Takeaway', counter: 'Counter sale' });

/** The same, with the group that pays for it: "Table 05 · Bill 2". */
export const describeOrderBill = (order) =>
  [describeOrderPlace(order), order?.billingPartyId && order.billingPartyLabel].filter(Boolean).join(' · ');

/** Where an order belongs, for staff: "Table 05", "Takeaway" or "Counter sale". */
export const describeOrderPlace = (order) =>
  ORDER_TYPE_NAMES[order?.orderType] || `Table ${order?.tableNumber || '—'}`;
