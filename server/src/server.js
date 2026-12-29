import http from 'node:http';
import { getEnv } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { initSocketServer } from './socket/socketServer.js';
import { startOrderSweeper } from './services/orderLifecycleService.js';
import { logError } from './utils/logger.js';
import { startSubscriptionJobs } from './services/subscription/subscriptionJobs.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
// Node's 5 seconds can cut off an order from a guest who paused to read the menu
const KEEP_ALIVE_TIMEOUT_MS = 120_000;

// A promise nobody waited for: write it down and keep taking orders
process.on('unhandledRejection', (reason) => logError('unhandledRejection', reason));

async function startServer() {
  const env = getEnv();

  await connectDB(env.databaseUrl);

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: env.nodeEnv,
  });

  const httpServer = http.createServer({ keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS }, app);
  const io = initSocketServer(httpServer, { corsOrigins: env.corsOrigins });

  httpServer.listen(env.port, () => {
    console.log(
      `[server] CafeFlow API + Socket.IO listening on port ${env.port} (${env.nodeEnv})`
    );
  });

  const stopOrderSweeper = startOrderSweeper({ ttlMinutes: env.unpaidOrderTtlMinutes });

  const stopSubscriptionJobs = startSubscriptionJobs();

  let shuttingDown = false;
  const shutdown = async (signal, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    setTimeout(() => process.exit(exitCode || 1), SHUTDOWN_TIMEOUT_MS).unref();
    stopOrderSweeper();
    stopSubscriptionJobs();
    console.log(`[server] Received ${signal}, closing Socket.IO, HTTP server, and PostgreSQL...`);

    io.close(() => {
      httpServer.close(async () => {
        try {
          await disconnectDB();
          console.log('[server] Shutdown complete');
          process.exit(exitCode);
        } catch (err) {
          console.error('[server] Error during disconnect:', err.message);
          process.exit(1);
        }
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // After an uncaught error the server's state can't be trusted: stop, and the host restarts it
  process.on('uncaughtException', (err) => {
    logError('uncaughtException', err);
    shutdown('uncaughtException', 1);
  });
}

startServer().catch((err) => {
  console.error('[server] Failed to start:', err.message);
  process.exit(1);
});
