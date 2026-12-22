const CLOSED = ['completed', 'cancelled', 'rejected'];

export const isOrderClosed = (order) => Boolean(order && CLOSED.includes(order.status));

export const isAwaitingOnlinePayment = (order) =>
  Boolean(
    order &&
      order.paymentMethod === 'razorpay' &&
      order.paymentStatus !== 'Paid' &&
      !isOrderClosed(order)
  );

export function describeRefund(order) {
  const extraPayment = !['cancelled', 'rejected'].includes(order?.status);
  const subject = extraPayment ? 'Your extra payment' : 'Your payment';
  switch (order?.refundStatus) {
    case 'processed':
      return `${subject} has been refunded. Banks usually show it within 5–7 working days.`;
    case 'pending':
      return `${subject} is being refunded.`;
    case 'failed':
      return `${subject} could not be refunded automatically yet. The cafe has been alerted. Please show this screen to a staff member.`;
    default:
      return '';
  }
}

export function describeWait(order) {
  const minutes = order?.estimatedWaitMinutes;
  if (!minutes || isAwaitingOnlinePayment(order)) return '';
  if (!['new', 'accepted', 'preparing'].includes(order.status)) return '';
  return `Orders are usually ready in about ${minutes} min right now.`;
}
