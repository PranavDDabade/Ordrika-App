// Guards the speed work: fewer database round trips per request, index-backed counts and lists,
// gzip responses, and the same security and subscription rules on the faster paths.
// Runs against the seeded demo data (npm run seed first).
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Cafe } from '../src/models/Cafe.js';
import { Category } from '../src/models/Category.js';
import { Order } from '../src/models/Order.js';
import { Subscription } from '../src/models/Subscription.js';
import { User } from '../src/models/User.js';
import { verifyAuthenticatedAccessToken } from '../src/services/authVerificationService.js';
import { getAdminOrderStats } from '../src/services/admin/adminOperationsService.js';
import { getKitchenStats } from '../src/services/kitchenService.js';

const PASSWORD = 'CafeFlowDev!2026';
const SLUG = 'willow-and-oak';

let server;
let baseUrl;
let cafe;
const tokens = {};
let queries = [];

async function api(path, { token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
}

async function login(email) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(body)}`);
  return body.data.token;
}

/** Database operations a request makes, as "collection.method". */
async function queriesFor(path, token) {
  queries = [];
  const res = await api(path, { token });
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.data)}`);
  return queries.slice();
}

before(async () => {
  await connectDB(getEnv().mongodbUri);
  await Order.createIndexes();
  cafe = await Cafe.findOne({ slug: SLUG });
  assert.ok(cafe, 'run npm run seed first');

  server = http.createServer(createApp({ nodeEnv: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  tokens.owner = await login('owner@willow-demo.local');
  tokens.kitchen = await login('kitchen@willow-demo.local');
  tokens.waiter = await login('waiter@willow-demo.local');

  mongoose.set('debug', (collection, method) => queries.push(`${collection}.${method}`));
});

after(async () => {
  mongoose.set('debug', false);
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. A staff request loads user, cafe, subscription and plan in one round trip', async () => {
  const staffQueries = await queriesFor('/api/admin/staff', tokens.owner);
  assert.equal(staffQueries[0], 'users.aggregate');
  for (const name of ['caves', 'subscriptions', 'subscriptionplans']) {
    assert.ok(
      !staffQueries.some((q) => q.startsWith(`${name}.`)),
      `no separate ${name} lookup expected: ${staffQueries.join(', ')}`
    );
  }
  assert.deepEqual(staffQueries, ['users.aggregate', 'users.find']);

  // Services reuse the cafe loaded for this request instead of reading it again
  const statsQueries = await queriesFor('/api/waiter/stats', tokens.waiter);
  assert.ok(!statsQueries.some((q) => q.startsWith('caves.')), statsQueries.join(', '));
});

test('2. The combined lookup never loads password or invite secrets', async () => {
  const owner = await User.findOne({ email: 'owner@willow-demo.local' }).select('+inviteTokenHash');
  const before = owner.inviteTokenHash ?? null;
  await User.updateOne({ _id: owner._id }, { $set: { inviteTokenHash: 'secret-invite-hash' } });
  let verified;
  try {
    verified = await verifyAuthenticatedAccessToken(tokens.owner);
  } finally {
    await User.updateOne({ _id: owner._id }, { $set: { inviteTokenHash: before } });
  }
  assert.equal(verified.user.passwordHash, undefined);
  assert.notEqual(verified.user.inviteTokenHash, 'secret-invite-hash');
  assert.equal(verified.user.activeSessions, undefined);
  assert.equal(String(verified.cafe._id), String(cafe._id));
  assert.ok(verified.subscription?.subscription, 'subscription loaded with the user');
});

test('3. An ended subscription still blocks staff routes on the faster path', async () => {
  const original = await Subscription.findOne({ cafeId: cafe._id }).lean();
  try {
    await Subscription.updateOne(
      { cafeId: cafe._id },
      { $set: { status: 'Active', renewalDate: new Date(Date.now() - 60 * 1000) } }
    );
    const blocked = await api('/api/admin/staff', { token: tokens.owner });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.data?.code || blocked.data?.error?.code, 'SUBSCRIPTION_REQUIRED');
  } finally {
    await Subscription.updateOne(
      { cafeId: cafe._id },
      { $set: { status: original.status, renewalDate: original.renewalDate } }
    );
  }
  const open = await api('/api/admin/staff', { token: tokens.owner });
  assert.equal(open.status, 200);
});

test('4. Counts and lists use indexes instead of reading every order', async () => {
  // Status counts come from the index alone
  const statsPlan = await Order.aggregate([
    { $match: { cafeId: cafe._id } },
    { $project: { _id: 0, status: 1 } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
    .hint({ cafeId: 1, status: 1, createdAt: -1 })
    .explain('executionStats');
  assert.match(JSON.stringify(statsPlan), /"totalDocsExamined":0/);

  // Newest-first list: no in-memory sort of the whole history
  const listPlan = await Order.find({ cafeId: cafe._id })
    .sort({ createdAt: -1, orderNumber: -1 })
    .limit(15)
    .explain('executionStats');
  const listText = JSON.stringify(listPlan.queryPlanner.winningPlan);
  assert.ok(!listText.includes('"SORT"'), `expected an index-ordered scan: ${listText}`);
  assert.match(listText, /cafeId_1_createdAt_-1_orderNumber_-1/);

  // "Completed today" reads only today's completed orders
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const completedPlan = await Order.find({
    cafeId: cafe._id,
    status: 'completed',
    'timestampsByStatus.completedAt': { $gte: start, $lte: new Date() },
  }).explain('executionStats');
  assert.match(
    JSON.stringify(completedPlan.queryPlanner.winningPlan),
    /cafeId_1_status_1_timestampsByStatus\.completedAt_1/
  );
});

test('5. Rewritten stats return the same numbers as a plain count', async () => {
  const stats = await getAdminOrderStats({ cafeId: cafe._id.toString() });
  const total = await Order.countDocuments({ cafeId: cafe._id });
  const fromStatus = Object.values(stats.byStatus).reduce((a, b) => a + b, 0);
  const fromPayment = Object.values(stats.byPaymentStatus).reduce((a, b) => a + b, 0);
  assert.equal(fromStatus, total);
  assert.equal(fromPayment, total);
  for (const status of Object.keys(stats.byStatus)) {
    assert.equal(stats.byStatus[status], await Order.countDocuments({ cafeId: cafe._id, status }));
  }

  const kitchen = await getKitchenStats({ cafeId: cafe._id.toString() });
  assert.equal(
    kitchen.totalActiveOrders,
    kitchen.newOrdersCount + kitchen.acceptedOrdersCount + kitchen.preparingOrdersCount + kitchen.readyOrdersCount
  );
  assert.equal(typeof kitchen.completedTodayCount, 'number');
});

test('6. Guest menu: parallel loading still hides items of hidden categories', async () => {
  const first = await api(`/api/public/${SLUG}/menu`);
  assert.equal(first.status, 200);
  const category = await Category.findOne({ cafeId: cafe._id, visibility: 'Published' });
  const itemsInCategory = first.data.data.items.filter((i) => i.categoryId === String(category._id));
  assert.ok(itemsInCategory.length > 0, 'seed has items in the first category');

  await Category.updateOne({ _id: category._id }, { $set: { visibility: 'Hidden' } });
  try {
    const hidden = await api(`/api/public/${SLUG}/menu`);
    assert.ok(!hidden.data.data.categories.some((c) => c.id === String(category._id)));
    assert.ok(!hidden.data.data.items.some((i) => i.categoryId === String(category._id)));
    assert.equal(hidden.data.data.items.length, first.data.data.items.length - itemsInCategory.length);
  } finally {
    await Category.updateOne({ _id: category._id }, { $set: { visibility: 'Published' } });
  }
});

test('7. Larger responses are sent gzip-compressed', async () => {
  const res = await api(`/api/public/${SLUG}/menu`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.ok(Array.isArray(res.data.data.items), 'body still decodes');
});

test('8. Dashboard revenue chart hours run in time order', async () => {
  const res = await api('/api/admin/dashboard', { token: tokens.owner });
  assert.equal(res.status, 200);
  const toHour = (bucket) => {
    const [, h, ap] = bucket.match(/^(\d+)(am|pm)$/);
    return (Number(h) % 12) + (ap === 'pm' ? 12 : 0);
  };
  const hours = res.data.data.revenueChart.map((row) => toHour(row.bucket));
  assert.deepEqual(hours, [...hours].sort((a, b) => a - b));
});
