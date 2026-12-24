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
