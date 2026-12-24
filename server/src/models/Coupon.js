import mongoose from 'mongoose';

const { Schema } = mongoose;

export const COUPON_TYPES = Object.freeze(['percent', 'flat']);

const couponSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      match: [/^[A-Z0-9_-]{3,24}$/, 'Code must be 3–24 letters, numbers, - or _'],
    },
    description: { type: String, trim: true, maxlength: 140, default: '' },
    type: { type: String, enum: COUPON_TYPES, required: true },
    // percent: basis points (1000 = 10%); flat: paise
    value: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'value must be an integer' },
    },
    maxDiscountPaise: { type: Number, default: null, min: 0 },
    minOrderPaise: { type: Number, default: 0, min: 0 },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    usageLimit: { type: Number, default: null, min: 1 },
    usedCount: { type: Number, default: 0, min: 0 },
    active: { type: Boolean, default: true },
    // Shown as an offer on the guest menu/cart; hidden codes still work when typed
    showToGuests: { type: Boolean, default: false },
  },
  { timestamps: true }
);

couponSchema.index({ cafeId: 1, code: 1 }, { unique: true });

export const Coupon = mongoose.model('Coupon', couponSchema);
