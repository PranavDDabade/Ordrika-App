import mongoose from 'mongoose';

const { Schema } = mongoose;

const securityEventSchema = new Schema(
  {
    event: {
      type: String,
      required: [true, 'event is required'],
      trim: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    userName: {
      type: String,
      required: [true, 'userName is required'],
      trim: true,
    },
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      default: null,
    },
    workspaceName: {
      type: String,
      required: [true, 'workspaceName is required'],
      trim: true,
    },
    occurredAt: {
      type: Date,
      default: Date.now,
    },
    action: {
      type: String,
      trim: true,
      default: '',
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    orderNumber: {
      type: Number,
      default: null,
    },
    assistanceRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'AssistanceRequest',
      default: null,
    },
    tableNumber: {
      type: String,
      trim: true,
      default: '',
    },
    previousStatus: {
      type: String,
      trim: true,
      default: '',
    },
    newStatus: {
      type: String,
      trim: true,
      default: '',
    },
    reason: { type: String, trim: true, default: '', maxlength: 300 },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null },
  },
  {
    timestamps: true,
  }
);

securityEventSchema.index({ cafeId: 1, occurredAt: -1 });
securityEventSchema.index({ cafeId: 1, orderId: 1, occurredAt: -1 });

export const SecurityEvent = mongoose.model('SecurityEvent', securityEventSchema);
