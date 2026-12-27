import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

import {
  assertIsolatedTestConfig,
  extractPostgresDbName,
  loadAndVerifyTestEnv,
} from '../server/src/testing/testEnvGuard.js';
import { E2E_FIXTURE_SPEC } from '../server/src/testing/e2eTestFixtures.js';
import {
  ROLE_BROWSER_SESSIONS,
  buildRoleContextSpec,
  detectBrowserAutomationSupport,
} from './e2e/browserSessionConfig.mjs';

test('1. extractPostgresDbName parses database name safely without leaking credentials', () => {
  assert.equal(
    extractPostgresDbName('postgresql://user:secret@db.example.net:5432/cafeflow_e2e_test?sslmode=require'),
    'cafeflow_e2e_test'
  );
  assert.equal(extractPostgresDbName('postgres://127.0.0.1:5432/cafeflow_e2e_test'), 'cafeflow_e2e_test');
  assert.equal(extractPostgresDbName('postgresql://user:secret@db.example.net:5432/?sslmode=require'), '');
});

test('2. assertIsolatedTestConfig blocks dev port, shared/dev DBs, placeholders, and live Razorpay keys', () => {
  const validBase = {
    NODE_ENV: 'test',
    PORT: '5050',
    DATABASE_URL: 'postgresql://cafeflow:cafeflow@127.0.0.1:5432/cafeflow_e2e_test',
    TEST_DB_NAME: 'cafeflow_e2e_test',
    RAZORPAY_KEY_ID: 'rzp_test_123456',
  };

  const ok = assertIsolatedTestConfig(validBase, { devDbName: 'cafeflow' });
  assert.equal(ok.dbName, 'cafeflow_e2e_test');
  assert.equal(ok.port, 5050);

  assert.throws(
    () => assertIsolatedTestConfig({ ...validBase, NODE_ENV: 'development' }),
    /NODE_ENV=test/
  );
  assert.throws(
    () => assertIsolatedTestConfig({ ...validBase, PORT: '5000' }),
    /5000/
  );
  assert.throws(
    () =>
      assertIsolatedTestConfig({
        ...validBase,
        DATABASE_URL: 'postgresql://cafeflow:cafeflow@127.0.0.1:5432/cafeflow',
      }),
    /non-isolated database/
  );
  assert.throws(
    () =>
      assertIsolatedTestConfig(
        {
          ...validBase,
          DATABASE_URL: 'postgresql://cafeflow:cafeflow@127.0.0.1:5432/shared_test',
        },
        { devDbName: 'shared_test' }
      ),
    /matches the normal development database/
  );
  assert.throws(
    () =>
      assertIsolatedTestConfig({
        ...validBase,
        DATABASE_URL: 'postgresql://<username>:<password>@<host>:5432/cafeflow_e2e_test',
      }),
    /placeholder/
  );
  assert.throws(
    () =>
      assertIsolatedTestConfig({
        ...validBase,
        RAZORPAY_KEY_ID: 'rzp_live_blocked123',
      }),
    /non-test Razorpay/
  );
});

test('3. loadAndVerifyTestEnv refuses fallback to .env when .env.test is missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafeflow-guard-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'NODE_ENV=development\nPORT=5000\nDATABASE_URL=postgresql://cafeflow:cafeflow@127.0.0.1:5432/cafeflow\n',
      'utf8'
    );
    assert.throws(() => loadAndVerifyTestEnv({ serverRoot: tmpDir }), /Missing isolated test config/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. E2E_FIXTURE_SPEC defines 2 cafes, 6 role types, integer paise items/add-ons, and isolated QR tokens', () => {
  assert.deepEqual(E2E_FIXTURE_SPEC.cafeSlugs, ['e2e-cedar-roasters', 'e2e-birch-espresso']);
  assert.equal(E2E_FIXTURE_SPEC.cafes.length, 2);

  const platformRoles = E2E_FIXTURE_SPEC.platformUsers.map((u) => u.role).sort();
  assert.deepEqual(platformRoles, ['super_admin', 'support_admin']);

  const allEmails = new Set(E2E_FIXTURE_SPEC.platformUsers.map((u) => u.email));
  const allQrTokens = new Set();

  for (const cafe of E2E_FIXTURE_SPEC.cafes) {
    const roles = cafe.staff.map((s) => s.role).sort();
    assert.deepEqual(roles, ['kitchen', 'manager', 'owner', 'waiter']);
    for (const staff of cafe.staff) {
      assert.ok(staff.email.endsWith('.test.local'));
      assert.equal(allEmails.has(staff.email), false);
      allEmails.add(staff.email);
    }
    for (const item of cafe.menuItems) {
      assert.equal(Number.isInteger(item.pricePaise) && item.pricePaise > 0, true);
      for (const addon of item.addOns) {
        assert.equal(Number.isInteger(addon.pricePaise) && addon.pricePaise >= 0, true);
      }
    }
    for (const table of cafe.tables) {
      assert.ok(table.qrToken.startsWith(`e2e-qr-${cafe.slug}-table-`));
      assert.equal(allQrTokens.has(table.qrToken), false);
      allQrTokens.add(table.qrToken);
    }
  }
});

test('5. Multi-role browser session config provides isolated contexts for all 5 CafeFlow roles', async () => {
  const expectedRoles = ['customer', 'kitchen', 'waiter', 'admin', 'platform'];
  assert.deepEqual(Object.keys(ROLE_BROWSER_SESSIONS), expectedRoles);

  for (const roleKey of expectedRoles) {
    const ctx = buildRoleContextSpec(roleKey, { frontendOrigin: 'http://localhost:5174' });
    assert.equal(ctx.isolationMode, 'dedicated_browser_context');
    assert.equal(ctx.contextOptions.baseURL, 'http://localhost:5174');
    assert.ok(ctx.entryUrl.startsWith('http://localhost:5174/'));
  }

  const support = await detectBrowserAutomationSupport();
  assert.equal(typeof support.playwrightPackageInstalled, 'boolean');
  assert.equal(typeof support.hasPlaywrightChromium, 'boolean');
  assert.equal(typeof support.readyForHeadlessPlaywright, 'boolean');
});
