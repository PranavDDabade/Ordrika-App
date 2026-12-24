import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SUBSCRIPTION_STATUSES = Object.freeze([
  'Trial',
  'Active',
  'Past due',
  'Pending', // no access; a checkout was started
  'Payment failed', // no access; the last checkout failed
  'Cancelled', // keeps access until renewalDate unless terminatedAt is set
  'Expired',
  'Suspended',
]);

/**
 * The one subscription record of a cafe. renewalDate is the moment access ends unless it is renewed.
 * Past periods are kept in SubscriptionPayment, Invoice and SecurityEvent.
 */
const subscriptionSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
      unique: true,
    },
    // Empty during the free trial
    planId: {
      type: Schema.Types.ObjectId,
      ref: 'SubscriptionPlan',
      default: null,
    },
    status: {
      type: String,
      enum: SUBSCRIPTION_STATUSES,
      default: 'Active',
    },
    startDate: {
      type: Date,
      required: [true, 'startDate is required'],
    },
    renewalDate: {
      type: Date,
      required: [true, 'renewalDate is required'],
    },
    billingCycle: { type: String, enum: ['monthly', 'yearly', null], default: null },
    // How the current period was granted
    source: {
      type: String,
      enum: ['trial', 'payment', 'admin', 'complimentary'],
      default: 'admin',
    },
    // Plan name and price as they were when the current period was bought
    planSnapshot: {
      name: { type: String, default: '' },
      slug: { type: String, default: '' },
      pricePaise: { type: Number, default: 0, min: 0 },
    },
    lastPaymentId: { type: Schema.Types.ObjectId, ref: 'SubscriptionPayment', default: null },
    trial: {
      startedAt: { type: Date, default: null },
      endsAt: { type: Date, default: null },
      // Email that used its one free trial (set at signup)
      ownerEmail: { type: String, lowercase: true, trim: true },
    },
    cancelledAt: { type: Date, default: null },
    terminatedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    suspendedAt: { type: Date, default: null },
    statusBeforeSuspension: { type: String, default: '' },
    cancellations: [
      {
        _id: false,
        at: { type: Date, required: true },
        byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        byRole: { type: String, default: '' },
        reason: { type: String, default: '', maxlength: 300 },
        immediate: { type: Boolean, default: false },
        accessUntil: { type: Date, default: null },
      },
    ],
    billingDetails: {
      contactEmail: { type: String, lowercase: true, trim: true, default: '' },
      cardLast4: { type: String, trim: true, default: '' },
      brand: { type: String, trim: true, default: '' },
      autoRetry: { type: Boolean, default: true },
    },
  },
  {
    timestamps: true,
  }
);

subscriptionSchema.index({ status: 1, renewalDate: 1 });
// One free trial per owner email, even if two signups arrive at the same moment
subscriptionSchema.index(
  { 'trial.ownerEmail': 1 },
  { unique: true, partialFilterExpression: { 'trial.ownerEmail': { $type: 'string' } } }
);

export const Subscription = mongoose.model('Subscription', subscriptionSchema);
