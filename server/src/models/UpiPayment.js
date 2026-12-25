import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A payment the guest made straight to the cafe's UPI ID. Nothing confirms UPI payments
 * automatically: the guest says they paid (optionally with the 12-digit UPI reference) and staff
 * confirm or reject it.
 * Covers one order (pay in advance) or the whole table bill (pay at the end).
 */
const upiPaymentSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: { type: String, required: true },
    tableSessionId: { type: Schema.Types.ObjectId, ref: 'TableSession', default: null },
    scope: { type: String, enum: ['order', 'bill'], required: true },
    orderIds: [{ type: Schema.Types.ObjectId, ref: 'Order' }],
    orderNumbers: [{ type: Number }],
    amountPaise: { type: Number, required: true, min: 1 },
    vpa: { type: String, required: true },
    // Optional 12-digit UPI reference (UTR); empty when the guest did not add one
    reference: { type: String, default: '' },
    // Same as reference while the claim is open or confirmed, so one reference cannot pay twice.
    // Cleared on rejection so the guest can correct a typo.
    activeReference: { type: String, default: null },
    status: { type: String, enum: ['claimed', 'confirmed', 'rejected'], default: 'claimed' },
    decidedAt: { type: Date, default: null },
    decidedBy: {
      userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      name: { type: String, default: '' },
    },
    rejectReason: { type: String, default: '' },
  },
  { timestamps: true }
);

upiPaymentSchema.index({ cafeId: 1, status: 1, createdAt: -1 });
upiPaymentSchema.index(
  { cafeId: 1, activeReference: 1 },
  { unique: true, partialFilterExpression: { activeReference: { $type: 'string' } } }
);

export const UpiPayment =
  mongoose.models.UpiPayment || mongoose.model('UpiPayment', upiPaymentSchema);
