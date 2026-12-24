/** How guests may pay, as the owner set it in Settings. */
export const PAYMENT_METHOD_OPTIONS = ['both', 'counter', 'online'];

export function getPaymentOptions(cafe) {
  const methods = PAYMENT_METHOD_OPTIONS.includes(cafe?.preferences?.paymentMethods)
    ? cafe.preferences.paymentMethods
    : 'both';
  return {
    // 'advance': pay while ordering, before the kitchen cooks. 'end': one bill after the meal.
    timing: cafe?.preferences?.payBeforeCooking === true ? 'advance' : 'end',
    methods,
    counterAllowed: methods !== 'online',
    onlineAllowed: methods !== 'counter',
  };
}

/**
 * Whether an order may be placed with this payment method.
 * Pay-at-end orders are "pay_at_counter" orders that wait on the table bill, so they stay
 * allowed when only online payment is on: the bill itself is then paid online.
 */
export function paymentMethodRefusal(cafe, paymentMethod) {
  const options = getPaymentOptions(cafe);
  if (paymentMethod === 'razorpay' && !options.onlineAllowed) {
    return 'This cafe takes payment at the counter only.';
  }
  if (paymentMethod === 'pay_at_counter' && options.timing === 'advance' && !options.counterAllowed) {
    return 'This cafe takes online payment only. Please pay online to place your order.';
  }
  return null;
}
