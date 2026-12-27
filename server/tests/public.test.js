import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { Table, buildRegeneratedQrFields, buildRevokedQrFields } from '../src/models/Table.js';
import { Order } from '../src/models/Order.js';
import { resolveTableByQrToken } from '../src/services/qrService.js';
import {
  validateOrderTransition,
  buildOrderStatusUpdateData,
  releaseTableIfOrderClosed,
} from '../src/services/orderService.js';
import { clearTable } from '../src/services/orderLifecycleService.js';

let env;
let server;
let baseUrl;
let rateLimitServer;
let rateLimitBaseUrl;

let willowCafe;
let willowTable08InitialScans = 0;

let testCafe;
let otherCafe;
let testCategory;
let hiddenCategory;
let testToastItem;
let testLatteItem;
let testSoldOutItem;
let testHiddenItem;
let otherCafeItem;
let otherCafeTableQrToken;

let validTable;
let validTableQrToken;
let secondTable;
let secondTableQrToken;
let thirdTable;
let thirdTableQrToken;
let revokedTable;
let revokedTableQrToken;

const createdCafeIds = [];

async function apiRequest(urlBase, path, { method = 'GET', body, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${urlBase}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, data };
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  willowCafe = await prisma.cafe.findUnique({ where: { slug: 'willow-and-oak' } });
  assert.ok(willowCafe, 'Seeded Willow & Oak cafe must exist');

  const willowT8 = await prisma.table.findUnique({
    where: { cafeId_number: { cafeId: willowCafe.id, number: '08' } },
  });
  willowTable08InitialScans = willowT8?.qrConfig?.scansToday || 0;

  const ts = Date.now();

  testCafe = await prisma.cafe.create({
    data: {
      name: 'Test Roast Cafe',
      slug: `test-roast-${ts}`,
      contactEmail: `hello-${ts}@testroast.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
      location: 'Brooklyn, NY',
      address: '100 Test St',
      wifiName: 'TestRoastWiFi',
      openUntilLabel: 'Open until 8 pm',
      taxRateBps: 0, // Zero by default unless configured
      seasonalPromo: {
        title: 'Test Morning Deal',
        subtitle: 'Latte + toast',
      },
    },
  });
  createdCafeIds.push(testCafe.id);

  otherCafe = await prisma.cafe.create({
    data: {
      name: 'Other Cafe',
      slug: `other-cafe-${ts}`,
      contactEmail: `hello-${ts}@othercafe.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
    },
  });
  createdCafeIds.push(otherCafe.id);

  testCategory = await prisma.category.create({
    data: {
      cafeId: testCafe.id,
      name: 'Breakfast',
      slug: 'breakfast',
      displayOrder: 1,
      visibility: 'Published',
    },
  });

  hiddenCategory = await prisma.category.create({
    data: {
      cafeId: testCafe.id,
      name: 'Secret Hidden',
      slug: 'secret-hidden',
      displayOrder: 2,
      visibility: 'Hidden',
    },
  });

  const otherCategory = await prisma.category.create({
    data: {
      cafeId: otherCafe.id,
      name: 'Other Menu',
      slug: 'other-menu',
      displayOrder: 1,
      visibility: 'Published',
    },
  });

  testToastItem = await prisma.menuItem.create({
    data: {
      cafeId: testCafe.id,
      categoryId: testCategory.id,
      slug: 'avocado-toast',
      name: 'Avocado toast',
      description: 'Poached egg · sourdough',
      pricePaise: 1250,
      availability: 'Available',
      isPopular: true,
      badges: [{ label: 'Vegetarian', tone: 'secondary' }],
      addOns: [{ id: 'extra-egg', label: 'Extra poached egg', pricePaise: 200 }],
    },
  });

  testLatteItem = await prisma.menuItem.create({
    data: {
      cafeId: testCafe.id,
      categoryId: testCategory.id,
      slug: 'iced-oat-latte',
      name: 'Iced oat latte',
      description: 'Double espresso · oat milk',
      pricePaise: 550,
      availability: 'Available',
      isPopular: true,
      addOns: [{ id: 'extra-shot', label: 'Extra shot', pricePaise: 150 }],
    },
  });

  testSoldOutItem = await prisma.menuItem.create({
    data: {
      cafeId: testCafe.id,
      categoryId: testCategory.id,
      slug: 'sold-out-croissant',
      name: 'Almond croissant',
      description: 'Flaky pastry',
      pricePaise: 450,
      availability: 'Sold out',
    },
  });

  testHiddenItem = await prisma.menuItem.create({
    data: {
      cafeId: testCafe.id,
      categoryId: hiddenCategory.id,
      slug: 'hidden-special',
      name: 'Hidden Special',
      pricePaise: 900,
      availability: 'Available',
    },
  });

  otherCafeItem = await prisma.menuItem.create({
    data: {
      cafeId: otherCafe.id,
      categoryId: otherCategory.id,
      slug: 'other-espresso',
      name: 'Other Espresso',
      pricePaise: 400,
      availability: 'Available',
    },
  });

  otherCafeTableQrToken = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({
    data: {
      cafeId: otherCafe.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(otherCafeTableQrToken),
    },
  });

  validTableQrToken = crypto.randomBytes(24).toString('hex');
  validTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '01',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(validTableQrToken),
    },
  });

  secondTableQrToken = crypto.randomBytes(24).toString('hex');
  secondTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '02',
      seats: 4,
      area: 'Patio',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(secondTableQrToken),
    },
  });

  thirdTableQrToken = crypto.randomBytes(24).toString('hex');
  thirdTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '03',
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(thirdTableQrToken),
    },
  });

  revokedTableQrToken = crypto.randomBytes(24).toString('hex');
  revokedTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '04',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(revokedTableQrToken),
      qrConfig: {
        revokedAt: new Date(),
      },
    },
  });

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const tightApp = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    rateLimitOverrides: {
      tracking: { windowMs: 60 * 1000, max: 3 },
      orders: { windowMs: 60 * 1000, max: 2 },
      assistance: { windowMs: 60 * 1000, max: 2 },
    },
  });
  rateLimitServer = http.createServer(tightApp);
  await new Promise((resolve) => rateLimitServer.listen(0, '127.0.0.1', resolve));
  rateLimitBaseUrl = `http://127.0.0.1:${rateLimitServer.address().port}`;
});

after(async () => {
  if (willowCafe) {
    const t8 = await prisma.table.findUnique({
      where: { cafeId_number: { cafeId: willowCafe.id, number: '08' } },
    });
    if (t8) {
      await prisma.table.update({
        where: { id: t8.id },
        data: { qrConfig: { ...(t8.qrConfig || {}), scansToday: willowTable08InitialScans } },
      });
    }
  }

  if (createdCafeIds.length > 0) {
    await prisma.$transaction([
      prisma.assistanceRequest.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.counter.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } }),
    ]);
  }

  if (server) await new Promise((resolve) => server.close(resolve));
  if (rateLimitServer) await new Promise((resolve) => rateLimitServer.close(resolve));
  await disconnectDB();
});

test('1. Valid cafe welcome (Willow & Oak)', async () => {
  const res = await apiRequest(
    baseUrl,
    '/api/public/willow-and-oak/welcome?token=dev-qr-willow-and-oak-table-08'
  );
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.data.cafe.name, 'Willow & Oak');
  assert.equal(res.data.data.cafe.wifi.networkName, 'WillowGuest');
  assert.equal(res.data.data.table.number, '08');
  assert.equal(res.data.data.table.qrTokenHash, undefined);
});

test('2. Invalid cafe slug returns 404', async () => {
  const res = await apiRequest(
    baseUrl,
    `/api/public/nonexistent-cafe-xyz/welcome?token=${validTableQrToken}`
  );
  assert.equal(res.status, 404);
});

test('3. Valid QR token resolves table and rejects table-number spoofing', async () => {
  const okRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${validTableQrToken}`
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.data.data.table.number, '01');

  const spoofRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${validTableQrToken}&table=02`
  );
  assert.equal(spoofRes.status, 403);
});

test('4. Invalid, cross-cafe, and production dev-qr tokens rejected', async () => {
  const badRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=invalid-qr-token-xyz`
  );
  assert.equal(badRes.status, 401);

  const crossRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=dev-qr-willow-and-oak-table-08`
  );
  assert.equal(crossRes.status, 401);

  // Production mode must reject predictable dev-qr tokens
  await assert.rejects(
    () =>
      resolveTableByQrToken('willow-and-oak', 'dev-qr-willow-and-oak-table-08', {
        nodeEnv: 'production',
      }),
    /Invalid or revoked table QR token/
  );
});

test('5. Revoked QR token and regenerated QR token invalidate old credentials', async () => {
  const revokedRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${revokedTableQrToken}`
  );
  assert.equal(revokedRes.status, 403);

  // Create temp table, regenerate token, verify old token fails and new token works
  const initialToken = crypto.randomBytes(24).toString('hex');
  const tempTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '98',
      seats: 2,
      area: 'Patio',
      qrTokenHash: Table.hashQrToken(initialToken),
    },
  });

  const regenFields = buildRegeneratedQrFields({
    cafeId: testCafe.id,
    tableId: tempTable.id,
    currentQrConfig: tempTable.qrConfig,
  });
  const rotatedToken = regenFields.rawToken;
  const updatedTempTable = await prisma.table.update({
    where: { id: tempTable.id },
    data: {
      qrTokenHash: regenFields.qrTokenHash,
      qrTokenEncrypted: regenFields.qrTokenEncrypted,
      qrConfig: regenFields.qrConfig,
    },
  });

  const oldRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${initialToken}`
  );
  assert.equal(oldRes.status, 401);

  const newRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${rotatedToken}`
  );
  assert.equal(newRes.status, 200);
  assert.equal(newRes.data.data.table.number, '98');

  // Revoke rotated token and verify it stops working immediately
  await prisma.table.update({
    where: { id: tempTable.id },
    data: buildRevokedQrFields(updatedTempTable.qrConfig),
  });
  const afterRevoke = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/welcome?token=${rotatedToken}`
  );
  assert.equal(afterRevoke.status, 401);
});

test('6 & 7 & 8. Public menu and single menu item lookups', async () => {
  const menuRes = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/menu`);
  assert.equal(menuRes.status, 200);
  assert.equal(menuRes.data.data.categories.length, 1);
  const slugs = menuRes.data.data.items.map((i) => i.slug);
  assert.ok(slugs.includes('avocado-toast'));
  assert.ok(slugs.includes('sold-out-croissant'));
  assert.equal(slugs.includes('hidden-special'), false);

  const itemRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/menu/${testToastItem.id}`
  );
  assert.equal(itemRes.status, 200);
  assert.equal(itemRes.data.data.item.pricePaise, 1250);

  const hiddenRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/menu/${testHiddenItem.id}`
  );
  assert.equal(hiddenRes.status, 404);

  const crossRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/menu/${otherCafeItem.id}`
  );
  assert.equal(crossRes.status, 404);

  const invalidRes = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/menu/nonexistent-item-999`
  );
  assert.equal(invalidRes.status, 404);
});

test('9 & 10 & 11. Rejects sold-out items, cross-cafe items, and invalid add-ons', async () => {
  const soldOut = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: validTableQrToken,
      idempotencyKey: `soldout-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: testSoldOutItem.id, quantity: 1 }],
    },
  });
  assert.equal(soldOut.status, 400);

  const crossCafe = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: validTableQrToken,
      idempotencyKey: `crosscafe-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: otherCafeItem.id, quantity: 1 }],
    },
  });
  assert.equal(crossCafe.status, 400);

  const badAddon = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: validTableQrToken,
      idempotencyKey: `badaddon-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [
        {
          menuItemId: testToastItem.id,
          quantity: 1,
          selectedAddOns: ['invalid-addon'],
        },
      ],
    },
  });
  assert.equal(badAddon.status, 400);
});

test('12. Payment method validation: rejects card/upi, keeps pay_at_counter and razorpay Pending', async () => {
  for (const unsupported of ['card', 'cash', 'counter']) {
    const res = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: validTableQrToken,
        idempotencyKey: `unsupported-${unsupported}-${Date.now()}`,
        paymentMethod: unsupported,
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    });
    assert.equal(res.status, 400, `Expected 400 for paymentMethod="${unsupported}"`);
  }

  // UPI is a known method, but only for cafes that set up their own UPI ID (see test:upi)
  const upiRes = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: validTableQrToken,
      idempotencyKey: `unsupported-upi-${Date.now()}`,
      paymentMethod: 'upi',
      items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
    },
  });
  assert.equal(upiRes.status, 409);
  assert.match(JSON.stringify(upiRes.data), /does not take UPI/);

  // pay_at_counter stays Pending (and ignore client attempt to spoof paymentStatus: "Paid")
  const counterRes = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: thirdTableQrToken,
      idempotencyKey: `counter-pending-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Paid',
      items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
    },
  });
  assert.equal(counterRes.status, 201);
  assert.equal(counterRes.data.data.order.paymentMethod, 'pay_at_counter');
  assert.equal(counterRes.data.data.order.paymentStatus, 'Pending');

  // Close order and release thirdTable for razorpay Pending test
  const counterOrder = await prisma.order.findFirst({
    where: {
      cafeId: testCafe.id,
      orderNumber: counterRes.data.data.order.orderNumber,
    },
  });
  const savedCounterOrder = await prisma.order.update({
    where: { id: counterOrder.id },
    data: buildOrderStatusUpdateData(counterOrder, 'cancelled', { reason: 'Test cleanup' }),
  });
  await releaseTableIfOrderClosed(savedCounterOrder);

  const razorpayRes = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: thirdTableQrToken,
      idempotencyKey: `razorpay-pending-${Date.now()}`,
      paymentMethod: 'razorpay',
      paymentStatus: 'Paid',
      items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
    },
  });
  assert.equal(razorpayRes.status, 201);
  assert.equal(razorpayRes.data.data.order.paymentMethod, 'razorpay');
  assert.equal(razorpayRes.data.data.order.paymentStatus, 'Pending');

  const rpOrder = await prisma.order.findFirst({
    where: {
      cafeId: testCafe.id,
      orderNumber: razorpayRes.data.data.order.orderNumber,
    },
  });
  const savedRpOrder = await prisma.order.update({
    where: { id: rpOrder.id },
    data: buildOrderStatusUpdateData(rpOrder, 'cancelled', { reason: 'Test cleanup' }),
  });
  await releaseTableIfOrderClosed(savedRpOrder);
});

let trackedOrderNumber;
let trackedOrderToken;

test('13 & 14. Server pricing (zero tax then 8% configured tax), sequential order numbers, encrypted tracking token, and table release', async () => {
  const resZero = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: validTableQrToken,
      idempotencyKey: `price-zero-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      pricePaise: 1,
      totalPaise: 1,
      items: [
        {
          menuItemId: testToastItem.id,
          quantity: 2,
          selectedAddOns: ['extra-egg'],
        },
        { menuItemId: testLatteItem.id, quantity: 1 },
      ],
    },
  });

  assert.equal(resZero.status, 201);
  assert.equal(resZero.data.data.order.subtotalPaise, 3450);
  assert.equal(resZero.data.data.order.taxPaise, 0);
  assert.equal(resZero.data.data.order.totalPaise, 3450);
  assert.equal(resZero.data.data.order.paymentStatus, 'Pending');
  assert.ok(resZero.data.data.trackingToken);

  trackedOrderNumber = resZero.data.data.order.orderNumber;
  trackedOrderToken = resZero.data.data.trackingToken;

  // Verify DB stores SHA-256 hash + encrypted ciphertext (never plaintext trackingToken)
  const dbOrder = await prisma.order.findFirst({
    where: {
      cafeId: testCafe.id,
      orderNumber: trackedOrderNumber,
    },
    select: { trackingTokenHash: true, trackingTokenEncrypted: true },
  });
  assert.equal(dbOrder.trackingTokenHash, Order.hashTrackingToken(trackedOrderToken));
  assert.notEqual(dbOrder.trackingTokenEncrypted, trackedOrderToken);
  assert.ok(dbOrder.trackingTokenEncrypted.startsWith('v1:'));

  // Configure explicit 800 bps (8%) on testCafe
  await prisma.cafe.update({ where: { id: testCafe.id }, data: { taxRateBps: 800 } });
  const resTax = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: secondTableQrToken,
      idempotencyKey: `price-tax-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: testToastItem.id, quantity: 1 }],
    },
  });
  assert.equal(resTax.status, 201);
  assert.equal(resTax.data.data.order.subtotalPaise, 1250);
  assert.equal(resTax.data.data.order.taxPaise, 100);
  assert.equal(resTax.data.data.order.totalPaise, 1350);
  assert.equal(resTax.data.data.order.orderNumber, trackedOrderNumber + 1);

  // Completing secondTable's order frees it for a new order
  let order2 = await prisma.order.findFirst({
    where: {
      cafeId: testCafe.id,
      orderNumber: resTax.data.data.order.orderNumber,
    },
  });
  for (const step of ['accepted', 'preparing', 'ready', 'served', 'completed']) {
    const data = buildOrderStatusUpdateData(order2, step);
    order2 = { ...order2, ...data };
  }
  const savedOrder2 = await prisma.order.update({
    where: { id: order2.id },
    data: {
      status: order2.status,
      timestampsByStatus: order2.timestampsByStatus,
      readyAt: order2.readyAt,
      servedAt: order2.servedAt,
      completedAt: order2.completedAt,
    },
  });
  await releaseTableIfOrderClosed(savedOrder2);

  const resAfterClose = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: secondTableQrToken,
      idempotencyKey: `after-close-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
    },
  });
  assert.equal(resAfterClose.status, 201);
  assert.equal(resAfterClose.data.data.order.orderNumber, trackedOrderNumber + 2);
});

test('15. Idempotent token recovery: normal retry, wrong table (409), cross-cafe isolation, and concurrent retries', async () => {
  const sharedKey = `idem-recover-${Date.now()}`;
  const payload = {
    qrToken: thirdTableQrToken,
    idempotencyKey: sharedKey,
    paymentMethod: 'pay_at_counter',
    items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
  };

  // Sequential create + retry
  const first = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: payload,
  });
  assert.equal(first.status, 201);
  assert.equal(first.data.idempotentReplay, false);
  const originalToken = first.data.data.trackingToken;
  assert.ok(originalToken);

  const retry = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: payload,
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.idempotentReplay, true);
  assert.equal(retry.data.data.order.orderNumber, first.data.data.order.orderNumber);
  assert.equal(retry.data.data.trackingToken, originalToken);

  // Wrong table with same idempotencyKey -> 409 Conflict, never leaks originalToken
  const wrongTableRetry = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
    method: 'POST',
    body: {
      ...payload,
      qrToken: secondTableQrToken,
    },
  });
  assert.equal(wrongTableRetry.status, 409);
  assert.equal(wrongTableRetry.data?.data?.trackingToken, undefined);

  // Same idempotencyKey on a DIFFERENT cafe must not touch testCafe's order or return its token
  const otherCafeRes = await apiRequest(baseUrl, `/api/public/${otherCafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: otherCafeTableQrToken,
      idempotencyKey: sharedKey,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: otherCafeItem.id, quantity: 1 }],
    },
  });
  assert.equal(otherCafeRes.status, 201);
  assert.notEqual(otherCafeRes.data.data.trackingToken, originalToken);

  // Concurrent retries on a fresh table with identical idempotencyKey
  const freeTableToken = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '05',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(freeTableToken),
    },
  });

  const concurrentKey = `concurrent-idem-${Date.now()}`;
  const [c1, c2] = await Promise.all([
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: freeTableToken,
        idempotencyKey: concurrentKey,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    }),
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: freeTableToken,
        idempotencyKey: concurrentKey,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    }),
  ]);

  assert.ok([200, 201].includes(c1.status), `Unexpected c1 status ${c1.status}`);
  assert.ok([200, 201].includes(c2.status), `Unexpected c2 status ${c2.status}`);
  assert.equal(c1.data.data.order.orderNumber, c2.data.data.order.orderNumber);
  assert.equal(c1.data.data.trackingToken, c2.data.data.trackingToken);
  assert.ok(c1.data.data.trackingToken);
});

test('16. Guests at one table can order separately, even at the same moment', async () => {
  const raceToken = crypto.randomBytes(24).toString('hex');
  const raceTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '06',
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(raceToken),
    },
  });

  const counterBefore = await prisma.counter.findUnique({
    where: { cafeId_name: { cafeId: testCafe.id, name: 'orderNumber' } },
  });
  const orderCountBefore = await prisma.order.count({ where: { cafeId: testCafe.id } });

  const [r1, r2] = await Promise.all([
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: raceToken,
        idempotencyKey: `race-a-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    }),
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: raceToken,
        idempotencyKey: `race-b-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    }),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 201]);
  assert.notEqual(r1.data.data.order.orderNumber, r2.data.data.order.orderNumber);

  const counterAfter = await prisma.counter.findUnique({
    where: { cafeId_name: { cafeId: testCafe.id, name: 'orderNumber' } },
  });
  const orderCountAfter = await prisma.order.count({ where: { cafeId: testCafe.id } });
  assert.equal(orderCountAfter, orderCountBefore + 2);
  assert.equal(counterAfter.seq, counterBefore.seq + 2);

  const roundOrders = await prisma.order.findMany({
    where: { cafeId: testCafe.id, tableId: raceTable.id },
    orderBy: [{ createdAt: 'asc' }, { orderNumber: 'asc' }],
  });
  assert.equal(roundOrders.length, 2);

  let refreshedTable = await prisma.table.findUnique({ where: { id: raceTable.id } });
  assert.equal(refreshedTable.status, 'Occupied');
  assert.ok(
    roundOrders.some((o) => o.id === refreshedTable.activeOrderId),
    'table must reference one of its open orders'
  );

  // Closing the referenced order re-points the table to the remaining open order
  const pointed = roundOrders.find((o) => o.id === refreshedTable.activeOrderId);
  const other = roundOrders.find((o) => o.id !== pointed.id);
  const updatedPointed = await prisma.order.update({ where: { id: pointed.id }, data: { status: 'cancelled' } });
  await releaseTableIfOrderClosed(updatedPointed);

  refreshedTable = await prisma.table.findUnique({ where: { id: raceTable.id } });
  assert.equal(refreshedTable.status, 'Occupied');
  assert.equal(refreshedTable.activeOrderId, other.id);

  // Closing the last open order releases the table
  const updatedOther = await prisma.order.update({ where: { id: other.id }, data: { status: 'cancelled' } });
  await releaseTableIfOrderClosed(updatedOther);

  refreshedTable = await prisma.table.findUnique({ where: { id: raceTable.id } });
  assert.equal(refreshedTable.status, 'Available');
  assert.equal(refreshedTable.activeOrderId, null);
});

test('16b. Assistance request types and per-type pending guard', async () => {
  const bill = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: thirdTableQrToken, requestType: 'bill' },
  });
  assert.equal(bill.status, 201);
  assert.equal(bill.data.data.request.requestType, 'bill');

  const water = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: thirdTableQrToken, requestType: 'water', message: '2 glasses please' },
  });
  assert.equal(water.status, 201);

  const dupBill = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: thirdTableQrToken, requestType: 'bill' },
  });
  assert.equal(dupBill.status, 409);

  const invalid = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: thirdTableQrToken, requestType: 'free_dessert' },
  });
  assert.equal(invalid.status, 400);

  const storedWater = await prisma.assistanceRequest.findFirst({
    where: {
      cafeId: testCafe.id,
      requestType: 'water',
      status: 'pending',
    },
  });
  assert.equal(storedWater.message, '2 glasses please');
});

test('16c. Table bill: shared unpaid counter orders, totals, no guest details', async () => {
  const billToken = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '16C',
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(billToken),
    },
  });

  const place = (suffix, quantity) =>
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: billToken,
        idempotencyKey: `bill-${suffix}-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        customerName: 'Private Guest',
        customerEmail: 'private.guest@example.com',
        items: [{ menuItemId: testLatteItem.id, quantity }],
      },
    });

  const first = await place('a', 1);
  const second = await place('b', 2);
  const cancelled = await place('c', 1);
  const paid = await place('d', 1);
  for (const res of [first, second, cancelled, paid]) assert.equal(res.status, 201);

  await prisma.order.updateMany({
    where: { cafeId: testCafe.id, orderNumber: cancelled.data.data.order.orderNumber },
    data: { status: 'cancelled' },
  });
  await prisma.order.updateMany({
    where: { cafeId: testCafe.id, orderNumber: paid.data.data.order.orderNumber },
    data: { paymentStatus: 'Paid' },
  });

  const billRes = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/bill`, {
    headers: { 'x-qr-token': billToken },
  });
  assert.equal(billRes.status, 200);
  const { bill } = billRes.data.data;
  assert.equal(bill.tableNumber, '16C');
  assert.deepEqual(
    bill.orders.map((o) => o.orderNumber),
    [first.data.data.order.orderNumber, second.data.data.order.orderNumber]
  );
  assert.equal(
    bill.totalPaise,
    first.data.data.order.totalPaise + second.data.data.order.totalPaise
  );
  assert.equal(bill.subtotalPaise + bill.taxPaise, bill.totalPaise);
  const raw = JSON.stringify(billRes.data);
  assert.ok(!raw.includes('Private Guest') && !raw.includes('private.guest@example.com'));
  assert.ok(!/trackingToken/i.test(raw));

  const noToken = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/bill`);
  assert.ok([401, 403, 404].includes(noToken.status));

  // Pay-after-meal is the default; the welcome payload tells the app which flow to show
  const welcome = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/welcome`, {
    headers: { 'x-qr-token': billToken },
  });
  assert.equal(welcome.status, 200);
  assert.equal(welcome.data.data.cafe.orderingPreferences.payBeforeCooking, false);
});

test('16d. A freed table starts a new visit: next guests never see the previous bill', async () => {
  const visitToken = crypto.randomBytes(24).toString('hex');
  const visitTable = await prisma.table.create({
    data: {
      cafeId: testCafe.id,
      number: '16D',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(visitToken),
    },
  });
  const place = (suffix) =>
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: visitToken,
        idempotencyKey: `visit-${suffix}-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: testLatteItem.id, quantity: 1 }],
      },
    });
  const getBill = async () =>
    (
      await apiRequest(baseUrl, `/api/public/${testCafe.slug}/bill`, {
        headers: { 'x-qr-token': visitToken },
      })
    ).data.data.bill;
  const callForWater = () =>
    apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
      method: 'POST',
      body: { qrToken: visitToken, requestType: 'water' },
    });

  // First guests: two orders and a waiter call
  const first = await place('first');
  const second = await place('second');
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await callForWater()).status, 201);
  assert.equal((await getBill()).orders.length, 2);

  // Staff close both orders but forget to mark them paid
  for (const res of [second, first]) {
    const order = await prisma.order.findFirst({
      where: {
        cafeId: testCafe.id,
        orderNumber: res.data.data.order.orderNumber,
      },
    });
    const updatedOrder = await prisma.order.update({ where: { id: order.id }, data: { status: 'completed' } });
    await releaseTableIfOrderClosed(updatedOrder);
  }
  // The bill is still unpaid, so the table waits for staff to clear it
  const waiting = await prisma.table.findUnique({ where: { id: visitTable.id } });
  assert.equal(waiting.status, 'Occupied');
  const clearDetails = {
    cafeId: testCafe.id,
    cafeName: testCafe.name,
    user: { name: 'Owner', role: 'owner' },
    tableId: visitTable.id,
  };
  await assert.rejects(clearTable(clearDetails), /payment was collected/);
  await clearTable({ ...clearDetails, body: { paymentCollected: true, paymentMethod: 'cash' } });
  const freed = await prisma.table.findUnique({ where: { id: visitTable.id } });
  assert.equal(freed.status, 'Available');
  assert.ok(freed.sittingStartedAt instanceof Date);
  const leftOpen = await prisma.assistanceRequest.count({
    where: {
      tableId: visitTable.id,
      status: { in: ['pending', 'acknowledged'] },
    },
  });
  assert.equal(leftOpen, 0);

  // Next guests: an empty bill, a fresh visit marker, and they can call for water again
  assert.equal((await getBill()).orders.length, 0);
  const welcome = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/welcome`, {
    headers: { 'x-qr-token': visitToken },
  });
  assert.equal(
    new Date(welcome.data.data.table.sittingStartedAt).getTime(),
    freed.sittingStartedAt.getTime()
  );
  assert.equal((await callForWater()).status, 201);

  const next = await place('next');
  assert.equal(next.status, 201);
  assert.deepEqual(
    (await getBill()).orders.map((o) => o.orderNumber),
    [next.data.data.order.orderNumber]
  );
});

test('17. Order tracking requires Authorization Bearer header and rejects query-param tokens', async () => {
  const missing = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/orders/${trackedOrderNumber}`
  );
  assert.equal(missing.status, 401);

  // Query parameter ?token= must NOT be accepted
  const queryAttempt = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/orders/${trackedOrderNumber}?token=${trackedOrderToken}`
  );
  assert.equal(queryAttempt.status, 401);

  const invalidBearer = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/orders/${trackedOrderNumber}`,
    { headers: { Authorization: 'Bearer wrong-token-value' } }
  );
  assert.equal(invalidBearer.status, 401);

  // Cross-cafe tracking with valid token must fail
  const crossCafeTrack = await apiRequest(
    baseUrl,
    `/api/public/${otherCafe.slug}/orders/${trackedOrderNumber}`,
    { headers: { Authorization: `Bearer ${trackedOrderToken}` } }
  );
  assert.equal(crossCafeTrack.status, 401);

  // Valid Authorization: Bearer <trackingToken>
  const validTrack = await apiRequest(
    baseUrl,
    `/api/public/${testCafe.slug}/orders/${trackedOrderNumber}`,
    { headers: { Authorization: `Bearer ${trackedOrderToken}` } }
  );
  assert.equal(validTrack.status, 200);
  const order = validTrack.data.data.order;
  assert.equal(order.orderNumber, trackedOrderNumber);
  assert.equal(order.tableNumber, '01');
  assert.equal(order.status, 'new');
  assert.equal(order.trackingTokenHash, undefined);
  assert.equal(order.trackingTokenEncrypted, undefined);
  assert.equal(order.idempotencyKey, undefined);
  assert.equal(order.cafeId, undefined);
  assert.equal(order.customerDetails, undefined);
});

test('18 & 19. Customer assistance creation + duplicate protection', async () => {
  const first = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: validTableQrToken },
  });
  assert.equal(first.status, 201);
  assert.equal(first.data.data.request.status, 'pending');

  const dup = await apiRequest(baseUrl, `/api/public/${testCafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: validTableQrToken },
  });
  assert.equal(dup.status, 409);
});

test('20. Rate-limit returns 429 on tracking endpoint beyond configured max', async () => {
  const path = `/api/public/${testCafe.slug}/orders/${trackedOrderNumber}`;
  const authHeaders = { Authorization: `Bearer ${trackedOrderToken}` };

  const r1 = await apiRequest(rateLimitBaseUrl, path, { headers: authHeaders });
  const r2 = await apiRequest(rateLimitBaseUrl, path, { headers: authHeaders });
  const r3 = await apiRequest(rateLimitBaseUrl, path, { headers: authHeaders });
  const r4 = await apiRequest(rateLimitBaseUrl, path, { headers: authHeaders });

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 200);
  assert.equal(r4.status, 429);
  assert.ok(r4.headers.get('retry-after'));
  assert.equal(r4.headers.get('x-ratelimit-limit'), '3');
});

test('21. Order lifecycle transition validation', () => {
  assert.equal(validateOrderTransition('new', 'accepted'), true);
  assert.equal(validateOrderTransition('accepted', 'preparing'), true);
  assert.equal(validateOrderTransition('preparing', 'ready'), true);
  assert.equal(validateOrderTransition('ready', 'served'), true);
  assert.equal(validateOrderTransition('served', 'completed'), true);
  assert.equal(validateOrderTransition('new', 'rejected'), true);
  assert.equal(validateOrderTransition('preparing', 'cancelled'), true);

  assert.throws(() => validateOrderTransition('new', 'ready'), /Invalid order status transition/);
  assert.throws(() => validateOrderTransition('completed', 'cancelled'), /Invalid order status transition/);
});
