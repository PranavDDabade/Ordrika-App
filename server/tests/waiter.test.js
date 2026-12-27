import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Table } from '../src/models/Table.js';
import { Order } from '../src/models/Order.js';
import { getWaiterStats } from '../src/services/waiterService.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

let env;
let server;
let baseUrl;

let cafeA;
let cafeB;
let waiterUserA;
let waiterAToken;
let waiterBToken;

let tableA1;
let tableA2;
let tableB1;
let menuItemA;

let assistA1;
let assistA2;
let assistB1;

const createdCafeIds = [];
const createdUserIds = [];

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function loginAs(email, password = DEMO_PASSWORD) {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  return res.data.data.token;
}

async function insertOrder({
  cafe,
  table,
  menuItem,
  orderNumber,
  status = 'ready',
  paymentMethod = 'pay_at_counter',
  paymentStatus = 'Pending',
  readyAt = new Date(),
  servedAt = null,
}) {
  const { tokenHash } = Order.generateTrackingTokenPair();
  const doc = await prisma.order.create({
    data: {
      cafeId: cafe.id,
      orderNumber,
      tableId: table.id,
      tableNumber: table.number,
      customerDetails: {
        name: 'Confidential Guest',
        email: 'guest-secret@example.com',
      },
      items: [
        {
          menuItemId: menuItem.id,
          nameSnapshot: menuItem.name,
          unitPricePaise: menuItem.pricePaise,
          quantity: 2,
          selectedAddOns: [{ id: 'extra-egg', label: 'Extra poached egg', pricePaise: 200 }],
          specialInstructions: 'Serve warm',
          lineTotalPaise: (menuItem.pricePaise + 200) * 2,
        },
      ],
      subtotalPaise: (menuItem.pricePaise + 200) * 2,
      taxPaise: 0,
      totalPaise: (menuItem.pricePaise + 200) * 2,
      paymentMethod,
      paymentStatus,
      status,
      noteTag: 'NOTE',
      noteText: 'Extra napkins',
      readyAt,
      servedAt,
      timestampsByStatus: {
        receivedAt: new Date(Date.now() - 15 * 60 * 1000),
        readyAt,
        servedAt,
      },
      trackingTokenHash: tokenHash,
      trackingTokenEncrypted: 'v1:mock:mock:mock',
      idempotencyKey: `waiter-test-${cafe.slug}-${orderNumber}-${crypto.randomBytes(4).toString('hex')}`,
    },
  });
  return doc;
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  const ts = Date.now();
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);

  cafeA = await prisma.cafe.create({
    data: {
      name: 'Waiter Test Cafe A',
      slug: `waiter-cafe-a-${ts}`,
      contactEmail: `waiter-a-${ts}@cafeflow.local`,
      timezone: 'America/New_York',
    },
  });
  cafeB = await prisma.cafe.create({
    data: {
      name: 'Waiter Test Cafe B',
      slug: `waiter-cafe-b-${ts}`,
      contactEmail: `waiter-b-${ts}@cafeflow.local`,
      timezone: 'Asia/Kolkata',
    },
  });
  createdCafeIds.push(cafeA.id, cafeB.id);

  waiterUserA = await prisma.user.create({
    data: {
      name: 'Maya Test Waiter',
      email: `waiter-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'waiter',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  const waiterUserB = await prisma.user.create({
    data: {
      name: 'Noah Cafe B Waiter',
      email: `waiter-b-${ts}@cafeflow.local`,
      passwordHash,
      role: 'waiter',
      cafeId: cafeB.id,
      status: 'On shift',
    },
  });
  createdUserIds.push(waiterUserA.id, waiterUserB.id);

  const catA = await prisma.category.create({
    data: {
      cafeId: cafeA.id,
      name: 'Breakfast',
      slug: 'breakfast',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  const catB = await prisma.category.create({
    data: {
      cafeId: cafeB.id,
      name: 'Breakfast',
      slug: 'breakfast',
      displayOrder: 1,
      visibility: 'Published',
    },
  });

  menuItemA = await prisma.menuItem.create({
    data: {
      cafeId: cafeA.id,
      categoryId: catA.id,
      slug: 'avocado-toast',
      name: 'Avocado toast',
      pricePaise: 1250,
      availability: 'Available',
    },
  });
  const menuItemB = await prisma.menuItem.create({
    data: {
      cafeId: cafeB.id,
      categoryId: catB.id,
      slug: 'cafe-b-latte',
      name: 'Cafe B Latte',
      pricePaise: 550,
      availability: 'Available',
    },
  });

  tableA1 = await prisma.table.create({
    data: {
      cafeId: cafeA.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
      status: 'Occupied',
      assignedWaiterId: waiterUserA.id,
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(16).toString('hex')),
    },
  });
  tableA2 = await prisma.table.create({
    data: {
      cafeId: cafeA.id,
      number: '02',
      seats: 4,
      area: 'Patio',
      status: 'Available',
      assignedWaiterId: waiterUserA.id,
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(16).toString('hex')),
    },
  });
  const tableA3 = await prisma.table.create({
    data: {
      cafeId: cafeA.id,
      number: '03',
      seats: 4,
      area: 'Main floor',
      status: 'Occupied',
      assignedWaiterId: waiterUserA.id,
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(16).toString('hex')),
    },
  });
  tableB1 = await prisma.table.create({
    data: {
      cafeId: cafeB.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
      status: 'Occupied',
      assignedWaiterId: waiterUserB.id,
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(16).toString('hex')),
    },
  });

  const tOldestReady = new Date(Date.now() - 10 * 60 * 1000);
  const tNewerReady = new Date(Date.now() - 3 * 60 * 1000);

  // 4001: ready counter order (oldest ready) -> assigned to tableA1
  const order4001 = await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: menuItemA,
    orderNumber: 4001,
    status: 'ready',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    readyAt: tOldestReady,
  });
  await prisma.table.update({ where: { id: tableA1.id }, data: { activeOrderId: order4001.id } });

  // 4002: ready paid razorpay order (newer ready)
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4002,
    status: 'ready',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    readyAt: tNewerReady,
  });

  // 4003: ready pending razorpay (MUST remain hidden!)
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4003,
    status: 'ready',
    paymentMethod: 'razorpay',
    paymentStatus: 'Pending',
    readyAt: tOldestReady,
  });

  // 4004: ready failed razorpay (MUST remain hidden!)
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4004,
    status: 'ready',
    paymentMethod: 'razorpay',
    paymentStatus: 'Failed',
    readyAt: tOldestReady,
  });

  // 4005: new order (cannot be served)
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4005,
    status: 'new',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
  });

  // 4006: preparing order (cannot be served)
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4006,
    status: 'preparing',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
  });

  // 4007: ready order for concurrent serving race test
  await insertOrder({
    cafe: cafeA,
    table: tableA3,
    menuItem: menuItemA,
    orderNumber: 4007,
    status: 'ready',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    readyAt: new Date(Date.now() - 1 * 60 * 1000),
  });

  // 5001: Cafe B ready order (cross-cafe isolation)
  const order5001 = await insertOrder({
    cafe: cafeB,
    table: tableB1,
    menuItem: menuItemB,
    orderNumber: 5001,
    status: 'ready',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
  });
  await prisma.table.update({ where: { id: tableB1.id }, data: { activeOrderId: order5001.id } });

  // Assistance requests
  assistA1 = await prisma.assistanceRequest.create({
    data: {
      cafeId: cafeA.id,
      tableId: tableA1.id,
      tableNumber: '01',
      requestType: 'water_refill',
      message: 'Could we get two glasses of water?',
      status: 'pending',
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    },
  });
  assistA2 = await prisma.assistanceRequest.create({
    data: {
      cafeId: cafeA.id,
      tableId: tableA3.id,
      tableNumber: '03',
      requestType: 'waiter_assistance',
      status: 'pending',
      createdAt: new Date(Date.now() - 2 * 60 * 1000),
    },
  });
  assistB1 = await prisma.assistanceRequest.create({
    data: {
      cafeId: cafeB.id,
      tableId: tableB1.id,
      tableNumber: '01',
      status: 'pending',
    },
  });

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  waiterAToken = await loginAs(waiterUserA.email);
  waiterBToken = await loginAs(waiterUserB.email);
});

after(async () => {
  if (createdCafeIds.length > 0) {
    await prisma.securityEvent.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.assistanceRequest.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } });
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1, 2 & 3. Waiter login succeeds (including seeded demo waiter); missing/invalid JWT return 401', async () => {
  const demoWaiterToken = await loginAs('waiter@willow-demo.local');
  const demoTables = await apiRequest('/api/waiter/tables', { token: demoWaiterToken });
  assert.equal(demoTables.status, 200);
  assert.equal(demoTables.data.data.tables.length, 18);

  const missing = await apiRequest('/api/waiter/tables');
  assert.equal(missing.status, 401);

  const invalid = await apiRequest('/api/waiter/tables', { token: 'invalid.jwt.value' });
  assert.equal(invalid.status, 401);
});

test('4 & 5. Kitchen, Owner, and Platform Admin roles cannot access waiter endpoints (403)', async () => {
  const kitchenToken = await loginAs('kitchen@willow-demo.local');
  const ownerToken = await loginAs('owner@willow-demo.local');
  const platformToken = await loginAs('platform@cafeflow-demo.local');

  assert.equal((await apiRequest('/api/waiter/tables', { token: kitchenToken })).status, 403);
  assert.equal((await apiRequest('/api/waiter/tables', { token: ownerToken })).status, 403);
  assert.equal((await apiRequest('/api/waiter/tables', { token: platformToken })).status, 403);
});

test('6, 7, 8 & 9. Tables list with area/status filters, safe fields, and cross-cafe isolation', async () => {
  const allRes = await apiRequest('/api/waiter/tables', { token: waiterAToken });
  assert.equal(allRes.status, 200);
  assert.equal(allRes.data.data.tables.length, 3);
  assert.equal(allRes.data.data.tables[0].number, '01');
  assert.equal(allRes.data.data.tables[0].activeOrderNumber, 4001);
  assert.equal(allRes.data.data.tables[0].qrTokenHash, undefined);
  assert.ok(allRes.data.data.tables[0].assignedWaiter.name);

  // Filter by area=Patio & status=Available
  const patioRes = await apiRequest('/api/waiter/tables?area=Patio&status=Available', {
    token: waiterAToken,
  });
  assert.equal(patioRes.status, 200);
  assert.deepEqual(
    patioRes.data.data.tables.map((t) => t.number),
    ['02']
  );

  // Cross-cafe cafeId spoof returns 403; cross-cafe order lookup returns 404
  const spoofCafe = await apiRequest(`/api/waiter/tables?cafeId=${cafeB.id}`, {
    token: waiterAToken,
  });
  assert.equal(spoofCafe.status, 403);

  const crossOrder = await apiRequest('/api/waiter/orders/5001', { token: waiterAToken });
  assert.equal(crossOrder.status, 404);
});

test('10, 11, 12, 13, 14 & 15. Ready orders visibility, oldest-ready sorting, and safe order details', async () => {
  const readyRes = await apiRequest('/api/waiter/ready-orders', { token: waiterAToken });
  assert.equal(readyRes.status, 200);
  const nums = readyRes.data.data.orders.map((o) => o.orderNumber);

  // Sorted oldest ready first: 4001 (-10m), 4002 (-3m), 4007 (-1m)
  // Excludes 4003 (pending rzp), 4004 (failed rzp), and 5001 (Cafe B)
  assert.deepEqual(nums, [4001, 4002, 4007]);

  // Pending/failed razorpay hidden on single-order lookup too
  assert.equal(
    (await apiRequest('/api/waiter/orders/4003', { token: waiterAToken })).status,
    404
  );
  assert.equal(
    (await apiRequest('/api/waiter/orders/4004', { token: waiterAToken })).status,
    404
  );

  // Safe details returned for #4001
  const detail = await apiRequest('/api/waiter/orders/4001', { token: waiterAToken });
  assert.equal(detail.status, 200);
  const o = detail.data.data.order;
  assert.equal(o.orderNumber, 4001);
  assert.equal(o.tableNumber, '01');
  assert.equal(o.items[0].name, 'Avocado toast');
  assert.equal(o.items[0].quantity, 2);
  assert.equal(o.items[0].specialInstructions, 'Serve warm');
  assert.equal(o.trackingTokenHash, undefined);
  assert.equal(o.trackingTokenEncrypted, undefined);
  assert.equal(o.idempotencyKey, undefined);
  assert.equal(o.customerDetails, undefined);
  assert.equal(o.latestPaymentId, undefined);
});

test('16, 17, 18, 19, 20, 21 & 22. Serving ready order, rejecting invalid states, concurrency, audit event, and preserving table lock', async () => {
  // 17 & 18. Cannot serve new (#4005) or preparing (#4006)
  assert.equal(
    (
      await apiRequest('/api/waiter/orders/4005/serve', {
        method: 'PATCH',
        token: waiterAToken,
      })
    ).status,
    409
  );
  assert.equal(
    (
      await apiRequest('/api/waiter/orders/4006/serve', {
        method: 'PATCH',
        token: waiterAToken,
      })
    ).status,
    409
  );

  // Waiter cannot force completed/cancelled via body
  assert.equal(
    (
      await apiRequest('/api/waiter/orders/4001/serve', {
        method: 'PATCH',
        token: waiterAToken,
        body: { status: 'completed' },
      })
    ).status,
    403
  );

  // 16 & 21. Serve ready order #4001
  const serveRes = await apiRequest('/api/waiter/orders/4001/serve', {
    method: 'PATCH',
    token: waiterAToken,
  });
  assert.equal(serveRes.status, 200);
  assert.equal(serveRes.data.data.order.status, 'served');
  assert.ok(serveRes.data.data.order.servedAt);
  assert.equal(serveRes.data.data.order.assignedWaiter.id, waiterUserA.id);

  // 19. Already served order cannot be served again
  const serveAgain = await apiRequest('/api/waiter/orders/4001/serve', {
    method: 'PATCH',
    token: waiterAToken,
  });
  assert.equal(serveAgain.status, 409);

  // 22. Table activeOrderId and Occupied status are NOT released when order is served
  const refreshedT1 = await prisma.table.findUnique({ where: { id: tableA1.id } });
  assert.equal(refreshedT1.status, 'Occupied');
  assert.ok(refreshedT1.activeOrderId);

  // 20. Concurrent serving attempts on #4007 -> exactly one 200, one 409, one audit log
  const [c1, c2] = await Promise.all([
    apiRequest('/api/waiter/orders/4007/serve', { method: 'PATCH', token: waiterAToken }),
    apiRequest('/api/waiter/orders/4007/serve', { method: 'PATCH', token: waiterAToken }),
  ]);
  const statuses = [c1.status, c2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  const serveAuditCount = await prisma.securityEvent.count({
    where: {
      cafeId: cafeA.id,
      orderNumber: 4007,
      action: 'waiter.order.served',
    },
  });
  assert.equal(serveAuditCount, 1);
});

test('23, 24, 25, 26, 27 & 28. Assistance listing, cafe isolation, atomic acknowledgement, duplicate 409, cross-cafe 404, and audit log', async () => {
  // 23 & 24. List assistance requests for Cafe A only (oldest first)
  const listRes = await apiRequest('/api/waiter/assistance?status=pending', {
    token: waiterAToken,
  });
  assert.equal(listRes.status, 200);
  const ids = listRes.data.data.requests.map((r) => r.id);
  assert.deepEqual(ids, [assistA1.id, assistA2.id]);
  assert.equal(ids.includes(assistB1.id), false);
  assert.equal(listRes.data.data.requests[0].requestType, 'water_refill');
  assert.equal(listRes.data.data.requests[0].message, 'Could we get two glasses of water?');

  // 27. Cross-cafe acknowledgement returns 404
  const crossAck = await apiRequest(
    `/api/waiter/assistance/${assistB1.id}/acknowledge`,
    { method: 'PATCH', token: waiterAToken }
  );
  assert.equal(crossAck.status, 404);

  // 25. Acknowledge assistA1
  const ackRes = await apiRequest(
    `/api/waiter/assistance/${assistA1.id}/acknowledge`,
    { method: 'PATCH', token: waiterAToken }
  );
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.data.data.request.status, 'acknowledged');
  assert.equal(ackRes.data.data.request.acknowledgedBy.id, waiterUserA.id);
  assert.ok(ackRes.data.data.request.acknowledgedAt);

  // 26. Duplicate acknowledgement returns 409
  const dupAck = await apiRequest(
    `/api/waiter/assistance/${assistA1.id}/acknowledge`,
    { method: 'PATCH', token: waiterAToken }
  );
  assert.equal(dupAck.status, 409);

  // Concurrent acknowledgement on assistA2 -> [200, 409] & 1 audit event
  const [a1, a2] = await Promise.all([
    apiRequest(`/api/waiter/assistance/${assistA2.id}/acknowledge`, {
      method: 'PATCH',
      token: waiterAToken,
    }),
    apiRequest(`/api/waiter/assistance/${assistA2.id}/acknowledge`, {
      method: 'PATCH',
      token: waiterAToken,
    }),
  ]);
  assert.deepEqual([a1.status, a2.status].sort((x, y) => x - y), [200, 409]);

  // 28. Single audit event created for assistA1 & assistA2
  const auditA1 = await prisma.securityEvent.count({
    where: {
      cafeId: cafeA.id,
      assistanceRequestId: assistA1.id,
      action: 'waiter.assistance.acknowledged',
    },
  });
  const auditA2 = await prisma.securityEvent.count({
    where: {
      cafeId: cafeA.id,
      assistanceRequestId: assistA2.id,
      action: 'waiter.assistance.acknowledged',
    },
  });
  assert.equal(auditA1, 1);
  assert.equal(auditA2, 1);
});

test('29 & 30. Cafe-scoped stats and daily statistics respecting cafe timezone', async () => {
  const statsA = await apiRequest('/api/waiter/stats', { token: waiterAToken });
  assert.equal(statsA.status, 200);
  const dA = statsA.data.data;
  assert.equal(dA.totalTables, 3);
  assert.equal(dA.occupiedTables, 2);
  assert.equal(dA.availableTables, 1);
  assert.equal(dA.readyOrdersCount, 1); // Only #4002 remains ready (4001 & 4007 served; 4003/4004 hidden)
  assert.equal(dA.ordersServedTodayCount, 2); // #4001 & #4007
  assert.equal(dA.pendingAssistanceCount, 0); // assistA1 & assistA2 acknowledged
  assert.equal(dA.timezone, 'America/New_York');

  const statsB = await apiRequest('/api/waiter/stats', { token: waiterBToken });
  assert.equal(statsB.status, 200);
  assert.equal(statsB.data.data.totalTables, 1);
  assert.equal(statsB.data.data.readyOrdersCount, 1);
  assert.equal(statsB.data.data.pendingAssistanceCount, 1);
  assert.equal(statsB.data.data.timezone, 'Asia/Kolkata');

  // 30. Deterministic timezone boundary test on isolated date 2026-12-25:
  // At 2026-12-25T20:00:00Z:
  // - In America/New_York (UTC-5): still Dec 25 (15:00 EST) -> window is Dec 25 05:00Z .. Dec 26 04:59:59Z
  // - In Asia/Kolkata (UTC+5:30): already Dec 26 (01:30 IST) -> window is Dec 25 18:30Z .. Dec 26 18:29:59Z
  // #4099 served at 2026-12-25T10:00:00Z is Dec 25 05:00 EST (TODAY in NY) vs Dec 25 15:30 IST (YESTERDAY for Dec 26 IST).
  const boundaryServedAt = new Date('2026-12-25T10:00:00.000Z');
  const referenceNow = new Date('2026-12-25T20:00:00.000Z');

  await insertOrder({
    cafe: cafeA,
    table: tableA2,
    menuItem: menuItemA,
    orderNumber: 4099,
    status: 'served',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    servedAt: boundaryServedAt,
  });

  const nyStats = await getWaiterStats({ cafeId: cafeA.id, now: referenceNow });
  assert.equal(nyStats.timezone, 'America/New_York');
  assert.equal(nyStats.ordersServedTodayCount, 1); // #4099 IS in NY Dec 18

  // Switch Cafe A timezone temporarily to Asia/Kolkata -> at 20:00Z it is Dec 19 IST, so 10:00Z is yesterday!
  await prisma.cafe.update({ where: { id: cafeA.id }, data: { timezone: 'Asia/Kolkata' } });
  const istStats = await getWaiterStats({ cafeId: cafeA.id, now: referenceNow });
  assert.equal(istStats.timezone, 'Asia/Kolkata');
  assert.equal(istStats.ordersServedTodayCount, 0); // #4099 is NOT in IST Dec 19
});
