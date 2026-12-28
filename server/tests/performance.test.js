// Guards the speed work: fewer database round trips per request, index-backed counts and lists,
// gzip responses, and the same security and subscription rules on the faster paths.
// Runs against the seeded demo data (npm run seed first).
import './setupTestEnv.js'; // must stay first: query logging is chosen when db.js loads
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { verifyAuthenticatedAccessToken } from '../src/services/authVerificationService.js';
import { getAdminOrderStats } from '../src/services/admin/adminOperationsService.js';
import { getKitchenStats } from '../src/services/kitchenService.js';

const PASSWORD = 'CafeFlowDev!2026';
const SLUG = 'willow-and-oak';

let server;
let baseUrl;
let cafe;
const tokens = {};
let captureQueries = false;
let queries = [];

prisma.$on('query', (event) => {
  if (!captureQueries) return;
  const match = String(event.query || '').match(/\bFROM\s+(?:"public"\.)?"([^"]+)"/i);
  queries.push({
    table: match ? match[1] : 'raw',
    query: event.query,
  });
});

async function api(path, { method = 'GET', token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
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

/** Database queries a request makes. */
async function queriesFor(path, token) {
  queries = [];
  captureQueries = true;
  try {
    const res = await api(path, { token });
    assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.data)}`);
    return queries.slice();
  } finally {
    captureQueries = false;
  }
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await prisma.cafe.findUnique({ where: { slug: SLUG } });
  assert.ok(cafe, 'run npm run seed first');

  server = http.createServer(createApp({ nodeEnv: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  tokens.owner = await login('owner@willow-demo.local');
  tokens.kitchen = await login('kitchen@willow-demo.local');
  tokens.waiter = await login('waiter@willow-demo.local');
});

after(async () => {
  captureQueries = false;
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. A staff request loads user, cafe, subscription and plan in a single auth lookup', async () => {
  const staffQueries = await queriesFor('/api/admin/staff', tokens.owner);
  assert.ok(staffQueries.length > 0, 'captured queries');
  for (const name of ['cafes', 'subscriptions', 'subscription_plans']) {
    assert.ok(
      !staffQueries.some((q) => q.table === name && !q.query.includes('"users"')),
      `no separate ${name} lookup expected: ${staffQueries.map((q) => q.table).join(', ')}`
    );
  }
  assert.equal(staffQueries[0].table, 'users');

  // Services reuse the cafe loaded for this request instead of reading it again
  const statsQueries = await queriesFor('/api/waiter/stats', tokens.waiter);
  assert.ok(
    !statsQueries.some((q) => q.table === 'cafes' && !q.query.includes('"users"')),
    statsQueries.map((q) => q.table).join(', ')
  );
});

test('2. The combined lookup never loads password or invite secrets', async () => {
  const owner = await prisma.user.findFirst({
    where: { email: 'owner@willow-demo.local' },
    select: { id: true, inviteTokenHash: true },
  });
  const beforeHash = owner.inviteTokenHash ?? null;
  await prisma.user.update({
    where: { id: owner.id },
    data: { inviteTokenHash: 'secret-invite-hash' },
  });
  let verified;
  try {
    verified = await verifyAuthenticatedAccessToken(tokens.owner);
  } finally {
    await prisma.user.update({
      where: { id: owner.id },
      data: { inviteTokenHash: beforeHash },
    });
  }
  assert.equal(verified.user.passwordHash, undefined);
  assert.notEqual(verified.user.inviteTokenHash, 'secret-invite-hash');
  assert.equal(verified.user.activeSessions, undefined);
  assert.equal(String(verified.cafe.id), String(cafe.id));
  assert.ok(verified.subscription?.subscription, 'subscription loaded with the user');
});

test('3. An ended subscription still blocks new work on the faster path', async () => {
  const original = await prisma.subscription.findUnique({ where: { cafeId: cafe.id } });
  try {
    await prisma.subscription.update({
      where: { cafeId: cafe.id },
      data: { status: 'Active', renewalDate: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000) },
    });
    const blocked = await api('/api/admin/menu', { method: 'POST', token: tokens.owner });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.data?.code || blocked.data?.error?.code, 'SUBSCRIPTION_REQUIRED');
  } finally {
    await prisma.subscription.update({
      where: { cafeId: cafe.id },
      data: { status: original.status, renewalDate: original.renewalDate },
    });
  }
  const open = await api('/api/admin/staff', { token: tokens.owner });
  assert.equal(open.status, 200);
});

test('4. Order status, history, and completed-today indexes exist in PostgreSQL', async () => {
  const indexRows = await prisma.$queryRaw`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename = 'orders'
  `;
  const defs = indexRows.map((r) => r.indexdef).join('\n');
  assert.match(defs, /\(cafe_id, status, created_at\)/);
  assert.match(defs, /\(cafe_id, created_at, order_number\)/);
  assert.match(defs, /\(cafe_id, status, completed_at\)/);

  const plan = await prisma.$queryRaw`
    EXPLAIN (FORMAT JSON)
    SELECT id, order_number, status
    FROM orders
    WHERE cafe_id = ${cafe.id}::uuid
    ORDER BY created_at DESC, order_number DESC
    LIMIT 15
  `;
  assert.ok(Array.isArray(plan) && plan.length > 0);
});

test('5. Rewritten stats return the same numbers as a plain count', async () => {
  const stats = await getAdminOrderStats({ cafeId: cafe.id });
  const total = await prisma.order.count({ where: { cafeId: cafe.id } });
  const fromStatus = Object.values(stats.byStatus).reduce((a, b) => a + b, 0);
  const fromPayment = Object.values(stats.byPaymentStatus).reduce((a, b) => a + b, 0);
  assert.equal(fromStatus, total);
  assert.equal(fromPayment, total);
  for (const status of Object.keys(stats.byStatus)) {
    assert.equal(stats.byStatus[status], await prisma.order.count({ where: { cafeId: cafe.id, status } }));
  }

  const kitchen = await getKitchenStats({ cafeId: cafe.id });
  assert.equal(
    kitchen.totalActiveOrders,
    kitchen.newOrdersCount + kitchen.acceptedOrdersCount + kitchen.preparingOrdersCount + kitchen.readyOrdersCount
  );
  assert.equal(typeof kitchen.completedTodayCount, 'number');
});

test('6. Guest menu: parallel loading still hides items of hidden categories', async () => {
  const first = await api(`/api/public/${SLUG}/menu`);
  assert.equal(first.status, 200);
  const category = await prisma.category.findFirst({ where: { cafeId: cafe.id, visibility: 'Published' } });
  const itemsInCategory = first.data.data.items.filter((i) => i.categoryId === String(category.id));
  assert.ok(itemsInCategory.length > 0, 'seed has items in the first category');

  await prisma.category.update({ where: { id: category.id }, data: { visibility: 'Hidden' } });
  try {
    const hidden = await api(`/api/public/${SLUG}/menu`);
    assert.ok(!hidden.data.data.categories.some((c) => c.id === String(category.id)));
    assert.ok(!hidden.data.data.items.some((i) => i.categoryId === String(category.id)));
    assert.equal(hidden.data.data.items.length, first.data.data.items.length - itemsInCategory.length);
  } finally {
    await prisma.category.update({ where: { id: category.id }, data: { visibility: 'Published' } });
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
