import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../config/db.js';
import { loadAndVerifyTestEnv } from './testEnvGuard.js';
import { cleanupE2EFixtures } from './e2eTestFixtures.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(serverRoot, '..');

async function main() {
  const env = loadAndVerifyTestEnv({ serverRoot });
  await connectDB(env.databaseUrl);

  try {
    const result = await cleanupE2EFixtures();
    const manifestPath = path.join(repoRoot, 'tests', 'e2e', '.generated', 'fixtures-manifest.json');
    if (fs.existsSync(manifestPath)) {
      fs.unlinkSync(manifestPath);
    }
    console.log(`[cleanup:e2e] Cleaned E2E-owned records in "${result.databaseName}":`, result.deletedCounts);
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[cleanup:e2e] Failed:', err.message);
  process.exit(1);
});
