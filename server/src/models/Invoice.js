import mongoose from 'mongoose';

const { Schema } = mongoose;

const invoiceSchema = new Schema(
  {
    invoiceNumber: {
      type: String,
      required: [true, 'invoiceNumber is required'],
      unique: true,
      trim: true,
    },
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
    },
    planNameSnapshot: {
      type: String,
      required: [true, 'planNameSnapshot is required'],
      trim: true,
    },
    amountPaise: {
      type: Number,
      required: [true, 'amountPaise is required'],
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'amountPaise must be an integer',
      },
    },
    status: {
      type: String,
      enum: ['Paid', 'Failed', 'Pending', 'Refunded'],
      default: 'Paid',
    },
    issuedAt: {
      type: Date,
      required: [true, 'issuedAt is required'],
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

invoiceSchema.index({ cafeId: 1, issuedAt: -1 });

export const Invoice = mongoose.model('Invoice', invoiceSchema);
