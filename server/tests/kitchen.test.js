import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Order } from '../src/models/Order.js';
import { resolveIanaTimezone } from '../src/utils/timezone.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

let env;
let server;
let baseUrl;

let cafeA;
let cafeB;
let cafeAKitchenToken;
let cafeBKitchenToken;

let menuItemA;
let tableA;
let tableB;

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

async function insertTestOrder({
  cafe,
  table,
  menuItem,
  orderNumber,
  status = 'new',
  paymentMethod = 'pay_at_counter',
  paymentStatus = 'Pending',
  noteTag = 'NOTE',
  noteText = 'Extra hot',
  createdAt = new Date(),
  updatedAt = createdAt,
  timestampsByStatus = {},
}) {
  const { tokenHash } = Order.generateTrackingTokenPair();
  const doc = await prisma.order.create({
    data: {
      cafeId: cafe.id,
      orderNumber,
      tableId: table.id,
      tableNumber: table.number,
      customerDetails: {
        name: 'Private Customer Name',
        email: 'private-customer@example.com',
      },
      items: [
        {
          menuItemId: menuItem.id,
          nameSnapshot: menuItem.name,
          unitPricePaise: menuItem.pricePaise,
          quantity: 2,
          selectedAddOns: [{ id: 'extra-egg', label: 'Extra poached egg', pricePaise: 200 }],
          specialInstructions: 'Well toasted',
          lineTotalPaise: (menuItem.pricePaise + 200) * 2,
        },
      ],
      subtotalPaise: (menuItem.pricePaise + 200) * 2,
      taxPaise: 0,
      totalPaise: (menuItem.pricePaise + 200) * 2,
      paymentMethod,
      paymentStatus,
      status,
      noteTag,
      noteText,
      receivedAt: createdAt,
      readyAt: timestampsByStatus.readyAt || null,
      servedAt: timestampsByStatus.servedAt || null,
      completedAt: timestampsByStatus.completedAt || null,
      timestampsByStatus: {
        receivedAt: createdAt,
        ...timestampsByStatus,
      },
      trackingTokenHash: tokenHash,
      trackingTokenEncrypted: 'v1:mock:mock:mock',
      idempotencyKey: `kitchen-test-${cafe.slug}-${orderNumber}-${crypto.randomBytes(4).toString('hex')}`,
      createdAt,
      updatedAt,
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
      name: 'Kitchen Test Cafe A',
      slug: `kitchen-cafe-a-${ts}`,
      contactEmail: `kitchen-a-${ts}@cafeflow.local`,
    },
  });
  cafeB = await prisma.cafe.create({
    data: {
      name: 'Kitchen Test Cafe B',
      slug: `kitchen-cafe-b-${ts}`,
      contactEmail: `kitchen-b-${ts}@cafeflow.local`,
    },
  });
  createdCafeIds.push(cafeA.id, cafeB.id);

  const catA = await prisma.category.create({
    data: {
      cafeId: cafeA.id,
      name: 'Mains',
      slug: 'mains',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  const catB = await prisma.category.create({
    data: {
      cafeId: cafeB.id,
      name: 'Mains',
      slug: 'mains',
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
      addOns: [{ id: 'extra-egg', label: 'Extra poached egg', pricePaise: 200 }],
    },
  });
  const menuItemB = await prisma.menuItem.create({
    data: {
      cafeId: cafeB.id,
      categoryId: catB.id,
      slug: 'cafe-b-toast',
      name: 'Cafe B toast',
      pricePaise: 1100,
      availability: 'Available',
    },
  });

  tableA = await prisma.table.create({
    data: {
      cafeId: cafeA.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
    },
  });
  tableB = await prisma.table.create({
    data: {
      cafeId: cafeB.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
    },
  });

  const kitchenUserA = await prisma.user.create({
    data: {
      name: 'Kitchen Chef A',
      email: `kitchen-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'kitchen',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  const kitchenUserB = await prisma.user.create({
    data: {
      name: 'Kitchen Chef B',
      email: `kitchen-b-${ts}@cafeflow.local`,
      passwordHash,
      role: 'kitchen',
      cafeId: cafeB.id,
      status: 'On shift',
    },
  });
  createdUserIds.push(kitchenUserA.id, kitchenUserB.id);

  // Seed diverse orders in Cafe A & Cafe B
  const tOldest = new Date(Date.now() - 20 * 60 * 1000);
  const tMiddle = new Date(Date.now() - 10 * 60 * 1000);
  const tNewest = new Date(Date.now() - 5 * 60 * 1000);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

  // 2001: new pay_at_counter (oldest)
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2001,
    status: 'new',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    createdAt: tOldest,
  });

  // 2002: new paid razorpay
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2002,
    status: 'new',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    createdAt: tMiddle,
  });

  // 2003: new pending razorpay (MUST remain hidden from kitchen!)
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2003,
    status: 'new',
    paymentMethod: 'razorpay',
    paymentStatus: 'Pending',
    createdAt: tNewest,
  });

  // 2004: new failed razorpay (MUST remain hidden from kitchen!)
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2004,
    status: 'new',
    paymentMethod: 'razorpay',
    paymentStatus: 'Failed',
    createdAt: tNewest,
  });

  // 2005: accepted pay_at_counter (for transition / concurrent tests)
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2005,
    status: 'accepted',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    timestampsByStatus: { acceptedAt: tMiddle },
    createdAt: tOldest,
  });

  // 2006: preparing paid razorpay
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2006,
    status: 'preparing',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    timestampsByStatus: { acceptedAt: tMiddle, preparingAt: tNewest },
    createdAt: tOldest,
  });

  // 2007: ready pay_at_counter
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2007,
    status: 'ready',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    timestampsByStatus: { acceptedAt: tOldest, preparingAt: tMiddle, readyAt: tNewest },
    createdAt: tOldest,
  });

  // 2008: completed today
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2008,
    status: 'completed',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    timestampsByStatus: { completedAt: new Date() },
    createdAt: tMiddle,
  });

  // 2009: rejected yesterday (history date-filtering test)
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2009,
    status: 'rejected',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    timestampsByStatus: { rejectedAt: yesterday },
    createdAt: yesterday,
    updatedAt: yesterday,
  });

  // 2010: cancelled today
  await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2010,
    status: 'cancelled',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    timestampsByStatus: { cancelledAt: tNewest },
    createdAt: tNewest,
  });

  // Order in Cafe B (cross-cafe isolation check)
  await insertTestOrder({
    cafe: cafeB,
    table: tableB,
    menuItem: menuItemB,
    orderNumber: 3001,
    status: 'new',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
  });

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cafeAKitchenToken = await loginAs(kitchenUserA.email);
  cafeBKitchenToken = await loginAs(kitchenUserB.email);
});

after(async () => {
  if (createdCafeIds.length > 0) {
    await prisma.$transaction([
      prisma.securityEvent.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.counter.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }),
      prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } }),
    ]);
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1, 2 & 3. Kitchen user login succeeds (including seeded demo kitchen user); missing & invalid JWT rejected (401)', async () => {
  const demoKitchenToken = await loginAs('kitchen@willow-demo.local');
  const demoOrders = await apiRequest('/api/kitchen/orders', { token: demoKitchenToken });
  assert.equal(demoOrders.status, 200);
  assert.equal(demoOrders.data.ok, true);

  const missing = await apiRequest('/api/kitchen/orders');
  assert.equal(missing.status, 401);

  const invalid = await apiRequest('/api/kitchen/orders', { token: 'bad.jwt.token' });
  assert.equal(invalid.status, 401);
});

test('4 & 5. Waiter, Owner, and Platform Admin roles cannot access kitchen endpoints (403)', async () => {
  const waiterToken = await loginAs('waiter@willow-demo.local');
  const ownerToken = await loginAs('owner@willow-demo.local');
  const platformToken = await loginAs('platform@cafeflow-demo.local');

  const wRes = await apiRequest('/api/kitchen/orders', { token: waiterToken });
  assert.equal(wRes.status, 403);

  const oRes = await apiRequest('/api/kitchen/orders', { token: ownerToken });
  assert.equal(oRes.status, 403);

  const pRes = await apiRequest('/api/kitchen/orders', { token: platformToken });
  assert.equal(pRes.status, 403);
});

test('6 & 7. Tenant isolation: kitchen sees only own cafe orders and cross-cafe access returns 404/403', async () => {
  const res = await apiRequest('/api/kitchen/orders', { token: cafeAKitchenToken });
  assert.equal(res.status, 200);
  const numbers = res.data.data.orders.map((o) => o.orderNumber);
  assert.equal(numbers.includes(3001), false);

  // Passing client cafeId for Cafe B is rejected by requireCafeAccess
  const spoofCafe = await apiRequest(`/api/kitchen/orders?cafeId=${cafeB.id}`, {
    token: cafeAKitchenToken,
  });
  assert.equal(spoofCafe.status, 403);

  // Cross-cafe order detail & status transition return 404
  const crossDetail = await apiRequest('/api/kitchen/orders/3001', { token: cafeAKitchenToken });
  assert.equal(crossDetail.status, 404);

  const crossPatch = await apiRequest('/api/kitchen/orders/3001/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'accepted' },
  });
  assert.equal(crossPatch.status, 404);

  // Cafe B kitchen sees only #3001
  const cafeBRes = await apiRequest('/api/kitchen/orders', { token: cafeBKitchenToken });
  assert.deepEqual(
    cafeBRes.data.data.orders.map((o) => o.orderNumber),
    [3001]
  );
});

test('8, 9, 10, 11 & 12. Payment visibility (counter + paid razorpay visible; pending/failed razorpay hidden), status filter, oldest-first sort', async () => {
  const activeRes = await apiRequest('/api/kitchen/orders', { token: cafeAKitchenToken });
  assert.equal(activeRes.status, 200);
  const orderNums = activeRes.data.data.orders.map((o) => o.orderNumber);

  // 2001 (new counter), 2002 (new paid rzp), 2005 (accepted), 2006 (preparing), 2007 (ready) visible
  assert.ok(orderNums.includes(2001));
  assert.ok(orderNums.includes(2002));
  // 2003 (pending rzp) & 2004 (failed rzp) hidden
  assert.equal(orderNums.includes(2003), false);
  assert.equal(orderNums.includes(2004), false);
  // 2008, 2009, 2010 (completed/rejected/cancelled) excluded from active board
  assert.equal(orderNums.includes(2008), false);
  assert.equal(orderNums.includes(2009), false);
  assert.equal(orderNums.includes(2010), false);

  // Pending/failed razorpay also hidden on single-order lookup
  const hiddenPending = await apiRequest('/api/kitchen/orders/2003', { token: cafeAKitchenToken });
  assert.equal(hiddenPending.status, 404);

  // Status filter (?status=new) returns oldest first: 2001 before 2002
  const newOnly = await apiRequest('/api/kitchen/orders?status=new', { token: cafeAKitchenToken });
  assert.equal(newOnly.status, 200);
  assert.deepEqual(
    newOnly.data.data.orders.map((o) => o.orderNumber),
    [2001, 2002]
  );
});

test('13. Order details endpoint returns safe fields only without leaking tracking or payment secrets', async () => {
  const res = await apiRequest('/api/kitchen/orders/2001', { token: cafeAKitchenToken });
  assert.equal(res.status, 200);
  const order = res.data.data.order;

  assert.equal(order.orderNumber, 2001);
  assert.equal(order.tableNumber, '01');
  assert.equal(order.items[0].name, 'Avocado toast');
  assert.equal(order.items[0].quantity, 2);
  assert.equal(order.items[0].selectedAddOns[0].id, 'extra-egg');
  assert.equal(order.items[0].specialInstructions, 'Well toasted');
  assert.equal(order.customerNote, 'Extra hot');
  assert.equal(order.paymentMethod, 'pay_at_counter');
  assert.equal(order.paymentStatus, 'Pending');
  assert.ok(order.receivedAt);

  // Private fields stripped
  assert.equal(order.trackingTokenHash, undefined);
  assert.equal(order.trackingTokenEncrypted, undefined);
  assert.equal(order.customerDetails, undefined);
  assert.equal(order.idempotencyKey, undefined);
  assert.equal(order.latestPaymentId, undefined);
});

test('14, 15, 16, 21 & 23. Allowed transitions (new->accepted->preparing->ready), timestamps, audit log, and payment immutability', async () => {
  // 14. new -> accepted (also attempt to tamper paymentStatus & totalPaise)
  const step1 = await apiRequest('/api/kitchen/orders/2002/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'accepted', paymentStatus: 'Pending', totalPaise: 1 },
  });
  assert.equal(step1.status, 200);
  assert.equal(step1.data.data.order.status, 'accepted');
  assert.equal(step1.data.data.order.paymentStatus, 'Paid'); // Untouched!
  assert.ok(step1.data.data.order.acceptedAt);

  // 15. accepted -> preparing
  const step2 = await apiRequest('/api/kitchen/orders/2002/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'preparing' },
  });
  assert.equal(step2.status, 200);
  assert.equal(step2.data.data.order.status, 'preparing');
  assert.ok(step2.data.data.order.preparingAt);

  // 16. preparing -> ready
  const step3 = await apiRequest('/api/kitchen/orders/2002/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'ready' },
  });
  assert.equal(step3.status, 200);
  assert.equal(step3.data.data.order.status, 'ready');
  assert.ok(step3.data.data.order.readyAt);

  // Audit records created in SecurityEvent (exactly 3 transitions for #2002)
  const events = await prisma.securityEvent.findMany({
    where: {
      cafeId: cafeA.id,
      orderNumber: 2002,
      action: 'kitchen.order.status_updated',
    },
    orderBy: { occurredAt: 'asc' },
  });
  assert.equal(events.length, 3);
  assert.deepEqual(
    events.map((e) => `${e.previousStatus}->${e.newStatus}`),
    ['new->accepted', 'accepted->preparing', 'preparing->ready']
  );

  // Also confirm Kitchen cannot change paymentStatus on pay_at_counter order (#2001)
  const counterPatch = await apiRequest('/api/kitchen/orders/2001/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'accepted', paymentStatus: 'Paid' },
  });
  assert.equal(counterPatch.status, 200);
  assert.equal(counterPatch.data.data.order.paymentStatus, 'Pending');
});

test('17, 18, 19 & 20. Rejects skipped, backward, invalid, served, completed, rejected, and cancelled transitions', async () => {
  // #2005 is accepted: skipped accepted -> ready rejected (409)
  const skipped = await apiRequest('/api/kitchen/orders/2005/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'ready' },
  });
  assert.equal(skipped.status, 409);

  // #2006 is preparing: backward preparing -> accepted rejected (409)
  const backward = await apiRequest('/api/kitchen/orders/2006/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'accepted' },
  });
  assert.equal(backward.status, 409);

  // #2007 is ready: kitchen cannot mark served (403) or completed (403)
  const served = await apiRequest('/api/kitchen/orders/2007/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'served' },
  });
  assert.equal(served.status, 403);

  const completed = await apiRequest('/api/kitchen/orders/2007/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'completed' },
  });
  assert.equal(completed.status, 403);

  const cancelled = await apiRequest('/api/kitchen/orders/2005/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'cancelled' },
  });
  assert.equal(cancelled.status, 403);

  // Unpaid Razorpay order (#2003) cannot be transitioned by kitchen
  const unpaidRzp = await apiRequest('/api/kitchen/orders/2003/status', {
    method: 'PATCH',
    token: cafeAKitchenToken,
    body: { status: 'accepted' },
  });
  assert.equal(unpaidRzp.status, 409);
});

test('22. Concurrent status updates handled safely without duplicate audit events', async () => {
  const concurrentOrder = await insertTestOrder({
    cafe: cafeA,
    table: tableA,
    menuItem: menuItemA,
    orderNumber: 2011,
    status: 'new',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
  });

  const [r1, r2] = await Promise.all([
    apiRequest('/api/kitchen/orders/2011/status', {
      method: 'PATCH',
      token: cafeAKitchenToken,
      body: { status: 'accepted' },
    }),
    apiRequest('/api/kitchen/orders/2011/status', {
      method: 'PATCH',
      token: cafeAKitchenToken,
      body: { status: 'accepted' },
    }),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  // Repeated identical update does not create duplicate audit logs
  const auditCount = await prisma.securityEvent.count({
    where: {
      cafeId: cafeA.id,
      orderId: concurrentOrder.id,
      action: 'kitchen.order.status_updated',
    },
  });
  assert.equal(auditCount, 1);
});

test('24. Statistics scoped by cafe and exclude unpaid Razorpay orders', async () => {
  const statsA = await apiRequest('/api/kitchen/stats', { token: cafeAKitchenToken });
  assert.equal(statsA.status, 200);
  const dA = statsA.data.data;
  // Current Cafe A active states:
  // new: 0 (2001->accepted, 2002->ready, 2011->accepted; 2003 & 2004 are unpaid rzp!)
  // accepted: 3 (2001, 2005, 2011)
  // preparing: 1 (2006)
  // ready: 2 (2002, 2007)
  // completedTodayCount: 1 (2008)
  assert.equal(dA.newOrdersCount, 0);
  assert.equal(dA.acceptedOrdersCount, 3);
  assert.equal(dA.preparingOrdersCount, 1);
  assert.equal(dA.readyOrdersCount, 2);
  assert.equal(dA.totalActiveOrders, 6);
  assert.equal(dA.completedTodayCount, 1);

  const statsB = await apiRequest('/api/kitchen/stats', { token: cafeBKitchenToken });
  assert.equal(statsB.status, 200);
  assert.equal(statsB.data.data.newOrdersCount, 1);
  assert.equal(statsB.data.data.totalActiveOrders, 1);
});

test('25. Order history pagination and date filtering (newest first)', async () => {
  const page1 = await apiRequest('/api/kitchen/orders/history?page=1&limit=2', {
    token: cafeAKitchenToken,
  });
  assert.equal(page1.status, 200);
  assert.equal(page1.data.data.orders.length, 2);
  assert.equal(page1.data.data.pagination.total, 3);
  assert.equal(page1.data.data.pagination.totalPages, 2);
  // Newest first: #2008 (completed now) and #2010 (cancelled 5m ago) before #2009 (yesterday)
  assert.ok(page1.data.data.orders[0].orderNumber !== 2009);
  assert.ok(page1.data.data.orders[1].orderNumber !== 2009);

  const page2 = await apiRequest('/api/kitchen/orders/history?page=2&limit=2', {
    token: cafeAKitchenToken,
  });
  assert.equal(page2.status, 200);
  assert.equal(page2.data.data.orders.length, 1);
  assert.equal(page2.data.data.orders[0].orderNumber, 2009);

  // Filter by yesterday's date in the cafe's own timezone -> returns only #2009
  const { timezone } = await prisma.cafe.findUnique({ where: { id: cafeA.id } });
  const yesterdayStr = new Intl.DateTimeFormat('en-CA', { timeZone: resolveIanaTimezone(timezone) }).format(
    new Date(Date.now() - 24 * 60 * 60 * 1000)
  );
  const byDate = await apiRequest(`/api/kitchen/orders/history?date=${yesterdayStr}`, {
    token: cafeAKitchenToken,
  });
  assert.equal(byDate.status, 200);
  assert.deepEqual(
    byDate.data.data.orders.map((o) => o.orderNumber),
    [2009]
  );
});
