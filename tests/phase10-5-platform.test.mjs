import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, configureApiAuth } from '../client/src/services/apiClient.js';
import { login, logout } from '../client/src/services/authService.js';
import {
  assignCafeSubscription,
  createPlatformSubscriptionPlan,
  formatPlatformRoleLabel,
  getPlatformAuditLogDetails,
  getPlatformAuditLogs,
  getPlatformCafeDetails,
  getPlatformCafes,
  getPlatformOverview,
  getPlatformPayments,
  getPlatformRevenueByCafe,
  getPlatformRevenueOverview,
  getPlatformSubscriptionDetails,
  getPlatformSubscriptionPlans,
  getPlatformSubscriptions,
  getPlatformUserDetails,
  getPlatformUsers,
  getRoleGroup,
  invitePlatformUser,
  updatePlatformCafeStatus,
  updatePlatformSubscription,
  updatePlatformSubscriptionPlan,
  updatePlatformSubscriptionPlanStatus,
  updatePlatformSubscriptionStatus,
  updatePlatformUserStatus,
} from '../client/src/services/platformService.js';
import {
  connectStaffSocket,
  disconnectSocket,
  getSocket,
} from '../client/src/services/socketClient.js';
import { isRouteAuthorizedForRole } from '../client/src/utils/roleRouting.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

test('1. Platform role label & role group helpers', () => {
  assert.equal(formatPlatformRoleLabel('super_admin'), 'Super admin');
  assert.equal(formatPlatformRoleLabel('support_admin'), 'Support admin');
  assert.equal(formatPlatformRoleLabel('owner'), 'Cafe owner');
  assert.equal(getRoleGroup('owner'), 'owners');
  assert.equal(getRoleGroup('super_admin'), 'admins');
  assert.equal(getRoleGroup('support_admin'), 'admins');
  assert.equal(getRoleGroup('waiter'), 'staff');
});

test('2. Live Super Admin read endpoints & sensitive-action validation guards (no DB mutations)', async () => {
  const { token, user } = await login({
    email: 'platform@cafeflow-demo.local',
    password: DEMO_PASSWORD,
  });
  assert.equal(user.role, 'super_admin');

  let activeToken = token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });

  try {
    const [
      overview,
      cafesRes,
      plans,
      subsRes,
      usersRes,
      revOverview,
      revByCafe,
      revPayments,
      auditLogsRes,
    ] = await Promise.all([
      getPlatformOverview(),
      getPlatformCafes({ search: 'willow', status: 'Active', page: 1, limit: 10 }),
      getPlatformSubscriptionPlans({ includeInactive: true }),
      getPlatformSubscriptions({ page: 1, limit: 10 }),
      getPlatformUsers({ page: 1, limit: 10 }),
      getPlatformRevenueOverview({ groupBy: 'month' }),
      getPlatformRevenueByCafe({ page: 1, limit: 10 }),
      getPlatformPayments({ page: 1, limit: 10 }),
      getPlatformAuditLogs({ page: 1, limit: 10 }),
    ]);

    assert.equal(overview.financialAccess, true);
    assert.equal(typeof overview.totalCafes, 'number');
    assert.equal(typeof overview.activeCafes, 'number');
    assert.equal(typeof overview.totalOrders, 'number');
    assert.equal(typeof overview.totalUsers, 'number');
    assert.equal(typeof overview.totalCapturedVolume?.netCapturedPaise, 'number');
    assert.ok(Array.isArray(overview.subscriptionsByPlan));
    assert.ok(Array.isArray(overview.recentCafes));
    assert.ok(Array.isArray(overview.recentActivity));

    assert.ok(Array.isArray(cafesRes.cafes) && cafesRes.cafes.length >= 1);
    const willowCafe = cafesRes.cafes[0];
    const cafeDetail = await getPlatformCafeDetails(willowCafe.id);
    assert.equal(cafeDetail.id, willowCafe.id);
    assert.equal(cafeDetail.qrTokenHash, undefined);

    assert.ok(Array.isArray(plans) && plans.length >= 1);
    assert.ok(Array.isArray(subsRes.subscriptions) && subsRes.subscriptions.length >= 1);
    const subDetail = await getPlatformSubscriptionDetails(subsRes.subscriptions[0].id);
    assert.equal(subDetail.subscription.id, subsRes.subscriptions[0].id);
    assert.ok(Array.isArray(subDetail.invoices));

    assert.ok(Array.isArray(usersRes.users) && usersRes.users.length >= 1);
    for (const u of usersRes.users) {
      assert.equal(u.passwordHash, undefined);
      assert.equal(u.activeSessions, undefined);
    }
    const userDetail = await getPlatformUserDetails(user.id);
    assert.equal(userDetail.id, user.id);

    assert.equal(revOverview.groupBy, 'month');
    assert.equal(typeof revOverview.customerPaymentVolume.netCapturedPaise, 'number');
    assert.equal(typeof revOverview.platformSubscriptionIncome.paidSubscriptionIncomePaise, 'number');
    assert.ok(Array.isArray(revByCafe.cafes));
    assert.ok(Array.isArray(revPayments.payments));

    assert.ok(Array.isArray(auditLogsRes.logs));
    if (auditLogsRes.logs.length > 0) {
      const logDetail = await getPlatformAuditLogDetails(auditLogsRes.logs[0].id);
      assert.equal(logDetail.id, auditLogsRes.logs[0].id);
    }

    // Backend validation & safety guards (without mutating seed records)
    await assert.rejects(
      () => updatePlatformCafeStatus(willowCafe.id, { status: 'Suspended', reason: '' }),
      (err) => err instanceof ApiError && err.status === 400
    );
    await assert.rejects(
      () => updatePlatformCafeStatus(willowCafe.id, { status: 'Active' }),
      (err) => err instanceof ApiError && err.status === 409
    );
    await assert.rejects(
      () => updatePlatformUserStatus(user.id, 'Suspended'),
      (err) => err instanceof ApiError && err.status === 403
    );
    await assert.rejects(
      () =>
        invitePlatformUser({
          name: 'Blocked Escalation',
          email: 'blocked-super@cafeflow-demo.local',
          role: 'super_admin',
        }),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(token);
  }
});

test('3. RBAC & unauthorized isolation: cafe staff (owner/kitchen) denied (403), unauthenticated denied (401)', async () => {
  // Unauthenticated -> 401
  configureApiAuth({ getToken: () => null, onUnauthorized: null });
  await assert.rejects(
    () => getPlatformOverview(),
    (err) => err instanceof ApiError && err.status === 401
  );

  // Cafe owner cannot access /api/platform/* -> 403
  const ownerAuth = await login({
    email: 'owner@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  let activeToken = ownerAuth.token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });
  try {
    await assert.rejects(
      () => getPlatformOverview(),
      (err) => err instanceof ApiError && err.status === 403
    );
    await assert.rejects(
      () => getPlatformCafes(),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(ownerAuth.token);
  }

  // Kitchen staff cannot access /api/platform/* -> 403
  const kitchenAuth = await login({
    email: 'kitchen@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  activeToken = kitchenAuth.token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });
  try {
    await assert.rejects(
      () => getPlatformUsers(),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(kitchenAuth.token);
  }

  // Frontend role route authorization rules
  assert.equal(isRouteAuthorizedForRole('/platform/overview', 'super_admin'), true);
  assert.equal(isRouteAuthorizedForRole('/platform/cafes', 'support_admin'), true);
  assert.equal(isRouteAuthorizedForRole('/platform/overview', 'owner'), false);
  assert.equal(isRouteAuthorizedForRole('/platform/users', 'waiter'), false);
});

test('4. Platform Socket.IO authenticates super_admin, supports event listeners, and cleans up on disconnect', async () => {
  const { token } = await login({
    email: 'platform@cafeflow-demo.local',
    password: DEMO_PASSWORD,
  });

  try {
    const socket = connectStaffSocket(token);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for platform Socket.IO connection'));
      }, 6000);

      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(socket.connected, true);

    // Subscribe & unsubscribe listener cleanly
    const handler = () => {};
    socket.on('platform:cafe_status_updated', handler);
    socket.off('platform:cafe_status_updated', handler);

    disconnectSocket();
    assert.equal(getSocket(), null);
  } finally {
    disconnectSocket();
    await logout(token);
  }
});

test('5. Platform mutation contracts and support_admin 403 non-logout handling (mocked fetch)', async () => {
  const calls = [];
  let unauthorizedCalls = 0;
  const originalFetch = globalThis.fetch;

  configureApiAuth({
    getToken: () => 'mock-platform-jwt',
    onUnauthorized: () => {
      unauthorizedCalls += 1;
    },
  });

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    calls.push({
      url: urlStr,
      method: init.method || 'GET',
      body: init.body ? JSON.parse(init.body) : null,
      auth: init.headers?.Authorization || init.headers?.authorization || null,
    });

    if (urlStr.includes('/platform/revenue/')) {
      return new Response(
        JSON.stringify({ ok: false, message: 'Super admin role required.' }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        data: {
          cafe: { id: 'c1', status: 'Suspended' },
          plan: { id: 'p1', name: 'Growth', isActive: false },
          subscription: { id: 's1', status: 'Past due' },
          user: { id: 'u1', status: 'Suspended' },
          inviteToken: 'inv_tok_123',
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    await updatePlatformCafeStatus('c1', { status: 'Suspended', reason: 'Billing review' });
    await updatePlatformCafeStatus('c1', { status: 'Active' });
    await createPlatformSubscriptionPlan({
      name: 'Enterprise',
      monthlyPricePaise: 19900,
      billingIntervalDays: 30,
    });
    await updatePlatformSubscriptionPlan('p1', { monthlyPricePaise: 14900 });
    await updatePlatformSubscriptionPlanStatus('p1', false);
    await assignCafeSubscription('c1', { planId: 'p1', status: 'Active' });
    await updatePlatformSubscription('s1', { planId: 'p2', extendDays: 14 });
    await updatePlatformSubscriptionStatus('s1', 'Past due');
    await invitePlatformUser({ name: 'Support Agent', email: 'sup@ordrika.com', role: 'support_admin' });
    await updatePlatformUserStatus('u1', 'Suspended');
    await getPlatformAuditLogs({
      startDate: '2026-12-01',
      endDate: '2026-12-19',
      action: 'platform.cafe.status_updated',
      page: 2,
      limit: 15,
    });

    // Simulate support_admin calling restricted /revenue/overview -> 403 without clearing session
    await assert.rejects(
      () => getPlatformRevenueOverview(),
      (err) => err instanceof ApiError && err.status === 403
    );
    assert.equal(unauthorizedCalls, 0);

    assert.equal(calls.length, 12);
    assert.deepEqual(calls[0].body, { status: 'Suspended', reason: 'Billing review' });
    assert.ok(calls[0].url.endsWith('/platform/cafes/c1/status'));
    assert.deepEqual(calls[4].body, { isActive: false });
    assert.ok(calls[5].url.endsWith('/platform/cafes/c1/subscription'));
    assert.deepEqual(calls[6].body, { planId: 'p2', extendDays: 14 });
    assert.deepEqual(calls[8].body, {
      name: 'Support Agent',
      email: 'sup@ordrika.com',
      role: 'support_admin',
    });
    assert.ok(calls[10].url.includes('action=platform.cafe.status_updated'));
    assert.ok(calls[10].url.includes('startDate=2026-12-01'));
    for (const c of calls) {
      assert.equal(c.auth, 'Bearer mock-platform-jwt');
    }
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
  }
});
