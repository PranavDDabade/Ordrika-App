import crypto from 'node:crypto';
import mongoose from 'mongoose';

const { Schema } = mongoose;

const integerValidator = {
  validator: Number.isInteger,
  message: '{PATH} must be an integer',
};

const orderAddOnSnapshotSchema = new Schema(
  {
    id: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    pricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
  },
  { _id: false }
);

const orderItemSnapshotSchema = new Schema(
  {
    menuItemId: {
      type: Schema.Types.ObjectId,
      ref: 'MenuItem',
      required: true,
    },
    nameSnapshot: {
      type: String,
      required: true,
      trim: true,
    },
    unitPricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: integerValidator,
    },
    selectedAddOns: {
      type: [orderAddOnSnapshotSchema],
      default: [],
    },
    specialInstructions: {
      type: String,
      trim: true,
      default: '',
    },
    lineTotalPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
  },
  { _id: false }
);

const orderSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    orderNumber: {
      type: Number,
      required: [true, 'orderNumber is required'],
      min: 1,
      validate: integerValidator,
    },
    tableId: {
      type: Schema.Types.ObjectId,
      ref: 'Table',
      required: [true, 'tableId is required'],
    },
    tableNumber: {
      type: String,
      required: [true, 'tableNumber is required'],
      trim: true,
    },
    // The table session (group visit) this order belongs to, and which guest's phone placed it.
    // Set by the server from the guest's participant credential, never from request fields.
    tableSessionId: { type: Schema.Types.ObjectId, ref: 'TableSession', default: null },
    participantId: { type: String, default: null },
    participantLabel: { type: String, trim: true, default: '' },
    customerDetails: {
      name: { type: String, trim: true, default: 'Guest' },
      email: { type: String, lowercase: true, trim: true, default: '' },
      // E.164-style digits with country code, e.g. 919876543210 ('' = not shared)
      phone: { type: String, trim: true, default: '' },
    },
    // Guest opted in to order updates on this channel (null = no messages)
    notifyChannel: { type: String, enum: ['whatsapp', 'sms', null], default: null },
    couponCode: { type: String, trim: true, uppercase: true, default: '' },
    discountPaise: { type: Number, default: 0, min: 0, validate: integerValidator },
    loyaltyPointsRedeemed: { type: Number, default: 0, min: 0 },
    loyaltyDiscountPaise: { type: Number, default: 0, min: 0, validate: integerValidator },
    // null until points are credited (on serve); guards against double credit
    loyaltyPointsEarned: { type: Number, default: null },
    // Set once stock / loyalty points / coupon use were given back after reject/cancel
    resourcesReleasedAt: { type: Date, default: null },
    rejection: {
      reason: { type: String, enum: ['out_of_stock', 'kitchen_busy', 'closing', 'other', null], default: null },
      outOfStockItems: { type: [String], default: [] },
    },
    items: {
      type: [orderItemSnapshotSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'Order must contain at least one item',
      },
    },
    subtotalPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
    taxPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
    totalPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator,
    },
    paymentMethod: {
      type: String,
      enum: ['pay_at_counter', 'razorpay'],
      default: 'pay_at_counter',
    },
    paymentStatus: {
      type: String,
      enum: ['Paid', 'Pending', 'Failed', 'Refunded', 'Partially refunded'],
      default: 'Pending',
    },
    paidAt: {
      type: Date,
      default: null,
    },
    // Customer-facing refund progress for cancelled online orders
    refundStatus: {
      type: String,
      enum: ['none', 'pending', 'processed', 'failed'],
      default: 'none',
    },
    // Set when the guest paid the whole table bill online (see BillPayment)
    billPaymentId: {
      type: Schema.Types.ObjectId,
      ref: 'BillPayment',
      default: null,
    },
    // Direct UPI payment the guest says they made; staff confirm or reject it (see UpiPayment)
    upi: {
      // The guest picked "Pay by UPI" at checkout (the order is stored as cafe-collected either way)
      chosen: { type: Boolean, default: false },
      status: { type: String, enum: ['none', 'claimed', 'confirmed', 'rejected'], default: 'none' },
      paymentId: { type: Schema.Types.ObjectId, ref: 'UpiPayment', default: null },
      reference: { type: String, default: '' },
      rejectReason: { type: String, default: '' },
    },
    latestPaymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
    },
    status: {
      type: String,
      enum: ['new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled', 'rejected'],
      default: 'new',
    },
    statusReason: {
      type: String,
      trim: true,
      maxlength: 250,
      default: '',
    },
    noteTag: {
      type: String,
      enum: ['ALLERGY', 'NOTE', 'WAITER', null],
      default: null,
    },
    noteText: {
      type: String,
      trim: true,
      default: '',
    },
    waiterId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    waiterNotifiedAt: {
      type: Date,
      default: null,
    },
    timestampsByStatus: {
      receivedAt: { type: Date, default: Date.now },
      acceptedAt: { type: Date, default: null },
      preparingAt: { type: Date, default: null },
      readyAt: { type: Date, default: null },
      servedAt: { type: Date, default: null },
      completedAt: { type: Date, default: null },
      cancelledAt: { type: Date, default: null },
      rejectedAt: { type: Date, default: null },
    },
    trackingTokenHash: {
      type: String,
      required: [true, 'trackingTokenHash is required'],
      select: false,
    },
    trackingTokenEncrypted: {
      type: String,
      default: null,
      select: false,
    },
    idempotencyKey: {
      type: String,
      required: [true, 'idempotencyKey is required'],
      trim: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.trackingTokenHash;
        delete ret.trackingTokenEncrypted;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.trackingTokenHash;
        delete ret.trackingTokenEncrypted;
        delete ret.__v;
        return ret;
      },
    },
  }
);

orderSchema.index({ cafeId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ cafeId: 1, status: 1, createdAt: -1 });
orderSchema.index({ cafeId: 1, tableId: 1, status: 1 });
orderSchema.index({ cafeId: 1, tableSessionId: 1, createdAt: 1 });
orderSchema.index({ paymentMethod: 1, status: 1, createdAt: 1 });
orderSchema.index({ cafeId: 1, 'timestampsByStatus.readyAt': -1 });
// Newest-first order lists, today's revenue and date-range reports
orderSchema.index({ cafeId: 1, createdAt: -1, orderNumber: -1 });
// Platform-wide "orders today"
orderSchema.index({ createdAt: -1 });
// Order counts by payment status (live orders header), read from the index alone
orderSchema.index({ cafeId: 1, paymentStatus: 1 });
// "Served today" (waiter) and "completed today" (kitchen) counters
orderSchema.index({ cafeId: 1, status: 1, 'timestampsByStatus.servedAt': 1 });
orderSchema.index({ cafeId: 1, status: 1, 'timestampsByStatus.completedAt': 1 });
orderSchema.index({ cafeId: 1, idempotencyKey: 1 }, { unique: true });
orderSchema.index({ trackingTokenHash: 1 }, { unique: true });

orderSchema.statics.hashTrackingToken = function hashTrackingToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

orderSchema.statics.generateTrackingTokenPair = function generateTrackingTokenPair() {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = this.hashTrackingToken(rawToken);
  return { rawToken, tokenHash };
};

export const Order = mongoose.model('Order', orderSchema);
