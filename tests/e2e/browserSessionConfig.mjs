import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_TEST_FRONTEND_ORIGIN = 'http://localhost:5174';
export const DEFAULT_TEST_API_BASE_URL = 'http://localhost:5050/api';
export const DEFAULT_TEST_SOCKET_URL = 'http://localhost:5050';

export function getTestUrls() {
  const frontendOrigin = String(
    process.env.VITE_TEST_ORIGIN || DEFAULT_TEST_FRONTEND_ORIGIN
  ).replace(/\/+$/, '');
  const apiBaseUrl = String(
    process.env.VITE_API_BASE_URL || DEFAULT_TEST_API_BASE_URL
  ).replace(/\/+$/, '');
  const socketUrl = String(
    process.env.VITE_SOCKET_URL || DEFAULT_TEST_SOCKET_URL
  ).replace(/\/+$/, '');

  return { frontendOrigin, apiBaseUrl, socketUrl };
}

export const ROLE_BROWSER_SESSIONS = Object.freeze({
  customer: {
    sessionId: 'customer',
    isolationMode: 'dedicated_browser_context',
    authMode: 'qr_token',
    entryPath:
      '/customer/welcome?cafe=e2e-cedar-roasters&table=01&token=e2e-qr-e2e-cedar-roasters-table-01',
    expectedLandingPath: '/customer/welcome',
    storageNamespace: 'sessionStorage:cafeflow_customer_session_v1',
    forbiddenStorageKeys: ['cafeflow_auth_token'],
  },
  kitchen: {
    sessionId: 'kitchen',
    isolationMode: 'dedicated_browser_context',
    authMode: 'staff_jwt',
    email: 'kitchen@e2e-cedar.test.local',
    entryPath: '/login',
    expectedLandingPath: '/kitchen/dashboard',
    storageNamespace: 'sessionStorage:cafeflow_auth_token',
  },
  waiter: {
    sessionId: 'waiter',
    isolationMode: 'dedicated_browser_context',
    authMode: 'staff_jwt',
    email: 'waiter@e2e-cedar.test.local',
    entryPath: '/login',
    expectedLandingPath: '/waiter/tables',
    storageNamespace: 'sessionStorage:cafeflow_auth_token',
  },
  admin: {
    sessionId: 'admin',
    isolationMode: 'dedicated_browser_context',
    authMode: 'staff_jwt',
    email: 'owner@e2e-cedar.test.local',
    managerEmail: 'manager@e2e-cedar.test.local',
    entryPath: '/login',
    expectedLandingPath: '/admin/dashboard',
    storageNamespace: 'sessionStorage:cafeflow_auth_token',
  },
  platform: {
    sessionId: 'platform',
    isolationMode: 'dedicated_browser_context',
    authMode: 'staff_jwt',
    email: 'e2e-superadmin@cafeflow-test.local',
    supportEmail: 'e2e-support@cafeflow-test.local',
    entryPath: '/login',
    expectedLandingPath: '/platform/overview',
    storageNamespace: 'sessionStorage:cafeflow_auth_token',
  },
});

/**
 * Builds an isolated browser context descriptor for one CafeFlow role session.
 * Using distinct BrowserContext instances ensures sessionStorage/cookies/sockets never bleed across roles.
 */
export function buildRoleContextSpec(roleKey, { frontendOrigin = DEFAULT_TEST_FRONTEND_ORIGIN } = {}) {
  const spec = ROLE_BROWSER_SESSIONS[roleKey];
  if (!spec) {
    throw new Error(`Unknown browser session role "${roleKey}".`);
  }
  const cleanOrigin = frontendOrigin.replace(/\/+$/, '');
  return {
    ...spec,
    entryUrl: `${cleanOrigin}${spec.entryPath}`,
    contextOptions: {
      baseURL: cleanOrigin,
      viewport: roleKey === 'customer' ? { width: 390, height: 884 } : { width: 1440, height: 960 },
      ignoreHTTPSErrors: false,
      storageState: undefined,
    },
  };
}

/**
 * Probes local host capabilities for Playwright / Chromium / Edge without downloading binaries.
 */
export async function detectBrowserAutomationSupport() {
  let playwrightInstalled = false;
  try {
    await import('playwright');
    playwrightInstalled = true;
  } catch {
    playwrightInstalled = false;
  }

  const localAppData = process.env.LOCALAPPDATA || '';
  const playwrightBrowsersDir = localAppData ? path.join(localAppData, 'ms-playwright') : '';
  const hasPlaywrightChromium = Boolean(
    playwrightBrowsersDir &&
      fs.existsSync(playwrightBrowsersDir) &&
      fs.readdirSync(playwrightBrowsersDir).some((name) => name.toLowerCase().includes('chromium'))
  );

  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const chromePaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];

  const edgeExecutable = edgePaths.find((p) => fs.existsSync(p)) || null;
  const chromeExecutable = chromePaths.find((p) => fs.existsSync(p)) || null;

  return {
    playwrightPackageInstalled: playwrightInstalled,
    hasPlaywrightChromium,
    edgeExecutable,
    chromeExecutable,
    readyForHeadlessPlaywright: playwrightInstalled && (hasPlaywrightChromium || Boolean(edgeExecutable || chromeExecutable)),
  };
}
