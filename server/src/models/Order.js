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
    customerDetails: {
      name: { type: String, trim: true, default: 'Guest' },
      email: { type: String, lowercase: true, trim: true, default: '' },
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
    feedback: {
      rating: {
        type: Number,
        min: 1,
        max: 5,
        default: null,
        validate: {
          validator: (v) => v === null || Number.isInteger(v),
          message: 'feedback rating must be an integer',
        },
      },
      comment: { type: String, trim: true, maxlength: 500, default: '' },
      submittedAt: { type: Date, default: null },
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
