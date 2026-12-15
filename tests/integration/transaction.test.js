import { afterAll, beforeAll, expect, it } from 'vitest';
import { Category } from '../../src/models/index.js';
import { withTransaction } from '../../src/utils/transaction.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';

beforeAll(connectTestDb);
afterAll(dropTestDb);

it('commits a transaction and rolls back on error', async () => {
  await withTransaction(async (session) => {
    await Category.create([{ name: 'A', slug: 'a' }], { session });
  });
  expect(await Category.countDocuments()).toBe(1);
  await expect(
    withTransaction(async (session) => {
      await Category.create([{ name: 'B', slug: 'b' }], { session });
      throw new Error('boom');
    }),
  ).rejects.toThrow('boom');
  expect(await Category.countDocuments()).toBe(1); // B was rolled back
  await clearDb();
});
