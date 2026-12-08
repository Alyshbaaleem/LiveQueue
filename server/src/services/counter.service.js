import { Counter } from '../models/Counter.js';

/**
 * Atomically increments and returns the next daily token number for a business.
 * Retries once on E11000 if concurrent upserts race on a new (businessId, dateKey).
 */
export async function getNextTokenNumber({ businessId, dateKey }) {
  const filter = { businessId, dateKey };
  const update = { $inc: { seq: 1 } };
  const options = { upsert: true, returnDocument: 'after' };

  try {
    const counter = await Counter.findOneAndUpdate(filter, update, options);
    return counter.seq;
  } catch (err) {
    if (err?.code === 11000) {
      const counter = await Counter.findOneAndUpdate(filter, update, options);
      return counter.seq;
    }
    throw err;
  }
}
