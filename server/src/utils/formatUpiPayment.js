/** Shape of a direct UPI payment claim shared by guests and staff screens. */
export function formatUpiPayment(payment) {
  return {
    id: payment._id.toString(),
    scope: payment.scope,
    tableNumber: payment.tableNumber,
    orderNumbers: payment.orderNumbers || [],
    amountPaise: payment.amountPaise,
    vpa: payment.vpa,
    reference: payment.reference,
    status: payment.status,
    claimedAt: payment.createdAt,
    decidedAt: payment.decidedAt || null,
    decidedByName: payment.decidedBy?.name || '',
    rejectReason: payment.rejectReason || '',
  };
}
