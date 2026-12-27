import http from 'node:http';
import { getEnv } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { initSocketServer } from './socket/socketServer.js';
import { startOrderSweeper } from './services/orderLifecycleService.js';
import { startSubscriptionJobs } from './services/subscription/subscriptionJobs.js';

async function startServer() {
  const env = getEnv();

  await connectDB(env.databaseUrl);

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: env.nodeEnv,
  });

  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer, { corsOrigins: env.corsOrigins });

  httpServer.listen(env.port, () => {
    console.log(
      `[server] CafeFlow API + Socket.IO listening on port ${env.port} (${env.nodeEnv})`
    );
  });

  const stopOrderSweeper = startOrderSweeper({ ttlMinutes: env.unpaidOrderTtlMinutes });

  const stopSubscriptionJobs = startSubscriptionJobs();

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopOrderSweeper();
    stopSubscriptionJobs();
    console.log(`[server] Received ${signal}, closing Socket.IO, HTTP server, and PostgreSQL...`);

    io.close(() => {
      httpServer.close(async () => {
        try {
          await disconnectDB();
          console.log('[server] Shutdown complete');
          process.exit(0);
        } catch (err) {
          console.error('[server] Error during disconnect:', err.message);
          process.exit(1);
        }
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[server] Failed to start:', err.message);
  process.exit(1);
});
