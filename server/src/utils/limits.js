/**
 * The largest amounts and quantities CafeFlow accepts. The browser has the same file, so a form can
 * say it before sending; a test in the root folder keeps the two equal. Amounts are in paise.
 */
export const LIMITS = Object.freeze({
  menuPricePaise: 1_00_000_00, // ₹1,00,000 for one dish
  addOnPricePaise: 1_00_000_00,
  itemQuantity: 50, // of one line
  orderLines: 50,
  orderTotalPaise: 10_00_000_00, // ₹10,00,000 for one order
  couponPercentBps: 10000, // 100%
  couponAmountPaise: 1_00_000_00, // a fixed discount, and the most a percentage may take off
  couponMinOrderPaise: 10_00_000_00,
  couponUses: 10_00_000,
  taxRateBps: 5000, // 50%
  stockQuantity: 100000,
  planPricePaise: 10_00_000_00,
});

const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`;

/** Says what is wrong with an amount in paise, or returns ''. NaN, text and fractions are refused. */
export function amountProblem(amountPaise, maxPaise, label = 'The amount') {
  if (typeof amountPaise !== 'number' || !Number.isInteger(amountPaise) || amountPaise < 0) {
    return `${label} must be zero or more, with at most two decimals.`;
  }
  return amountPaise > maxPaise ? `${label} can be at most ${rupees(maxPaise)}.` : '';
}
