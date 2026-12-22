import mongoose from 'mongoose';

const counterSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true
    },
    dateKey: {
      type: String,
      required: true
    },
    seq: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    }
  },
  {
    timestamps: true
  }
);

counterSchema.index({ businessId: 1, dateKey: 1 }, { unique: true });

export const Counter = mongoose.model('Counter', counterSchema);
