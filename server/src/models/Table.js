import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { encryptQrToken } from '../utils/tokenCrypto.js';

const { Schema } = mongoose;

const tableSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    number: {
      type: String,
      required: [true, 'Table number is required'],
      trim: true,
    },
    seats: {
      type: Number,
      required: [true, 'Seat count is required'],
      min: 1,
      max: 32,
      validate: {
        validator: Number.isInteger,
        message: 'seats must be an integer',
      },
    },
    area: {
      type: String,
      enum: ['Main floor', 'Patio'],
      default: 'Main floor',
    },
    status: {
      type: String,
      enum: ['Available', 'Occupied'],
      default: 'Available',
    },
    activeOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    // When the current group of guests' visit began. Reset every time the table is freed, so
    // the next guests never see the previous group's bill, orders or waiter requests.
    sittingStartedAt: {
      type: Date,
      default: null,
    },
    assignedWaiterId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    qrTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    // AES-256-GCM copy of the current raw QR token so admins can re-show / re-print
    // the same QR without rotating it. Never returned in JSON.
    qrTokenEncrypted: {
      type: String,
      default: null,
      select: false,
    },
    qrConfig: {
      destinationPath: { type: String, trim: true, default: '' },
      printFormat: { type: String, trim: true, default: 'Table tent · A6' },
      brandColor: { type: String, trim: true, default: '#173F35' },
      version: { type: Number, default: 1, min: 1 },
      scansToday: { type: Number, default: 0, min: 0 },
      lastGeneratedAt: { type: Date, default: null },
      revokedAt: { type: Date, default: null },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.qrTokenHash;
        delete ret.qrTokenEncrypted;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.qrTokenHash;
        delete ret.qrTokenEncrypted;
        delete ret.__v;
        return ret;
      },
    },
  }
);

tableSchema.index({ cafeId: 1, number: 1 }, { unique: true });
tableSchema.index({ qrTokenHash: 1 }, { sparse: true });

tableSchema.statics.hashQrToken = function hashQrToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

tableSchema.methods.regenerateQrToken = function regenerateQrToken() {
  const rawToken = crypto.randomBytes(24).toString('hex');
  this.qrTokenHash = this.constructor.hashQrToken(rawToken);
  this.qrTokenEncrypted = encryptQrToken(rawToken, { cafeId: this.cafeId, tableId: this._id });
  this.qrConfig.version = (this.qrConfig.version || 0) + 1;
  this.qrConfig.lastGeneratedAt = new Date();
  this.qrConfig.revokedAt = null;
  return rawToken;
};

tableSchema.methods.revokeQrToken = function revokeQrToken() {
  this.qrTokenHash = null;
  this.qrTokenEncrypted = null;
  this.qrConfig.revokedAt = new Date();
};

export const Table = mongoose.model('Table', tableSchema);
