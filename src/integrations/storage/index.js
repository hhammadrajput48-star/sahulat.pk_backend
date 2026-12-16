import { env } from '../../config/env.js';
import { createCloudinaryStorage } from './cloudinary.js';
import { createLocalStorage } from './local.js';

let storage;

// Adapter contract: put({ key, buffer, mimeType }) -> { publicId }, getStream({ publicId, mimeType }) -> Readable,
// remove({ publicId, mimeType }). Feature code only ever talks to this interface.
export function getStorage() {
  storage ??=
    env.storageDriver === 'cloudinary'
      ? createCloudinaryStorage({
          cloudName: env.CLOUDINARY_CLOUD_NAME,
          apiKey: env.CLOUDINARY_API_KEY,
          apiSecret: env.CLOUDINARY_API_SECRET,
        })
      : createLocalStorage(env.UPLOAD_DIR);
  return storage;
}
