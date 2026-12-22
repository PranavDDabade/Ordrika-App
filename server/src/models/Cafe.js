import mongoose from 'mongoose';

const { Schema } = mongoose;

const cafeSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Cafe name is required'],
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: [true, 'Cafe slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers, and hyphens'],
    },
    publicUrl: {
      type: String,
      trim: true,
      default: '',
    },
    contactEmail: {
      type: String,
      required: [true, 'Contact email is required'],
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    location: {
      type: String,
      trim: true,
      default: '',
    },
    address: {
      type: String,
      trim: true,
      default: '',
    },
    timezone: {
      type: String,
      trim: true,
      default: 'America / New York (EST)',
    },
    status: {
      type: String,
      enum: ['Active', 'Trial', 'Past due', 'Suspended'],
      default: 'Active',
    },
    suspensionReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    businessHours: {
      weekday: { type: String, trim: true, default: '7:00 am – 8:00 pm' },
      weekend: { type: String, trim: true, default: '8:00 am – 9:00 pm' },
    },
    preferences: {
      acceptNewOrders: { type: Boolean, default: true },
      acceptOrdersOutsideHours: { type: Boolean, default: false },
      tableService: { type: Boolean, default: true },
      guestCheckout: { type: Boolean, default: true },
      requireCustomerDetails: { type: Boolean, default: false },
      // false: guests order freely and pay once at the end of the meal (counter / waiter)
      payBeforeCooking: { type: Boolean, default: false },
      kitchenAutoAccept: { type: Boolean, default: false },
      soundAlerts: { type: Boolean, default: true },
      dailySummary: { type: Boolean, default: true },
    },
    taxRateBps: {
      type: Number,
      default: 0,
      min: [0, 'taxRateBps cannot be negative'],
      max: [5000, 'taxRateBps cannot exceed 5000 (50%)'],
      validate: {
        validator: Number.isInteger,
        message: 'taxRateBps must be an integer (basis points, e.g. 800 = 8%)',
      },
    },
    wifiName: {
      type: String,
      trim: true,
      default: '',
    },
    openUntilLabel: {
      type: String,
      trim: true,
      default: '',
    },
    seasonalPromo: {
      title: { type: String, trim: true, default: '' },
      subtitle: { type: String, trim: true, default: '' },
    },
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export const Cafe = mongoose.model('Cafe', cafeSchema);
