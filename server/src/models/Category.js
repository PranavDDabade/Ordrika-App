import mongoose from 'mongoose';

const { Schema } = mongoose;

const categorySchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    name: {
      type: String,
      required: [true, 'Category name is required'],
      trim: true,
      maxlength: 80,
    },
    slug: {
      type: String,
      required: [true, 'Category slug is required'],
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers, and hyphens'],
    },
    displayOrder: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: 'displayOrder must be an integer',
      },
    },
    visibility: {
      type: String,
      enum: ['Published', 'Hidden'],
      default: 'Published',
    },
  },
  {
    timestamps: true,
  }
);

categorySchema.index({ cafeId: 1, slug: 1 }, { unique: true });
categorySchema.index({ cafeId: 1, displayOrder: 1 });

export const Category = mongoose.model('Category', categorySchema);
