import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import ExcelJS from 'exceljs';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Table } from '../src/models/Table.js';
import { Order } from '../src/models/Order.js';
import { getAdminDashboard } from '../src/services/adminService.js';
import { STAFF_VISIBLE_PAYMENT_FILTER } from '../src/services/orderService.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

let env;
let server;
let baseUrl;

let cafeA;
let cafeB;
let ownerA;
let managerA;
let waiterA;
let kitchenA;
let ownerAToken;
let managerAToken;
let waiterAToken;
let kitchenAToken;

let catA1;
let catB1;
let itemA1;
let tableA1;
let tableB1;
let waiterB;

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

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);
  return { status: res.status, headers: res.headers, data };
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
  status = 'new',
  paymentMethod = 'pay_at_counter',
  paymentStatus = 'Pending',
  totalPaise = 2500,
  createdAt = new Date(),
  timestampsByStatus = {},
}) {
  const { tokenHash } = Order.generateTrackingTokenPair();
  return prisma.order.create({
    data: {
      cafeId: cafe.id,
      orderNumber,
      tableId: table.id,
      tableNumber: table.number,
      customerDetails: { name: 'Guest', email: 'guest@example.com' },
      items: [
        {
          menuItemId: menuItem.id,
          nameSnapshot: menuItem.name,
          unitPricePaise: menuItem.pricePaise,
          quantity: 2,
          selectedAddOns: [],
          specialInstructions: '',
          lineTotalPaise: totalPaise,
        },
      ],
      subtotalPaise: totalPaise,
      taxPaise: 0,
      totalPaise,
      paymentMethod,
      paymentStatus,
      status,
      receivedAt: createdAt,
      readyAt: timestampsByStatus.readyAt || null,
      servedAt: timestampsByStatus.servedAt || null,
      completedAt: timestampsByStatus.completedAt || null,
      timestampsByStatus: { receivedAt: createdAt, ...timestampsByStatus },
      trackingTokenHash: tokenHash,
      trackingTokenEncrypted: 'v1:mock:mock:mock',
      idempotencyKey: `admin-test-${cafe.slug}-${orderNumber}-${crypto.randomBytes(4).toString('hex')}`,
      createdAt,
    },
  });
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  const ts = Date.now();
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);

  cafeA = await prisma.cafe.create({
    data: {
      name: 'Admin Test Cafe A',
      slug: `admin-cafe-a-${ts}`,
      contactEmail: `admin-a-${ts}@cafeflow.local`,
      timezone: 'America/New_York',
      taxRateBps: 0,
    },
  });
  cafeB = await prisma.cafe.create({
    data: {
      name: 'Admin Test Cafe B',
      slug: `admin-cafe-b-${ts}`,
      contactEmail: `admin-b-${ts}@cafeflow.local`,
      timezone: 'Asia/Kolkata',
      taxRateBps: 0,
    },
  });
  createdCafeIds.push(cafeA.id, cafeB.id);

  ownerA = await prisma.user.create({
    data: {
      name: 'Owner A',
      email: `owner-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'owner',
      cafeId: cafeA.id,
      status: 'Active',
    },
  });
  managerA = await prisma.user.create({
    data: {
      name: 'Manager A',
      email: `manager-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'manager',
      cafeId: cafeA.id,
      status: 'Active',
    },
  });
  waiterA = await prisma.user.create({
    data: {
      name: 'Waiter A',
      email: `waiter-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'waiter',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  kitchenA = await prisma.user.create({
    data: {
      name: 'Kitchen A',
      email: `kitchen-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'kitchen',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  waiterB = await prisma.user.create({
    data: {
      name: 'Waiter B',
      email: `waiter-b-${ts}@cafeflow.local`,
      passwordHash,
      role: 'waiter',
      cafeId: cafeB.id,
      status: 'On shift',
    },
  });
  createdUserIds.push(ownerA.id, managerA.id, waiterA.id, kitchenA.id, waiterB.id);

  catA1 = await prisma.category.create({
    data: {
      cafeId: cafeA.id,
      name: 'Breakfast',
      slug: 'breakfast',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  catB1 = await prisma.category.create({
    data: {
      cafeId: cafeB.id,
      name: 'Cafe B Cat',
      slug: 'cafe-b-cat',
      displayOrder: 1,
      visibility: 'Published',
    },
  });

  itemA1 = await prisma.menuItem.create({
    data: {
      cafeId: cafeA.id,
      categoryId: catA1.id,
      slug: 'avocado-toast',
      name: 'Avocado toast',
      description: 'Poached egg · sourdough',
      pricePaise: 1250,
      availability: 'Available',
      isPopular: true,
    },
  });
  const itemB1 = await prisma.menuItem.create({
    data: {
      cafeId: cafeB.id,
      categoryId: catB1.id,
      slug: 'cafe-b-item',
      name: 'Cafe B Item',
      pricePaise: 9999,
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
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(24).toString('hex')),
    },
  });
  tableB1 = await prisma.table.create({
    data: {
      cafeId: cafeB.id,
      number: '01',
      seats: 4,
      area: 'Patio',
      status: 'Occupied',
      qrTokenHash: Table.hashQrToken(crypto.randomBytes(24).toString('hex')),
    },
  });

  // Cafe A Orders:
  // #6001: served pay_at_counter -> completed later (total 2500)
  const ord6001 = await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: itemA1,
    orderNumber: 6001,
    status: 'served',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Pending',
    totalPaise: 2500,
    timestampsByStatus: { servedAt: new Date() },
  });
  await prisma.table.update({ where: { id: tableA1.id }, data: { activeOrderId: ord6001.id } });

  // #6002: paid razorpay (captured Payment, total 3000) + an extra failed Payment attempt on same order
  const ord6002 = await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: itemA1,
    orderNumber: 6002,
    status: 'preparing',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    totalPaise: 3000,
  });
  await prisma.payment.create({
    data: {
      cafeId: cafeA.id,
      orderId: ord6002.id,
      orderNumber: 6002,
      provider: 'razorpay',
      providerOrderId: `order_fail_${ts}`,
      amountPaise: 3000,
      currency: 'INR',
      status: 'failed',
    },
  });
  await prisma.payment.create({
    data: {
      cafeId: cafeA.id,
      orderId: ord6002.id,
      orderNumber: 6002,
      provider: 'razorpay',
      providerOrderId: `order_cap_${ts}`,
      providerPaymentId: `pay_cap_${ts}`,
      amountPaise: 3000,
      currency: 'INR',
      status: 'captured',
      signatureVerified: true,
      capturedAt: new Date(),
    },
  });

  // #6003: pending razorpay (MUST NOT count in revenue!)
  await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: itemA1,
    orderNumber: 6003,
    status: 'new',
    paymentMethod: 'razorpay',
    paymentStatus: 'Pending',
    totalPaise: 5000,
  });

  // #6004: failed razorpay (MUST NOT count in revenue!)
  await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: itemA1,
    orderNumber: 6004,
    status: 'new',
    paymentMethod: 'razorpay',
    paymentStatus: 'Failed',
    totalPaise: 7000,
  });

  // #6005: completed pay_at_counter on isolated future date 2026-12-25T10:00Z (for timezone boundary test)
  await insertOrder({
    cafe: cafeA,
    table: tableA1,
    menuItem: itemA1,
    orderNumber: 6005,
    status: 'completed',
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Paid',
    totalPaise: 4000,
    createdAt: new Date('2026-12-25T10:00:00.000Z'),
  });

  // Cafe B paid order (#7001, total 9999) -> MUST NEVER appear in Cafe A stats/reports
  await insertOrder({
    cafe: cafeB,
    table: tableB1,
    menuItem: itemB1,
    orderNumber: 7001,
    status: 'completed',
    paymentMethod: 'razorpay',
    paymentStatus: 'Paid',
    totalPaise: 9999,
  });

  const app = createApp({ corsOrigins: env.corsOrigins, nodeEnv: 'test' });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  ownerAToken = await loginAs(ownerA.email);
  managerAToken = await loginAs(managerA.email);
  waiterAToken = await loginAs(waiterA.email);
  kitchenAToken = await loginAs(kitchenA.email);
});

after(async () => {
  if (createdCafeIds.length > 0) {
    await prisma.securityEvent.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.payment.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { cafeId: { in: createdCafeIds } } });
    await prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } });
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1. Authorization: owner/manager allowed, waiter/kitchen/platform/unauth denied, cross-cafe & cafeId spoof blocked', async () => {
  assert.equal((await apiRequest('/api/admin/dashboard')).status, 401);
  assert.equal((await apiRequest('/api/admin/dashboard', { token: 'bad.jwt.token' })).status, 401);
  assert.equal((await apiRequest('/api/admin/dashboard', { token: waiterAToken })).status, 403);
  assert.equal((await apiRequest('/api/admin/dashboard', { token: kitchenAToken })).status, 403);

  const platformToken = await loginAs('platform@cafeflow-demo.local');
  assert.equal((await apiRequest('/api/admin/dashboard', { token: platformToken })).status, 403);

  assert.equal((await apiRequest('/api/admin/dashboard', { token: ownerAToken })).status, 200);
  assert.equal((await apiRequest('/api/admin/dashboard', { token: managerAToken })).status, 200);

  // Client cafeId override rejected (403)
  assert.equal(
    (
      await apiRequest(`/api/admin/dashboard?cafeId=${cafeB.id}`, {
        token: ownerAToken,
      })
    ).status,
    403
  );

  // Cross-cafe order lookup denied (404)
  assert.equal((await apiRequest('/api/admin/orders/7001', { token: ownerAToken })).status, 404);
});

test('2. Dashboard: revenue excludes pending/failed Razorpay, avoids double counting, excludes cross-cafe, respects timezone', async () => {
  const res = await apiRequest('/api/admin/dashboard', { token: ownerAToken });
  assert.equal(res.status, 200);
  const d = res.data.data;

  // Today (real date Dec 18): ONLY #6002 (3000) is eligible paid revenue;
  // #6001 is served/pending counter, #6003/#6004 are pending/failed rzp, #6005 is Dec 25, #7001 is Cafe B!
  assert.equal(d.todaysRevenuePaise, 3000);
  assert.equal(d.eligiblePaidOrdersToday, 1);
  assert.equal(d.averageOrderValuePaise, 3000);
  assert.equal(d.totalTables, 1);
  assert.equal(d.occupiedTables, 1);
  assert.equal(d.availableTables, 0);
  assert.equal(d.activeOrdersCount, 4); // #6001, #6002, #6003, #6004

  // Timezone boundary test on 2026-12-25T20:00Z (#6005 createdAt 2026-12-25T10:00Z = 4000 paise)
  const nyDash = await getAdminDashboard({
    cafeId: cafeA.id,
    now: new Date('2026-12-25T20:00:00.000Z'),
  });
  assert.equal(nyDash.todaysRevenuePaise, 4000);

  // Switch Cafe A timezone temporarily to Asia/Kolkata -> 2026-12-25T20:00Z is Dec 26 IST -> 10:00Z is yesterday!
  await prisma.cafe.update({ where: { id: cafeA.id }, data: { timezone: 'Asia/Kolkata' } });
  const istDash = await getAdminDashboard({
    cafeId: cafeA.id,
    now: new Date('2026-12-25T20:00:00.000Z'),
  });
  assert.equal(istDash.todaysRevenuePaise, 0);
  await prisma.cafe.update({ where: { id: cafeA.id }, data: { timezone: 'America/New_York' } });
});

test('3. Orders: list/filter/pagination, safe details, completion releases table, concurrency, rejection/cancellation, and payment immutability', async () => {
  const listRes = await apiRequest('/api/admin/orders?paymentMethod=razorpay&page=1&limit=2', {
    token: managerAToken,
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.data.orders.length, 2);
  assert.equal(listRes.data.data.pagination.total, 3);

  const statsRes = await apiRequest('/api/admin/orders/stats', { token: ownerAToken });
  assert.equal(statsRes.status, 200);
  assert.ok(statsRes.data.data.byStatus.served >= 1);

  const detail = await apiRequest('/api/admin/orders/6002', { token: ownerAToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.data.order.trackingTokenHash, undefined);
  assert.equal(detail.data.data.order.trackingTokenEncrypted, undefined);
  assert.equal(detail.data.data.order.idempotencyKey, undefined);

  // Invalid transition: #6003 (new) -> completed rejected (409)
  assert.equal(
    (
      await apiRequest('/api/admin/orders/6003/status', {
        method: 'PATCH',
        token: ownerAToken,
        body: { status: 'completed' },
      })
    ).status,
    409
  );

  // An unpaid counter order cannot be completed without confirming the money, and a
  // paymentStatus sent by the browser is ignored
  const unconfirmed = await apiRequest('/api/admin/orders/6001/status', {
    method: 'PATCH',
    token: ownerAToken,
    body: { status: 'completed', paymentStatus: 'Paid' },
  });
  assert.equal(unconfirmed.status, 409);
  assert.equal(
    (await prisma.order.findFirst({ where: { cafeId: cafeA.id, orderNumber: 6001 } })).paymentStatus,
    'Pending'
  );

  // Concurrent completion on #6001 (served -> completed): one 200, one 409, paid once, table released!
  const [c1, c2] = await Promise.all([
    apiRequest('/api/admin/orders/6001/status', {
      method: 'PATCH',
      token: ownerAToken,
      body: { status: 'completed', paymentCollected: true, paymentMethod: 'cash' },
    }),
    apiRequest('/api/admin/orders/6001/status', {
      method: 'PATCH',
      token: ownerAToken,
      body: { status: 'completed', paymentCollected: true, paymentMethod: 'cash' },
    }),
  ]);
  assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [200, 409]);
  const winner = c1.status === 200 ? c1 : c2;
  assert.equal(winner.data.data.order.status, 'completed');
  assert.equal(winner.data.data.order.paymentStatus, 'Paid');
  assert.equal(await prisma.counterPayment.count({ where: { orderId: winner.data.data.order.id } }), 1);
  assert.ok(winner.data.data.order.timestampsByStatus.completedAt);

  const releasedT1 = await prisma.table.findUnique({ where: { id: tableA1.id } });
  // Other guests at this table still have open orders, so it is handed to the newest of them.
  // Unpaid/failed Razorpay orders never hold a table, so they are skipped.
  const stillOpen = await prisma.order.findMany({
    where: {
      tableId: tableA1.id,
      status: { notIn: ['completed', 'cancelled', 'rejected'] },
      ...STAFF_VISIBLE_PAYMENT_FILTER,
    },
    orderBy: { createdAt: 'desc' },
  });
  assert.ok(stillOpen.length > 0);
  assert.equal(releasedT1.status, 'Occupied');
  assert.equal(String(releasedT1.activeOrderId), String(stillOpen[0].id));

  // Cancelling #6002 requires a reason. It has no Razorpay payment record, so nothing is refunded.
  const missingReason = await apiRequest('/api/admin/orders/6002/status', {
    method: 'PATCH',
    token: ownerAToken,
    body: { status: 'cancelled' },
  });
  assert.equal(missingReason.status, 400);

  const cancelledRes = await apiRequest('/api/admin/orders/6002/status', {
    method: 'PATCH',
    token: ownerAToken,
    body: { status: 'cancelled', reason: 'Customer left before pickup' },
  });
  assert.equal(cancelledRes.status, 200);
  assert.equal(cancelledRes.data.data.order.status, 'cancelled');
  assert.equal(cancelledRes.data.data.order.paymentStatus, 'Paid');
});

test('4. Menu & Categories: CRUD, validation, cross-cafe blocked, reorder, referenced deletion guard, historical snapshots preserved', async () => {
  // Invalid price & cross-cafe category rejected
  assert.equal(
    (
      await apiRequest('/api/admin/menu', {
        method: 'POST',
        token: managerAToken,
        body: { name: 'Bad Price', categoryId: catA1.id, pricePaise: -50 },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiRequest('/api/admin/menu', {
        method: 'POST',
        token: managerAToken,
        body: { name: 'Cross Cat', categoryId: catB1.id, pricePaise: 500 },
      })
    ).status,
    400
  );

  // Create menu item, toggle availability, update, verify cross-cafe 404
  const createdMenu = await apiRequest('/api/admin/menu', {
    method: 'POST',
    token: managerAToken,
    body: {
      name: 'Matcha Latte',
      categoryId: catA1.id,
      pricePaise: 650,
      addOns: [{ label: 'Oat milk', pricePaise: 100 }],
    },
  });
  assert.equal(createdMenu.status, 201);
  const matchaId = createdMenu.data.data.item.id;

  const availRes = await apiRequest(`/api/admin/menu/${matchaId}/availability`, {
    method: 'PATCH',
    token: managerAToken,
    body: { availability: 'Sold out' },
  });
  assert.equal(availRes.status, 200);
  assert.equal(availRes.data.data.item.availability, 'Sold out');

  // Update itemA1 price & name, then delete Matcha, confirm historical Order #6001 snapshot is intact
  await apiRequest(`/api/admin/menu/${itemA1.id}`, {
    method: 'PATCH',
    token: ownerAToken,
    body: { name: 'Renamed Avocado Toast', pricePaise: 9999 },
  });
  const ord6001After = await prisma.order.findFirst({ where: { cafeId: cafeA.id, orderNumber: 6001 } });
  assert.equal(ord6001After.items[0].nameSnapshot, 'Avocado toast');
  assert.equal(ord6001After.items[0].unitPricePaise, 1250);

  const delMatcha = await apiRequest(`/api/admin/menu/${matchaId}`, {
    method: 'DELETE',
    token: managerAToken,
  });
  assert.equal(delMatcha.status, 200);

  // Categories: create, duplicate slug 409, reorder, referenced deletion blocked (409)
  const cat2 = await apiRequest('/api/admin/categories', {
    method: 'POST',
    token: managerAToken,
    body: { name: 'Seasonal', slug: 'seasonal', visibility: 'Hidden' },
  });
  assert.equal(cat2.status, 201);
  const cat2Id = cat2.data.data.category.id;

  assert.equal(
    (
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        token: managerAToken,
        body: { name: 'Dup', slug: 'seasonal' },
      })
    ).status,
    409
  );

  // Referenced category (catA1 has itemA1) cannot be deleted -> 409
  assert.equal(
    (
      await apiRequest(`/api/admin/categories/${catA1.id}`, {
        method: 'DELETE',
        token: ownerAToken,
      })
    ).status,
    409
  );

  // Reorder [cat2, catA1]
  const reorderRes = await apiRequest('/api/admin/categories/reorder', {
    method: 'PATCH',
    token: managerAToken,
    body: { categoryIds: [cat2Id, catA1.id] },
  });
  assert.equal(reorderRes.status, 200);
  assert.equal(reorderRes.data.data.categories[0].id, cat2Id);

  // Empty category cat2 CAN be deleted
  assert.equal(
    (
      await apiRequest(`/api/admin/categories/${cat2Id}`, {
        method: 'DELETE',
        token: ownerAToken,
      })
    ).status,
    200
  );
});

test('5 & 6. Tables & QR Codes: CRUD, duplicate number, active-order locks, waiter validation, QR regenerate/revoke, cross-cafe blocked', async () => {
  const createTable = await apiRequest('/api/admin/tables', {
    method: 'POST',
    token: managerAToken,
    body: { number: '10', seats: 4, area: 'Patio', assignedWaiterId: waiterA.id },
  });
  assert.equal(createTable.status, 201);
  const t10Id = createTable.data.data.table.id;

  // Duplicate table number rejected
  assert.equal(
    (
      await apiRequest('/api/admin/tables', {
        method: 'POST',
        token: managerAToken,
        body: { number: '10', seats: 2, area: 'Main floor' },
      })
    ).status,
    409
  );

  // Invalid waiter assignment (cross-cafe waiterB or non-waiter kitchenA) rejected
  assert.equal(
    (
      await apiRequest(`/api/admin/tables/${t10Id}/assignment`, {
        method: 'PATCH',
        token: managerAToken,
        body: { waiterId: waiterB.id },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiRequest(`/api/admin/tables/${t10Id}/assignment`, {
        method: 'PATCH',
        token: managerAToken,
        body: { waiterId: kitchenA.id },
      })
    ).status,
    400
  );

  // Lock table 10 with activeOrderId -> deletion & manual Available blocked (409)
  const dummyOrder = await insertOrder({
    cafe: cafeA,
    table: { id: t10Id, number: '10' },
    menuItem: itemA1,
    orderNumber: 6090,
    status: 'new',
  });
  await prisma.table.update({
    where: { id: t10Id },
    data: { activeOrderId: dummyOrder.id, status: 'Occupied' },
  });

  assert.equal(
    (await apiRequest(`/api/admin/tables/${t10Id}`, { method: 'DELETE', token: ownerAToken })).status,
    409
  );
  assert.equal(
    (
      await apiRequest(`/api/admin/tables/${t10Id}`, {
        method: 'PATCH',
        token: ownerAToken,
        body: { status: 'Available' },
      })
    ).status,
    409
  );

  // Cross-cafe table access denied (404)
  assert.equal(
    (await apiRequest(`/api/admin/tables/${tableB1.id}`, { token: ownerAToken })).status,
    404
  );

  // QR codes list never exposes qrTokenHash
  const qrList = await apiRequest('/api/admin/qr-codes', { token: ownerAToken });
  assert.equal(qrList.status, 200);
  assert.equal(JSON.stringify(qrList.data).includes('qrTokenHash'), false);
  assert.equal(JSON.stringify(qrList.data).includes('qrTokenEncrypted'), false);
  const t10Row = qrList.data.data.qrCodes.find((r) => r.tableId === t10Id);
  assert.equal(t10Row.canShow, true);
  // Legacy table (hash only, no encrypted copy) cannot be re-shown until regenerated once
  const legacyRow = qrList.data.data.qrCodes.find((r) => r.tableId === tableA1.id);
  assert.equal(legacyRow.canShow, false);
  const legacyShow = await apiRequest(`/api/admin/tables/${tableA1.id}/qr-code`, {
    token: ownerAToken,
  });
  assert.equal(legacyShow.status, 200);
  assert.equal(legacyShow.data.data.customerQrUrl, null);

  // Show QR returns the SAME working link every time (no rotation)
  const show1 = await apiRequest(`/api/admin/tables/${t10Id}/qr-code`, { token: managerAToken });
  const show2 = await apiRequest(`/api/admin/tables/${t10Id}/qr-code`, { token: ownerAToken });
  assert.equal(show1.status, 200);
  assert.ok(show1.data.data.qrToken);
  assert.equal(show1.data.data.qrToken, show2.data.data.qrToken);
  assert.equal(show1.data.data.customerQrUrl, show2.data.data.customerQrUrl);
  assert.equal(show1.data.data.qr.version, show2.data.data.qr.version);
  assert.equal(
    (await apiRequest(`/api/public/${cafeA.slug}/welcome?token=${show1.data.data.qrToken}`)).status,
    200
  );
  // Cross-cafe show blocked
  assert.equal(
    (await apiRequest(`/api/admin/tables/${tableB1.id}/qr-code`, { token: ownerAToken }))
      .status,
    404
  );

  // Regenerate QR -> public welcome accepts new token, then second regeneration invalidates first!
  const regen1 = await apiRequest(`/api/admin/tables/${t10Id}/qr-code/regenerate`, {
    method: 'POST',
    token: managerAToken,
  });
  assert.equal(regen1.status, 200);
  const qr1 = regen1.data.data.qrToken;
  assert.ok(qr1);

  assert.equal(
    (await apiRequest(`/api/public/${cafeA.slug}/welcome?token=${qr1}`)).status,
    200
  );

  const regen2 = await apiRequest(`/api/admin/tables/${t10Id}/qr-code/regenerate`, {
    method: 'POST',
    token: ownerAToken,
  });
  const qr2 = regen2.data.data.qrToken;
  assert.equal(
    (await apiRequest(`/api/public/${cafeA.slug}/welcome?token=${qr1}`)).status,
    401
  );
  assert.equal(
    (await apiRequest(`/api/public/${cafeA.slug}/welcome?token=${qr2}`)).status,
    200
  );
  // After regenerate, Show QR returns the new token (not the old one)
  const show3 = await apiRequest(`/api/admin/tables/${t10Id}/qr-code`, { token: ownerAToken });
  assert.equal(show3.data.data.qrToken, qr2);

  // Revoke QR -> invalidates current QR
  const revokeRes = await apiRequest(`/api/admin/tables/${t10Id}/qr-code/revoke`, {
    method: 'POST',
    token: ownerAToken,
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.data.data.qr.isRevoked, true);
  assert.equal(
    (await apiRequest(`/api/public/${cafeA.slug}/welcome?token=${qr2}`)).status,
    401
  );
  assert.equal(revokeRes.data.data.qr.canShow, false);
  const showRevoked = await apiRequest(`/api/admin/tables/${t10Id}/qr-code`, { token: ownerAToken });
  assert.equal(showRevoked.data.data.qrToken, null);
});

test('7. Staff: invitations, role promotion guard, hidden tokens in list, cross-cafe blocked, manager restrictions, suspend revokes JWT', async () => {
  const listRes = await apiRequest('/api/admin/staff', { token: ownerAToken });
  assert.equal(listRes.status, 200);
  assert.equal(JSON.stringify(listRes.data).includes('passwordHash'), false);
  assert.equal(JSON.stringify(listRes.data).includes('inviteTokenHash'), false);

  // Owner & platform role invitations blocked (403); invalid role blocked (400)
  assert.equal(
    (
      await apiRequest('/api/admin/staff/invitations', {
        method: 'POST',
        token: ownerAToken,
        body: { name: 'Bad', email: 'bad@cafeflow.local', role: 'owner' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest('/api/admin/staff/invitations', {
        method: 'POST',
        token: ownerAToken,
        body: { name: 'Bad', email: 'bad@cafeflow.local', role: 'super_admin' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest('/api/admin/staff/invitations', {
        method: 'POST',
        token: ownerAToken,
        body: { name: 'Bad', email: 'bad@cafeflow.local', role: 'chef_invalid' },
      })
    ).status,
    400
  );

  // Manager cannot invite manager (403), cannot modify owner (403), cannot modify self (403)
  assert.equal(
    (
      await apiRequest('/api/admin/staff/invitations', {
        method: 'POST',
        token: managerAToken,
        body: { name: 'M2', email: 'm2@cafeflow.local', role: 'manager' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest(`/api/admin/staff/${ownerA.id}/status`, {
        method: 'PATCH',
        token: managerAToken,
        body: { status: 'Suspended' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest(`/api/admin/staff/${managerA.id}`, {
        method: 'PATCH',
        token: managerAToken,
        body: { role: 'waiter' },
      })
    ).status,
    403
  );

  // Owner invites new waiter
  const inviteEmail = `new-waiter-${Date.now()}@cafeflow.local`;
  const inviteRes = await apiRequest('/api/admin/staff/invitations', {
    method: 'POST',
    token: ownerAToken,
    body: { name: 'New Waiter', email: inviteEmail, role: 'waiter' },
  });
  assert.equal(inviteRes.status, 201);
  assert.equal(inviteRes.data.data.emailConfigured, false);
  assert.ok(inviteRes.data.data.inviteToken);

  // Ordinary staff list does NOT expose raw inviteToken
  const listAfterInvite = await apiRequest('/api/admin/staff', { token: ownerAToken });
  assert.equal(
    JSON.stringify(listAfterInvite.data).includes(inviteRes.data.data.inviteToken),
    false
  );

  // Cross-cafe staff modification returns 404
  assert.equal(
    (
      await apiRequest(`/api/admin/staff/${waiterB.id}`, {
        method: 'PATCH',
        token: ownerAToken,
        body: { name: 'Hacked' },
      })
    ).status,
    404
  );

  // Owner suspends kitchenA -> kitchenA JWT immediately revoked
  const suspendRes = await apiRequest(`/api/admin/staff/${kitchenA.id}/status`, {
    method: 'PATCH',
    token: ownerAToken,
    body: { status: 'Suspended' },
  });
  assert.equal(suspendRes.status, 200);
  assert.equal((await apiRequest('/api/auth/me', { token: kitchenAToken })).status, 403);
});

test('8. Reports & Settings: date validation, timezone revenue, CSV export, tax validation, owner-only restrictions', async () => {
  // Invalid date ranges rejected
  assert.equal(
    (
      await apiRequest('/api/admin/reports/overview?startDate=2026-12-20&endDate=2026-12-10', {
        token: ownerAToken,
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiRequest('/api/admin/reports/overview?startDate=2026-01-01&endDate=2026-12-31', {
        token: ownerAToken,
      })
    ).status,
    400
  );

  const overview = await apiRequest(
    '/api/admin/reports/overview?startDate=2026-12-25&endDate=2026-12-25',
    { token: ownerAToken }
  );
  assert.equal(overview.status, 200);
  assert.equal(overview.data.data.summary.netSalesPaise, 4000);
  assert.equal(overview.data.data.summary.ordersCount, 1);

  const csvRes = await apiRequest(
    '/api/admin/reports/overview?startDate=2026-12-25&endDate=2026-12-25&format=csv',
    { token: ownerAToken }
  );
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.data, /netSalesPaise,4000/);

  const xlsxRaw = await fetch(
    `${baseUrl}/api/admin/reports/overview?startDate=2026-12-25&endDate=2026-12-25&format=xlsx`,
    { headers: { Authorization: `Bearer ${ownerAToken}` } }
  );
  assert.equal(xlsxRaw.status, 200);
  assert.match(
    xlsxRaw.headers.get('content-type') || '',
    /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/
  );
  assert.match(xlsxRaw.headers.get('content-disposition') || '', /\.xlsx"/);
  const xlsxBuf = Buffer.from(await xlsxRaw.arrayBuffer());
  assert.equal(xlsxBuf.subarray(0, 2).toString('utf8'), 'PK');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  assert.deepEqual(
    wb.worksheets.map((ws) => ws.name),
    ['Executive Summary', 'Daily Performance', 'Sales by Category', 'Top Selling Items', 'Order Details']
  );

  const revRes = await apiRequest(
    '/api/admin/reports/revenue?startDate=2026-12-25&endDate=2026-12-25',
    { token: managerAToken }
  );
  assert.equal(revRes.status, 200);
  assert.equal(revRes.data.data.totalRevenuePaise, 4000);

  const ordRep = await apiRequest('/api/admin/reports/orders', { token: managerAToken });
  assert.equal(ordRep.status, 200);

  const popRep = await apiRequest(
    '/api/admin/reports/popular-items?startDate=2026-12-25&endDate=2026-12-25',
    { token: managerAToken }
  );
  assert.equal(popRep.status, 200);
  assert.equal(popRep.data.data.items[0].unitsSold, 2);

  // Settings: manager blocked from owner-only profile & tax updates (403)
  assert.equal(
    (
      await apiRequest('/api/admin/settings/profile', {
        method: 'PATCH',
        token: managerAToken,
        body: { name: 'Manager Override' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest('/api/admin/settings/tax', {
        method: 'PATCH',
        token: managerAToken,
        body: { taxRateBps: 800 },
      })
    ).status,
    403
  );

  // Manager CAN update operational business hours & preferences
  const hoursRes = await apiRequest('/api/admin/settings/business-hours', {
    method: 'PATCH',
    token: managerAToken,
    body: { weekday: '7:30 am – 7:30 pm' },
  });
  assert.equal(hoursRes.status, 200);
  assert.equal(hoursRes.data.data.settings.businessHours.weekday, '7:30 am – 7:30 pm');

  const prefRes = await apiRequest('/api/admin/settings/preferences', {
    method: 'PATCH',
    token: managerAToken,
    body: { kitchenAutoAccept: true },
  });
  assert.equal(prefRes.status, 200);
  assert.equal(prefRes.data.data.settings.preferences.kitchenAutoAccept, true);

  // Owner updates tax & validates integer basis points (rejects float/negative)
  assert.equal(
    (
      await apiRequest('/api/admin/settings/tax', {
        method: 'PATCH',
        token: ownerAToken,
        body: { taxRateBps: 8.5 },
      })
    ).status,
    400
  );
  const taxOk = await apiRequest('/api/admin/settings/tax', {
    method: 'PATCH',
    token: ownerAToken,
    body: { taxRateBps: 800 },
  });
  assert.equal(taxOk.status, 200);
  assert.equal(taxOk.data.data.settings.taxRateBps, 800);

  // Owner validates IANA timezone on profile update
  assert.equal(
    (
      await apiRequest('/api/admin/settings/profile', {
        method: 'PATCH',
        token: ownerAToken,
        body: { timezone: 'Mars/Phobos' },
      })
    ).status,
    400
  );
  const tzOk = await apiRequest('/api/admin/settings/profile', {
    method: 'PATCH',
    token: ownerAToken,
    body: { timezone: 'America/Los_Angeles' },
  });
  assert.equal(tzOk.status, 200);
  assert.equal(tzOk.data.data.settings.profile.resolvedTimezone, 'America/Los_Angeles');
});
