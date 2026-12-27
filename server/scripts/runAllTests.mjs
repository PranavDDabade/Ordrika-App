// Runs every server test suite, each on its own copy of a freshly migrated and seeded database.
//
//   TEST_DATABASE_URL=postgresql://user:password@localhost:5432/postgres npm test
//
// The server at that address must be on this computer. The script only creates and removes
// databases whose names start with "cafeflow_ci_"; it never changes any other.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = 'cafeflow_ci_template';
const SUITE_TIMEOUT_MS = 5 * 60 * 1000;
const PARALLEL = Number(process.env.TEST_PARALLEL) || Math.max(1, Math.min(4, os.cpus().length >> 1));

const adminUrl = (process.env.TEST_DATABASE_URL || '').trim();
if (!adminUrl) {
  console.error('Set TEST_DATABASE_URL to a PostgreSQL server for tests. See docs/HOW_TO_RUN.md.');
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(adminUrl).hostname)) {
  console.error('TEST_DATABASE_URL must point to a database server on this computer.');
  process.exit(1);
}

function databaseUrl(name) {
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  url.searchParams.set('connection_limit', '10');
  return url.toString();
}

// Every value a suite reads, so nothing comes from the developer's own .env file
const testEnv = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: '5001',
  CORS_ORIGIN: 'http://localhost:5173,http://localhost:5174',
  JWT_SECRET: 'automatic-tests-only-not-a-real-secret-0123456789',
  JWT_EXPIRES_IN: '7d',
  TOKEN_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
  RAZORPAY_KEY_ID: 'rzp_test_placeholder',
  RAZORPAY_KEY_SECRET: 'placeholder',
  RAZORPAY_WEBHOOK_SECRET: 'placeholder',
  RAZORPAY_CURRENCY: 'INR',
  UNPAID_ORDER_TTL_MINUTES: '20',
  GUEST_ONLINE_PAYMENTS: 'off',
  PUBLIC_APP_URL: '',
  TWILIO_ACCOUNT_SID: '',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_SMS_FROM: '',
  TWILIO_WHATSAPP_FROM: '',
  RESEND_API_KEY: '',
  EMAIL_FROM: '',
  EMAIL_REPLY_TO: '',
};
delete testEnv.SEED_DEMO_PASSWORD;

/** Runs a Node script in the server folder. */
function run(args, dbName) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, args, {
      cwd: SERVER_DIR,
      env: { ...testEnv, DATABASE_URL: databaseUrl(dbName) },
      timeout: SUITE_TIMEOUT_MS,
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (err) => (output += err.message));
    child.on('close', (code) =>
      resolve({ ok: code === 0, output, seconds: Math.round((Date.now() - startedAt) / 1000) })
    );
  });
}

const admin = new PrismaClient({ datasourceUrl: adminUrl });
const created = [];

async function createDatabase(name, template) {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.$executeRawUnsafe(
    `CREATE DATABASE "${name}"${template ? ` TEMPLATE "${template}"` : ''}`
  );
  created.push(name);
}

const failed = [];
let passed = 0;
try {
  await createDatabase(TEMPLATE);
  for (const [label, args] of [
    ['migrate', ['node_modules/prisma/build/index.js', 'migrate', 'deploy']],
    ['seed', ['src/seed/seedData.js']],
  ]) {
    const result = await run(args, TEMPLATE);
    if (!result.ok) throw new Error(`Could not ${label} the test database:\n${result.output}`);
  }

  const suites = fs
    .readdirSync(path.join(SERVER_DIR, 'tests'))
    .filter((file) => file.endsWith('.test.js'))
    .map((file) => file.replace('.test.js', ''));
  // PostgreSQL copies a template one at a time, so all copies are made before the suites start
  const databases = new Map(suites.map((suite) => [suite, `cafeflow_ci_${suite.toLowerCase()}`]));
  for (const name of databases.values()) await createDatabase(name, TEMPLATE);

  const queue = [...suites];
  const worker = async () => {
    while (queue.length > 0) {
      const suite = queue.shift();
      const result = await run([`tests/${suite}.test.js`], databases.get(suite));
      // "# pass 7" or "ℹ pass 7", depending on the Node version
      const count = Number(result.output.match(/^\S+ pass (\d+)/m)?.[1] || 0);
      const ok = result.ok && count > 0;
      passed += count;
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${suite} (${count} passed, ${result.seconds}s)`);
      if (!ok) failed.push({ suite, output: result.output });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));

  for (const { suite, output } of failed) console.error(`\n===== ${suite} =====\n${output}`);
  console.log(
    `\n${suites.length - failed.length} of ${suites.length} suites passed, ${passed} tests passed.` +
      (failed.length ? ` Failed: ${failed.map((f) => f.suite).join(', ')}` : '')
  );
} catch (err) {
  console.error(err.message);
  failed.push({ suite: 'setup' });
} finally {
  for (const name of created) {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => {});
  }
  await admin.$disconnect();
}
process.exit(failed.length ? 1 : 0);
