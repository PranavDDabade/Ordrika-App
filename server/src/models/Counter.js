import mongoose from 'mongoose';

const { Schema } = mongoose;

const counterSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    name: {
      type: String,
      required: [true, 'Counter name is required'],
      trim: true,
    },
    seq: {
      type: Number,
      required: true,
      default: 1000,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'seq must be an integer',
      },
    },
  },
  {
    timestamps: true,
  }
);

counterSchema.index({ cafeId: 1, name: 1 }, { unique: true });

counterSchema.statics.getNextSequence = async function getNextSequence(cafeId, name = 'orderNumber') {
  const doc = await this.findOneAndUpdate(
    { cafeId, name },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return doc.seq;
};

export const Counter = mongoose.model('Counter', counterSchema);
