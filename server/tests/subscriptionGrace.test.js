import crypto from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';
import {
  graceDays,
  levelAllowsRequest,
  readAccessLevel,
} from '../src/services/subscription/subscriptionAccessPolicy.js';
import { runSubscriptionJobs } from '../src/services/subscription/subscriptionJobs.js';

dotenv.config();

const PASSWORD = 'grace-Lantern-42';
const DAY = 24 * 60 * 60 * 1000;
const stamp = crypto.randomBytes(4).toString('hex');
const cafeIds = [];
let server;
let baseUrl;

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, code: json.error?.code, message: json.message || json.error?.message };
}

/** A cafe with one table, one dish and a login per role. */
async function makeCafe(name, { source = 'trial', status = 'Trial', trial = true } = {}) {
  const cafe = await prisma.cafe.create({
    data: {
      name,
      slug: `grace-${name}-${stamp}`,
      contactEmail: `${name}@grace.local`,
      preferences: { acceptOrdersOutsideHours: true },
    },
  });
  cafeIds.push(cafe.id);
  const now = new Date();
  await prisma.subscription.create({
    data: {
      cafeId: cafe.id,
      status,
      source,
      startDate: new Date(now.getTime() - 7 * DAY),
      renewalDate: new Date(now.getTime() + 5 * DAY),
      ...(trial ? { trial: { startedAt: now.toISOString(), endsAt: now.toISOString() } } : {}),
    },
  });
  const category = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'Coffee', slug: 'coffee', displayOrder: 1, visibility: 'Published' },
  });
  const item = await prisma.menuItem.create({
    data: { cafeId: cafe.id, categoryId: category.id, slug: 'latte', name: 'Latte', pricePaise: 10000, availability: 'Available' },
  });
  const qr = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: { cafeId: cafe.id, number: '01', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qr) },
  });
  const passwordHash = await User.hashPassword(PASSWORD);
  const tokens = {};
  for (const role of ['owner', 'kitchen', 'waiter']) {
    const email = `${name}-${role}-${stamp}@grace.local`;
    await prisma.user.create({
      data: { name: role, email, passwordHash, role, cafeId: cafe.id, status: 'Active' },
    });
    tokens[role] = (await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).data.token;
  }
  const order = () =>
    api(`/api/public/${cafe.slug}/orders`, {
      method: 'POST',
      headers: { 'x-qr-token': qr },
      body: {
        idempotencyKey: crypto.randomUUID(),
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: item.id, quantity: 1 }],
      },
    });
  return { cafe, item, table, tokens, order };
}

const endedDaysAgo = (cafe, days, data = {}) =>
  prisma.subscription.update({
    where: { cafeId: cafe.id },
    data: { renewalDate: new Date(Date.now() - days * DAY), ...data },
  });
const access = async (token) => (await api('/api/subscriptions/access', { token })).data;

before(async () => {
  await connectDB(getEnv().databaseUrl);
  server = http.createServer(createApp({ corsOrigins: [], nodeEnv: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await prisma.order.deleteMany({ where: { cafeId: { in: cafeIds } } });
  await prisma.table.deleteMany({ where: { cafeId: { in: cafeIds } } });
  await prisma.securityEvent.deleteMany({ where: { cafeId: { in: cafeIds } } });
  await prisma.cafe.deleteMany({ where: { id: { in: cafeIds } } });
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('the access level follows the end date and cannot be stretched', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  const sub = (days, extra = {}) => ({
    status: 'Active',
    source: 'payment',
    renewalDate: new Date(now.getTime() + days * DAY),
    ...extra,
  });
  const level = (days, extra) => readAccessLevel(sub(days, extra), now).level;

  assert.equal(level(1), 'full');
  assert.equal(level(1, { status: 'Trial', source: 'trial', trial: { startedAt: 'x' } }), 'full');
  assert.equal(level(1, { status: 'Cancelled' }), 'full');
  assert.equal(level(-1), 'grace');
  assert.equal(level(0), 'grace');
  assert.equal(level(-2.99), 'grace');
  assert.equal(level(-3), 'finish_only');
  // Starting or failing a payment changes the status, never the grace end
  for (const status of ['Expired', 'Pending', 'Payment failed', 'Past due']) {
    assert.equal(level(-2, { status }), 'grace', status);
    assert.equal(level(-4, { status }), 'finish_only', status);
  }
  assert.deepEqual(readAccessLevel(sub(-2), now).graceEndsAt, new Date(now.getTime() + DAY));
  // Somebody chose to end these, so no extra days
  assert.equal(level(-1, { status: 'Cancelled' }), 'finish_only');
  assert.equal(level(5, { status: 'Suspended' }), 'finish_only');
  assert.equal(level(5, { status: 'Cancelled', terminatedAt: now }), 'finish_only');
  // A second cafe with an email that already used its trial never had access
  assert.equal(level(0, { status: 'Expired', source: 'trial', trial: { startedAt: null } }), 'none');

  assert.equal(graceDays({}), 3);
  assert.equal(graceDays({ SUBSCRIPTION_GRACE_DAYS: '0' }), 0);
  assert.equal(graceDays({ SUBSCRIPTION_GRACE_DAYS: '7' }), 7);
  for (const bad of ['-1', '99', '1.5', 'x']) assert.equal(graceDays({ SUBSCRIPTION_GRACE_DAYS: bad }), 3, bad);
});

test('only finishing routes stay open, and an unknown change is blocked', () => {
  const may = (method, path, level = 'finish_only') => levelAllowsRequest(level, { method, path });
  assert.ok(may('GET', '/api/admin/reports/overview'));
  assert.ok(may('PATCH', '/api/kitchen/orders/12/status'));
  assert.ok(may('POST', '/api/admin/orders/12/refunds'));
  assert.equal(may('POST', '/api/waiter/tables/x/orders'), false);
  assert.equal(may('POST', '/api/admin/counter/orders'), false);
  assert.equal(may('POST', '/api/admin/tables/x/orders'), false);
  assert.equal(may('PATCH', '/api/kitchen/orders/12/status/extra'), false);
  assert.equal(may('POST', '/api/admin/anything-new'), false);
  assert.equal(may('GET', '/api/admin/orders', 'none'), false);
  assert.ok(may('POST', '/api/admin/menu', 'grace'));
});

test('during the grace days everything works, the owner is told once, and jobs do not extend it', async () => {
  const { cafe, tokens, order } = await makeCafe('grace');
  await endedDaysAgo(cafe, 1);
  assert.equal((await order()).status, 201, 'new orders continue');

  await runSubscriptionJobs({});
  const first = await access(tokens.owner);
  assert.equal(first.accessLevel, 'grace');
  assert.equal(first.statusCode, 'GRACE_PERIOD');
  assert.equal(first.hasAccess, true);
  assert.equal(first.graceDaysRemaining, 2);
  await runSubscriptionJobs({});
  assert.equal((await access(tokens.owner)).graceEndsAt, first.graceEndsAt);

  const events = await prisma.securityEvent.findMany({
    where: { cafeId: cafe.id, action: 'subscription.grace_started' },
  });
  assert.equal(events.length, 1);
  const notes = await prisma.subscriptionNotification.findMany({ where: { cafeId: cafe.id, type: 'trial_expired' } });
  assert.equal(notes.length, 1);
  assert.match(notes[0].message, /keeps working until/);
  assert.equal((await order()).status, 201, 'also after the job marked it Expired');
});

test('after the grace days running orders are cooked, served, billed and refunded, but nothing new starts', async () => {
  const { cafe, item, table, tokens, order } = await makeCafe('finish');
  const placed = await order();
  assert.equal(placed.status, 201);
  const n = placed.data.order.orderNumber;
  const other = (await order()).data.order.orderNumber;
  await endedDaysAgo(cafe, 4);
  await runSubscriptionJobs({});
  await runSubscriptionJobs({});

  const seen = await access(tokens.kitchen);
  assert.equal(seen.accessLevel, 'finish_only');
  assert.equal(seen.hasAccess, false);
  assert.equal(seen.openOrders, 2);
  for (const action of ['subscription.expired', 'subscription.grace_ended']) {
    assert.equal(await prisma.securityEvent.count({ where: { cafeId: cafe.id, action } }), 1, action);
  }

  // Kitchen
  assert.equal((await api('/api/kitchen/orders', { token: tokens.kitchen })).status, 200);
  for (const status of ['accepted', 'preparing', 'ready']) {
    const res = await api(`/api/kitchen/orders/${n}/status`, { method: 'PATCH', token: tokens.kitchen, body: { status } });
    assert.equal(res.status, 200, `${status}: ${res.message}`);
  }
  assert.equal(
    (await api(`/api/kitchen/orders/${other}/reject`, { method: 'PATCH', token: tokens.kitchen, body: { reason: 'other', note: 'Kitchen closed' } })).status,
    200
  );
  // Waiter serves, takes the money and closes the order
  const serve = await api(`/api/waiter/orders/${n}/serve`, { method: 'PATCH', token: tokens.waiter });
  assert.equal(serve.status, 200, serve.message);
  const bill = await api(`/api/waiter/orders/${n}/complete`, { method: 'PATCH', token: tokens.waiter, body: { paymentCollected: true, paymentMethod: 'cash' } });
  assert.equal(bill.status, 200, bill.message);
  const saved = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: n } });
  assert.equal(saved.status, 'completed');
  assert.equal(saved.paymentStatus, 'Paid');

  // The owner still reads old records
  for (const path of ['orders', 'reports/overview', 'dashboard', 'settings']) {
    assert.equal((await api(`/api/admin/${path}`, { token: tokens.owner })).status, 200, path);
  }

  // Nothing new
  assert.equal((await order()).code, 'ORDERING_UNAVAILABLE');
  const items = [{ menuItemId: item.id, quantity: 1 }];
  for (const [path, token, body] of [
    [`/api/waiter/tables/${table.id}/orders`, tokens.waiter, { items }],
    ['/api/admin/counter/orders', tokens.owner, { items }],
    ['/api/admin/menu', tokens.owner, { name: 'New dish' }],
    ['/api/admin/coupons', tokens.owner, { code: 'NEW10' }],
    ['/api/admin/staff/invitations', tokens.owner, { email: 'x@grace.local' }],
  ]) {
    const res = await api(path, { method: 'POST', token, body });
    assert.equal(res.status, 402, path);
    assert.equal(res.code, 'SUBSCRIPTION_REQUIRED', path);
  }
});

test('renewing opens everything again, and one cafe never reaches another cafe’s subscription', async () => {
  const a = await makeCafe('renew');
  const b = await makeCafe('stranger');
  await endedDaysAgo(a.cafe, 10, { status: 'Expired', expiredAt: new Date() });
  assert.equal((await a.order()).status, 403);
  // The stranger sees only its own running trial
  assert.equal((await access(b.tokens.owner)).accessLevel, 'full');
  assert.equal((await api('/api/subscriptions/my-subscription', { token: b.tokens.waiter })).status, 403);
  const own = await api('/api/subscriptions/my-subscription', { token: b.tokens.owner });
  const other = await prisma.subscription.findUnique({ where: { cafeId: a.cafe.id } });
  assert.notEqual(own.data.subscription.id, other.id);

  await prisma.subscription.update({
    where: { cafeId: a.cafe.id },
    data: { status: 'Active', source: 'payment', expiredAt: null, renewalDate: new Date(Date.now() + 30 * DAY) },
  });
  assert.equal((await access(a.tokens.owner)).accessLevel, 'full');
  assert.equal((await a.order()).status, 201);
});
