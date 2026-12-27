// Covers floor operations: waiters see only their tables, payment options chosen by the owner,
// and paying the whole table bill online.
import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';
import { setSocketEmitterOverride } from '../src/socket/socketEvents.js';
import { getWaiterRoom, getWaiterUserRoom } from '../src/socket/socketRooms.js';

const PASSWORD = 'Operations!2026';
const CONFIG = {
  keyId: 'rzp_test_mock',
  keySecret: 'mock_key_secret',
  webhookSecret: 'mock_webhook_secret',
  currency: 'INR',
};

// ---- Fake Razorpay -------------------------------------------------------
const RUN = Date.now().toString(36);
const rzp = { payments: new Map(), refunds: [], seq: 1 };
const gateway = {
  async createOrder({ amount, currency }) {
    return { id: `order_op${RUN}_${rzp.seq++}`, amount, currency };
  },
  async fetchPayment(id) {
    return rzp.payments.get(id);
  },
  async fetchOrderPayments(orderId) {
    return [...rzp.payments.values()].filter((p) => p.order_id === orderId);
  },
  async capturePayment(id) {
    const payment = rzp.payments.get(id);
    payment.status = 'captured';
    return payment;
  },
  async refundPayment(id, { amount }) {
    const refund = { id: `rfnd_op${RUN}_${rzp.seq++}`, payment_id: id, amount, status: 'processed' };
    rzp.refunds.push(refund);
    return refund;
  },
  async fetchRefund(_paymentId, refundId) {
    return rzp.refunds.find((r) => r.id === refundId);
  },
};

function payAtRazorpay(razorpayOrderId, amount) {
  const id = `pay_op${RUN}_${rzp.seq++}`;
  rzp.payments.set(id, { id, order_id: razorpayOrderId, amount, currency: 'INR', status: 'captured', method: 'upi' });
  return id;
}

function signature(orderId, paymentId) {
  return crypto.createHmac('sha256', CONFIG.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
}

let server;
let baseUrl;
let cafe;
let item;
const tables = {};
const tokens = {};
const users = {};
const emitted = [];

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function newTable(number, assignedWaiterId = null) {
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      assignedWaiterId,
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { table, qrToken };
}

async function place(tableKey, extra = {}) {
  const { table, qrToken } = tables[tableKey];
  const res = await api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      tableNumber: table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: String(item.id), quantity: 1 }],
      ...extra,
    },
  });
  return res;
}

async function placeOk(tableKey, extra) {
  const res = await place(tableKey, extra);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const setPayment = (payment) =>
  api('/api/admin/settings/preferences', { method: 'PATCH', token: tokens.owner, body: payment });

before(async () => {
  const env = getEnv();
  await connectDB(env.databaseUrl);
  const ts = Date.now();

  cafe = await prisma.cafe.create({
    data: {
      name: 'Operations Cafe',
      slug: `operations-${ts}`,
      contactEmail: `ops-${ts}@cafeflow.local`,
      status: 'Active',
      preferences: { acceptOrdersOutsideHours: true },
    },
  });
  const category = await prisma.category.create({
    data: {
      cafeId: cafe.id,
      name: 'All',
      slug: 'all',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  item = await prisma.menuItem.create({
    data: {
      cafeId: cafe.id,
      categoryId: category.id,
      slug: 'toast',
      name: 'Toast',
      pricePaise: 10000,
      availability: 'Available',
    },
  });

  const passwordHash = await User.hashPassword(PASSWORD);
  for (const [key, role] of [
    ['owner', 'owner'],
    ['manager', 'manager'],
    ['waiterA', 'waiter'],
    ['waiterB', 'waiter'],
  ]) {
    users[key] = await prisma.user.create({
      data: {
        name: `Ops ${key}`,
        email: `${key.toLowerCase()}-ops-${ts}@cafeflow.local`,
        passwordHash,
        role,
        cafeId: cafe.id,
        status: role === 'waiter' ? 'On shift' : 'Active',
      },
    });
  }

  tables.a = await newTable('A1', users.waiterA.id);
  tables.b = await newTable('B1', users.waiterB.id);
  tables.open = await newTable('O1');

  const app = createApp({
    nodeEnv: 'test',
    razorpayGateway: gateway,
    razorpayConfig: CONFIG,
    rateLimitOverrides: { orders: { max: 1000 }, assistance: { max: 1000 }, payments: { max: 1000 } },
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  for (const key of Object.keys(users)) {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { email: users[key].email, password: PASSWORD },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[key] = res.body.data.token;
  }
  setSocketEmitterOverride((room, event, payload) => emitted.push({ room, event, payload }));
});

after(async () => {
  setSocketEmitterOverride(null);
  if (server) await new Promise((resolve) => server.close(resolve));
  if (cafe) {
    const cafeId = cafe.id;
    await prisma.$transaction([
      prisma.payment.deleteMany({ where: { cafeId } }),
      prisma.billPayment.deleteMany({ where: { cafeId } }),
      prisma.order.deleteMany({ where: { cafeId } }),
      prisma.assistanceRequest.deleteMany({ where: { cafeId } }),
      prisma.securityEvent.deleteMany({ where: { cafeId } }),
      prisma.table.deleteMany({ where: { cafeId } }),
      prisma.menuItem.deleteMany({ where: { cafeId } }),
      prisma.category.deleteMany({ where: { cafeId } }),
      prisma.user.deleteMany({ where: { cafeId } }),
    ]);
    await prisma.cafe.delete({ where: { id: cafeId } });
  }
  await disconnectDB();
});

// ---------------------------------------------------------------------------
// Waiters see only their own tables (plus unassigned ones)
// ---------------------------------------------------------------------------

test('a waiter sees only their own tables and unassigned ones', async () => {
  // Pay-before-cooking so each order is its own ticket for the kitchen and waiters
  assert.equal((await setPayment({ payBeforeCooking: true })).status, 200);
  const orders = {};
  for (const key of ['a', 'b', 'open']) {
    orders[key] = (await placeOk(key)).order.orderNumber;
    await prisma.order.updateMany({ where: { cafeId: cafe.id, orderNumber: orders[key] }, data: { status: 'ready' } });
    const call = await api(`/api/public/${cafe.slug}/assistance`, {
      method: 'POST',
      body: { qrToken: tables[key].qrToken, tableNumber: tables[key].table.number, requestType: 'water' },
    });
    assert.equal(call.status, 201, JSON.stringify(call.body));
  }

  const numbers = (list) => list.map((t) => t.number || t.tableNumber).sort();

  const tablesA = await api('/api/waiter/tables', { token: tokens.waiterA });
  assert.deepEqual(numbers(tablesA.body.data.tables), ['A1', 'O1']);
  const readyA = await api('/api/waiter/ready-orders', { token: tokens.waiterA });
  assert.deepEqual(numbers(readyA.body.data.orders), ['A1', 'O1']);
  const callsA = await api('/api/waiter/assistance', { token: tokens.waiterA });
  assert.deepEqual(numbers(callsA.body.data.requests), ['A1', 'O1']);
  const statsA = await api('/api/waiter/stats', { token: tokens.waiterA });
  assert.equal(statsA.body.data.totalTables, 2);
  assert.equal(statsA.body.data.readyOrdersCount, 2);
  assert.equal(statsA.body.data.pendingAssistanceCount, 2);

  const tablesB = await api('/api/waiter/tables', { token: tokens.waiterB });
  assert.deepEqual(numbers(tablesB.body.data.tables), ['B1', 'O1']);

  // Another waiter's table cannot be read or worked on
  const peek = await api(`/api/waiter/orders/${orders.b}`, { token: tokens.waiterA });
  assert.equal(peek.status, 403);
  const serve = await api(`/api/waiter/orders/${orders.b}/serve`, {
    method: 'PATCH',
    token: tokens.waiterA,
    body: {},
  });
  assert.equal(serve.status, 403);
  assert.equal((await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: orders.b } })).status, 'ready');
  const clear = await api(`/api/waiter/tables/${tables.b.table.id}/clear`, {
    method: 'POST',
    token: tokens.waiterA,
    body: {},
  });
  assert.equal(clear.status, 403);
  const callB = await prisma.assistanceRequest.findFirst({ where: { cafeId: cafe.id, tableNumber: 'B1' } });
  const ack = await api(`/api/waiter/assistance/${callB.id}/acknowledge`, {
    method: 'PATCH',
    token: tokens.waiterA,
  });
  assert.equal(ack.status, 403);

  // Their own and unassigned tables work as before
  for (const key of ['a', 'open']) {
    const served = await api(`/api/waiter/orders/${orders[key]}/serve`, {
      method: 'PATCH',
      token: tokens.waiterA,
      body: {},
    });
    assert.equal(served.status, 200, JSON.stringify(served.body));
  }
});

test('waiter alerts go to the assigned waiter, or to everyone for unassigned tables', async () => {
  emitted.length = 0;
  for (const key of ['a', 'open']) {
    await api(`/api/public/${cafe.slug}/assistance`, {
      method: 'POST',
      body: {
        qrToken: tables[key].qrToken,
        tableNumber: tables[key].table.number,
        requestType: 'cutlery',
      },
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 200)); // routing looks the table up first
  const rooms = (tableNumber) =>
    emitted
      .filter((e) => e.event === 'waiter:assistance_created' && e.payload.tableNumber === tableNumber)
      .map((e) => e.room)
      .filter((room) => room.includes(':waiter'));
  assert.deepEqual(rooms('A1'), [getWaiterUserRoom(cafe.id, users.waiterA.id)]);
  assert.deepEqual(rooms('O1'), [getWaiterRoom(cafe.id)]);
});

test('managers still see every table on the waiter view', async () => {
  const all = await prisma.table.count({ where: { cafeId: cafe.id } });
  const res = await api('/api/admin/tables', { token: tokens.manager });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.tables.length, all);
});

// ---------------------------------------------------------------------------
// Payment options chosen by the owner
// ---------------------------------------------------------------------------

test('owner payment options: counter only, online only, both', async () => {
  const bad = await setPayment({ paymentMethods: 'cash' });
  assert.equal(bad.status, 400);
  const asManager = await api('/api/admin/settings/preferences', {
    method: 'PATCH',
    token: tokens.manager,
    body: { paymentMethods: 'counter' },
  });
  assert.equal(asManager.status, 200, 'managers may change ordering preferences too');

  // Pay in advance, counter only: online checkout is refused
  assert.equal((await setPayment({ payBeforeCooking: true, paymentMethods: 'counter' })).status, 200);
  const menu = await api(`/api/public/${cafe.slug}/welcome?qrToken=${tables.open.qrToken}`);
  assert.equal(menu.body.data.cafe.orderingPreferences.paymentMethods, 'counter');
  assert.equal(menu.body.data.cafe.orderingPreferences.payBeforeCooking, true);
  assert.equal((await place('open', { paymentMethod: 'razorpay' })).status, 409);
  await placeOk('open', { paymentMethod: 'pay_at_counter' });

  // Pay in advance, online only: counter orders are refused, online ones go through
  await setPayment({ paymentMethods: 'online' });
  assert.equal((await place('open', { paymentMethod: 'pay_at_counter' })).status, 409);
  const online = await placeOk('open', { paymentMethod: 'razorpay' });
  const toCounter = await api(
    `/api/public/${cafe.slug}/orders/${online.order.orderNumber}/payment/counter`,
    { method: 'POST', token: online.trackingToken }
  );
  assert.equal(toCounter.status, 409, JSON.stringify(toCounter.body));

  // Pay at the end, online only: orders go on the table bill, which is then paid online
  await setPayment({ payBeforeCooking: false, paymentMethods: 'online' });
  await placeOk('open', { paymentMethod: 'pay_at_counter' });

  // Both
  await setPayment({ payBeforeCooking: true, paymentMethods: 'both' });
  await placeOk('open', { paymentMethod: 'razorpay' });
  await placeOk('open', { paymentMethod: 'pay_at_counter' });
});

// ---------------------------------------------------------------------------
// Paying the whole table bill online
// ---------------------------------------------------------------------------

test('a guest can pay the whole table bill online', async () => {
  const { table, qrToken } = await newTable('P1');
  tables.pay = { table, qrToken };
  await setPayment({ payBeforeCooking: false, paymentMethods: 'counter' });
  const first = await placeOk('pay');
  const second = await placeOk('pay');

  const refused = await api(`/api/public/${cafe.slug}/bill/payment`, { method: 'POST', body: { qrToken } });
  assert.equal(refused.status, 409, 'counter-only cafes do not offer online bill payment');

  await setPayment({ paymentMethods: 'both' });
  const bill = await api(`/api/public/${cafe.slug}/bill?qrToken=${qrToken}`);
  const total = bill.body.data.bill.totalPaise;
  assert.equal(bill.body.data.bill.orders.length, 2);

  const start = await api(`/api/public/${cafe.slug}/bill/payment`, { method: 'POST', body: { qrToken } });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  assert.equal(start.body.data.amount, total);
  assert.deepEqual(start.body.data.orderNumbers, [first.order.orderNumber, second.order.orderNumber]);
  const again = await api(`/api/public/${cafe.slug}/bill/payment`, { method: 'POST', body: { qrToken } });
  assert.equal(again.body.data.razorpayOrderId, start.body.data.razorpayOrderId, 'reuses the open checkout');

  const razorpayOrderId = start.body.data.razorpayOrderId;
  const paymentId = payAtRazorpay(razorpayOrderId, total);

  const forged = await api(`/api/public/${cafe.slug}/bill/payment/verify`, {
    method: 'POST',
    body: { qrToken, razorpay_order_id: razorpayOrderId, razorpay_payment_id: paymentId, razorpay_signature: 'f'.repeat(64) },
  });
  assert.equal(forged.status, 400);

  // Another table cannot settle this bill
  const otherTable = await api(`/api/public/${cafe.slug}/bill/payment/verify`, {
    method: 'POST',
    body: {
      qrToken: tables.open.qrToken,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature(razorpayOrderId, paymentId),
    },
  });
  assert.equal(otherTable.status, 404);

  emitted.length = 0;
  const verify = await api(`/api/public/${cafe.slug}/bill/payment/verify`, {
    method: 'POST',
    body: {
      qrToken,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature(razorpayOrderId, paymentId),
    },
  });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.data.bill.orders.length, 0, 'nothing left to pay');
  const paidOrders = await prisma.order.findMany({ where: { cafeId: cafe.id, tableId: table.id } });
  assert.ok(paidOrders.every((o) => o.paymentStatus === 'Paid' && String(o.billPaymentId)));
  assert.ok(emitted.some((e) => e.event === 'payment:captured' && e.room.endsWith(':admin')));

  // Same result again is harmless
  const twice = await api(`/api/public/${cafe.slug}/bill/payment/verify`, {
    method: 'POST',
    body: {
      qrToken,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature(razorpayOrderId, paymentId),
    },
  });
  assert.equal(twice.status, 200);
  assert.equal(twice.body.data.alreadyVerified, true);

  const nothing = await api(`/api/public/${cafe.slug}/bill/payment`, { method: 'POST', body: { qrToken } });
  assert.equal(nothing.status, 409);
});

test('a lost bill payment is picked up, and anything paid in cash meanwhile is refunded', async () => {
  const { qrToken, table } = tables.pay;
  const a = await placeOk('pay');
  const b = await placeOk('pay');
  const start = await api(`/api/public/${cafe.slug}/bill/payment`, { method: 'POST', body: { qrToken } });
  const amount = start.body.data.amount;

  // The waiter takes cash for one order before the online payment is recorded
  await prisma.order.updateMany({
    where: { cafeId: cafe.id, orderNumber: a.order.orderNumber },
    data: { paymentStatus: 'Paid' },
  });
  payAtRazorpay(start.body.data.razorpayOrderId, amount);
  const refundsBefore = rzp.refunds.length;

  const refresh = await api(`/api/public/${cafe.slug}/bill/payment/refresh`, { method: 'POST', body: { qrToken } });
  assert.equal(refresh.status, 200, JSON.stringify(refresh.body));
  assert.equal(refresh.body.data.changed, true);
  const orderB = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: b.order.orderNumber } });
  assert.equal(orderB.paymentStatus, 'Paid');
  assert.equal(rzp.refunds.length, refundsBefore + 1);
  assert.equal(rzp.refunds.at(-1).amount, a.order.totalPaise);
  const record = await prisma.billPayment.findFirst({
    where: { tableId: table.id, providerOrderId: start.body.data.razorpayOrderId },
  });
  assert.equal(record.status, 'captured');
  assert.equal(record.refundedAmountPaise, a.order.totalPaise);
});
