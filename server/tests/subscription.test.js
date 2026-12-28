import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { io as connectClient } from 'socket.io-client';

import { getEnv } from '../src/config/env.js';
import { currentPolicyVersions } from '../src/utils/policies.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { initSocketServer } from '../src/socket/socketServer.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';
import { ensureDefaultPlans } from '../src/services/subscription/defaultPlans.js';
import { addBillingCycle, computePurchasedPeriod } from '../src/services/subscription/subscriptionHelpers.js';
import { reconcileOpenPayments } from '../src/services/subscription/subscriptionBillingService.js';
import { runSubscriptionJobs } from '../src/services/subscription/subscriptionJobs.js';

const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = 'SubscriptionTest!1';
const stamp = Date.now();
const config = {
  keyId: 'rzp_test_sub_key',
  keySecret: 'mock_sub_secret_not_real',
  webhookSecret: 'mock_sub_webhook_secret_not_real',
  currency: 'INR',
};

// ── Fake Razorpay ────────────────────────────────────────────────────────────
const orders = new Map();
const payments = new Map();
let seq = 0;
const gateway = {
  async createOrder({ amount, currency, receipt, notes }) {
    const order = { id: `order_sub_${stamp}_${++seq}`, amount, currency, receipt, notes };
    orders.set(order.id, order);
    return order;
  },
  async fetchPayment(id) {
    if (!payments.has(id)) throw { statusCode: 401, error: { description: 'bad key' } };
    return payments.get(id);
  },
  async fetchOrderPayments(orderId) {
    return [...payments.values()].filter((p) => p.order_id === orderId);
  },
  async capturePayment(id) {
    const p = { ...payments.get(id), status: 'captured' };
    payments.set(id, p);
    return p;
  },
};
function pay(orderId, overrides = {}) {
  const order = orders.get(orderId);
  const p = {
    id: `pay_sub_${stamp}_${++seq}`,
    order_id: orderId,
    amount: order.amount,
    currency: order.currency,
    status: 'captured',
    method: 'upi',
    ...overrides,
  };
  payments.set(p.id, p);
  return p;
}
const sign = (text, secret) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const checkoutBody = (p) => ({
  razorpay_order_id: p.order_id,
  razorpay_payment_id: p.id,
  razorpay_signature: sign(`${p.order_id}|${p.id}`, config.keySecret),
});

// ── Helpers ──────────────────────────────────────────────────────────────────
let server;
let ioServer;
let baseUrl;
let admin;
let support;
let plans;
const cafeIds = [];
const platformUserIds = [];
const planIds = [];

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data, code: json?.error?.code };
}
const post = (path, token, body = {}) => api(path, { method: 'POST', token, body });

async function webhook(event, entity, eventId = `evt_${stamp}_${++seq}`, extra = {}) {
  const raw = JSON.stringify({ event, payload: { payment: { entity }, ...extra } });
  const res = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': sign(raw, config.webhookSecret),
      'x-razorpay-event-id': eventId,
    },
    body: raw,
  });
  return { status: res.status, body: await res.json(), eventId };
}

async function login(email) {
  const res = await post('/api/auth/login', undefined, { email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.data.token;
}

async function registerCafe(label, email = `${label}-${stamp}@sub.local`) {
  const res = await post('/api/auth/register', undefined, {
    ownerName: `Owner ${label}`,
    email,
    password: PASSWORD,
    cafeName: `Sub ${label}`,
    cafeSlug: `sub-${label}-${stamp}`,
    acceptedPolicies: currentPolicyVersions(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const cafe = await prisma.cafe.findUnique({ where: { slug: `sub-${label}-${stamp}` } });
  cafeIds.push(cafe.id);
  return { cafe, token: res.data.token, email, user: res.data.user };
}

const subOf = (cafe) => prisma.subscription.findUnique({ where: { cafeId: cafe.id } });
/** Ends the period and its 3 grace days (tests/subscriptionGrace.test.js covers the days between). */
const endPeriod = (cafe) =>
  prisma.subscription.update({
    where: { cafeId: cafe.id },
    data: { renewalDate: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000) },
  });
/** 402 once the cafe may not do anything new; 400 (empty dish) while it may. */
const newWork = async (token) => (await post('/api/admin/menu', token, {})).status;

async function buy(token, plan, billingCycle = 'monthly') {
  const order = await post('/api/subscriptions/create-order', token, { planId: plan.id, billingCycle });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  const p = pay(order.data.checkout.razorpayOrderId);
  const res = await post('/api/subscriptions/verify-payment', token, checkoutBody(p));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { payment: p, subscription: res.data.subscription };
}

async function addStaff(cafe, role) {
  const email = `${role}-${cafe.slug}@sub.local`;
  await prisma.user.create({
    data: {
      name: `${role} person`,
      email,
      passwordHash: await User.hashPassword(PASSWORD),
      role,
      cafeId: cafe.id,
      status: 'Active',
    },
  });
  return login(email);
}

async function addMenuAndTable(cafe) {
  const category = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'Coffee', slug: 'coffee', displayOrder: 1, visibility: 'Published' },
  });
  const item = await prisma.menuItem.create({
    data: { cafeId: cafe.id, categoryId: category.id, slug: 'latte', name: 'Latte', pricePaise: 10000, availability: 'Available' },
  });
  const current = await prisma.cafe.findUnique({ where: { id: cafe.id }, select: { preferences: true } });
  await prisma.cafe.update({
    where: { id: cafe.id },
    data: { preferences: { ...(current?.preferences || {}), acceptOrdersOutsideHours: true } },
  });
  const qr = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({
    data: { cafeId: cafe.id, number: '01', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qr) },
  });
  return { item, qr };
}
const placeOrder = (cafe, { item, qr }, key = crypto.randomUUID()) =>
  api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    headers: { 'x-qr-token': qr },
    body: { idempotencyKey: key, paymentMethod: 'pay_at_counter', items: [{ menuItemId: String(item.id), quantity: 1 }] },
  });

before(async () => {
  await connectDB(getEnv().databaseUrl);
  await ensureDefaultPlans();

  const app = createApp({
    corsOrigins: [],
    nodeEnv: 'test',
    razorpayGateway: gateway,
    razorpayConfig: config,
    rateLimitOverrides: { subscriptions: { payments: { max: 1000 } } },
  });
  server = http.createServer(app);
  ioServer = initSocketServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const passwordHash = await User.hashPassword(PASSWORD);
  for (const role of ['super_admin', 'support_admin']) {
    const user = await prisma.user.create({
      data: { name: `Sub ${role}`, email: `${role}-${stamp}@sub.local`, passwordHash, role, cafeId: null, status: 'Active' },
    });
    platformUserIds.push(user.id);
  }
  admin = await login(`super_admin-${stamp}@sub.local`);
  support = await login(`support_admin-${stamp}@sub.local`);
  plans = Object.fromEntries((await api('/api/subscriptions/plans')).data.plans.map((p) => [p.slug, p]));
});

after(async () => {
  const byCafe = { where: { cafeId: { in: cafeIds } } };
  await prisma.$transaction([
    prisma.subscriptionNotification.deleteMany(byCafe),
    prisma.subscriptionPayment.deleteMany(byCafe),
    prisma.invoice.deleteMany(byCafe),
    prisma.subscription.deleteMany(byCafe),
    prisma.order.deleteMany(byCafe),
    prisma.table.deleteMany(byCafe),
    prisma.menuItem.deleteMany(byCafe),
    prisma.category.deleteMany(byCafe),
    prisma.counter.deleteMany(byCafe),
    prisma.securityEvent.deleteMany(byCafe),
    prisma.user.deleteMany(byCafe),
  ]);
  await prisma.$transaction([
    prisma.cafe.deleteMany({ where: { id: { in: cafeIds } } }),
    prisma.user.deleteMany({ where: { id: { in: platformUserIds } } }),
    prisma.securityEvent.deleteMany({ where: { userId: { in: platformUserIds } } }),
    prisma.subscriptionPlan.deleteMany({ where: { id: { in: planIds } } }),
  ]);
  await new Promise((resolve) => ioServer.close(resolve));
  await disconnectDB();
});

// ── Plans + dates ────────────────────────────────────────────────────────────
test('default plans have the requested prices and are created only once', async () => {
  assert.deepEqual(
    ['starter', 'professional', 'enterprise'].map((s) => [plans[s].monthlyPricePaise, plans[s].yearlyPricePaise]),
    [[49900, 499900], [99900, 999900], [199900, 1999900]]
  );
  const level = (slug, key) => plans[slug].entitlements.find((e) => e.key === key).level;
  assert.equal(level('starter', 'sales_reports'), 'basic');
  assert.equal(level('starter', 'priority_support'), 'off');
  assert.equal(level('professional', 'priority_support'), 'on');
  assert.equal(level('enterprise', 'analytics'), 'advanced');
  // Features CafeFlow does not have are not sold
  for (const plan of Object.values(plans)) {
    assert.ok(!plan.entitlements.some((e) => /^ai_|multi_branch/.test(e.key)));
    assert.doesNotMatch(plan.description, /AI|branch/);
  }
  assert.equal(await ensureDefaultPlans(), false);
});

test('billing dates use calendar months and unused value becomes days on a plan switch', () => {
  assert.equal(addBillingCycle(new Date('2027-01-31T10:00:00Z'), 'monthly').toISOString(), '2027-02-28T10:00:00.000Z');
  assert.equal(addBillingCycle(new Date('2028-02-29T10:00:00Z'), 'yearly').toISOString(), '2029-02-28T10:00:00.000Z');

  const now = new Date('2027-03-01T00:00:00Z');
  const sub = {
    status: 'Active', source: 'payment', planId: 'a', billingCycle: 'monthly', terminatedAt: null,
    planSnapshot: { pricePaise: 100000 }, renewalDate: new Date(now.getTime() + 20 * DAY),
  };
  const upgrade = computePurchasedPeriod({ sub, planId: 'b', billingCycle: 'monthly', pricePaise: 200000, now });
  assert.equal(upgrade.creditDays, 10); // 20 days at half the price
  assert.equal(upgrade.periodStart, now);
  const comp = computePurchasedPeriod({
    sub: { ...sub, source: 'complimentary' }, planId: 'b', billingCycle: 'monthly', pricePaise: 200000, now,
  });
  assert.equal(comp.creditDays, 0); // free time is never converted into paid time
});

// ── Trial ────────────────────────────────────────────────────────────────────
test('signup starts exactly one 7-day trial with full access, and logging in again does not restart it', async () => {
  const { cafe, token, email, user } = await registerCafe('trial');
  assert.equal(user.cafe.status, 'Trial');
  const sub = await subOf(cafe);
  assert.equal(sub.status, 'Trial');
  assert.equal(new Date(sub.trial.endsAt).getTime() - new Date(sub.trial.startedAt).getTime(), 7 * DAY);

  const mine = await api('/api/subscriptions/my-subscription', { token });
  assert.equal(mine.data.subscription.statusCode, 'TRIAL');
  assert.equal(mine.data.subscription.daysRemaining, 7);
  for (const path of ['/dashboard', '/menu', '/orders', '/reports/popular-items', '/reports/overview?startDate=' + new Date(Date.now() - 60 * DAY).toISOString().slice(0, 10)]) {
    assert.equal((await api(`/api/admin${path}`, { token })).status, 200, path);
  }

  await login(email);
  await login(email);
  assert.equal((await subOf(cafe)).renewalDate.getTime(), sub.renewalDate.getTime());
  assert.equal(await prisma.subscription.count({ where: { cafeId: cafe.id } }), 1);
  await assert.rejects(
    prisma.subscription.create({
      data: { cafeId: cafe.id, status: 'Trial', startDate: new Date(), renewalDate: new Date() },
    }),
    { code: 'P2002' }
  );
});

test('the same email does not get a second free trial with another cafe', async () => {
  const email = `repeat-${stamp}@sub.local`;
  await registerCafe('first', email);
  const second = await registerCafe('second', email);
  const sub = await subOf(second.cafe);
  assert.equal(sub.status, 'Expired');
  assert.equal(sub.trial?.startedAt ?? null, null);
  const access = await api('/api/subscriptions/access', { token: second.token });
  assert.equal(access.data.hasAccess, false);
  assert.equal(access.data.trialUsed, false);
  assert.equal((await api('/api/admin/dashboard', { token: second.token })).code, 'SUBSCRIPTION_REQUIRED');
});

test('an ended trial blocks new work and new guest orders, but not reading, billing or existing orders', async () => {
  const { cafe, token, email } = await registerCafe('expire');
  const menu = await addMenuAndTable(cafe);
  const kitchen = await addStaff(cafe, 'kitchen');
  const waiter = await addStaff(cafe, 'waiter');
  const manager = await addStaff(cafe, 'manager');
  const key = crypto.randomUUID();
  const earlier = await placeOrder(cafe, menu, key);
  assert.equal(earlier.status, 201, JSON.stringify(earlier.body));
  assert.equal((await api('/api/kitchen/orders', { token: kitchen })).status, 200);
  assert.equal((await api('/api/waiter/tables', { token: waiter })).status, 200);

  // Only the date changes: access must end without waiting for the background job
  await endPeriod(cafe);
  for (const [path, t] of [
    ['/api/admin/dashboard', token], ['/api/admin/menu', token], ['/api/admin/qr-codes', token],
    ['/api/admin/orders', token], ['/api/admin/settings', token], ['/api/admin/reports/overview', manager],
    ['/api/kitchen/orders', kitchen], ['/api/waiter/tables', waiter],
  ]) {
    assert.equal((await api(path, { token: t })).status, 200, path);
  }
  const newDish = await post('/api/admin/menu', token, { name: 'X' });
  assert.equal(newDish.status, 402);
  assert.equal(newDish.code, 'SUBSCRIPTION_REQUIRED');

  const blocked = await placeOrder(cafe, menu);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.code, 'ORDERING_UNAVAILABLE');
  const guestMenu = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(guestMenu.status, 200);
  assert.equal(guestMenu.data.cafe.openState.canOrder, false);
  // A guest who ordered before the end can still see (and retry) that order
  assert.equal((await placeOrder(cafe, menu, key)).status, 200);
  assert.equal(
    (await api(`/api/public/${cafe.slug}/orders/${earlier.data.order.orderNumber}`, { token: earlier.data.trackingToken })).status,
    200
  );

  const freshToken = await login(email);
  for (const path of ['my-subscription', 'payment-history', 'notifications', 'access', 'plans']) {
    assert.equal((await api(`/api/subscriptions/${path}`, { token: freshToken })).status, 200, path);
  }

  await runSubscriptionJobs({ gatewayOptions: { razorpayGateway: gateway, razorpayConfig: config } });
  await runSubscriptionJobs({ gatewayOptions: { razorpayGateway: gateway, razorpayConfig: config } });
  assert.equal((await subOf(cafe)).status, 'Expired');
  assert.equal((await prisma.cafe.findUnique({ where: { id: cafe.id } })).status, 'Past due');
  assert.equal(await prisma.subscriptionNotification.count({ where: { cafeId: cafe.id, type: 'trial_expired' } }), 1);
  // Nothing was deleted
  assert.equal(await prisma.menuItem.count({ where: { cafeId: cafe.id } }), 1);
  assert.equal(await prisma.order.count({ where: { cafeId: cafe.id } }), 1);

  await buy(freshToken, plans.starter);
  assert.equal((await api('/api/admin/dashboard', { token: freshToken })).status, 200);
  assert.equal((await placeOrder(cafe, menu)).status, 201);
});

test('trial reminders are sent once at 3 days and once at 1 day, even when jobs overlap', async () => {
  const { cafe, token } = await registerCafe('remind');
  const count = () => prisma.subscriptionNotification.count({ where: { cafeId: cafe.id, type: 'trial_ending' } });
  const { renewalDate } = await subOf(cafe);
  const run = (daysBefore) =>
    runSubscriptionJobs({
      gatewayOptions: { razorpayGateway: gateway, razorpayConfig: config },
      now: new Date(renewalDate.getTime() - daysBefore * DAY + 1000),
    });
  await run(5);
  assert.equal(await count(), 0);
  await Promise.all([run(3), run(3), run(2)]);
  assert.equal(await count(), 1);
  await Promise.all([run(1), run(1)]);
  assert.equal(await count(), 2);
  const list = await api('/api/subscriptions/notifications', { token });
  assert.ok(list.data.unreadCount >= 2);
  const read = await api('/api/subscriptions/notifications/read', { method: 'PATCH', token, body: {} });
  assert.equal(read.data.unreadCount, 0);
});

test('a cafe from before subscriptions existed gets one trial instead of being locked out', async () => {
  const cafe = await prisma.cafe.create({
    data: { name: 'Old cafe', slug: `sub-old-${stamp}`, contactEmail: 'old@sub.local' },
  });
  cafeIds.push(cafe.id);
  const token = await addStaff(cafe, 'owner');
  const results = await Promise.all([1, 2, 3].map(() => api('/api/admin/dashboard', { token })));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
  assert.equal(await prisma.subscription.count({ where: { cafeId: cafe.id } }), 1);
  await endPeriod(cafe);
  assert.equal(await newWork(token), 402);
});

// ── Payments ─────────────────────────────────────────────────────────────────
test('orders use the server price, ignore a client amount, and reuse an open checkout', async () => {
  const { cafe, token } = await registerCafe('order');
  const res = await post('/api/subscriptions/create-order', token, {
    planId: plans.professional.id, billingCycle: 'yearly', amount: 1, amountPaise: 1, status: 'Active',
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.checkout.amount, 999900);
  assert.equal(res.data.checkout.keyId, config.keyId);
  assert.equal(JSON.stringify(res.body).includes(config.keySecret), false);
  assert.equal(orders.get(res.data.checkout.razorpayOrderId).amount, 999900);
  const saved = await prisma.subscriptionPayment.findFirst({ where: { cafeId: cafe.id } });
  assert.equal(saved.planSnapshot.name, 'Professional');
  assert.equal(saved.status, 'created');

  const again = await post('/api/subscriptions/create-order', token, { planId: plans.professional.id, billingCycle: 'yearly' });
  assert.equal(again.data.checkout.razorpayOrderId, res.data.checkout.razorpayOrderId);

  assert.equal((await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'weekly' })).status, 400);
  assert.equal((await post('/api/subscriptions/create-order', token, { planId: 'nope', billingCycle: 'monthly' })).status, 400);
  // Opening a checkout never changes a running trial
  assert.equal((await subOf(cafe)).status, 'Trial');
});

test('only a valid signature with a matching captured payment activates the plan', async () => {
  const { cafe, token } = await registerCafe('verify');
  await endPeriod(cafe);
  const order = await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' });
  const orderId = order.data.checkout.razorpayOrderId;
  assert.equal((await subOf(cafe)).status, 'Pending');
  assert.equal(await newWork(token), 402);

  const good = pay(orderId);
  const forged = await post('/api/subscriptions/verify-payment', token, { ...checkoutBody(good), razorpay_signature: 'f'.repeat(64) });
  assert.equal(forged.status, 400);
  const cheap = pay(orderId, { amount: 100 });
  assert.equal((await post('/api/subscriptions/verify-payment', token, checkoutBody(cheap))).status, 400);
  const dollars = pay(orderId, { currency: 'USD' });
  assert.equal((await post('/api/subscriptions/verify-payment', token, checkoutBody(dollars))).status, 400);
  // A Razorpay outage must not look like a signed-out session
  const unknown = { id: 'pay_unknown', order_id: orderId };
  assert.equal((await post('/api/subscriptions/verify-payment', token, checkoutBody(unknown))).status, 502);
  assert.equal((await subOf(cafe)).status, 'Pending');
  const declined = pay(orderId, { status: 'failed' });
  const refused = await post('/api/subscriptions/verify-payment', token, checkoutBody(declined));
  assert.equal(refused.data.paymentState, 'failed');
  assert.equal(refused.data.subscription.hasAccess, false);

  const before = Date.now();
  const res = await post('/api/subscriptions/verify-payment', token, checkoutBody(good));
  assert.equal(res.status, 200);
  assert.equal(res.data.subscription.statusCode, 'ACTIVE');
  assert.equal(res.data.subscription.planName, 'Starter');
  const end = new Date(res.data.subscription.expiryDate).getTime();
  assert.ok(end >= addBillingCycle(new Date(before), 'monthly').getTime() - 5000);
  assert.equal((await api('/api/admin/dashboard', { token })).status, 200);

  const paid = await prisma.subscriptionPayment.findFirst({ where: { providerPaymentId: good.id } });
  assert.equal(paid.status, 'captured');
  assert.equal(paid.signatureVerified, true);
  assert.ok(paid.capturedAt && paid.ownerId && paid.subscriptionId);
  assert.equal(await prisma.invoice.count({ where: { cafeId: cafe.id, status: 'Paid', amountPaise: 49900 } }), 1);
});

test('checkout, webhooks and retries reporting one payment at once extend the subscription once', async () => {
  const { cafe, token } = await registerCafe('race');
  await endPeriod(cafe);
  const order = await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' });
  const p = pay(order.data.checkout.razorpayOrderId);
  const eventId = `evt_dup_${stamp}`;
  const results = await Promise.all([
    post('/api/subscriptions/verify-payment', token, checkoutBody(p)),
    post('/api/subscriptions/verify-payment', token, checkoutBody(p)),
    webhook('payment.captured', p, eventId),
    webhook('payment.captured', p, eventId),
    webhook('order.paid', p),
  ]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200], JSON.stringify(results.map((r) => r.body)));
  const sub = await subOf(cafe);
  assert.ok(sub.renewalDate.getTime() < Date.now() + 32 * DAY);
  assert.equal(await prisma.invoice.count({ where: { cafeId: cafe.id } }), 1);
  assert.equal(await prisma.subscriptionNotification.count({ where: { cafeId: cafe.id, type: 'payment_success' } }), 1);

  const replay = await webhook('payment.captured', p, eventId);
  assert.equal(replay.body.duplicate, true);
  // A late failure event cannot undo a paid subscription
  assert.equal((await webhook('payment.failed', { ...p, status: 'failed' })).body.ignoredStaleFailure, true);
  assert.equal((await subOf(cafe)).renewalDate.getTime(), sub.renewalDate.getTime());
  assert.equal((await subOf(cafe)).status, 'Active');
});

test('the webhook alone activates a subscription, and bad webhooks are refused', async () => {
  const { cafe, token } = await registerCafe('hook');
  await endPeriod(cafe);
  const order = await post('/api/subscriptions/create-order', token, { planId: plans.enterprise.id, billingCycle: 'yearly' });
  const p = pay(order.data.checkout.razorpayOrderId);
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: p } } });
  const bad = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'bad', 'x-razorpay-event-id': 'evt_bad' },
    body: raw,
  });
  assert.equal(bad.status, 401);
  assert.equal((await webhook('payment.captured', { ...p, amount: 100 })).status, 400);
  assert.equal((await webhook('payment.captured', { ...p, currency: 'USD' })).status, 400);
  assert.equal((await webhook('payment.authorized', { ...p, status: 'authorized' })).status, 200);
  assert.equal((await subOf(cafe)).status, 'Pending');

  assert.equal((await webhook('payment.captured', p)).status, 200);
  const sub = await subOf(cafe);
  assert.equal(sub.status, 'Active');
  assert.ok(sub.renewalDate.getTime() > Date.now() + 360 * DAY);
});

test('failed and closed checkouts are recorded, give no access, and a retry works', async () => {
  const { cafe, token } = await registerCafe('fail');
  await endPeriod(cafe);
  const order = await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' });
  const orderId = order.data.checkout.razorpayOrderId;
  await webhook('payment.failed', pay(orderId, { status: 'failed', error_code: 'BAD', error_description: 'Card declined' }));
  let sub = await subOf(cafe);
  assert.equal(sub.status, 'Payment failed');
  assert.equal((await api('/api/subscriptions/access', { token })).data.statusCode, 'PAYMENT_FAILED');
  assert.equal(await newWork(token), 402);
  assert.equal(await prisma.subscriptionNotification.count({ where: { cafeId: cafe.id, type: 'payment_failed' } }), 1);

  const second = await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' });
  assert.notEqual(second.data.checkout.razorpayOrderId, orderId);
  const closed = await post('/api/subscriptions/payment-outcome', token, {
    razorpay_order_id: second.data.checkout.razorpayOrderId, outcome: 'cancelled',
  });
  assert.equal(closed.status, 200);
  assert.equal(closed.data.subscription.hasAccess, false);
  // The browser can never report success
  assert.equal(
    (await post('/api/subscriptions/payment-outcome', token, { razorpay_order_id: orderId, outcome: 'captured' })).status,
    400
  );
  const history = await api('/api/subscriptions/payment-history', { token });
  assert.deepEqual(history.data.payments.map((x) => x.status), ['cancelled', 'failed']);

  await buy(token, plans.starter);
  sub = await subOf(cafe);
  assert.equal(sub.status, 'Active');
});

test('a payment made after the browser closed is found by the background check', async () => {
  const { cafe, token } = await registerCafe('reconcile');
  await endPeriod(cafe);
  const order = await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' });
  pay(order.data.checkout.razorpayOrderId, { status: 'authorized' });
  await reconcileOpenPayments({
    gatewayOptions: { razorpayGateway: gateway, razorpayConfig: config },
    now: new Date(Date.now() + 5 * 60 * 1000),
  });
  assert.equal((await subOf(cafe)).status, 'Active');
  assert.equal((await api('/api/admin/dashboard', { token })).status, 200);
});

test('a refund is recorded once and lowers the reported revenue', async () => {
  const { cafe, token } = await registerCafe('refund');
  const { payment } = await buy(token, plans.starter);
  const before = (await api('/api/platform/subscriptions/overview', { token: admin })).data.totalRevenuePaise;
  const entity = { ...payment, amount_refunded: payment.amount };
  const extra = { refund: { entity: { id: 'rfnd_1', payment_id: payment.id, amount: payment.amount } } };
  const first = await webhook('refund.processed', entity, undefined, extra);
  await webhook('refund.processed', entity, first.eventId, extra);
  assert.equal((await prisma.subscriptionPayment.findFirst({ where: { cafeId: cafe.id } })).status, 'refunded');
  assert.equal(await prisma.invoice.count({ where: { cafeId: cafe.id, status: 'Refunded' } }), 1);
  const after = (await api('/api/platform/subscriptions/overview', { token: admin })).data.totalRevenuePaise;
  assert.equal(before - after, 49900);
  const list = await api(`/api/platform/subscriptions/payments?status=refunded&search=${payment.id}`, { token: admin });
  assert.equal(list.data.payments.length, 1);
});

// ── Renewal, cancellation, plan features ─────────────────────────────────────
test('renewing early adds a full period; cancelling keeps access until the period ends', async () => {
  const { cafe, token } = await registerCafe('renew');
  const trialEnd = (await subOf(cafe)).renewalDate;
  assert.equal((await post('/api/subscriptions/cancel', token)).status, 409); // nothing to cancel in a trial
  await buy(token, plans.professional);
  const first = await subOf(cafe);
  assert.equal(first.renewalDate.getTime(), addBillingCycle(trialEnd, 'monthly').getTime()); // trial days are kept

  const order = await post('/api/subscriptions/renew', token);
  assert.equal(order.status, 201);
  assert.equal(order.data.checkout.amount, 99900);
  await post('/api/subscriptions/verify-payment', token, checkoutBody(pay(order.data.checkout.razorpayOrderId)));
  const second = await subOf(cafe);
  assert.equal(second.renewalDate.getTime(), addBillingCycle(first.renewalDate, 'monthly').getTime());

  const cancelled = await post('/api/subscriptions/cancel', token, { reason: 'Closing for winter' });
  assert.equal(cancelled.data.subscription.statusCode, 'CANCELLED');
  assert.equal(cancelled.data.subscription.hasAccess, true);
  assert.equal(cancelled.data.subscription.nextBillingDate, null);
  assert.equal((await api('/api/admin/dashboard', { token })).status, 200);
  assert.equal((await post('/api/subscriptions/cancel', token)).status, 409);
  const sub = await subOf(cafe);
  assert.equal(sub.cancellations.length, 1);
  assert.equal(sub.cancellations[0].reason, 'Closing for winter');

  await endPeriod(cafe);
  assert.equal(await newWork(token), 402);
  await buy(token, plans.professional);
  assert.equal((await subOf(cafe)).status, 'Active');
});

test('plan features and limits are enforced on the server', async () => {
  const { cafe, token } = await registerCafe('features');
  await buy(token, plans.starter);
  const old = new Date(Date.now() - 60 * DAY).toISOString().slice(0, 10);
  assert.equal((await api('/api/admin/reports/overview', { token })).status, 200);
  for (const path of ['/api/admin/reports/popular-items', `/api/admin/reports/overview?startDate=${old}`]) {
    const res = await api(path, { token });
    assert.equal(res.status, 403, path);
    assert.equal(res.code, 'FEATURE_NOT_IN_PLAN');
  }
  await buy(token, plans.professional);
  assert.equal((await api('/api/admin/reports/popular-items', { token })).status, 200);

  const created = await post('/api/platform/subscription-plans', admin, {
    name: `Tiny ${stamp}`, monthlyPricePaise: 10000, yearlyPricePaise: null, limits: { maxTables: 1, maxStaff: 1 },
    entitlements: [{ key: 'kitchen_dashboard', level: 'off' }, { key: 'home_delivery', label: 'Home delivery', level: 'on' }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const tiny = created.data.plan;
  planIds.push(tiny.id);
  assert.ok(tiny.entitlements.some((e) => e.key === 'home_delivery' && e.level === 'on'));
  assert.equal((await post('/api/subscriptions/create-order', token, { planId: tiny.id, billingCycle: 'yearly' })).status, 400);

  const kitchen = await addStaff(cafe, 'kitchen');
  await buy(token, tiny);
  assert.equal((await api('/api/kitchen/orders', { token: kitchen })).code, 'FEATURE_NOT_IN_PLAN');
  await prisma.table.create({
    data: { cafeId: cafe.id, number: '01', seats: 2, area: 'Main floor', qrTokenHash: crypto.randomBytes(8).toString('hex') },
  });
  assert.equal((await post('/api/admin/tables', token, { number: '02', seats: 2 })).code, 'PLAN_LIMIT_REACHED');
  assert.equal(
    (await post('/api/admin/staff/invitations', token, { name: 'A', email: 'a@sub.local', role: 'waiter' })).code,
    'PLAN_LIMIT_REACHED'
  );
});

// ── Isolation + roles ────────────────────────────────────────────────────────
test('cafes cannot see or use each other’s billing, and staff cannot buy or change it', async () => {
  const a = await registerCafe('iso-a');
  const b = await registerCafe('iso-b');
  await buy(a.token, plans.starter);
  const order = await post('/api/subscriptions/create-order', a.token, { planId: plans.starter.id, billingCycle: 'monthly' });
  const p = pay(order.data.checkout.razorpayOrderId);

  assert.equal((await api('/api/subscriptions/payment-history', { token: b.token })).data.payments.length, 0);
  assert.equal((await post('/api/subscriptions/verify-payment', b.token, checkoutBody(p))).status, 404);
  assert.equal(
    (await post('/api/subscriptions/payment-outcome', b.token, { razorpay_order_id: p.order_id, outcome: 'cancelled' })).status,
    404
  );
  assert.equal((await api(`/api/subscriptions/my-subscription?cafeId=${a.cafe.id}`, { token: b.token })).status, 403);

  const manager = await addStaff(a.cafe, 'manager');
  const waiter = await addStaff(a.cafe, 'waiter');
  assert.equal((await api('/api/subscriptions/my-subscription', { token: manager })).status, 200);
  assert.equal((await post('/api/subscriptions/cancel', manager)).status, 403);
  assert.equal((await post('/api/subscriptions/create-order', manager, {})).status, 403);
  assert.equal((await api('/api/subscriptions/payment-history', { token: waiter })).status, 403);
  assert.equal((await api('/api/subscriptions/access', { token: waiter })).status, 200);
  assert.equal((await api('/api/subscriptions/my-subscription')).status, 401);

  // An owner cannot reach any admin control
  const sub = await subOf(b.cafe);
  for (const [method, path] of [
    ['POST', `subscriptions/${sub.id}/extend`], ['POST', `subscriptions/${sub.id}/activate`],
    ['PATCH', `subscriptions/${sub.id}`], ['PATCH', 'subscriptions/settings'], ['GET', 'subscriptions/overview'],
    ['GET', 'subscriptions/payments'], ['DELETE', `subscription-plans/${plans.starter.id}`],
  ]) {
    const body = method === 'GET' ? undefined : { days: 30, reason: 'please' };
    assert.equal((await api(`/api/platform/${path}`, { method, token: b.token, body })).status, 403, path);
    assert.equal((await api(`/api/platform/${path}`, { method, token: support, body })).status, 403, `support ${path}`);
  }
  assert.equal((await subOf(b.cafe)).renewalDate.getTime(), sub.renewalDate.getTime());
});

// ── Super admin ──────────────────────────────────────────────────────────────
test('super admin manages plans; buyers keep the name and price they paid', async () => {
  const made = await post('/api/platform/subscription-plans', admin, {
    name: `Custom ${stamp}`, monthlyPricePaise: 30000, yearlyPricePaise: 300000,
  });
  const plan = made.data.plan;
  planIds.push(plan.id);
  const { cafe, token } = await registerCafe('history');
  await buy(token, plan);

  const patched = await api(`/api/platform/subscription-plans/${plan.id}`, {
    method: 'PATCH', token: admin,
    body: { name: `Renamed ${stamp}`, monthlyPricePaise: 45000, yearlyPricePaise: 450000, description: 'New', entitlements: [{ key: 'analytics', level: 'advanced' }] },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal((await api(`/api/subscriptions/plans/${plan.id}`)).data.plan.monthlyPricePaise, 45000);
  const history = (await api('/api/subscriptions/payment-history', { token })).data.payments[0];
  assert.equal(history.planName, `Custom ${stamp}`);
  assert.equal(history.amountPaise, 30000);
  assert.equal((await subOf(cafe)).planSnapshot.pricePaise, 30000);
  assert.equal(
    (await api(`/api/platform/subscription-plans/${plan.id}`, { method: 'PATCH', token: admin, body: { entitlements: [{ key: 'analytics', level: 'wild' }] } })).status,
    400
  );

  assert.equal((await api(`/api/platform/subscription-plans/${plan.id}`, { method: 'DELETE', token: admin })).status, 409);
  await api(`/api/platform/subscription-plans/${plan.id}/status`, { method: 'PATCH', token: admin, body: { isActive: false } });
  assert.equal((await api('/api/subscriptions/plans')).data.plans.some((p) => p.id === plan.id), false);
  assert.equal((await post('/api/subscriptions/create-order', token, { planId: plan.id, billingCycle: 'monthly' })).status, 404);

  const unused = (await post('/api/platform/subscription-plans', admin, { name: `Unused ${stamp}`, monthlyPricePaise: 1000 })).data.plan;
  assert.equal((await api(`/api/platform/subscription-plans/${unused.id}`, { method: 'DELETE', token: admin })).status, 200);
});

test('manual actions need a reason, change access and are written to the audit log', async () => {
  const { cafe, token } = await registerCafe('manual');
  await endPeriod(cafe);
  const id = String((await subOf(cafe)).id);
  const act = (action, body) => post(`/api/platform/subscriptions/${id}/${action}`, admin, body);
  const dashboard = async () => ((await newWork(token)) === 402 ? 402 : 200);

  assert.equal((await act('extend', { days: 5 })).status, 400);
  assert.equal((await act('extend', { days: 5, reason: 'Goodwill' })).status, 200);
  assert.equal(await dashboard(), 200);
  assert.equal((await subOf(cafe)).status, 'Trial');
  assert.equal((await act('change-plan', { planId: plans.starter.id, reason: 'No plan yet' })).status, 409);

  const active = await act('activate', { planId: plans.enterprise.id, billingCycle: 'yearly', reason: 'Paid by bank transfer' });
  assert.equal(active.data.subscription.planName, 'Enterprise');
  assert.equal((await act('change-plan', { planId: plans.starter.id, reason: 'Asked for it' })).data.subscription.planName, 'Starter');

  assert.equal((await act('suspend', { reason: 'Chargeback' })).status, 200);
  assert.equal(await dashboard(), 402);
  assert.equal((await post('/api/subscriptions/create-order', token, { planId: plans.starter.id, billingCycle: 'monthly' })).status, 403);
  assert.equal((await act('activate', { reason: 'Wrong button' })).status, 409);
  assert.equal((await act('reactivate', { reason: 'Resolved' })).status, 200);
  assert.equal(await dashboard(), 200);

  assert.equal((await act('cancel', { reason: 'Owner asked' })).status, 200);
  assert.equal(await dashboard(), 200);
  assert.equal((await act('cancel', { immediate: true, reason: 'Fraud' })).status, 200);
  assert.equal(await dashboard(), 402);

  const comp = await act('complimentary', { planId: plans.professional.id, days: 30, reason: 'Partner cafe' });
  assert.equal(comp.data.subscription.source, 'complimentary');
  assert.equal(await dashboard(), 200);

  const logs = (await api(`/api/platform/subscriptions/audit-logs?cafeId=${cafe.id}`, { token: admin })).data.logs;
  const fraud = logs.find((l) => l.reason === 'Fraud');
  assert.equal(fraud.action, 'platform.subscription.cancelled');
  assert.equal(fraud.adminId, String(platformUserIds[0]));
  assert.ok(fraud.occurredAt);
  assert.equal(logs.filter((l) => l.action.startsWith('platform.subscription.')).length, 8);
});

test('overview, search, filters and trial length setting', async () => {
  const { cafe, token } = await registerCafe('numbers');
  const read = async () => (await api('/api/platform/subscriptions/overview', { token: admin })).data;
  const before = await read();
  await buy(token, plans.professional, 'yearly');
  const after = await read();
  assert.equal(after.activeSubscriptions - before.activeSubscriptions, 1);
  assert.equal(before.activeTrials - after.activeTrials, 1);
  assert.equal(after.totalRevenuePaise - before.totalRevenuePaise, 999900);
  assert.ok(Math.abs(after.monthlyRecurringRevenuePaise - before.monthlyRecurringRevenuePaise - 999900 / 12) <= 1);

  for (const search of ['Owner numbers', `numbers-${stamp}@sub.local`, `sub-numbers-${stamp}`]) {
    const res = await api(`/api/platform/subscriptions?search=${encodeURIComponent(search)}&status=Active&billingCycle=yearly`, { token: admin });
    assert.deepEqual(res.data.subscriptions.map((s) => s.cafeId), [String(cafe.id)], search);
    assert.equal(res.data.subscriptions[0].ownerName, 'Owner numbers');
    assert.equal(res.data.subscriptions[0].paymentStatus, 'captured');
  }
  assert.equal((await api('/api/platform/subscriptions?search=.*(', { token: admin })).status, 200);

  const set = (body) => api('/api/platform/subscriptions/settings', { method: 'PATCH', token: admin, body });
  assert.equal((await set({ trialDays: 0 })).status, 400);
  assert.equal((await set({ trialDays: 14 })).data.settings.trialDays, 14);
  try {
    const longer = await registerCafe('longer');
    const sub = await subOf(longer.cafe);
    assert.equal(sub.renewalDate.getTime() - sub.startDate.getTime(), 14 * DAY);
  } finally {
    await set({ trialDays: 7 });
  }
});

// ── Realtime ─────────────────────────────────────────────────────────────────
test('connected staff are told when access ends and keep live updates to finish their orders', async () => {
  // Created directly: the signup rate limit (20 per 15 minutes) is already used up by this file
  const cafe = await prisma.cafe.create({
    data: { name: 'Live cafe', slug: `sub-live-${stamp}`, contactEmail: 'live@sub.local' },
  });
  cafeIds.push(cafe.id);
  const token = await addStaff(cafe, 'owner');
  const menu = await addMenuAndTable(cafe);
  const kitchen = await addStaff(cafe, 'kitchen');
  const socket = connectClient(baseUrl, { auth: { token: kitchen }, transports: ['websocket'], reconnection: false });
  const seen = [];
  socket.onAny((event, payload) => seen.push({ event, payload }));
  const until = async (check) => {
    for (let i = 0; i < 100 && !check(); i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.ok(check(), JSON.stringify(seen));
  };
  try {
    await new Promise((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
    });
    const orderEvents = () => seen.filter((s) => s.event === 'kitchen:order_created').length;
    await placeOrder(cafe, menu);
    await until(() => orderEvents() === 1);

    const id = (await subOf(cafe)).id;
    await post(`/api/platform/subscriptions/${id}/suspend`, admin, { reason: 'Realtime test' });
    await until(() => seen.some((s) => s.event === 'subscription:updated' && s.payload.hasAccess === false));
    const rooms = [...(await ioServer.in(`cafe:${cafe.id}:kitchen`).fetchSockets())];
    assert.equal(rooms.length, 1);

    await post(`/api/platform/subscriptions/${id}/reactivate`, admin, { reason: 'Realtime test' });
    await until(() => seen.some((s) => s.event === 'subscription:updated' && s.payload.hasAccess === true));
    await placeOrder(cafe, menu);
    await until(() => orderEvents() === 2);
    assert.equal((await api('/api/subscriptions/access', { token })).data.hasAccess, true);
  } finally {
    socket.disconnect();
  }
});
