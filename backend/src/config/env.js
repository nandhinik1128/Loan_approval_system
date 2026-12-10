import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

const flag = (value, fallback) => (value === undefined || value === '' ? fallback : ['1', 'true', 'yes'].includes(String(value).toLowerCase()));

const jwtSecret = process.env.JWT_SECRET || (isProd ? '' : 'loan-approval-dev-only-secret-change-me');

// Fail fast: a weak signing secret in production silently breaks every guarantee the auth layer gives.
if (isProd && jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production.');
}

export const env = {
  nodeEnv,
  isProd,
  isTest,
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  publicUrl: process.env.PUBLIC_URL || process.env.CLIENT_URL || 'http://localhost:5173',

  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || (isTest ? 4 : 12),

  // Staff (admin / financier) accounts cannot be self-registered without this invite code.
  staffInviteCode: process.env.STAFF_INVITE_CODE || (isProd ? '' : 'STAFF-DEMO-2026'),
  // Demo mode exposes the OTP in the API response so the project works without an SMTP/SMS gateway.
  demoMode: flag(process.env.DEMO_MODE, !isProd),

  dbPath: process.env.DB_PATH || path.join(backendRoot, 'storage', 'db', 'loan.db'),
  uploadDir: process.env.UPLOAD_DIR || path.join(backendRoot, 'storage', 'uploads'),
  // Key for the HMAC that seals sanction letters. Rotating it invalidates previously issued QR codes.
  documentHmacSecret: process.env.DOCUMENT_HMAC_SECRET || jwtSecret,

  ocrEnabled: flag(process.env.OCR_ENABLED, !isTest),
  ocrTimeoutMs: Number(process.env.OCR_TIMEOUT_MS) || 25000
};
