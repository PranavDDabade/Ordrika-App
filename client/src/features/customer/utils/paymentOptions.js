/** How the cafe lets guests pay, as the owner set it: 'both', 'counter' or 'online'. */
export function paymentMethodsSetting(cafe) {
  const value = cafe?.orderingPreferences?.paymentMethods;
  return value === 'counter' || value === 'online' ? value : 'both';
}

/** The cafe's own UPI ID ({ vpa, payeeName }) when guests can pay it directly, else null. */
export function cafeUpi(cafe) {
  const upi = cafe?.orderingPreferences?.upi;
  return upi?.vpa ? upi : null;
}

/**
 * Order-time payment methods a guest may pick when paying in advance.
 * When the cafe has its own UPI ID on, UPI is its online method: the money goes straight to the
 * cafe instead of through the platform's Razorpay account.
 */
export function allowedPaymentMethods(cafe) {
  const setting = paymentMethodsSetting(cafe);
  const online = cafeUpi(cafe) ? 'upi' : 'razorpay';
  if (setting === 'counter') return ['pay_at_counter'];
  if (setting === 'online') return [online];
  return [online, 'pay_at_counter'];
}

/**
 * upi:// link that opens the guest's UPI app with the cafe, note and (when given) the amount
 * filled in. Leave amountPaise out for a QR the guest scans and types the amount into.
 */
export function buildUpiLink({ vpa, payeeName, amountPaise, note }) {
  const params = new URLSearchParams({ pa: vpa, pn: (payeeName || '').slice(0, 50) });
  if (Number.isInteger(amountPaise)) params.set('am', (Math.max(0, amountPaise) / 100).toFixed(2));
  params.set('cu', 'INR');
  if (note) params.set('tn', note.slice(0, 50));
  return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
}
