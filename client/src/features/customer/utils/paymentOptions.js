/** How the cafe lets guests pay, as the owner set it: 'both', 'counter' or 'online'. */
export function paymentMethodsSetting(cafe) {
  const value = cafe?.orderingPreferences?.paymentMethods;
  return value === 'counter' || value === 'online' ? value : 'both';
}

/** Order-time payment methods a guest may pick when paying in advance. */
export function allowedPaymentMethods(cafe) {
  const setting = paymentMethodsSetting(cafe);
  if (setting === 'counter') return ['pay_at_counter'];
  if (setting === 'online') return ['razorpay'];
  return ['razorpay', 'pay_at_counter'];
}
