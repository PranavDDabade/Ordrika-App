import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SUBSCRIPTION_PAYMENT_STATUSES = Object.freeze([
  'created', // Razorpay order exists, nothing paid yet
  'pending', // authorized by the bank, not captured yet
  'captured',
  'failed',
  'cancelled', // checkout closed or abandoned
  'refunded',
]);

/** One attempt by a cafe owner to pay for a plan. Order payments live in Payment. */
const subscriptionPaymentSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', required: true },
    planId: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
    // What was bought, exactly as it was when the owner paid
    planSnapshot: {
      name: { type: String, required: true },
      slug: { type: String, default: '' },
      entitlements: [{ _id: false, key: String, label: String, level: String }],
    },
    billingCycle: { type: String, enum: ['monthly', 'yearly'], required: true },
    amountPaise: {
      type: Number,
      required: true,
      min: 100,
      validate: { validator: Number.isInteger, message: 'amountPaise must be an integer' },
    },
    currency: { type: String, default: 'INR', uppercase: true, trim: true },
    providerOrderId: { type: String, default: null },
    providerPaymentId: { type: String, default: null },
    status: { type: String, enum: SUBSCRIPTION_PAYMENT_STATUSES, default: 'created' },
    method: { type: String, default: '' },
    signatureVerified: { type: Boolean, default: false },
    failureCode: { type: String, default: '', maxlength: 100 },
    failureDescription: { type: String, default: '', maxlength: 300 },
    capturedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    refundedAmountPaise: { type: Number, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },
    // The subscription period this payment bought
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
    lastCheckedAt: { type: Date, default: null },
    webhookEvents: {
      type: [{ _id: false, eventId: String, eventType: String, receivedAt: { type: Date, default: Date.now } }],
      default: undefined,
    },
  },
  { timestamps: true }
);

subscriptionPaymentSchema.index({ cafeId: 1, createdAt: -1 });
subscriptionPaymentSchema.index({ status: 1, createdAt: -1 });
subscriptionPaymentSchema.index(
  { providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } } }
);
subscriptionPaymentSchema.index(
  { providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } }
);
subscriptionPaymentSchema.index(
  { 'webhookEvents.eventId': 1 },
  { unique: true, partialFilterExpression: { 'webhookEvents.eventId': { $type: 'string' } } }
);

export const SubscriptionPayment = mongoose.model('SubscriptionPayment', subscriptionPaymentSchema);
