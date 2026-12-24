import mongoose from 'mongoose';

const { Schema } = mongoose;

const subscriptionNotificationSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', required: true },
    type: {
      type: String,
      enum: [
        'trial_ending',
        'trial_expired',
        'subscription_ending',
        'subscription_expired',
        'payment_success',
        'payment_failed',
        'subscription_cancelled',
        'subscription_changed',
      ],
      required: true,
    },
    severity: { type: String, enum: ['info', 'success', 'warning', 'danger'], default: 'info' },
    message: { type: String, required: true, maxlength: 400 },
    // Same event, same key: running a job twice can never notify twice
    dedupeKey: { type: String, required: true, unique: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

subscriptionNotificationSchema.index({ cafeId: 1, createdAt: -1 });

export const SubscriptionNotification = mongoose.model(
  'SubscriptionNotification',
  subscriptionNotificationSchema
);
