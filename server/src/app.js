import express from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import { prisma } from './config/db.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createRazorpayWebhookRoutes } from './routes/razorpayWebhookRoutes.js';
import kitchenRoutes from './routes/kitchenRoutes.js';
import waiterRoutes from './routes/waiterRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import platformRoutes from './routes/platformRoutes.js';
import { createSubscriptionRoutes } from './routes/subscriptionRoutes.js';
import { createErrorReference, logError } from './utils/logger.js';
import { rejectNullCharacters } from './middleware/cleanInput.js';
import { serveAsset } from './controllers/publicController.js';

const HEALTH_DB_TIMEOUT_MS = 3000;

/** True when the database answers a trivial query in time. */
async function isDatabaseAnswering() {
  let timer;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), HEALTH_DB_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createApp({
  corsOrigins = [],
  nodeEnv = 'development',
  rateLimitOverrides = {},
  razorpayGateway = null,
  razorpayConfig = {},
  configureRoutes,
} = {}) {
  const app = express();

  // Respect X-Forwarded-For behind Render / reverse proxies for accurate rate-limit IPs
  app.set('trust proxy', 1);

  // Admin and waiter routes need the same gateway as the public ones to refund or check payments
  app.locals.gatewayOptions = { razorpayGateway, razorpayConfig };

  // The API only answers with data, so nothing it sends may run scripts or be put in a frame
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
      },
      frameguard: { action: 'deny' },
    })
  );
  // gzip JSON responses: order lists and menus shrink to a fraction, which matters most on
  // phones with slow mobile data. Small responses are left as they are.
  app.use(compression({ threshold: 1024 }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || corsOrigins.length === 0 || corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        const corsError = new Error('Origin not allowed by CORS');
        corsError.statusCode = 403;
        return callback(corsError);
      },
      credentials: true,
      exposedHeaders: ['Content-Disposition'],
    })
  );

  // Mount raw-body webhook handler BEFORE express.json() so HMAC verifies unmodified request bytes
  app.use('/api/webhooks/razorpay', createRazorpayWebhookRoutes({ razorpayGateway, razorpayConfig }));

  app.use(express.json({ limit: '1mb' }));
  app.use(rejectNullCharacters);

  // Only says that the server itself runs, so a monitor can tell the two apart
  app.get('/api/health/live', (_req, res) => res.json({ ok: true, service: 'cafeflow-server' }));

  // The host reads the status code: without the database no order can be taken, so that is a 503
  app.get('/api/health', async (_req, res) => {
    const ok = await isDatabaseAnswering();
    res.status(ok ? 200 : 503).json({
      ok,
      service: 'cafeflow-server',
      dbState: ok ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/assets/:assetId', serveAsset);
  app.use('/api/auth', createAuthRoutes(rateLimitOverrides.auth));
  app.use('/api/kitchen', kitchenRoutes);
  app.use('/api/waiter', waiterRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/platform', platformRoutes);
  app.use('/api/subscriptions', createSubscriptionRoutes(rateLimitOverrides.subscriptions));
  app.use(
    '/api/public/:cafeSlug',
    createPublicRoutes(rateLimitOverrides, { razorpayGateway, razorpayConfig })
  );

  if (typeof configureRoutes === 'function') {
    configureRoutes(app);
  }

  app.use((req, _res, next) => {
    const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
    error.statusCode = 404;
    next(error);
  });

  app.use((err, req, res, _next) => {
    const statusCode = err.statusCode || (err.name === 'ValidationError' ? 400 : 500);
    const message =
      statusCode === 500 && nodeEnv === 'production'
        ? 'Internal server error'
        : err.message || 'Unexpected error';
    const reference = statusCode >= 500 ? createErrorReference() : undefined;
    if (reference) logError('request', err, { reference, req, statusCode });
    const payload = {
      ok: false,
      message,
      error: {
        message,
        statusCode,
        // Machine-readable reason, e.g. SUBSCRIPTION_REQUIRED (Mongo/Node error codes stay private)
        ...(err.statusCode && typeof err.code === 'string' ? { code: err.code } : {}),
        ...(err.statusCode && err.details ? { details: err.details } : {}),
        // Also in the server log, to find this exact error again
        ...(reference ? { reference } : {}),
      },
    };
    if (nodeEnv !== 'production' && err.stack) {
      payload.error.stack = err.stack;
    }
    res.status(statusCode).json(payload);
  });

  return app;
}
