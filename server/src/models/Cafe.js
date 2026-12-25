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
      // How guests may pay: 'both' (counter or online), 'counter' only, or 'online' only
      paymentMethods: { type: String, enum: ['both', 'counter', 'online'], default: 'both' },
      kitchenAutoAccept: { type: Boolean, default: false },
      soundAlerts: { type: Boolean, default: true },
      dailySummary: { type: Boolean, default: true },
      // When true, guests cannot place orders outside the configured business hours
    },
    // Guests pay straight to the cafe's own UPI ID; staff confirm each payment (no gateway, no fee)
    upi: {
      enabled: { type: Boolean, default: false },
      vpa: { type: String, trim: true, lowercase: true, default: '' },
      payeeName: { type: String, trim: true, maxlength: 60, default: '' },
      // The payment QR from the cafe's own UPI app. Guests scan it and type the amount, which
      // works even where UPI apps refuse links with a filled-in amount ("limit exceeded").
      qrAssetId: { type: Schema.Types.ObjectId, ref: 'Asset', default: null },
    },
    branding: {
      logoAssetId: { type: Schema.Types.ObjectId, ref: 'Asset', default: null },
      // Curated palette id, or 'custom' to use customColors
      themeId: { type: String, trim: true, default: 'roastery' },
      customColors: {
        primary: { type: String, trim: true, default: '' },
        accent: { type: String, trim: true, default: '' },
      },
      defaultLanguage: { type: String, enum: ['en', 'hi', 'mr'], default: 'en' },
    },
    loyalty: {
      enabled: { type: Boolean, default: false },
      // Points earned per ₹100 of the final bill (1 point = ₹1 when redeemed)
      pointsPer100Rupees: { type: Number, default: 5, min: 0, max: 100 },
      minRedeemPoints: { type: Number, default: 50, min: 1 },
      // Highest share of the bill that points can pay for (percent)
      maxRedeemPercent: { type: Number, default: 20, min: 1, max: 100 },
    },
    notifications: {
      whatsappEnabled: { type: Boolean, default: false },
      smsEnabled: { type: Boolean, default: false },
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
