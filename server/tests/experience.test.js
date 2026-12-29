// Covers the customer-experience fixes: several orders per table, payment recovery, refunds,
// cancelling, expiry, waiter actions, allergies, opening hours, wait times and feedback.
import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';

import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { runOrderSweep } from '../src/services/orderLifecycleService.js';
import { MAX_UNSERVED_ORDERS_PER_TABLE } from '../src/services/orderService.js';
import { getCafeOpenState } from '../src/services/qrService.js';
import { mentionsAllergy } from '../src/utils/allergy.js';

const CONFIG = {
  keyId: 'rzp_test_mock',
  keySecret: 'mock_key_secret',
  webhookSecret: 'mock_webhook_secret',
  currency: 'INR',
};
const PASSWORD = 'Experience123!';
const MINUTE = 60 * 1000;

// ---- Fake Razorpay -------------------------------------------------------
const rzp = { payments: new Map(), refunds: [], offline: false, refundMode: 'processed', seq: 1 };
// Unique per run, so ids never collide with payments an earlier run left in the database
const RUN = Date.now().toString(36);
const gateway = {
  async createOrder({ amount, currency }) {
    return { id: `order_x${RUN}_${rzp.seq++}`, amount, currency };
  },
  async fetchPayment(id) {
    if (rzp.offline) throw new Error('offline');
    return rzp.payments.get(id);
  },
  async fetchOrderPayments(orderId) {
    if (rzp.offline) throw new Error('offline');
    return [...rzp.payments.values()].filter((p) => p.order_id === orderId);
  },
  async capturePayment(id) {
    const payment = rzp.payments.get(id);
    payment.status = 'captured';
    return payment;
  },
  async refundPayment(id, { amount }) {
    if (rzp.refundMode === 'error') throw { error: { description: 'Insufficient balance' } };
    const payment = rzp.payments.get(id);
    payment.amount_refunded = (payment.amount_refunded || 0) + amount;
    const refund = { id: `rfnd_${rzp.seq++}`, payment_id: id, amount, status: rzp.refundMode };
    rzp.refunds.push(refund);
    return refund;
  },
  async fetchRefund(_paymentId, refundId) {
    return { ...rzp.refunds.find((r) => r.id === refundId), status: 'processed' };
  },
};
const gatewayOptions = { razorpayGateway: gateway, razorpayConfig: CONFIG };

function payAtRazorpay(razorpayOrderId, status = 'captured', amount = 10000) {
  const id = `pay_x${RUN}_${rzp.seq++}`;
  rzp.payments.set(id, {
    id,
    order_id: razorpayOrderId,
    amount,
    currency: 'INR',
    status,
    method: 'upi',
    created_at: Math.floor(Date.now() / 1000),
  });
  return id;
}

// ---- Helpers -------------------------------------------------------------
let server;
let baseUrl;
let cafe;
let item;
let waiterToken;
let ownerToken;
let kitchenToken;
let tableSeq = 0;

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function newTable() {
  const qrToken = crypto.randomBytes(24).toString('hex');
  tableSeq += 1;
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: `E${tableSeq}`,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { table, qrToken };
}

async function place(qrToken, extra = {}) {
  const res = await api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: String(item.id), quantity: 1 }],
      ...extra,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { order, trackingToken } = res.body.data;
  return {
    number: order.orderNumber,
    act: (action, body) =>
      api(`/api/public/${cafe.slug}/orders/${order.orderNumber}${action}`, {
        method: 'POST',
        token: trackingToken,
        body,
      }),
    track: () =>
      api(`/api/public/${cafe.slug}/orders/${order.orderNumber}`, { token: trackingToken }),
    db: () => prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: order.orderNumber } }),
  };
}

async function placeOnline() {
  const { table, qrToken } = await newTable();
  const order = await place(qrToken, { paymentMethod: 'razorpay' });
  const start = await order.act('/payment/razorpay');
  assert.equal(start.status, 201, JSON.stringify(start.body));
  return { ...order, table, qrToken, rzpOrderId: start.body.data.razorpayOrderId };
}

function verifyBody(rzpOrderId, paymentId) {
  return {
    razorpay_order_id: rzpOrderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: crypto
      .createHmac('sha256', CONFIG.keySecret)
      .update(`${rzpOrderId}|${paymentId}`)
      .digest('hex'),
  };
}

const setStatus = (order, status) =>
  prisma.order.updateMany({ where: { cafeId: cafe.id, orderNumber: order.number }, data: { status } });

const age = (order, minutes) =>
  prisma.order.updateMany({
    where: { cafeId: cafe.id, orderNumber: order.number },
    data: { createdAt: new Date(Date.now() - minutes * MINUTE) },
  });

const adminStatus = (order, status, reason) =>
  api(`/api/admin/orders/${order.number}/status`, {
    method: 'PATCH',
    token: ownerToken,
    body: { status, reason },
  });

before(async () => {
  const env = getEnv();
  await connectDB(env.databaseUrl);

  const ts = Date.now();
  cafe = await prisma.cafe.create({
    data: {
      name: 'Experience Cafe',
      slug: `experience-${ts}`,
      contactEmail: `x-${ts}@cafeflow.local`,
      status: 'Active',
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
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

  const app = createApp({ nodeEnv: 'test', ...gatewayOptions });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const login = async (role) => {
    const email = `${role}-x-${ts}@cafeflow.local`;
    await prisma.user.create({
      data: {
        name: `Test ${role}`,
        email,
        passwordHash,
        role,
        cafeId: cafe.id,
        status: role === 'waiter' ? 'On shift' : 'Active',
      },
    });
    const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data?.token || res.body.token;
  };
  waiterToken = await login('waiter');
  ownerToken = await login('owner');
  kitchenToken = await login('kitchen');
});

test('kitchen rejecting a paid order as out of stock refunds it and sells the dish out', async () => {
  const order = await placeOnline();
  const paymentId = payAtRazorpay(order.rzpOrderId);
  const verify = await order.act('/payment/verify', verifyBody(order.rzpOrderId, paymentId));
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  const refundsBefore = rzp.refunds.length;

  const rejected = await api(`/api/kitchen/orders/${order.number}/reject`, {
    method: 'PATCH',
    token: kitchenToken,
    body: { reason: 'out_of_stock', outOfStockItemIds: [String(item.id)] },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal(rzp.refunds.length, refundsBefore + 1, 'the online payment is refunded');
  assert.equal((await order.db()).paymentStatus, 'Refunded');
  assert.deepEqual((await order.track()).body.data.order.rejection.outOfStockItems, ['Toast']);
  assert.equal((await prisma.menuItem.findUnique({ where: { id: item.id } })).availability, 'Sold out');

  await prisma.menuItem.update({ where: { id: item.id }, data: { availability: 'Available', soldOutReason: '' } });
});

test('a customer cancel gives counted portions back', async () => {
  await prisma.menuItem.update({ where: { id: item.id }, data: { stockQuantity: 3 } });
  const { qrToken } = await newTable();
  const order = await place(qrToken);
  assert.equal((await prisma.menuItem.findUnique({ where: { id: item.id } })).stockQuantity, 2);

  const cancelled = await order.act('/cancel');
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal((await prisma.menuItem.findUnique({ where: { id: item.id } })).stockQuantity, 3);

  await prisma.menuItem.update({ where: { id: item.id }, data: { stockQuantity: null } });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // Remove this run's data: other suites (platform revenue) add up every payment in the database
  if (cafe) {
    const cafeId = cafe.id;
    await prisma.payment.deleteMany({ where: { cafeId } });
    await prisma.order.deleteMany({ where: { cafeId } });
    await prisma.assistanceRequest.deleteMany({ where: { cafeId } });
    await prisma.table.deleteMany({ where: { cafeId } });
    await prisma.menuItem.deleteMany({ where: { cafeId } });
    await prisma.category.deleteMany({ where: { cafeId } });
    await prisma.user.deleteMany({ where: { cafeId } });
    await prisma.cafe.delete({ where: { id: cafeId } });
  }
  await disconnectDB();
});

test('a table is handed to the next open order, then freed', async () => {
  const { table, qrToken } = await newTable();
  const first = await place(qrToken);
  const second = await place(qrToken);

  assert.equal((await second.act('/cancel')).status, 200);
  let fresh = await prisma.table.findUnique({ where: { id: table.id } });
  assert.equal(fresh.status, 'Occupied');
  assert.equal(fresh.activeOrderId, (await first.db()).id);

  assert.equal((await first.act('/cancel')).status, 200);
  fresh = await prisma.table.findUnique({ where: { id: table.id } });
  assert.equal(fresh.status, 'Available');
  assert.equal(fresh.activeOrderId, null);
});

test('one table cannot flood the kitchen', async () => {
  const { table, qrToken } = await newTable();
  const sample = await place(qrToken);
  const s = await sample.db();
  await prisma.order.createMany({
    data: Array.from({ length: MAX_UNSERVED_ORDERS_PER_TABLE - 1 }, (_, i) => ({
      cafeId: s.cafeId,
      tableId: s.tableId,
      tableNumber: s.tableNumber,
      tableSessionId: s.tableSessionId,
      items: s.items,
      subtotalPaise: s.subtotalPaise,
      taxPaise: s.taxPaise,
      totalPaise: s.totalPaise,
      paymentMethod: s.paymentMethod,
      paymentStatus: s.paymentStatus,
      status: s.status,
      orderNumber: 90000 + i,
      idempotencyKey: `flood-${table.id}-${i}`,
      trackingTokenHash: crypto.randomBytes(32).toString('hex'),
    })),
  });
  const res = await api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      idempotencyKey: crypto.randomUUID(),
      items: [{ menuItemId: String(item.id), quantity: 1 }],
    },
  });
  assert.equal(res.status, 409);
});

test('allergies are flagged wherever the customer writes them', async () => {
  for (const text of ['severe nut ALLERGY', 'allergic to milk', 'lactose intolerant', 'मूंगफली से एलर्जी']) {
    assert.ok(mentionsAllergy(text), text);
  }
  for (const text of ['no allergies', 'extra spicy', '']) assert.ok(!mentionsAllergy(text), text);
  assert.ok(mentionsAllergy('no known allergies except allergic to nuts'));

  const { qrToken } = await newTable();
  const inItem = await place(qrToken, {
    items: [
      { menuItemId: String(item.id), quantity: 1, specialInstructions: 'less butter' },
      { menuItemId: String(item.id), quantity: 1, specialInstructions: 'I am allergic to nuts' },
    ],
  });
  const flagged = await inItem.db();
  assert.equal(flagged.noteTag, 'ALLERGY');
  assert.match(flagged.noteText, /allergic to nuts/);

  const ticked = await place(qrToken, { hasAllergy: true });
  assert.equal((await ticked.db()).noteTag, 'ALLERGY');
  const plain = await place(qrToken, { noteText: 'window seat' });
  assert.equal((await plain.db()).noteTag, 'NOTE');

  // A note on one dish is not a note for the whole order; every dish keeps its own
  const perDish = await place(qrToken, {
    items: [
      { menuItemId: String(item.id), quantity: 1, specialInstructions: 'less butter' },
      { menuItemId: String(item.id), quantity: 1, specialInstructions: 'extra hot' },
    ],
  });
  const kept = await perDish.db();
  assert.equal(kept.noteTag, null);
  assert.equal(kept.noteText, '');
  assert.deepEqual(kept.items.map((i) => i.specialInstructions), ['less butter', 'extra hot']);
});

test('opening hours: closed, overnight and unreadable ranges', async () => {
  const at = (iso, hours, preferences = {}) =>
    getCafeOpenState(
      { timezone: 'UTC', businessHours: { weekday: hours, weekend: hours }, preferences },
      new Date(iso)
    );
  const day = '9:00 am – 5:00 pm';
  assert.equal(at('2026-03-04T12:00:00Z', day).canOrder, true);
  assert.equal(at('2026-03-04T20:00:00Z', day).canOrder, false);
  assert.equal(at('2026-03-04T20:00:00Z', day, { acceptOrdersOutsideHours: true }).canOrder, true);
  assert.equal(at('2026-03-04T12:00:00Z', 'Closed').canOrder, false);
  const night = '6:00 pm – 2:00 am';
  assert.equal(at('2026-03-04T23:00:00Z', night).canOrder, true);
  assert.equal(at('2026-03-04T01:00:00Z', night).canOrder, true);
  assert.equal(at('2026-03-04T12:00:00Z', night).canOrder, false);
  assert.equal(at('2026-03-04T12:00:00Z', 'ask us').canOrder, true);

  const { qrToken } = await newTable();
  await prisma.cafe.update({ where: { id: cafe.id }, data: { businessHours: { weekday: 'Closed', weekend: 'Closed' } } });
  const res = await api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      idempotencyKey: crypto.randomUUID(),
      items: [{ menuItemId: String(item.id), quantity: 1 }],
    },
  });
  await prisma.cafe.update({
    where: { id: cafe.id },
    data: { businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' } },
  });
  assert.equal(res.status, 403);
});

test('a payment the browser never reported is found on refresh', async () => {
  const order = await placeOnline();
  assert.equal((await order.act('/payment/refresh')).body.data.paymentState, 'unpaid');
  payAtRazorpay(order.rzpOrderId, 'authorized');
  const res = await order.act('/payment/refresh');
  assert.equal(res.body.data.paymentState, 'paid');
  assert.equal((await order.db()).paymentStatus, 'Paid');
});

test('unpaid online order can move to the counter; a late online payment is not lost', async () => {
  const order = await placeOnline();
  const pending = payAtRazorpay(order.rzpOrderId, 'created');
  assert.equal((await order.act('/payment/counter')).status, 409);

  rzp.payments.get(pending).status = 'failed';
  const res = await order.act('/payment/counter');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.order.paymentMethod, 'pay_at_counter');

  const late = payAtRazorpay(order.rzpOrderId);
  const verify = await order.act('/payment/verify', verifyBody(order.rzpOrderId, late));
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  const fresh = await order.db();
  assert.equal(fresh.paymentMethod, 'razorpay');
  assert.equal(fresh.paymentStatus, 'Paid');
});

test('paying online after paying cash refunds only the online payment', async () => {
  const order = await placeOnline();
  assert.equal((await order.act('/payment/counter')).status, 200);
  await setStatus(order, 'served');
  const complete = await api(`/api/waiter/orders/${order.number}/complete`, {
    method: 'PATCH',
    token: waiterToken,
    body: { paymentCollected: true },
  });
  assert.equal(complete.status, 200, JSON.stringify(complete.body));

  const refundsBefore = rzp.refunds.length;
  const late = payAtRazorpay(order.rzpOrderId);
  assert.equal(
    (await order.act('/payment/verify', verifyBody(order.rzpOrderId, late))).status,
    200
  );
  assert.equal(rzp.refunds.length, refundsBefore + 1);
  const fresh = await order.db();
  assert.equal(fresh.paymentStatus, 'Paid');
  assert.equal(fresh.paymentMethod, 'pay_at_counter');
  assert.equal(fresh.refundStatus, 'processed');
});

test('customer cancel refunds a paid order once, and is refused after the kitchen accepts', async () => {
  const order = await placeOnline();
  const paymentId = payAtRazorpay(order.rzpOrderId);
  const refundsBefore = rzp.refunds.length;
  const results = await Promise.all([order.act('/cancel'), order.act('/cancel')]);
  assert.ok(results.some((r) => r.status === 200));
  await order.act('/cancel');
  assert.equal(rzp.refunds.length, refundsBefore + 1);

  const fresh = await order.db();
  assert.equal(fresh.status, 'cancelled');
  assert.equal(fresh.paymentStatus, 'Refunded');

  // A repeated browser callback must not mark a refunded order as paid again
  await order.act('/payment/verify', verifyBody(order.rzpOrderId, paymentId));
  assert.equal((await order.db()).paymentStatus, 'Refunded');

  const accepted = await placeOnline();
  await setStatus(accepted, 'accepted');
  assert.equal((await accepted.act('/cancel')).status, 409);
});

test('a payment that lands after cancellation is refunded', async () => {
  const order = await placeOnline();
  assert.equal((await order.act('/cancel')).status, 200);
  payAtRazorpay(order.rzpOrderId);
  await runOrderSweep({ gatewayOptions });
  const fresh = await order.db();
  assert.equal(fresh.status, 'cancelled');
  assert.equal(fresh.paymentStatus, 'Refunded');
});

test('failed refunds are visible to the owner and can be retried', async () => {
  const order = await placeOnline();
  payAtRazorpay(order.rzpOrderId);
  await order.act('/payment/refresh');

  rzp.refundMode = 'error';
  const rejected = await adminStatus(order, 'rejected', 'Out of stock');
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal(rejected.body.data.order.refundStatus, 'failed');
  assert.equal((await order.db()).paymentStatus, 'Paid');

  rzp.refundMode = 'processed';
  const retry = await api(`/api/admin/orders/${order.number}/refund`, {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.data.order.refundStatus, 'processed');
  assert.equal(retry.body.data.order.paymentStatus, 'Refunded');
});

test('pending refunds are followed up until Razorpay confirms', async () => {
  const order = await placeOnline();
  payAtRazorpay(order.rzpOrderId);
  rzp.refundMode = 'pending';
  const res = await order.act('/cancel');
  rzp.refundMode = 'processed';
  assert.equal(res.body.data.order.refundStatus, 'pending');
  await runOrderSweep({ gatewayOptions });
  assert.equal((await order.db()).refundStatus, 'processed');
});

test('sweeper expires unpaid orders, but never when Razorpay cannot be reached', async () => {
  const unpaid = await placeOnline();
  const paid = await placeOnline();
  const recent = await placeOnline();
  const tooLate = await placeOnline();
  payAtRazorpay(paid.rzpOrderId);
  payAtRazorpay(tooLate.rzpOrderId);
  await Promise.all([age(unpaid, 25), age(paid, 25), age(tooLate, 240)]);

  rzp.offline = true;
  await runOrderSweep({ gatewayOptions });
  assert.equal((await unpaid.db()).status, 'new');

  rzp.offline = false;
  await runOrderSweep({ gatewayOptions });
  assert.equal((await unpaid.db()).status, 'cancelled');
  assert.equal((await prisma.table.findUnique({ where: { id: unpaid.table.id } })).status, 'Available');
  assert.equal((await paid.db()).status, 'new');
  assert.equal((await paid.db()).paymentStatus, 'Paid');
  assert.equal((await recent.db()).status, 'new');
  assert.equal((await tooLate.db()).status, 'cancelled');
  assert.equal((await tooLate.db()).paymentStatus, 'Refunded');
});

test('waiter can clear a table once everything is served and paid', async () => {
  const { table, qrToken } = await newTable();
  const one = await place(qrToken);
  const two = await place(qrToken);
  const online = await place(qrToken, { paymentMethod: 'razorpay' });
  await api(`/api/public/${cafe.slug}/assistance`, { method: 'POST', body: { qrToken } });
  const clear = (body = {}) =>
    api(`/api/waiter/tables/${table.id}/clear`, { method: 'POST', token: waiterToken, body });

  assert.equal((await clear({ paymentCollected: true })).status, 409);
  await Promise.all([setStatus(one, 'served'), setStatus(two, 'served')]);
  assert.equal((await clear()).status, 409);

  const done = await clear({ paymentCollected: true });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.data.completedOrders, [one.number, two.number]);
  assert.equal((await one.db()).paymentStatus, 'Paid');
  assert.equal((await online.db()).status, 'cancelled');
  assert.equal((await prisma.table.findUnique({ where: { id: table.id } })).status, 'Available');
  assert.equal(await prisma.assistanceRequest.count({ where: { tableId: table.id, status: 'pending' } }), 0);
});

test('new waiter calls stay visible behind many old ones, and can be resolved', async () => {
  const { table, qrToken } = await newTable();
  await prisma.assistanceRequest.createMany({
    data: Array.from({ length: 60 }, (_, i) => ({
      cafeId: cafe.id,
      tableId: table.id,
      tableNumber: table.number,
      status: 'acknowledged',
      acknowledgedAt: new Date(Date.now() - (i % 2 ? 1 : 5) * 60 * MINUTE),
    })),
  });
  const call = await api(`/api/public/${cafe.slug}/assistance`, { method: 'POST', body: { qrToken } });
  const { id } = call.body.data.request;
  const list = await api('/api/waiter/assistance', { token: waiterToken });
  assert.equal(list.body.data.requests[0].id, id);
  assert.equal(list.body.data.pagination.total, 31);

  const resolved = await api(`/api/waiter/assistance/${id}/resolve`, {
    method: 'PATCH',
    token: waiterToken,
  });
  assert.equal(resolved.body.data.request.status, 'resolved');
  const again = await api(`/api/public/${cafe.slug}/assistance`, { method: 'POST', body: { qrToken } });
  assert.equal(again.status, 201);
});

test('limits count per table, so one busy table does not block the next', async () => {
  const a = await newTable();
  const b = await newTable();
  let last;
  for (let i = 0; i < 16; i += 1) {
    last = await api(`/api/public/${cafe.slug}/assistance`, {
      method: 'POST',
      body: { qrToken: a.qrToken },
    });
  }
  assert.equal(last.status, 429);
  const other = await api(`/api/public/${cafe.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: b.qrToken },
  });
  assert.equal(other.status, 201);
});

test('feedback: once per served order, and visible to the owner', async () => {
  const { qrToken } = await newTable();
  const order = await place(qrToken);
  assert.equal((await order.act('/feedback', { rating: 5 })).status, 409);
  await setStatus(order, 'served');
  assert.equal((await order.act('/feedback', { rating: 7 })).status, 400);
  assert.equal((await order.act('/feedback', { rating: 4, comment: 'Lovely' })).status, 200);
  assert.equal((await order.act('/feedback', { rating: 1 })).status, 409);
  assert.equal((await order.track()).body.data.order.feedbackSubmitted, true);

  const summary = await api('/api/admin/feedback', { token: ownerToken });
  assert.equal(summary.body.data.averageRating, 4);
  assert.equal(summary.body.data.recent[0].comment, 'Lovely');
});

test('wait time is the median of real orders, and hidden without enough data', async () => {
  const { getEstimatedWaitMinutes } = await import('../src/services/waitTimeService.js');
  await prisma.order.updateMany({
    where: { cafeId: cafe.id },
    data: { readyAt: null, timestampsByStatus: {} },
  });
  const later = Date.now() + 5 * MINUTE;
  assert.equal(await getEstimatedWaitMinutes(cafe.id, later), null);

  const orders = await prisma.order.findMany({
    where: { cafeId: cafe.id, paymentMethod: 'pay_at_counter' },
    take: 5,
  });
  const waits = [4, 8, 12, 16, 90];
  const base = Date.now() - 100 * MINUTE;
  await Promise.all(
    orders.map((order, i) => {
      const receivedAt = new Date(base);
      const readyAt = new Date(base + waits[i] * MINUTE);
      return prisma.order.update({
        where: { id: order.id },
        data: {
          receivedAt,
          readyAt,
          timestampsByStatus: {
            receivedAt: receivedAt.toISOString(),
            readyAt: readyAt.toISOString(),
          },
        },
      });
    })
  );
  assert.equal(await getEstimatedWaitMinutes(cafe.id, later + 2 * MINUTE), 12);
});
