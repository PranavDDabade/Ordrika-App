import mongoose from 'mongoose';

const { Schema } = mongoose;

const subscriptionSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
      unique: true,
    },
    planId: {
      type: Schema.Types.ObjectId,
      ref: 'SubscriptionPlan',
      required: [true, 'planId is required'],
    },
    status: {
      type: String,
      enum: ['Active', 'Trial', 'Past due', 'Cancelled', 'Expired'],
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

export const Subscription = mongoose.model('Subscription', subscriptionSchema);
