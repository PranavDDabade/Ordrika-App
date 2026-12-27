import { getEnv } from '../config/env.js';

/** How guests may pay, as the owner set it in Settings. */
export const PAYMENT_METHOD_OPTIONS = ['both', 'counter', 'online'];

// name@bank, e.g. willowcafe@okaxis or 9876543210@ybl
export const UPI_VPA_PATTERN = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9.-]{1,63}$/i;

/** The cafe's own UPI ID for direct payments, or null when not set up. */
export function getUpiDetails(cafe) {
  const upi = cafe?.upi;
  if (!upi?.enabled || !UPI_VPA_PATTERN.test(upi.vpa || '')) return null;
  return {
    vpa: upi.vpa,
    payeeName: upi.payeeName || cafe.name || '',
    qrUrl: upi.qrAssetId ? `/api/assets/${upi.qrAssetId.toString()}` : '',
  };
}

/** Whether guests may use the Razorpay checkout at all (GUEST_ONLINE_PAYMENTS). */
export function isGuestOnlinePaymentOn() {
  return getEnv().guestOnlinePayments;
}

export function getPaymentOptions(cafe) {
  const chosen = PAYMENT_METHOD_OPTIONS.includes(cafe?.preferences?.paymentMethods)
    ? cafe.preferences.paymentMethods
    : 'both';
  // Direct UPI counts as paying online
  const upi = chosen !== 'counter' ? getUpiDetails(cafe) : null;
  // With the Razorpay checkout off and no UPI ID there is no online way to pay. Guests must still
  // be able to order, so the cafe takes payment at the counter whatever it chose.
  const methods = upi || isGuestOnlinePaymentOn() ? chosen : 'counter';
  return {
    // 'advance': pay while ordering, before the kitchen cooks. 'end': one bill after the meal.
    timing: cafe?.preferences?.payBeforeCooking === true ? 'advance' : 'end',
    methods,
    counterAllowed: methods !== 'online',
    onlineAllowed: methods !== 'counter',
    upi,
  };
}

/**
 * Whether an order may be placed with this payment method.
 * Pay-at-end orders are "pay_at_counter" orders that wait on the table bill, so they stay
 * allowed when only online payment is on: the bill itself is then paid online.
 */
export function paymentMethodRefusal(cafe, paymentMethod) {
  const options = getPaymentOptions(cafe);
  if ((paymentMethod === 'razorpay' || paymentMethod === 'upi') && !options.onlineAllowed) {
    return 'This cafe takes payment at the counter only.';
  }
  // The cafe's own UPI ID replaces the card checkout; a page opened before UPI was switched on
  // may still offer it
  if (paymentMethod === 'razorpay' && options.upi) {
    return 'This cafe now takes UPI payments directly. Please choose Pay by UPI.';
  }
  if (paymentMethod === 'upi' && !options.upi) {
    return 'This cafe does not take UPI payments right now.';
  }
  if (paymentMethod === 'pay_at_counter' && options.timing === 'advance' && !options.counterAllowed) {
    return 'This cafe takes online payment only. Please pay online to place your order.';
  }
  return null;
}
