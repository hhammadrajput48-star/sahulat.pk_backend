import { Readable } from 'node:stream';
import { v2 as cloudinary } from 'cloudinary';
import { AppError } from '../../utils/AppError.js';

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const isRaw = (mimeType) => mimeType === 'application/pdf';

// Cloudinary storage. Everything is uploaded as type "private": it has no public URL, and the only way to
// read it is a short-lived, server-signed download link that this server uses itself (never given to clients).
// NOTE: written against the documented SDK API but NOT exercised against a live Cloudinary account in
// development. Run `npm run storage:check` with your credentials to verify it before relying on it.
export function createCloudinaryStorage({ cloudName, apiKey, apiSecret }) {
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

  return {
    driver: 'cloudinary',

    async put({ key, buffer, mimeType }) {
      const publicId = isRaw(mimeType) ? key : key.replace(/\.[^.]+$/, '');
      await new Promise((resolve, reject) => {
        cloudinary.uploader
          .upload_stream(
            {
              public_id: publicId,
              resource_type: isRaw(mimeType) ? 'raw' : 'image',
              type: 'private',
              overwrite: false,
              unique_filename: false,
              use_filename: false,
            },
            (err, result) => (err ? reject(err) : resolve(result)),
          )
          .end(buffer);
      });
      return { publicId };
    },

    async getStream({ publicId, mimeType }) {
      const url = cloudinary.utils.private_download_url(publicId, isRaw(mimeType) ? '' : EXTENSIONS[mimeType], {
        resource_type: isRaw(mimeType) ? 'raw' : 'image',
        type: 'private',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      });
      const res = await fetch(url);
      if (res.status === 404) throw AppError.notFound('File not found');
      if (!res.ok || !res.body) throw new Error(`Cloudinary download failed with status ${res.status}`);
      return Readable.fromWeb(res.body);
    },

    async remove({ publicId, mimeType }) {
      await cloudinary.uploader.destroy(publicId, {
        resource_type: isRaw(mimeType) ? 'raw' : 'image',
        type: 'private',
        invalidate: true,
      });
    },
  };
}
