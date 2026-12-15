// Usage:
//   npm run db:indexes            create missing collections and indexes (safe, never drops anything)
//   npm run db:indexes -- check   report differences between the schemas and the real database
//   npm run db:indexes -- sync    ALSO drop indexes that are not in the schemas (review `check` first!)
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { logger } from '../src/config/logger.js';
import { getAllModels } from '../src/models/index.js';

const mode = process.argv[2] ?? 'create';
if (!['create', 'check', 'sync'].includes(mode)) {
  console.error('Unknown mode. Use: create | check | sync');
  process.exit(1);
}

async function ensureCollection(Model) {
  try {
    await Model.createCollection();
  } catch (err) {
    if (err.codeName !== 'NamespaceExists') throw err;
  }
}

async function main() {
  await connectDatabase();
  let differences = 0;

  for (const Model of getAllModels()) {
    if (mode === 'check') {
      const diff = await Model.diffIndexes();
      const missing = diff.toCreate.length;
      const extra = diff.toDrop.length;
      differences += missing + extra;
      logger.info({ model: Model.modelName, missing, extra }, 'Index check');
    } else if (mode === 'sync') {
      await ensureCollection(Model);
      const dropped = await Model.syncIndexes();
      logger.info({ model: Model.modelName, dropped }, 'Indexes synced');
    } else {
      await ensureCollection(Model);
      await Model.createIndexes();
      logger.info({ model: Model.modelName }, 'Indexes ensured');
    }
  }

  logger.info({ mode, differences }, 'Done');
  await disconnectDatabase();
  process.exit(mode === 'check' && differences > 0 ? 2 : 0);
}

main().catch(async (err) => {
  logger.fatal({ err }, 'Index script failed');
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
