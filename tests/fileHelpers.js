import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const png = (width = 16, height = 16, color = { r: 200, g: 30, b: 30 }) =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();

export const jpeg = () =>
  sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .jpeg()
    .toBuffer();

// A JPEG that carries identifying EXIF text, like a phone photo carries GPS.
export const jpegWithExif = (secret = 'SECRET-HOME-LOCATION-24.86N-67.00E') =>
  sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .jpeg()
    .withExif({ IFD0: { ImageDescription: secret, Copyright: secret } })
    .toBuffer();

export const pdf = () =>
  Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
  );

export const uploadFile = (
  request,
  buffer,
  { filename = 'photo.png', contentType = 'image/png', fields = {} } = {},
) => {
  let req = request.attach('file', buffer, { filename, contentType });
  for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
  return req;
};

// Files are stored under UPLOAD_DIR/<folder>; tests count files per folder so parallel test files do not interfere.
export const filesIn = (folder) => {
  const dir = path.resolve(process.env.UPLOAD_DIR ?? './storage-test', folder);
  return fs.existsSync(dir)
    ? fs.readdirSync(dir, { recursive: true }).filter((f) => /\.[a-z]+$/.test(String(f)))
    : [];
};
