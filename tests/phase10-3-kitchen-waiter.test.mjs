import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, apiClient, configureApiAuth } from '../client/src/services/apiClient.js';
import { getCurrentUser, login, logout } from '../client/src/services/authService.js';
import {
  getKitchenOrderDetails,
  getKitchenOrderHistory,
  getKitchenOrders,
  getKitchenStats,
  updateKitchenOrderStatus,
} from '../client/src/services/kitchenService.js';
import {
  acknowledgeWaiterAssistance,
  getWaiterAssistance,
  getWaiterOrderDetails,
  getWaiterReadyOrders,
  getWaiterStats,
  getWaiterTables,
  serveWaiterOrder,
} from '../client/src/services/waiterService.js';
import {
  connectStaffSocket,
  disconnectSocket,
  getSocket,
} from '../client/src/services/socketClient.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

test('1. Live Kitchen API integration: orders, stats, history, details, and invalid/disallowed transitions', async () => {
  const { token, user } = await login({
    email: 'kitchen@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  assert.equal(user.role, 'kitchen');

  let activeToken = token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });

  try {
    const [ordersRes, statsRes, historyRes] = await Promise.all([
      getKitchenOrders({ limit: 50 }),
      getKitchenStats(),
      getKitchenOrderHistory({ limit: 10 }),
    ]);

    assert.ok(Array.isArray(ordersRes.orders) && ordersRes.orders.length >= 1);
    assert.equal(typeof statsRes.totalActiveOrders, 'number');
    assert.equal(typeof statsRes.completedTodayCount, 'number');
    assert.ok(Array.isArray(historyRes.orders));

    // Order details for seeded #1046 (status: new)
    const detail = await getKitchenOrderDetails(1046);
    assert.equal(detail.orderNumber, '1046');
    assert.equal(detail.table, '05');
    assert.ok(detail.items.length >= 1);

    // Nonexistent order -> 404
    await assert.rejects(
      () => getKitchenOrderDetails(999999),
      (err) => err instanceof ApiError && err.status === 404
    );

    // Invalid skipped transition (new -> ready) -> 409 (leaves DB unmodified)
    await assert.rejects(
      () => updateKitchenOrderStatus(1046, 'ready'),
      (err) => err instanceof ApiError && err.status === 409
    );

    // Disallowed kitchen transition (served) -> 403
    await assert.rejects(
      () => updateKitchenOrderStatus(1046, 'served'),
      (err) => err instanceof ApiError && err.status === 403
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(token);
  }
});

test('2. Live Waiter API integration: tables, ready orders, assistance, stats, profile, and invalid serve guard', async () => {
  const { token, user } = await login({
    email: 'waiter@willow-demo.local',
    password: DEMO_PASSWORD,
  });
  assert.equal(user.role, 'waiter');

  let activeToken = token;
  configureApiAuth({ getToken: () => activeToken, onUnauthorized: null });

  try {
    const [me, tablesRes, readyRes, assistRes, statsRes] = await Promise.all([
      getCurrentUser(token),
      getWaiterTables({ limit: 50 }),
      getWaiterReadyOrders({ limit: 50 }),
      getWaiterAssistance({ limit: 50 }),
      getWaiterStats(),
    ]);

    assert.equal(me.role, 'waiter');
    assert.equal(tablesRes.tables.length, 18);
    assert.ok(readyRes.orders.length >= 1);
    assert.ok(Array.isArray(assistRes.requests));
    assert.equal(statsRes.totalTables, 18);

    const readyDetail = await getWaiterOrderDetails(readyRes.orders[0].orderNumber);
    assert.equal(readyDetail.orderNumber, readyRes.orders[0].orderNumber);

    // Cannot serve a non-ready order (#1046 is 'new') -> 409 without mutating DB
    await assert.rejects(
      () => serveWaiterOrder(1046),
      (err) => err instanceof ApiError && err.status === 409
    );
  } finally {
    activeToken = null;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
    await logout(token);
  }
});

test('3. Role isolation: waiter cannot call kitchen APIs, kitchen cannot call waiter APIs, owner cannot call either (403 without logout)', async () => {
  let unauthorizedCount = 0;
  let currentToken = null;

  configureApiAuth({
    getToken: () => currentToken,
    onUnauthorized: () => {
      unauthorizedCount += 1;
    },
  });

  const waiterLogin = await login({ email: 'waiter@willow-demo.local', password: DEMO_PASSWORD });
  currentToken = waiterLogin.token;
  await assert.rejects(
    () => apiClient.get('/kitchen/orders'),
    (err) => err instanceof ApiError && err.status === 403
  );
  await logout(waiterLogin.token);

  const kitchenLogin = await login({ email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD });
  currentToken = kitchenLogin.token;
  await assert.rejects(
    () => apiClient.get('/waiter/tables'),
    (err) => err instanceof ApiError && err.status === 403
  );
  await logout(kitchenLogin.token);

  const ownerLogin = await login({ email: 'owner@willow-demo.local', password: DEMO_PASSWORD });
  currentToken = ownerLogin.token;
  await assert.rejects(
    () => apiClient.get('/kitchen/orders'),
    (err) => err instanceof ApiError && err.status === 403
  );
  await assert.rejects(
    () => apiClient.get('/waiter/ready-orders'),
    (err) => err instanceof ApiError && err.status === 403
  );
  await logout(ownerLogin.token);

  assert.equal(unauthorizedCount, 0);
  configureApiAuth({ getToken: () => null, onUnauthorized: null });
});

test('4. Staff Socket.IO auth handshake, arbitrary room rejection, and disconnect on logout', async () => {
  const { token } = await login({ email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD });
  const sock = connectStaffSocket(token);
  assert.ok(sock);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Staff socket connect timeout')), 5000);
    if (sock.connected) {
      clearTimeout(timer);
      resolve();
    } else {
      sock.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      sock.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    }
  });

  // Arbitrary room join attempt must be rejected by server
  const joinRes = await new Promise((resolve) => {
    sock.emit('join_room', { room: 'platform:admin' }, resolve);
  });
  assert.equal(joinRes.ok, false);

  disconnectSocket();
  assert.equal(getSocket(), null);
  await logout(token);
});

test('5. Kitchen & Waiter mutation contracts send exact PATCH payloads and Bearer JWTs', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  configureApiAuth({ getToken: () => 'staff_jwt_mock', onUnauthorized: null });

  globalThis.fetch = async (url, init) => {
    requests.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (String(url).includes('/kitchen/orders/1046/status')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            previousStatus: 'new',
            newStatus: 'accepted',
            order: {
              orderNumber: 1046,
              tableNumber: '05',
              status: 'accepted',
              items: [{ name: 'Harvest bowl', quantity: 2 }],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (String(url).includes('/waiter/orders/1041/serve')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            previousStatus: 'ready',
            newStatus: 'served',
            order: {
              orderNumber: 1041,
              tableNumber: '12',
              status: 'served',
              items: [{ name: 'Avocado toast', quantity: 2 }],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        data: {
          request: {
            id: 'req_1',
            tableNumber: '08',
            status: 'acknowledged',
            acknowledgedBy: { id: 'w1', name: 'Demo Waiter' },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    const kRes = await updateKitchenOrderStatus(1046, 'accepted');
    assert.equal(kRes.newStatus, 'accepted');
    assert.equal(requests[0].method, 'PATCH');
    assert.equal(requests[0].headers.Authorization, 'Bearer staff_jwt_mock');
    assert.equal(requests[0].body, JSON.stringify({ status: 'accepted' }));

    const wServe = await serveWaiterOrder(1041);
    assert.equal(wServe.newStatus, 'served');
    assert.equal(requests[1].method, 'PATCH');
    assert.equal(requests[1].body, JSON.stringify({ status: 'served' }));

    const wAck = await acknowledgeWaiterAssistance('req_1');
    assert.equal(wAck.acknowledged, true);
    assert.equal(requests[2].method, 'PATCH');
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: () => null, onUnauthorized: null });
  }
});

test('6. Vite serves kitchen and waiter routes cleanly', async () => {
  for (const path of ['/kitchen/dashboard', '/waiter/tables', '/waiter/ready', '/waiter/profile']) {
    const res = await fetch(`http://localhost:5173${path}`);
    assert.equal(res.status, 200);
  }
});
