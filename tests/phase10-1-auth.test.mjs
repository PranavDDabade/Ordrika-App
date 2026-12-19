import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getDefaultRouteForRole,
  isRouteAuthorizedForRole,
  isSafeInternalPath,
  resolvePostLoginDestination,
} from '../client/src/utils/roleRouting.js';
import { ApiError, apiClient, configureApiAuth } from '../client/src/services/apiClient.js';
import { acceptInvite, getCurrentUser, login, logout } from '../client/src/services/authService.js';
import { connectStaffSocket, disconnectSocket, getSocket } from '../client/src/services/socketClient.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

test('1. Role-based routing & redirect validation rules', () => {
  assert.equal(getDefaultRouteForRole('owner'), '/admin/dashboard');
  assert.equal(getDefaultRouteForRole('manager'), '/admin/dashboard');
  assert.equal(getDefaultRouteForRole('kitchen'), '/kitchen/dashboard');
  assert.equal(getDefaultRouteForRole('waiter'), '/waiter/tables');
  assert.equal(getDefaultRouteForRole('super_admin'), '/platform/overview');
  assert.equal(getDefaultRouteForRole('support_admin'), '/platform/overview');
  assert.equal(getDefaultRouteForRole('unknown'), '/login');

  assert.equal(isRouteAuthorizedForRole('/admin/orders', 'owner'), true);
  assert.equal(isRouteAuthorizedForRole('/admin/orders', 'kitchen'), false);
  assert.equal(isRouteAuthorizedForRole('/kitchen/dashboard', 'kitchen'), true);
  assert.equal(isRouteAuthorizedForRole('/waiter/ready', 'waiter'), true);
  assert.equal(isRouteAuthorizedForRole('/platform/cafes', 'super_admin'), true);
  assert.equal(isRouteAuthorizedForRole('/platform/cafes', 'owner'), false);

  assert.equal(isSafeInternalPath('/admin/staff'), true);
  assert.equal(isSafeInternalPath('//evil.com'), false);
  assert.equal(isSafeInternalPath('https://evil.com'), false);
  assert.equal(isSafeInternalPath('/login'), false);
  assert.equal(isSafeInternalPath('/accept-invite?token=abc'), false);

  // Intended route honored only when authorized for the signed-in user's role
  assert.equal(resolvePostLoginDestination('/admin/reports', 'owner'), '/admin/reports');
  assert.equal(resolvePostLoginDestination('/admin/reports', 'kitchen'), '/kitchen/dashboard');
  assert.equal(resolvePostLoginDestination('https://evil.com', 'waiter'), '/waiter/tables');
});

test('2. Real authService login, /me, 403 non-logout behavior, logout, and revoked session rejection', async () => {
  let unauthorizedCount = 0;
  let activeToken = null;

  configureApiAuth({
    getToken: () => activeToken,
    onUnauthorized: () => {
      unauthorizedCount += 1;
      activeToken = null;
    },
  });

  // Wrong password -> 401 ApiError without triggering session-expiry loop
  await assert.rejects(
    () => login({ email: 'owner@willow-demo.local', password: 'WrongPassword123' }),
    (err) => err instanceof ApiError && err.status === 401
  );
  assert.equal(unauthorizedCount, 0);

  // Valid login across seeded roles
  const seededCases = [
    { email: 'owner@willow-demo.local', expectedRole: 'owner', expectedRoute: '/admin/dashboard' },
    { email: 'manager@willow-demo.local', expectedRole: 'manager', expectedRoute: '/admin/dashboard' },
    { email: 'kitchen@willow-demo.local', expectedRole: 'kitchen', expectedRoute: '/kitchen/dashboard' },
    { email: 'waiter@willow-demo.local', expectedRole: 'waiter', expectedRoute: '/waiter/tables' },
    {
      email: 'platform@cafeflow-demo.local',
      expectedRole: 'super_admin',
      expectedRoute: '/platform/overview',
    },
  ];

  for (const entry of seededCases) {
    const res = await login({ email: entry.email, password: DEMO_PASSWORD });
    assert.equal(res.requiresCafeSelection, false);
    assert.ok(res.token);
    assert.equal(res.user.role, entry.expectedRole);
    assert.equal(getDefaultRouteForRole(res.user.role), entry.expectedRoute);

    activeToken = res.token;
    const me = await getCurrentUser(res.token);
    assert.equal(me.email, entry.email);
    assert.equal(me.role, entry.expectedRole);

    // Logout revokes token cleanly
    await logout(res.token);
    await assert.rejects(
      () => getCurrentUser(res.token),
      (err) => err instanceof ApiError && err.status === 401
    );
    activeToken = null;
  }

  // 403 Permission error must NOT trigger onUnauthorized logout
  const kitchenLogin = await login({ email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD });
  activeToken = kitchenLogin.token;
  await assert.rejects(
    () => apiClient.get('/admin/dashboard'),
    (err) => err instanceof ApiError && err.status === 403
  );
  assert.equal(unauthorizedCount, 0);
  assert.equal(activeToken, kitchenLogin.token);

  // Subsequent 401 on authenticated API call DOES trigger onUnauthorized once
  await logout(kitchenLogin.token);
  await assert.rejects(
    () => apiClient.get('/kitchen/stats'),
    (err) => err instanceof ApiError && err.status === 401
  );
  assert.equal(unauthorizedCount, 1);
  assert.equal(activeToken, null);
});

test('3. acceptInvite rejects invalid token cleanly without mutating DB', async () => {
  await assert.rejects(
    () => acceptInvite({ token: 'invalid-test-token-12345', password: 'StrongPassword!2026' }),
    (err) => err instanceof ApiError && err.status === 400
  );
});

test('4. Socket.IO foundation connects only with valid JWT in auth handshake, prevents duplicates, and disconnects cleanly', async () => {
  assert.equal(connectStaffSocket(''), null);
  assert.equal(getSocket(), null);

  const { token } = await login({ email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD });
  const s1 = connectStaffSocket(token);
  const s2 = connectStaffSocket(token);
  assert.ok(s1);
  assert.equal(s1, s2);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
    if (s1.connected) {
      clearTimeout(timer);
      resolve();
    } else {
      s1.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      s1.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    }
  });

  // Verify token is in auth object and NOT in query parameters
  assert.equal(s1.auth?.token, token);
  assert.equal(s1.io?.opts?.query, undefined);

  disconnectSocket();
  assert.equal(getSocket(), null);
  await logout(token);
});

test('5. Vite dev server serves public & protected SPA entry points cleanly', async () => {
  for (const path of ['/', '/customer/menu', '/login', '/accept-invite', '/admin/dashboard']) {
    const res = await fetch(`http://localhost:5173${path}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('<div id="root"></div>'));
  }
});
