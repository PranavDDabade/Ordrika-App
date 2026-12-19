const inrFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats integer paise into INR currency display (e.g. 19900 -> "₹199.00").
 */
export function formatPaise(amountPaise) {
  const safePaise = Number.isFinite(Number(amountPaise)) ? Math.round(Number(amountPaise)) : 0;
  const sign = safePaise < 0 ? '-' : '';
  const absRupees = Math.abs(safePaise) / 100;
  return `${sign}₹${inrFormatter.format(absRupees)}`;
}

/**
 * Computes integer tax in paise using basis points (e.g. 800 bps = 8%).
 */
export function calculateTaxPaise(subtotalPaise, taxRateBps) {
  const safeSubtotal = Number.isInteger(subtotalPaise) && subtotalPaise > 0 ? subtotalPaise : 0;
  const safeBps = Number.isInteger(taxRateBps) && taxRateBps > 0 ? taxRateBps : 0;
  return Math.round((safeSubtotal * safeBps) / 10000);
}

/**
 * Formats tax basis points into a clean percentage label (e.g. 800 -> "8%", 550 -> "5.5%").
 */
export function formatTaxRateLabel(taxRateBps) {
  const safeBps = Number.isInteger(taxRateBps) && taxRateBps > 0 ? taxRateBps : 0;
  const pct = safeBps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/\.?0+$/, '')}%`;
}
