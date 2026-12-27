import express from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import { isDbConnected, prisma } from './config/db.js';
import authRoutes from './routes/authRoutes.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createRazorpayWebhookRoutes } from './routes/razorpayWebhookRoutes.js';
import kitchenRoutes from './routes/kitchenRoutes.js';
import waiterRoutes from './routes/waiterRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import platformRoutes from './routes/platformRoutes.js';
import { createSubscriptionRoutes } from './routes/subscriptionRoutes.js';
import { serveAsset } from './controllers/publicController.js';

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

  app.use(helmet());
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

  app.get('/api/health', async (_req, res) => {
    let dbState = isDbConnected() ? 'connected' : 'disconnected';
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbState = 'connected';
    } catch {
      dbState = 'disconnected';
    }
    res.status(200).json({
      ok: true,
      service: 'cafeflow-server',
      dbState,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/assets/:assetId', serveAsset);
  app.use('/api/auth', authRoutes);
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

  app.use((err, _req, res, _next) => {
    const statusCode = err.statusCode || (err.name === 'ValidationError' ? 400 : 500);
    const message =
      statusCode === 500 && nodeEnv === 'production'
        ? 'Internal server error'
        : err.message || 'Unexpected error';
    const payload = {
      ok: false,
      message,
      error: {
        message,
        statusCode,
        // Machine-readable reason, e.g. SUBSCRIPTION_REQUIRED (Mongo/Node error codes stay private)
        ...(err.statusCode && typeof err.code === 'string' ? { code: err.code } : {}),
        ...(err.statusCode && err.details ? { details: err.details } : {}),
      },
    };
    if (nodeEnv !== 'production' && err.stack) {
      payload.error.stack = err.stack;
    }
    res.status(statusCode).json(payload);
  });

  return app;
}
