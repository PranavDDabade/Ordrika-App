import mongoose from 'mongoose';

/** Platform-wide billing options (a single document). */
const billingSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'billing', unique: true, immutable: true },
    trialDays: { type: Number, default: 7, min: 1, max: 90 },
    supportEmail: { type: String, trim: true, lowercase: true, default: '', maxlength: 200 },
    // Set once, so plans a super admin deletes are not recreated on restart
    defaultPlansSeededAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const BillingSettings = mongoose.model('BillingSettings', billingSettingsSchema);

export async function getBillingSettings(session = null) {
  const doc = await BillingSettings.findOne({ key: 'billing' }).session(session);
  return {
    trialDays: doc?.trialDays || 7,
    supportEmail: doc?.supportEmail || '',
  };
}
