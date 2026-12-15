import { env } from '../../config/env.js';
import { createLocalStorage } from './local.js';
import { createCloudinaryStorage } from './cloudinary.js';

let instance;

// The storage driver is chosen by STORAGE_DRIVER (local | cloudinary).
export function getStorage() {
  if (!instance) {
    instance =
      env.storageDriver === 'cloudinary'
        ? createCloudinaryStorage({
            cloudName: env.CLOUDINARY_CLOUD_NAME,
            apiKey: env.CLOUDINARY_API_KEY,
            apiSecret: env.CLOUDINARY_API_SECRET,
          })
        : createLocalStorage(env.UPLOAD_DIR);
  }
  return instance;
}
