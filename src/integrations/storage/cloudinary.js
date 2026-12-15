import { Readable } from 'node:stream';
import { v2 as cloudinary } from 'cloudinary';
import { AppError } from '../../utils/AppError.js';

// Files are uploaded as type "private" (never publicly reachable); the app streams them after its own checks.
export function createCloudinaryStorage({ cloudName, apiKey, apiSecret }) {
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  const resourceType = (mimeType) => (mimeType === 'application/pdf' ? 'raw' : 'image');
  const split = (key) => {
    const i = key.lastIndexOf('.');
    return { base: key.slice(0, i), ext: key.slice(i + 1) };
  };

  return {
    driver: 'cloudinary',
    async put({ key, buffer, mimeType }) {
      const raw = resourceType(mimeType) === 'raw';
      const { base } = split(key);
      const publicId = raw ? key : base; // raw files keep their extension in the public id
      await new Promise((resolve, reject) => {
        cloudinary.uploader
          .upload_stream(
            {
              public_id: publicId,
              type: 'private',
              resource_type: resourceType(mimeType),
              overwrite: false,
            },
            (err, res) => (err ? reject(err) : resolve(res)),
          )
          .end(buffer);
      });
      return { publicId };
    },
    async getStream({ publicId, mimeType }) {
      const raw = resourceType(mimeType) === 'raw';
      const format = mimeType?.split('/')[1]?.replace('jpeg', 'jpg');
      const url = cloudinary.utils.private_download_url(publicId, raw ? '' : format, {
        resource_type: resourceType(mimeType),
        type: 'private',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      });
      const res = await fetch(url);
      if (res.status === 404) throw AppError.notFound('File not found');
      if (!res.ok || !res.body) throw AppError.serviceUnavailable('File storage is unavailable');
      return Readable.fromWeb(res.body);
    },
    async remove({ publicId, mimeType }) {
      await cloudinary.uploader.destroy(publicId, {
        resource_type: resourceType(mimeType),
        type: 'private',
      });
    },
  };
}
