import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, configureApiAuth } from '../client/src/services/apiClient.js';
import { login, logout } from '../client/src/services/authService.js';
import {
  assignTableWaiter,
  createAdminCategory,
  createAdminMenuItem,
  createAdminTable,
  deleteAdminCategory,
  deleteAdminMenuItem,
  deleteAdminTable,
  downloadAdminOverviewCsv,
  formatOrderStatusLabel,
  getAdminCategories,
  getAdminDashboard,
  getAdminMenu,
  getAdminOrderDetails,
  getAdminOrderStats,
  getAdminOrders,
  getAdminOrdersReport,
  getAdminPopularItemsReport,
  getAdminQrCodes,
  getAdminReportsOverview,
  getAdminRevenueReport,
  getAdminSettings,
  getAdminStaff,
  getAdminTables,
  inviteAdminStaff,
  paiseToRupeesInput,
  regenerateTableQrCode,
  reorderAdminCategories,
  revokeTableQrCode,
  rupeesToPaise,
  updateAdminBusinessHours,
  updateAdminCategory,
  updateAdminMenuAvailability,
  updateAdminMenuItem,
  updateAdminOrderStatus,
  updateAdminPreferences,
  updateAdminProfileSettings,
  updateAdminStaffMember,
  updateAdminStaffStatus,
  updateAdminTable,
  updateAdminTaxSettings,
} from '../client/src/services/adminService.js';
import {
  connectStaffSocket,
  disconnectSocket,
  getSocket,
} from '../client/src/services/socketClient.js';
import { isRouteAuthorizedForRole } from '../client/src/utils/roleRouting.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

test('1. Money & status formatting helpers convert paise <-> rupees accurately', () => {
  assert.equal(rupeesToPaise('12.50'), 1250);
  assert.equal(rupeesToPaise(240), 24000);
  assert.equal(rupeesToPaise('0'), 0);
  assert.equal(rupeesToPaise(-5), null);
  assert.equal(rupeesToPaise('abc'), null);

  assert.equal(paiseToRupeesInput(1250), '12.50');
  assert.equal(paiseToRupeesInput(0), '0.00');

  assert.equal(formatOrderStatusLabel('new'), 'New');
  assert.equal(formatOrderStatusLabel('completed'), 'Completed');
  assert.equal(formatOrderStatusLabel('cancelled'), 'Cancelled');
});

test('2. Live Cafe Owner read endpoints: dashboard, orders, menu, categories, tables, QR, staff, reports, settings', async () => {
  const { token, user } = await login({
    email: 'owner@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  assert.equal(user.role, 'owner');

  let activeToken = token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });

  try {
    const [
      dashboard,
      ordersRes,
      statsRes,
      orderDetail,
      menuRes,
      categories,
      tablesRes,
      qrCodes,
      staffRes,
      reportsOverview,
      revenueReport,
      ordersReport,
      popularReport,
      settings,
      csvText,
    ] = await Promise.all([
      getAdminDashboard(),
      getAdminOrders({ limit: 10 }),
      getAdminOrderStats(),
      getAdminOrderDetails(1046),
      getAdminMenu({ limit: 50 }),
      getAdminCategories(),
      getAdminTables({ limit: 50 }),
      getAdminQrCodes(),
      getAdminStaff(),
      getAdminReportsOverview(),
      getAdminRevenueReport({ groupBy: 'hour' }),
      getAdminOrdersReport(),
      getAdminPopularItemsReport({ limit: 5 }),
      getAdminSettings(),
      downloadAdminOverviewCsv({ token }),
    ]);

    assert.equal(typeof dashboard.todaysRevenuePaise, 'number');
    assert.equal(typeof dashboard.todaysOrderCount, 'number');
    assert.equal(typeof dashboard.averageOrderValuePaise, 'number');
    assert.equal(typeof dashboard.totalTables, 'number');
    assert.ok(Array.isArray(dashboard.popularMenuItems));
    assert.ok(Array.isArray(dashboard.recentOrders));
    assert.ok(Array.isArray(dashboard.revenueChart));

    assert.ok(Array.isArray(ordersRes.orders) && ordersRes.orders.length >= 1);
    assert.equal(typeof statsRes.byStatus, 'object');
    assert.equal(orderDetail.orderNumber, 1046);
    assert.equal(orderDetail.trackingTokenHash, undefined);
    assert.equal(orderDetail.trackingTokenEncrypted, undefined);
    assert.equal(orderDetail.idempotencyKey, undefined);

    assert.ok(Array.isArray(menuRes.items) && menuRes.items.length >= 1);
    assert.ok(Array.isArray(categories) && categories.length >= 1);
    assert.ok(Array.isArray(tablesRes.tables) && tablesRes.tables.length >= 1);

    assert.ok(Array.isArray(qrCodes) && qrCodes.length >= 1);
    for (const qr of qrCodes) {
      assert.equal(qr.qrTokenHash, undefined);
      assert.equal(qr.qrToken, undefined);
      assert.ok(qr.tableNumber);
    }

    assert.ok(Array.isArray(staffRes.staff) && staffRes.staff.length >= 1);
    for (const member of staffRes.staff) {
      assert.equal(member.passwordHash, undefined);
      assert.equal(member.activeSessions, undefined);
    }

    assert.equal(typeof reportsOverview.summary.netSalesPaise, 'number');
    assert.ok(Array.isArray(reportsOverview.salesByCategory));
    assert.ok(Array.isArray(reportsOverview.dailyBreakdown));
    assert.equal(revenueReport.groupBy, 'hour');
    assert.equal(typeof ordersReport.tableUtilization.totalTables, 'number');
    assert.ok(Array.isArray(popularReport.items));
    assert.ok(csvText.includes('metric,value'));
    assert.ok(csvText.includes('netSalesPaise'));

    assert.equal(typeof settings.profile.name, 'string');
    assert.equal(typeof settings.taxRateBps, 'number');

    // Invalid status transitions & missing cancellation reasons rejected by backend without DB change
    await assert.rejects(
      () => updateAdminOrderStatus(1046, { status: 'completed' }),
      (err) => err instanceof ApiError && err.status === 409
    );
    await assert.rejects(
      () => updateAdminOrderStatus(1046, { status: 'cancelled' }),
      (err) => err instanceof ApiError && err.status === 400
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(token);
  }
});

test('3. RBAC enforcement: manager restrictions (403 on owner-only routes) and kitchen/waiter/platform denial', async () => {
  // Manager can read admin dashboard, but receives 403 on profile & tax updates and manager invitations
  const managerAuth = await login({
    email: 'manager@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  assert.equal(managerAuth.user.role, 'manager');
  let activeToken = managerAuth.token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });

  try {
    const dash = await getAdminDashboard();
    assert.equal(typeof dash.todaysOrderCount, 'number');

    await assert.rejects(
      () => updateAdminProfileSettings({ name: 'Blocked Change' }),
      (err) => err instanceof ApiError && err.status === 403
    );
    await assert.rejects(
      () => updateAdminTaxSettings(500),
      (err) => err instanceof ApiError && err.status === 403
    );
    await assert.rejects(
      () =>
        inviteAdminStaff({
          name: 'Blocked Manager',
          email: 'blocked-mgr@willow-demo.local',
          role: 'manager',
        }),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(managerAuth.token);
  }

  // Kitchen user gets 403 on /admin/dashboard
  const kitchenAuth = await login({
    email: 'kitchen@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  activeToken = kitchenAuth.token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });
  try {
    await assert.rejects(
      () => getAdminDashboard(),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(kitchenAuth.token);
  }

  // Platform admin cannot access /admin/* routes
  assert.equal(isRouteAuthorizedForRole('/admin/dashboard', 'super_admin'), false);
  assert.equal(isRouteAuthorizedForRole('/admin/orders', 'owner'), true);
  assert.equal(isRouteAuthorizedForRole('/admin/settings', 'manager'), true);
  assert.equal(isRouteAuthorizedForRole('/admin/dashboard', 'kitchen'), false);
});

test('4. Admin Socket.IO authenticates as owner/manager and disconnects cleanly', async () => {
  const { token } = await login({
    email: 'owner@willow-demo.local',
    password: DEMO_PASSWORD,
  });

  try {
    const socket = connectStaffSocket(token);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for admin Socket.IO connection'));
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
    disconnectSocket();
    assert.equal(getSocket(), null);
  } finally {
    disconnectSocket();
    await logout(token);
  }
});

test('5. Admin mutation wrappers issue exact HTTP methods, endpoints, and JSON contracts', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;

  configureApiAuth({ getToken: () => 'mock-admin-jwt', onUnauthorized: null });
  globalThis.fetch = async (url, init = {}) => {
    calls.push({
      url: String(url),
      method: init.method || 'GET',
      body: init.body ? JSON.parse(init.body) : null,
      auth: init.headers?.Authorization || init.headers?.authorization || null,
    });
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          order: { orderNumber: 1046, status: 'completed' },
          item: { id: 'm1', name: 'Toast', pricePaise: 1250 },
          deletedId: 'm1',
          category: { id: 'c1', name: 'Brunch' },
          categories: [{ id: 'c1', name: 'Brunch' }],
          table: { id: 't1', number: '09' },
          qr: { tableId: 't1', tableNumber: '09' },
          qrToken: 'tok_once',
          customerQrUrl: '/customer/welcome?cafe=willow&table=09&token=tok_once',
          staff: { id: 'u1', role: 'waiter' },
          settings: { taxRateBps: 500 },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    await updateAdminOrderStatus(1046, { status: 'completed' });
    await updateAdminOrderStatus(1046, { status: 'cancelled', reason: 'Guest left' });
    await createAdminMenuItem({ name: 'Toast', categoryId: 'c1', pricePaise: 1250 });
    await updateAdminMenuItem('m1', { pricePaise: 1400 });
    await updateAdminMenuAvailability('m1', 'Sold out');
    await deleteAdminMenuItem('m1');
    await createAdminCategory({ name: 'Brunch', visibility: 'Published' });
    await updateAdminCategory('c1', { visibility: 'Hidden' });
    await reorderAdminCategories(['c2', 'c1']);
    await deleteAdminCategory('c1');
    await createAdminTable({ number: '19', seats: 4, area: 'Patio' });
    await updateAdminTable('t1', { seats: 6 });
    await assignTableWaiter('t1', 'w1');
    await deleteAdminTable('t1');
    await regenerateTableQrCode('t1');
    await revokeTableQrCode('t1');
    await inviteAdminStaff({ name: 'Sam', email: 'sam@cafe.local', role: 'waiter' });
    await updateAdminStaffMember('u1', { role: 'kitchen' });
    await updateAdminStaffStatus('u1', 'Suspended');
    await updateAdminProfileSettings({ name: 'New Cafe' });
    await updateAdminBusinessHours({ weekday: '8am - 8pm' });
    await updateAdminPreferences({ soundAlerts: false });
    await updateAdminTaxSettings(500);

    assert.equal(calls.length, 23);
    assert.equal(calls[0].method, 'PATCH');
    assert.ok(calls[0].url.endsWith('/admin/orders/1046/status'));
    assert.deepEqual(calls[0].body, { status: 'completed' });
    assert.deepEqual(calls[1].body, { status: 'cancelled', reason: 'Guest left' });
    assert.equal(calls[4].body.availability, 'Sold out');
    assert.deepEqual(calls[8].body, { categoryIds: ['c2', 'c1'] });
    assert.ok(calls[14].url.endsWith('/admin/tables/t1/qr-code/regenerate'));
    assert.ok(calls[15].url.endsWith('/admin/tables/t1/qr-code/revoke'));
    assert.ok(calls[16].url.endsWith('/admin/staff/invitations'));
    assert.deepEqual(calls[22].body, { taxRateBps: 500 });
    for (const c of calls) {
      assert.equal(c.auth, 'Bearer mock-admin-jwt');
    }
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
  }
});
