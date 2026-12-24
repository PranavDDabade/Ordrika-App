import mongoose from 'mongoose';

const { Schema } = mongoose;

const loyaltyAccountSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    phone: { type: String, required: true, trim: true },
    name: { type: String, trim: true, maxlength: 120, default: '' },
    pointsBalance: { type: Number, default: 0, min: 0 },
    lifetimePoints: { type: Number, default: 0, min: 0 },
    visits: { type: Number, default: 0, min: 0 },
    lastVisitAt: { type: Date, default: null },
    // One-time code for redeeming points (hashed); short-lived
    otpHash: { type: String, default: null, select: false },
    otpExpiresAt: { type: Date, default: null, select: false },
    otpAttempts: { type: Number, default: 0, select: false },
  },
  { timestamps: true }
);

loyaltyAccountSchema.index({ cafeId: 1, phone: 1 }, { unique: true });

export const LoyaltyAccount = mongoose.model('LoyaltyAccount', loyaltyAccountSchema);
