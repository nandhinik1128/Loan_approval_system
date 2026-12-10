import multer from 'multer';
import { HttpError } from './validate.js';

// First line of defence for file uploads. Cheap checks happen here (size, count, declared type, field names);
// content checks (magic bytes, metadata, OCR) run afterwards in documentVerificationService on the actual bytes.
// Files are held in memory only until they are verified and written under a server-generated name.

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png']);

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 40,
    fields: 60,
    fieldSize: 20 * 1024,
    parts: 120
  },
  fileFilter(_req, file, callback) {
    if (!/^[a-z0-9-]{2,60}$/.test(file.fieldname)) {
      return callback(new HttpError(400, 'Unexpected upload field name'));
    }
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return callback(new HttpError(415, `Unsupported file type for "${file.fieldname}". Upload a PDF, JPG or PNG.`));
    }
    return callback(null, true);
  }
});

// multer reports its own limit errors with codes; turn them into clear client errors instead of generic 500s.
export function uploadErrorHandler(error, _req, _res, next) {
  if (error?.name === 'MulterError') {
    const message = error.code === 'LIMIT_FILE_SIZE' ? 'A file exceeds the 5MB limit.' : `Upload rejected: ${error.message}`;
    return next(new HttpError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, message));
  }
  return next(error);
}
