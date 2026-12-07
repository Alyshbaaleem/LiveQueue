import mongoose from 'mongoose';

/**
 * Connects Mongoose to the configured MongoDB URI.
 */
export async function connectDB(uri) {
  if (!uri) {
    throw new Error('MongoDB connection URI is required');
  }
  await mongoose.connect(uri);
  return mongoose.connection;
}

/**
 * Cleanly closes the active Mongoose connection.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
