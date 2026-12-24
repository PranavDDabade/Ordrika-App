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
    // null: the plan is not sold yearly
    yearlyPricePaise: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (v) => v === null || Number.isInteger(v),
        message: 'yearlyPricePaise must be an integer or null',
      },
    },
    tagline: {
      type: String,
      trim: true,
      default: '',
    },
    description: { type: String, trim: true, default: '', maxlength: 500 },
    // What the plan unlocks (see utils/planFeatures.js); `features` is marketing text only
    entitlements: [{ _id: false, key: String, label: String, level: String }],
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
