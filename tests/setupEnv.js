import { env } from '../src/config/env.js';

// Runs before every test file. Tests must never touch real services or a developer's real data.
if (env.storageDriver !== 'local' || env.MONGODB_URI.startsWith('mongodb+srv://')) {
  throw new Error(
    'Refusing to run tests: the environment points at real services (Cloudinary/Atlas). ' +
      'Tests must run with the isolated settings from vitest.config.js.',
  );
}
