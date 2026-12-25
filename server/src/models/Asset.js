import mongoose from 'mongoose';

const { Schema } = mongoose;

// upi_qr: the cafe's own payment QR from its UPI app, shown to guests as-is
export const ASSET_KINDS = Object.freeze(['logo', 'menu', 'upi_qr']);
export const ASSET_CONTENT_TYPES = Object.freeze(['image/webp', 'image/jpeg', 'image/png']);
export const MAX_ASSET_BYTES = 1024 * 1024; // 1 MB (client resizes before upload)

/**
 * Small cafe-owned images (menu photos, logos) stored in MongoDB so they survive
 * redeploys on hosts with ephemeral disks (e.g. Render). Served by GET /api/assets/:id.
 */
const assetSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true, index: true },
    kind: { type: String, enum: ASSET_KINDS, required: true },
    contentType: { type: String, enum: ASSET_CONTENT_TYPES, required: true },
    size: { type: Number, required: true, min: 1, max: MAX_ASSET_BYTES },
    sha256: { type: String, required: true },
    data: { type: Buffer, required: true, select: false },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

assetSchema.index({ cafeId: 1, sha256: 1, kind: 1 });

export const Asset = mongoose.model('Asset', assetSchema);
