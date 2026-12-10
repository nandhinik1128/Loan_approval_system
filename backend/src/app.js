import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { globalLimiter, securityHeaders } from './middleware/security.js';
import { HttpError } from './middleware/validate.js';
import analyticsRoutes from './routes/analytics.js';
import applicationRoutes from './routes/applications.js';
import authRoutes from './routes/auth.js';
import lookupRoutes from './routes/lookup.js';
import verifyRoutes from './routes/verify.js';

const app = express();

// Behind a reverse proxy (nginx, a PaaS load balancer) the real client IP comes from X-Forwarded-For;
// without this every user would share one rate-limit bucket.
if (env.isProd) app.set('trust proxy', 1);

app.use(securityHeaders);
app.use(cors({ origin: env.clientUrl, credentials: true }));
app.use(globalLimiter);
// JSON bodies here are tiny forms; large payloads only arrive as multipart uploads, which have their own limits.
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'loan-approval-system-api' });
});

app.use('/api/auth', authRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/lookups', lookupRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/verify', verifyRoutes);

app.use((_req, _res, next) => next(new HttpError(404, 'Route not found')));

// Central error handler: known errors keep their status and message; anything unexpected is logged server-side
// and returned as a generic 500 so stack traces and SQL errors never reach the client.
app.use((error, _req, res, _next) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message, ...(error.details ? { details: error.details } : {}) });
  }
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Malformed JSON body' });
  }
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large' });
  }
  if (!env.isTest) console.error(error);
  return res.status(500).json({ message: 'Internal server error' });
});

export default app;
