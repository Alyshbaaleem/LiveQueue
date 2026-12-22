import mongoose from 'mongoose';

const ticketSchema = new mongoose.Schema(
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
    tokenNumber: {
      type: Number,
      required: true,
      min: 1
    },
    customerName: {
      type: String,
      required: true,
      trim: true,
      maxLength: 80
    },
    customerPhone: {
      type: String,
      trim: true,
      maxLength: 25,
      default: null
    },
    source: {
      type: String,
      required: true,
      enum: ['public', 'staff']
    },
    status: {
      type: String,
      required: true,
      enum: ['waiting', 'serving', 'completed', 'cancelled', 'no_show'],
      default: 'waiting'
    },
    publicTokenHash: {
      type: String,
      select: false
    },
    servedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    nearNotifiedAt: {
      type: Date,
      default: null
    },
    calledAt: {
      type: Date,
      default: null
    },
    completedAt: {
      type: Date,
      default: null
    },
    cancelledAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

ticketSchema.index({ businessId: 1, dateKey: 1, tokenNumber: 1 }, { unique: true });
ticketSchema.index({ businessId: 1, dateKey: 1, status: 1, tokenNumber: 1 });
ticketSchema.index(
  { publicTokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { publicTokenHash: { $type: 'string' } }
  }
);
ticketSchema.index(
  { businessId: 1, dateKey: 1, customerPhone: 1 },
  {
    unique: true,
    partialFilterExpression: {
      customerPhone: { $type: 'string' },
      status: { $in: ['waiting', 'serving'] }
    }
  }
);

export const Ticket = mongoose.model('Ticket', ticketSchema);
