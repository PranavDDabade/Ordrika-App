import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../config/db.js';
import { loadAndVerifyTestEnv } from './testEnvGuard.js';
import { seedE2EFixtures } from './e2eTestFixtures.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(serverRoot, '..');

async function main() {
  const env = loadAndVerifyTestEnv({ serverRoot });
  await connectDB(env.databaseUrl);

  try {
    const manifest = await seedE2EFixtures();
    const outDir = path.join(repoRoot, 'tests', 'e2e', '.generated');
    fs.mkdirSync(outDir, { recursive: true });
    const manifestPath = path.join(outDir, 'fixtures-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    console.log(
      `[seed:e2e] Seeded ${manifest.cafes.length} test cafes and ${manifest.platformUsers.length} platform users in isolated DB "${manifest.databaseName}".`
    );
    console.log(`[seed:e2e] Manifest written to ${manifestPath}`);
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[seed:e2e] Failed:', err.message);
  process.exit(1);
});
