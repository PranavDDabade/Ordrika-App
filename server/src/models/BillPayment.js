import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One online payment for a whole table bill (several pay-at-end orders at once).
 * Kept apart from Payment, which is strictly one payment per order.
 */
const billPaymentSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: { type: String, required: true },
    tableSessionId: { type: Schema.Types.ObjectId, ref: 'TableSession', default: null },
    orderIds: [{ type: Schema.Types.ObjectId, ref: 'Order' }],
    orderNumbers: [{ type: Number }],
    amountPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'INR', uppercase: true },
    provider: { type: String, enum: ['razorpay'], default: 'razorpay' },
    providerOrderId: { type: String, default: null },
    providerPaymentId: { type: String, default: null },
    status: { type: String, enum: ['created', 'captured', 'failed'], default: 'created' },
    method: { type: String, default: '' },
    capturedAt: { type: Date, default: null },
    // Orders already settled another way (e.g. cash) before this payment landed are refunded
    refundedAmountPaise: { type: Number, default: 0, min: 0 },
    providerRefundId: { type: String, default: null },
    refundError: { type: String, default: '' },
  },
  { timestamps: true }
);

billPaymentSchema.index({ providerOrderId: 1 }, { unique: true, sparse: true });
billPaymentSchema.index({ cafeId: 1, tableId: 1, status: 1, createdAt: -1 });

export const BillPayment =
  mongoose.models.BillPayment || mongoose.model('BillPayment', billPaymentSchema);
