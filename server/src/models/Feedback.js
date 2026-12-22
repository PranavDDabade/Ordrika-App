import mongoose from 'mongoose';

const { Schema } = mongoose;

const feedbackSchema = new Schema(
  {
    cafeId: { type: Schema.Types.ObjectId, ref: 'Cafe', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: Number, required: true },
    tableNumber: { type: String, trim: true, default: '' },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: { validator: Number.isInteger, message: 'rating must be an integer' },
    },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true }
);

feedbackSchema.index({ orderId: 1 }, { unique: true });
feedbackSchema.index({ cafeId: 1, createdAt: -1 });

export const Feedback = mongoose.model('Feedback', feedbackSchema);
