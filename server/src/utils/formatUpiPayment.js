/** Shape of a direct UPI payment claim shared by guests and staff screens. */
export function formatUpiPayment(payment) {
  return {
    id: String(payment.id || payment._id),
    scope: payment.scope,
    tableNumber: payment.tableNumber,
    billingPartyId: payment.billingPartyId ? String(payment.billingPartyId) : null,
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
