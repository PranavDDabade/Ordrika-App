import mongoose from 'mongoose';

const { Schema } = mongoose;

const subscriptionPlanSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Plan name is required'],
      unique: true,
      trim: true,
    },
    slug: {
      type: String,
      required: [true, 'Plan slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    monthlyPricePaise: {
      type: Number,
      required: [true, 'monthlyPricePaise is required'],
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'monthlyPricePaise must be an integer',
      },
    },
    tagline: {
      type: String,
      trim: true,
      default: '',
    },
    features: {
      type: [String],
      default: [],
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    billingIntervalDays: {
      type: Number,
      default: 30,
      min: 1,
      max: 3650,
      validate: {
        validator: Number.isInteger,
        message: 'billingIntervalDays must be an integer',
      },
    },
    limits: {
      maxTables: { type: Number, default: null },
      maxStaff: { type: Number, default: null },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

export const SubscriptionPlan = mongoose.model(
  'SubscriptionPlan',
  subscriptionPlanSchema
);
