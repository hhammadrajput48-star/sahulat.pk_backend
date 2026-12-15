import multer from 'multer';
import { AppError } from '../utils/AppError.js';

const fieldError = (message) =>
  AppError.unprocessable('Validation failed', [{ field: 'file', message }]);

function mapMulterError(err, maxBytes) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const mb = Math.round((maxBytes / 1024 / 1024) * 10) / 10;
      return new AppError(`File is too large (maximum ${mb} MB)`, 413, { code: 'FILE_TOO_LARGE' });
    }
    return fieldError('Unexpected or too many files or fields in the upload');
  }
  return AppError.badRequest('The upload could not be read');
}

// Accepts exactly one file in memory (never written to disk by multer). Limits are enforced while the
// request streams in. Put this AFTER authenticate/authorize so anonymous users cannot make the server
// buffer uploads. The client-supplied filename and Content-Type are never trusted: see files.service.
export function uploadSingle({ maxBytes, field = 'file' }) {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 5, fieldSize: 1024, parts: 8, headerPairs: 20 },
  }).single(field);

  const middleware = (req, res, next) => {
    parse(req, res, (err) => {
      if (err) return next(mapMulterError(err, maxBytes));
      if (!req.file) return next(fieldError('A file is required'));
      return next();
    });
  };
  middleware.meta = { upload: { field, maxBytes } };
  return middleware;
}
