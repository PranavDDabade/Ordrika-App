import mongoose from 'mongoose';

const { Schema } = mongoose;

const badgeSchema = new Schema(
  {
    label: { type: String, required: true, trim: true },
    tone: {
      type: String,
      enum: ['secondary', 'warning', 'primary'],
      default: 'secondary',
    },
  },
  { _id: false }
);

const addOnSchema = new Schema(
  {
    id: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    pricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'addOn pricePaise must be an integer',
      },
    },
  },
  { _id: false }
);

const menuItemSchema = new Schema(
  {
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      required: [true, 'cafeId is required'],
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'categoryId is required'],
    },
    slug: {
      type: String,
      required: [true, 'MenuItem slug is required'],
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: [true, 'Item name is required'],
      trim: true,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    fullDescription: {
      type: String,
      trim: true,
      default: '',
    },
    pricePaise: {
      type: Number,
      required: [true, 'pricePaise is required'],
      min: [0, 'pricePaise cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'pricePaise must be an integer',
      },
    },
    imageUrl: {
      type: String,
      trim: true,
      default: '',
    },
    availability: {
      type: String,
      enum: ['Available', 'Sold out'],
      default: 'Available',
    },
    // null = stock not tracked; otherwise units left (auto-marks Sold out at 0)
    stockQuantity: {
      type: Number,
      default: null,
      min: [0, 'stockQuantity cannot be negative'],
      validate: {
        validator: (v) => v === null || Number.isInteger(v),
        message: 'stockQuantity must be an integer',
      },
    },
    soldOutReason: { type: String, trim: true, maxlength: 120, default: '' },
    isPopular: {
      type: Boolean,
      default: false,
    },
    // FSSAI-style dietary mark shown on the customer menu ('' = not specified)
    dietType: {
      type: String,
      enum: ['', 'veg', 'egg', 'non_veg'],
      default: '',
    },
    badges: {
      type: [badgeSchema],
      default: [],
    },
    addOns: {
      type: [addOnSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

menuItemSchema.index({ cafeId: 1, categoryId: 1 });
menuItemSchema.index({ cafeId: 1, slug: 1 }, { unique: true });

export const MENU_DIET_TYPES = Object.freeze(['', 'veg', 'egg', 'non_veg']);

export const MenuItem = mongoose.model('MenuItem', menuItemSchema);
