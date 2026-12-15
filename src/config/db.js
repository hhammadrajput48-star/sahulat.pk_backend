import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

// Reject query filters containing operator injection like { email: { $ne: null } }.
// Trusted operators in our own code must be wrapped with mongoose.trusted().
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

export async function connectDatabase() {
  mongoose.connection.on('error', (err) => logger.error({ err }, 'MongoDB connection error'));
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));

  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.MONGODB_DB_NAME,
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10_000,
    // In production, indexes are synced explicitly (added in Phase 2) instead of on every boot.
    autoIndex: !env.isProd,
  });
  logger.info({ db: env.MONGODB_DB_NAME }, 'MongoDB connected');
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

export const isDatabaseReady = () => mongoose.connection.readyState === 1;
