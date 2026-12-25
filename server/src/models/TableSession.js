import crypto from 'node:crypto';
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One phone that joined a table session. Its credential is a random token kept only on that
 * phone; the database stores its SHA-256 hash, so a leaked record cannot be used to act as the
 * guest. participantId is a public, non-secret handle shown to staff ("which guest ordered").
 */
const participantSchema = new Schema(
  {
    participantId: { type: String, required: true },
    tokenHash: { type: String, required: true, select: false },
    displayName: { type: String, trim: true, default: '', maxlength: 40 },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

/**
 * A group's visit to a table. Every phone that scans the table's QR code while the session is
 * open joins it as a participant; each orders, tracks and pays independently, and the session
 * ties those orders together for the kitchen, the waiter and the table bill.
 *
 * At most one session per table is open at a time: isOpen is true only while the session is
 * active or closing, and a unique partial index on (cafeId, tableId, isOpen) makes simultaneous
 * first scans converge on a single session.
 */
const tableSessionSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: { type: String, required: true, trim: true },
    // Short per-cafe number staff can say out loud ("session 1042")
    number: { type: Number, required: true },
    status: {
      type: String,
      enum: ['active', 'closing', 'closed'],
      default: 'active',
    },
    // true while active or closing; removed on close (drives the one-open-session index)
    isOpen: { type: Boolean, default: undefined },
    participants: { type: [participantSchema], default: [] },
    orderCount: { type: Number, default: 0, min: 0 },
    startedAt: { type: Date, default: Date.now },
    lastActivityAt: { type: Date, default: Date.now },
    closeRequestedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    closeReason: {
      type: String,
      enum: ['', 'staff', 'override', 'cleared', 'completed', 'table_freed', 'expired', 'table_deleted'],
      default: '',
    },
    closedBy: {
      userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    overrideReason: { type: String, trim: true, default: '', maxlength: 300 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        for (const p of ret.participants || []) delete p.tokenHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

tableSessionSchema.index(
  { cafeId: 1, tableId: 1, isOpen: 1 },
  { unique: true, partialFilterExpression: { isOpen: true } }
);
tableSessionSchema.index({ cafeId: 1, 'participants.tokenHash': 1 });
tableSessionSchema.index({ cafeId: 1, tableId: 1, startedAt: -1 });
tableSessionSchema.index({ cafeId: 1, status: 1, lastActivityAt: -1 });

tableSessionSchema.statics.hashParticipantToken = function hashParticipantToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

tableSessionSchema.statics.generateParticipantCredential = function generateParticipantCredential() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  return {
    participantId: `p_${crypto.randomBytes(8).toString('hex')}`,
    rawToken,
    tokenHash: this.hashParticipantToken(rawToken),
  };
};

export const TableSession =
  mongoose.models.TableSession || mongoose.model('TableSession', tableSessionSchema);
