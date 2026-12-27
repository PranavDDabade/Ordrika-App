import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { validateEnv } from '../config/env.js';

const FORBIDDEN_SHARED_DB_NAMES = new Set(['', 'test', 'cafeflow', 'admin', 'local', 'config', 'prod', 'production', 'postgres']);

/**
 * Extracts the PostgreSQL database name from a connection URI without logging or returning credentials.
 */
export function extractPostgresDbName(uri) {
  if (!uri || typeof uri !== 'string') return '';
  try {
    const normalized = uri
      .trim()
      .replace(/^postgresql:\/\//i, 'https://')
      .replace(/^postgres:\/\//i, 'https://');
    const parsed = new URL(normalized);
    const dbName = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
    return dbName.trim();
  } catch {
    return '';
  }
}

/**
 * Verifies that a test environment map strictly points to an isolated test database and port.
 * Throws descriptive errors without echoing connection strings or secrets.
 */
export function assertIsolatedTestConfig(envMap, { devDbName = '' } = {}) {
  const nodeEnv = String(envMap.NODE_ENV || '').trim();
  if (nodeEnv !== 'test') {
    throw new Error(`Isolated test guard requires NODE_ENV=test (received "${nodeEnv || 'unset'}").`);
  }

  const port = Number(envMap.PORT || 0);
  if (!Number.isInteger(port) || port <= 0 || port === 5000) {
    throw new Error(
      `Isolated test guard requires a dedicated test PORT distinct from normal dev port 5000 (received "${envMap.PORT || 'unset'}").`
    );
  }

  const uri = String(envMap.DATABASE_URL || '').trim();
  if (!uri || uri.includes('<username>') || uri.includes('<password>') || uri.includes('<host>')) {
    throw new Error(
      'DATABASE_URL in server/.env.test is missing or still contains placeholder tokens.'
    );
  }

  const dbName = extractPostgresDbName(uri);
  const explicitDbName = String(envMap.TEST_DB_NAME || '').trim();
  const effectiveDbName = dbName || explicitDbName;

  if (!effectiveDbName) {
    throw new Error(
      'DATABASE_URL in server/.env.test must include an explicit isolated database name (e.g. /cafeflow_e2e_test).'
    );
  }

  const lowerDb = effectiveDbName.toLowerCase();
  if (FORBIDDEN_SHARED_DB_NAMES.has(lowerDb) || !lowerDb.includes('test')) {
    throw new Error(
      `Refusing to run against non-isolated database "${effectiveDbName}". Test database name must contain "test" and cannot be "test", "cafeflow", or production.`
    );
  }

  if (devDbName && lowerDb === devDbName.trim().toLowerCase()) {
    throw new Error(
      `Refusing to run: server/.env.test database "${effectiveDbName}" matches the normal development database.`
    );
  }

  const razorpayKeyId = String(envMap.RAZORPAY_KEY_ID || '').trim();
  if (razorpayKeyId && !razorpayKeyId.includes('replace_with_your') && !razorpayKeyId.startsWith('rzp_test_')) {
    throw new Error(
      'Refusing to run with non-test Razorpay credentials. RAZORPAY_KEY_ID must use rzp_test_* test mode.'
    );
  }

  return {
    nodeEnv,
    port,
    dbName: effectiveDbName,
  };
}

/**
 * Loads server/.env.test strictly (never falling back to server/.env), applies it to process.env,
 * verifies database & port isolation against server/.env if present, and returns validated config.
 */
export function loadAndVerifyTestEnv({ serverRoot = process.cwd() } = {}) {
  const testEnvPath = path.join(serverRoot, '.env.test');
  if (!fs.existsSync(testEnvPath)) {
    throw new Error(
      `Missing isolated test config at ${testEnvPath}. Copy server/.env.test.example to server/.env.test and configure a dedicated test database before running E2E setup.`
    );
  }

  const parsedTestEnv = dotenv.parse(fs.readFileSync(testEnvPath, 'utf8'));

  let devDbName = '';
  const devEnvPath = path.join(serverRoot, '.env');
  if (fs.existsSync(devEnvPath)) {
    const parsedDevEnv = dotenv.parse(fs.readFileSync(devEnvPath, 'utf8'));
    devDbName = extractPostgresDbName(parsedDevEnv.DATABASE_URL) || 'test';
  }

  const summary = assertIsolatedTestConfig(parsedTestEnv, { devDbName });

  // Apply isolated test env vars authoritatively before validateEnv()
  for (const [key, value] of Object.entries(parsedTestEnv)) {
    process.env[key] = value;
  }

  const validated = validateEnv();
  return {
    ...validated,
    isolatedDbName: summary.dbName,
  };
}
