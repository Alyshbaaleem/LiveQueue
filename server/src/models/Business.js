import mongoose from 'mongoose';
import { isValidTimeZone } from '../utils/dateKey.js';

const businessSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxLength: 100
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9-]+$/
    },
    type: {
      type: String,
      required: true,
      enum: ['clinic', 'salon']
    },
    timezone: {
      type: String,
      required: true,
      default: 'Asia/Karachi',
      validate: {
        validator: isValidTimeZone,
        message: 'Invalid IANA timezone'
      }
    },
    avgServiceMinutes: {
      type: Number,
      required: true,
      default: 10,
      min: 1,
      max: 240
    },
    joinCode: {
      type: String,
      required: true,
      select: false
    },
    publicJoinEnabled: {
      type: Boolean,
      required: true,
      default: true
    },
    lastRolloverDateKey: {
      type: String,
      default: null
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true
    }
  },
  {
    timestamps: true
  }
);

export const Business = mongoose.model('Business', businessSchema);
