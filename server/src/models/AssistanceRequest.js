import mongoose from 'mongoose';

const { Schema } = mongoose;

const assistanceRequestSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    tableId: {
      type: Schema.Types.ObjectId,
      ref: 'Table',
      required: [true, 'tableId is required'],
    },
    tableNumber: {
      type: String,
      required: [true, 'tableNumber is required'],
      trim: true,
    },
    requestType: {
      type: String,
      trim: true,
      default: 'waiter_assistance',
    },
    message: {
      type: String,
      trim: true,
      maxlength: 250,
      default: '',
    },
    status: {
      type: String,
      enum: ['pending', 'acknowledged', 'resolved'],
      default: 'pending',
    },
    acknowledgedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    acknowledgedAt: {
      type: Date,
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

assistanceRequestSchema.index({ cafeId: 1, status: 1 });

export const AssistanceRequest = mongoose.model(
  'AssistanceRequest',
  assistanceRequestSchema
);
