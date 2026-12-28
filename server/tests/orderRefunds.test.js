import crypto from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { normalizePhone } from '../src/services/notificationService.js';
import { sweepOrderRefunds } from '../src/services/orderRefundService.js';

dotenv.config();

const PASSWORD = 'refund-Lantern-42';
const WEBHOOK_SECRET = 'refund_test_webhook_secret';
const stamp = crypto.randomBytes(4).toString('hex');
const cafeIds = [];
let server;
let baseUrl;
let mine;
let other;
let nextNumber = 2000;

// A stand-in for Razorpay: `answer` decides what the next refund call does
let answer = () => ({ status: 'processed' });
const refundCalls = [];
const refundStates = new Map();
let refundedAtGateway = 0;
const gateway = {
  async refundPayment(paymentId, { amount, notes }) {
    refundCalls.push({ paymentId, amount, notes });
    const id = `rfnd_${crypto.randomBytes(6).toString('hex')}`;
    const result = { id, ...answer({ amount }) };
    refundStates.set(id, result.status);
    return result;
  },
  async fetchRefund(_paymentId, id) {
    return { id, status: refundStates.get(id) };
  },
  async fetchPayment() {
    return { amount_refunded: refundedAtGateway };
  },
};
const razorpayError = (statusCode, description) =>
  Object.assign(new Error('gateway'), { statusCode, error: { description } });

async function api(path, { method = 'GET', token, body, headers = {}, raw } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, json, message: json.message || json.error?.message || '' };
}

async function makeCafe(name) {
  const cafe = await prisma.cafe.create({
    data: { name, slug: `refund-${name}-${stamp}`, contactEmail: `${name}@refund.local`, timezone: 'Asia/Kolkata' },
  });
  cafeIds.push(cafe.id);
  const passwordHash = await User.hashPassword(PASSWORD);
  const tokens = {};
  for (const role of ['owner', 'manager', 'kitchen', 'waiter']) {
    const email = `${name}-${role}-${stamp}@refund.local`;
    await prisma.user.create({ data: { name: role, email, passwordHash, role, cafeId: cafe.id, status: 'Active' } });
    tokens[role] = (await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).data.token;
  }
  return { cafe, tokens };
}

/** A finished ₹210 order: ₹200 of food and ₹10 tax. */
async function makeOrder({ online = false, ...data } = {}) {
  nextNumber += 1;
  let order = await prisma.order.create({
    data: {
      cafeId: mine.cafe.id,
      orderNumber: nextNumber,
      orderType: 'takeaway',
      items: [{ nameSnapshot: 'Latte', quantity: 2, unitPricePaise: 10000, lineTotalPaise: 20000, selectedAddOns: [] }],
      subtotalPaise: 20000,
      taxPaise: 1000,
      totalPaise: 21000,
      status: 'completed',
      paymentStatus: 'Paid',
      paidAt: new Date(),
      paymentMethod: online ? 'razorpay' : 'pay_at_counter',
      trackingTokenHash: crypto.randomBytes(32).toString('hex'),
      idempotencyKey: crypto.randomUUID(),
      ...data,
    },
  });
  if (online) {
    const payment = await prisma.payment.create({
      data: {
        cafeId: mine.cafe.id, orderId: order.id, orderNumber: order.orderNumber, amountPaise: 21000,
        providerOrderId: `order_${crypto.randomUUID()}`, providerPaymentId: `pay_${crypto.randomUUID()}`,
        status: 'captured', capturedAt: new Date(), signatureVerified: true,
      },
    });
    order = await prisma.order.update({ where: { id: order.id }, data: { latestPaymentId: payment.id } });
  }
  return order;
}

const refund = (order, body, token = mine.tokens.owner) =>
  api(`/api/admin/orders/${order.orderNumber}/refunds`, {
    method: 'POST',
    token,
    body: { idempotencyKey: crypto.randomUUID(), reason: 'Cold coffee', method: 'cash', ...body },
  });
const paymentOf = (order) => prisma.payment.findUnique({ where: { id: order.latestPaymentId } });
const webhook = (event, entity, eventId = crypto.randomUUID()) => {
  const raw = JSON.stringify({ event, payload: { refund: { entity } } });
  return api('/api/webhooks/razorpay', {
    method: 'POST',
    raw,
    headers: {
      'x-razorpay-signature': crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex'),
      'x-razorpay-event-id': eventId,
    },
  });
};

before(async () => {
  await connectDB(getEnv().databaseUrl);
  const app = createApp({
    corsOrigins: [],
    nodeEnv: 'test',
    razorpayGateway: gateway,
    razorpayConfig: { keyId: 'k', keySecret: 's', webhookSecret: WEBHOOK_SECRET, currency: 'INR' },
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  mine = await makeCafe('mine');
  other = await makeCafe('other');
});

after(async () => {
  await prisma.securityEvent.deleteMany({ where: { cafeId: { in: cafeIds } } });
  await prisma.cafe.deleteMany({ where: { id: { in: cafeIds } } });
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('a counter order can be refunded in parts, never above what was paid, and keeps its history', async () => {
  const order = await makeOrder();
  const first = await refund(order, { amountPaise: 6000, reason: 'One latte was cold' });
  assert.equal(first.status, 200, first.message);
  assert.equal(first.data.order.paymentStatus, 'Partially refunded');
  assert.equal(first.data.order.refundablePaise, 15000);
  assert.equal(first.data.order.totalPaise, 21000, 'the original total stays');
  assert.equal(first.data.order.refunds[0].reason, 'One latte was cold');
  assert.equal(first.data.order.refunds[0].initiatedByName, 'owner');

  const tooMuch = await refund(order, { amountPaise: 15001 });
  assert.equal(tooMuch.status, 409);
  assert.match(tooMuch.message, /150\.00/);

  const rest = await refund(order, { amountPaise: 15000, method: 'upi' });
  assert.equal(rest.data.order.paymentStatus, 'Refunded');
  assert.equal(rest.data.order.refundablePaise, 0);
  assert.equal(rest.data.order.refunds.length, 2);
  assert.equal((await refund(order, { amountPaise: 1 })).status, 409);

  const events = await prisma.securityEvent.findMany({ where: { orderId: order.id, action: 'admin.order.refund_created' } });
  assert.equal(events.length, 2);
  assert.equal(events[0].userName, 'owner');
});

test('repeated and simultaneous requests give the money back once', async () => {
  const order = await makeOrder();
  const idempotencyKey = crypto.randomUUID();
  const same = await Promise.all(Array.from({ length: 6 }, () => refund(order, { amountPaise: 21000, idempotencyKey })));
  assert.deepEqual(same.map((r) => r.status), Array(6).fill(200));
  assert.equal(await prisma.orderRefund.count({ where: { orderId: order.id } }), 1);
  assert.equal((await refund(order, { amountPaise: 100, idempotencyKey })).status, 409, 'a key is for one refund');

  const second = await makeOrder();
  const different = await Promise.all(Array.from({ length: 5 }, () => refund(second, { amountPaise: 15000 })));
  assert.deepEqual(different.map((r) => r.status).sort(), [200, 409, 409, 409, 409]);
});

test('only the owner of the same cafe can refund, and bad input is refused', async () => {
  const order = await makeOrder();
  for (const role of ['manager', 'kitchen', 'waiter']) {
    assert.equal((await refund(order, { amountPaise: 100 }, mine.tokens[role])).status, 403, role);
  }
  assert.equal((await refund(order, { amountPaise: 100 }, null)).status, 401);
  assert.equal((await refund(order, { amountPaise: 100 }, other.tokens.owner)).status, 404);
  for (const amountPaise of [0, -5, 1.5, '100', null, NaN, 1e20]) {
    assert.equal((await refund(order, { amountPaise })).status, 400, String(amountPaise));
  }
  for (const reason of ['', '  ', 'ab', 'x'.repeat(201), 7]) {
    assert.equal((await refund(order, { amountPaise: 100, reason })).status, 400, String(reason));
  }
  assert.equal((await refund(order, { amountPaise: 100, idempotencyKey: 'x' })).status, 400);
  assert.equal((await refund(order, { amountPaise: 100, method: 'razorpay' })).status, 400, 'it was not paid online');
  assert.equal(await prisma.orderRefund.count({ where: { orderId: order.id } }), 0);

  // Orders that can still be cancelled, were cancelled, or were never paid
  for (const data of [{ status: 'preparing' }, { status: 'cancelled' }, { paymentStatus: 'Pending', status: 'served' }]) {
    assert.equal((await refund(await makeOrder(data), { amountPaise: 100 })).status, 409, JSON.stringify(data));
  }
});

test('an online payment is refunded through Razorpay, in parts', async () => {
  const order = await makeOrder({ online: true });
  refundCalls.length = 0;
  answer = () => ({ status: 'processed' });
  const part = await refund(order, { amountPaise: 5000, method: 'razorpay' });
  assert.equal(part.status, 200, part.message);
  assert.equal(part.data.order.paymentStatus, 'Partially refunded');
  assert.equal(refundCalls.length, 1);
  assert.equal(refundCalls[0].amount, 5000);
  let payment = await paymentOf(order);
  assert.equal(payment.status, 'partially_refunded');
  assert.equal(payment.refundedAmountPaise, 5000);
  assert.equal(payment.amountPaise, 21000);

  await refund(order, { amountPaise: 16000, method: 'razorpay' });
  payment = await paymentOf(order);
  assert.equal(payment.status, 'refunded');
  assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus, 'Refunded');
});

test('a part refund before serving keeps the order on the kitchen and waiter screens', async () => {
  const order = await makeOrder({ online: true, status: 'ready', readyAt: new Date() });
  answer = () => ({ status: 'processed' });
  await refund(order, { amountPaise: 5000, method: 'razorpay' });
  const kitchen = await api('/api/kitchen/orders', { token: mine.tokens.kitchen });
  assert.ok(JSON.stringify(kitchen.data).includes(String(order.orderNumber)));
});

test('a pending refund is shown, blocks a second one, and ends with the webhook exactly once', async () => {
  const order = await makeOrder({ online: true });
  answer = () => ({ status: 'pending' });
  const res = await refund(order, { amountPaise: 8000, method: 'razorpay' });
  assert.equal(res.data.order.refundStatus, 'pending');
  assert.equal(res.data.order.paymentStatus, 'Paid', 'not given back yet');
  assert.equal(res.data.order.refunds[0].status, 'pending');
  assert.equal(res.data.order.refundablePaise, 13000);
  assert.equal((await refund(order, { amountPaise: 100, method: 'cash' })).status, 409);

  const saved = await prisma.orderRefund.findFirst({ where: { orderId: order.id } });
  const { providerPaymentId } = await paymentOf(order);
  const entity = { id: saved.providerRefundId, payment_id: providerPaymentId, amount: 8000, status: 'processed' };
  const forged = await api('/api/webhooks/razorpay', {
    method: 'POST', raw: JSON.stringify({ event: 'refund.processed', payload: { refund: { entity } } }),
    headers: { 'x-razorpay-signature': 'f'.repeat(64), 'x-razorpay-event-id': 'forged' },
  });
  assert.equal(forged.status, 401);
  assert.equal((await webhook('refund.processed', { ...entity, amount: 1 })).status, 200);
  assert.equal((await prisma.orderRefund.findUnique({ where: { id: saved.id } })).status, 'pending', 'wrong amount ignored');

  await Promise.all([1, 2, 3].map(() => webhook('refund.processed', entity)));
  await webhook('refund.failed', entity);
  const done = await prisma.order.findUnique({ where: { id: order.id } });
  assert.equal(done.paymentStatus, 'Partially refunded');
  assert.equal(done.refundStatus, 'processed');
  assert.equal(await prisma.securityEvent.count({ where: { orderId: order.id, action: 'admin.order.refund_processed' } }), 1);
});

test('a refused refund changes nothing, and one without an answer is checked before trying again', async () => {
  const order = await makeOrder({ online: true });
  answer = () => {
    throw razorpayError(400, 'Your account does not have enough balance');
  };
  const refused = await refund(order, { amountPaise: 21000, method: 'razorpay' });
  assert.equal(refused.status, 200);
  assert.equal(refused.data.order.refundStatus, 'failed');
  assert.equal(refused.data.order.paymentStatus, 'Paid');
  assert.match(refused.data.order.refunds[0].failureReason, /enough balance/);
  assert.equal(refused.data.order.refundablePaise, 21000);

  // The connection broke: it may have worked, so nothing is assumed
  answer = () => {
    throw new Error('socket hang up');
  };
  const silent = await refund(order, { amountPaise: 21000, method: 'razorpay' });
  assert.equal(silent.data.order.refundStatus, 'pending');
  refundedAtGateway = 21000;
  await sweepOrderRefunds({ razorpayGateway: gateway, now: new Date(Date.now() + 3 * 60 * 1000) });
  assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus, 'Refunded');

  const second = await makeOrder({ online: true });
  refundedAtGateway = 0;
  await refund(second, { amountPaise: 1000, method: 'razorpay' });
  await sweepOrderRefunds({ razorpayGateway: gateway, now: new Date(Date.now() + 3 * 60 * 1000) });
  assert.equal((await prisma.order.findUnique({ where: { id: second.id } })).refundStatus, 'pending');
  await sweepOrderRefunds({ razorpayGateway: gateway, now: new Date(Date.now() + 20 * 60 * 1000) });
  assert.equal((await prisma.order.findUnique({ where: { id: second.id } })).refundStatus, 'failed');
  answer = () => ({ status: 'processed' });
  assert.equal((await refund(second, { amountPaise: 1000, method: 'razorpay' })).data.order.refundStatus, 'processed');
});

test('a full refund takes the loyalty points back once', async () => {
  const phone = normalizePhone('+919876500001');
  await prisma.loyaltyAccount.create({ data: { cafeId: mine.cafe.id, phone, pointsBalance: 15, lifetimePoints: 15 } });
  const order = await makeOrder({ customerDetails: { name: 'Asha', phone }, loyaltyPointsEarned: 10 });
  await refund(order, { amountPaise: 1000 });
  const points = async () => (await prisma.loyaltyAccount.findFirst({ where: { cafeId: mine.cafe.id, phone } })).pointsBalance;
  assert.equal(await points(), 15);
  await refund(order, { amountPaise: 20000 });
  assert.equal(await points(), 5);
});

test('reports show the original sale, the refunds and what is left', async () => {
  const { cafe, tokens } = await makeCafe('report');
  const saved = mine;
  mine = { cafe, tokens };
  try {
    const orders = [await makeOrder(), await makeOrder(), await makeOrder({ online: true }), await makeOrder()];
    await makeOrder({ status: 'cancelled', paymentStatus: 'Refunded' });
    answer = () => ({ status: 'processed' });
    await refund(orders[0], { amountPaise: 21000 });
    await refund(orders[1], { amountPaise: 1000, method: 'correction', reason: 'Typed the wrong amount' });
    await refund(orders[2], { amountPaise: 5000, method: 'razorpay' });

    const report = (await api('/api/admin/reports/overview', { token: tokens.owner })).data;
    assert.deepEqual(
      [report.summary.grossSalesPaise, report.summary.refundedPaise, report.summary.netSalesPaise],
      [84000, 27000, 57000]
    );
    assert.equal(report.summary.refundedOrdersCount, 3);
    assert.equal(report.summary.ordersCount, 4);
    assert.equal(report.dailyBreakdown[0].refundedPaise, 27000);
    assert.equal(report.dailyBreakdown[0].netSalesPaise, 57000);
    const revenue = (await api('/api/admin/reports/revenue', { token: tokens.owner })).data;
    assert.equal(revenue.totalRevenuePaise, 57000);
    assert.equal((await api('/api/admin/dashboard', { token: tokens.owner })).data.todaysRevenuePaise, 57000);
    const csv = await fetch(`${baseUrl}/api/admin/reports/overview?format=csv`, {
      headers: { authorization: `Bearer ${tokens.owner}` },
    }).then((r) => r.text());
    assert.match(csv, /refundedInr,270\.00/);
  } finally {
    mine = saved;
  }
});
