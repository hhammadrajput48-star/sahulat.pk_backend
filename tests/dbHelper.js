import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { inject } from 'vitest';
import { getAllModels } from '../src/models/index.js';

export async function connectTestDb() {
  await mongoose.connect(inject('mongoUri'), { dbName: `t_${randomUUID().replaceAll('-', '')}` });
  await Promise.all(getAllModels().map((Model) => Model.init())); // make sure unique indexes exist
}

export async function clearDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({}))); // native driver: bypasses model guards
}

export async function dropTestDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
