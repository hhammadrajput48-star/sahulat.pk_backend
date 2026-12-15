import mongoose from 'mongoose';

// Runs `work(session)` inside a MongoDB transaction: all changes commit together or none do.
// Transient errors (e.g. write conflicts) are retried automatically by the driver.
export async function withTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
