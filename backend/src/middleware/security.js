import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from '../config/env.js';

const limiter = (options) =>
  rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Rate limiting is switched off under test so suites can hammer endpoints; dedicated tests re-enable it explicitly.
    skip: () => env.isTest && !process.env.FORCE_RATE_LIMIT,
    message: { message: 'Too many requests. Please slow down and try again shortly.' },
    ...options
  });

export const securityHeaders = helmet({
  // This API only returns JSON / PDFs; a strict CSP and cross-origin resource policy shrink what an injected response could do.
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  crossOriginResourcePolicy: { policy: 'same-site' }
});

export const globalLimiter = limiter({ windowMs: 60 * 1000, limit: 240 });
export const authLimiter = limiter({ windowMs: 15 * 60 * 1000, limit: 30 });
export const otpLimiter = limiter({ windowMs: 15 * 60 * 1000, limit: 5 });
export const uploadLimiter = limiter({ windowMs: 15 * 60 * 1000, limit: 30 });
export const verifyLimiter = limiter({ windowMs: 60 * 1000, limit: 30 });
