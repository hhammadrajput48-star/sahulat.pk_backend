import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../utils/AppError.js';

// Lowercase path segments, no "..", no leading slash, no backslash, and a file extension.
const KEY_RE = /^(?!.*\.\.)[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?[a-z0-9_.-]*\.[a-z0-9]+$/;

export function createLocalStorage(rootDir) {
  const root = path.resolve(rootDir);

  const resolveKey = (key) => {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('Invalid storage key');
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error('Invalid storage key');
    return full;
  };

  return {
    driver: 'local',
    async put({ key, buffer }) {
      const full = resolveKey(key);
      await fs.promises.mkdir(path.dirname(full), { recursive: true });
      // 'wx' = never overwrite an existing file
      await fs.promises.writeFile(full, buffer, { flag: 'wx' });
      return { publicId: key };
    },
    async getStream({ publicId }) {
      const full = resolveKey(publicId);
      try {
        await fs.promises.access(full);
      } catch {
        throw AppError.notFound('File not found');
      }
      return fs.createReadStream(full);
    },
    async remove({ publicId }) {
      await fs.promises.rm(resolveKey(publicId), { force: true });
    },
  };
}
