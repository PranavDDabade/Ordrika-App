import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../config/db.js';
import { createApp } from '../app.js';
import { initSocketServer } from '../socket/socketServer.js';
import { loadAndVerifyTestEnv } from './testEnvGuard.js';
import { ensureDefaultPlans } from '../services/subscription/defaultPlans.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');

async function startTestServer() {
  const env = loadAndVerifyTestEnv({ serverRoot });

  await connectDB(env.databaseUrl);
  await ensureDefaultPlans();

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: env.nodeEnv,
  });

  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer, { corsOrigins: env.corsOrigins });

  httpServer.listen(env.port, () => {
    console.log(
      `[test-server] CafeFlow isolated test API + Socket.IO listening on port ${env.port} (db: ${env.isolatedDbName})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[test-server] Received ${signal}, shutting down...`);
    io.close(() => {
      httpServer.close(async () => {
        try {
          await disconnectDB();
          process.exit(0);
        } catch {
          process.exit(1);
        }
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startTestServer().catch((err) => {
  console.error('[test-server] Blocked or failed to start:', err.message);
  process.exit(1);
});
