import mongoose from 'mongoose';

const { Schema } = mongoose;

const integerValidator = {
  validator: Number.isInteger,
  message: '{PATH} must be an integer',
};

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

const webhookEventLogSchema = new Schema(
  {
    eventId: { type: String, required: true, trim: true },
    eventType: { type: String, required: true, trim: true },
    receivedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const paymentSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: [true, 'orderId is required'],
    },
    // Copied from the order: lets a future shared or split bill find the session's payments
    tableSessionId: { type: Schema.Types.ObjectId, ref: 'TableSession', default: null },
    orderNumber: {
      type: Number,
      required: [true, 'orderNumber is required'],
      min: 1,
      validate: integerValidator,
    },
    provider: {
      type: String,
      enum: ['razorpay'],
      default: 'razorpay',
      required: true,
    },
    providerOrderId: {
      type: String,
      trim: true,
      default: null,
    },
    providerPaymentId: {
      type: String,
      trim: true,
      default: null,
    },
    amountPaise: {
      type: Number,
      required: [true, 'amountPaise is required'],
      min: [1, 'amountPaise must be greater than 0'],
      validate: integerValidator,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: 'INR',
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'created',
      required: true,
    },
    method: {
      type: String,
      trim: true,
      default: '',
    },
    receipt: {
      type: String,
      trim: true,
      default: '',
    },
    failureCode: {
      type: String,
      trim: true,
      default: '',
    },
    failureDescription: {
      type: String,
      trim: true,
      default: '',
    },
    signatureVerified: {
      type: Boolean,
      default: false,
    },
    capturedAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    refundStatus: {
      type: String,
      enum: REFUND_STATUSES,
      default: 'none',
    },
    refundedAmountPaise: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerValidator,
    },
    // Refund request lifecycle ("none" until a refund is requested)
    refundState: {
      type: String,
      enum: ['none', 'pending', 'processed', 'failed'],
      default: 'none',
    },
    providerRefundId: { type: String, trim: true, default: null },
    refundReason: { type: String, trim: true, default: '' },
    refundError: { type: String, trim: true, default: '' },
    refundAttempts: { type: Number, default: 0, min: 0 },
    refundRequestedAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    // Last time the background sweeper asked Razorpay about this payment
    lastCheckedAt: { type: Date, default: null },
    webhookEvents: {
      type: [webhookEventLogSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Query payments per cafe and per order
paymentSchema.index({ cafeId: 1, orderId: 1, createdAt: -1 });

// Background refund follow-up
paymentSchema.index({ refundState: 1, refundRequestedAt: 1 });

// Ensure providerOrderId is unique when present
paymentSchema.index(
  { providerOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerOrderId: { $type: 'string' } },
  }
);

// Ensure providerPaymentId cannot be associated with multiple unrelated payments
paymentSchema.index(
  { providerPaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerPaymentId: { $type: 'string' } },
  }
);

// Prevent duplicate successful captures/refunds for the same CafeFlow order
paymentSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['captured', 'refunded', 'partially_refunded'] },
    },
  }
);

// Prevent more than one concurrent active Razorpay checkout order per CafeFlow order
paymentSchema.index(
  { orderId: 1, provider: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['created', 'pending', 'authorized'] },
    },
  }
);

// Enforce unique processed webhook event IDs across Payment documents
paymentSchema.index(
  { 'webhookEvents.eventId': 1 },
  {
    unique: true,
    sparse: true,
  }
);

export const Payment = mongoose.model('Payment', paymentSchema);
