export const PAYMENT_STATUSES = Object.freeze([
  'created',
  'pending',
  'authorized',
  'captured',
  'failed',
  'refunded',
  'partially_refunded',
]);

export const REFUND_STATUSES = Object.freeze(['none', 'partial', 'full']);
