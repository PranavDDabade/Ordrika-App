// Safety net: wrong passwords are limited, staff who lose access are signed out at once, errors are
// logged without private data, the health check is honest, days follow the cafe's clock, and guests
// are not offered an online checkout that is switched off. Uses its own cafes, not the seed data.
process.env.GUEST_ONLINE_PAYMENTS = 'off';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv, validateEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { hashToken, User } from '../src/models/User.js';
import { initSocketServer } from '../src/socket/socketServer.js';
import { redact } from '../src/utils/logger.js';
import {
  FEATURE_CATALOG,
  listEntitlements,
  normalizeEntitlements,
} from '../src/utils/planFeatures.js';
import { getDateBoundsInTimezone } from '../src/utils/timezone.js';

const PASSWORD = 'SafetyCheck!2026';
const RUN = `${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const IST = 5.5 * 60 * 60 * 1000;

let server;
let io;
let baseUrl;
let passwordHash;
let cafe;
let tea;
let owner;
let superAdmin;
const sockets = [];
const servers = [];
let count = 0;

async function api(path, { method = 'GET', body, token, ip, base = baseUrl, headers = {} } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

async function listen(app) {
  const instance = http.createServer(app);
  await new Promise((resolve) => instance.listen(0, '127.0.0.1', resolve));
  servers.push(instance);
  return { instance, base: `http://127.0.0.1:${instance.address().port}` };
}

const makeCafe = (name, data = {}) =>
  prisma.cafe.create({
    data: {
      name,
      slug: `${name.toLowerCase()}-${RUN}`,
      contactEmail: `${name.toLowerCase()}@safety.test`,
      timezone: 'Asia/Kolkata',
      preferences: { acceptOrdersOutsideHours: true, paymentMethods: 'both' },
      ...data,
    },
  });

async function makeUser(role, cafeId = cafe.id) {
  count += 1;
  const email = `${role}-${count}-${RUN}@safety.test`;
  const user = await prisma.user.create({
    data: { name: `Test ${role}`, email, passwordHash, role, cafeId, status: 'Active' },
  });
  return { ...user, token: await signIn(email) };
}

const tryLogin = (email, password, options = {}) =>
  api('/api/auth/login', { method: 'POST', body: { email, password }, ...options });

async function signIn(email) {
  const res = await tryLogin(email, PASSWORD);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

/** Opens a staff screen's live connection. `closed` resolves with the reason once it ends. */
function openScreen(token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    const screen = { socket, orders: 0 };
    screen.closed = new Promise((done) => socket.once('disconnect', done));
    socket.on('kitchen:order_created', () => (screen.orders += 1));
    socket.once('connect', () => resolve(screen));
    socket.once('connect_error', reject);
  });
}

const within = (promise, ms = 2000) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('still open'), ms))]);

async function newTable(cafeId = cafe.id) {
  count += 1;
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId,
      number: `S${count}`,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { ...table, qrToken };
}

async function placeOrder(paymentMethod, { slug = cafe.slug, table, item = tea } = {}) {
  const at = table || (await newTable());
  const joined = await api(`/api/public/${slug}/table-session/join`, {
    method: 'POST',
    headers: { 'x-qr-token': at.qrToken },
    body: { displayName: 'Guest', kind: 'individual' },
  });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  return api(`/api/public/${slug}/orders`, {
    method: 'POST',
    headers: { 'x-table-participant': joined.body.data.participantToken },
    body: {
      qrToken: at.qrToken,
      tableNumber: at.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod,
      items: [{ menuItemId: item.id, quantity: 1 }],
    },
  });
}

async function makeItem(cafeId) {
  const category = await prisma.category.create({ data: { cafeId, name: 'Drinks', slug: 'drinks' } });
  return prisma.menuItem.create({
    data: { cafeId, categoryId: category.id, name: 'Tea', slug: 'tea', pricePaise: 5000 },
  });
}

/** Runs `fn` while collecting what is written to the error log. */
async function captureErrors(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(' '));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return lines.join('\n');
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  const main = await listen(createApp({ corsOrigins: [], nodeEnv: 'test' }));
  server = main.instance;
  baseUrl = main.base;
  io = initSocketServer(server);
  passwordHash = await User.hashPassword(PASSWORD);
  cafe = await makeCafe('Safety');
  tea = await makeItem(cafe.id);
  owner = await makeUser('owner');
  superAdmin = await makeUser('super_admin', null);
});

after(async () => {
  sockets.forEach((socket) => socket.disconnect());
  await new Promise((resolve) => io.close(resolve));
  servers.forEach((instance) => instance.closeAllConnections?.());
  await Promise.all(servers.map((instance) => new Promise((resolve) => instance.close(resolve))));
  await disconnectDB();
});

// ── Wrong passwords ──────────────────────────────────────────────────────────
test('8 wrong passwords pause that email on that network only', async () => {
  const user = await makeUser('waiter');
  const colleague = await makeUser('waiter');
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await tryLogin(user.email, 'wrong')).status, 401);
  }
  const blocked = await tryLogin(user.email.toUpperCase(), PASSWORD);
  assert.equal(blocked.status, 429, 'also refused with the right password and other capitals');
  assert.match(blocked.body.error.message, /Too many wrong passwords/);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);

  assert.equal((await tryLogin(colleague.email, PASSWORD)).status, 200);
  assert.equal((await tryLogin(user.email, PASSWORD, { ip: '203.0.113.9' })).status, 200);
});

test('wrong passwords sent all at once cannot slip past the limit', async () => {
  const user = await makeUser('waiter');
  const statuses = (
    await Promise.all(Array.from({ length: 30 }, () => tryLogin(user.email, 'wrong')))
  ).map((res) => res.status);
  assert.equal(statuses.filter((status) => status === 401).length, 8);
  assert.equal(statuses.filter((status) => status === 429).length, 22);
});

test('correct sign-ins never use up the limit', async () => {
  const user = await makeUser('waiter');
  for (let i = 0; i < 12; i += 1) {
    assert.equal((await tryLogin(user.email, PASSWORD)).status, 200);
  }
});

test('one network trying many emails is paused too', async () => {
  const { base } = await listen(createApp({ rateLimitOverrides: { auth: { loginNetwork: { max: 3 } } } }));
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await tryLogin(`nobody${i}@safety.test`, 'wrong', { base })).status, 401);
  }
  assert.equal((await tryLogin('nobody9@safety.test', 'wrong', { base })).status, 429);
});

test('a password reset ends the pause and closes open screens', async () => {
  const user = await makeUser('kitchen');
  const screen = await openScreen(user.token);
  for (let i = 0; i < 9; i += 1) await tryLogin(user.email, 'wrong');
  assert.equal((await tryLogin(user.email, PASSWORD)).status, 429);

  const resetToken = crypto.randomBytes(32).toString('hex');
  await prisma.user.update({
    where: { id: user.id },
    data: { resetTokenHash: hashToken(resetToken), resetExpiresAt: new Date(Date.now() + 60_000) },
  });
  const reset = await api('/api/auth/reset-password', {
    method: 'POST',
    body: { token: resetToken, password: 'BrandNew!2026' },
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(await within(screen.closed), 'io server disconnect');
  assert.equal((await tryLogin(user.email, 'BrandNew!2026')).status, 200);
});

// ── Signing staff out ────────────────────────────────────────────────────────
test('a suspended kitchen screen is cut off at once; colleagues keep their orders', async () => {
  const leaving = await makeUser('kitchen');
  const staying = await makeUser('kitchen');
  const [closedScreen, openedScreen] = await Promise.all([
    openScreen(leaving.token),
    openScreen(staying.token),
  ]);

  const res = await api(`/api/admin/staff/${leaving.id}/status`, {
    method: 'PATCH',
    token: owner.token,
    body: { status: 'Suspended' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await within(closedScreen.closed), 'io server disconnect');

  assert.equal((await placeOrder('pay_at_counter')).status, 201);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(closedScreen.orders, 0);
  assert.equal(openedScreen.orders, 1);
  assert.equal(openedScreen.socket.connected, true);

  await assert.rejects(openScreen(leaving.token), /suspended/i);
  const me = await api('/api/auth/me', { token: leaving.token });
  assert.equal(me.status, 403);
});

test('a new role closes the old screen; other staff edits do not', async () => {
  const user = await makeUser('kitchen');
  const screen = await openScreen(user.token);
  const edit = (body) =>
    api(`/api/admin/staff/${user.id}`, { method: 'PATCH', token: owner.token, body });

  assert.equal((await edit({ name: 'New Name', role: 'kitchen' })).status, 200);
  assert.equal(await within(screen.closed, 300), 'still open');
  assert.equal((await edit({ role: 'waiter' })).status, 200);
  assert.equal(await within(screen.closed), 'io server disconnect');
});

test('signing out closes that screen; signing out everywhere closes them all', async () => {
  const user = await makeUser('kitchen');
  const tokens = [user.token, await signIn(user.email), await signIn(user.email)];
  const screens = await Promise.all(tokens.map(openScreen));

  await api('/api/auth/logout', { method: 'POST', token: tokens[0], body: {} });
  assert.equal(await within(screens[0].closed), 'io server disconnect');
  assert.equal(await within(screens[1].closed, 300), 'still open');

  await api('/api/auth/logout', { method: 'POST', token: tokens[1], body: { allSessions: true } });
  assert.equal(await within(screens[1].closed), 'io server disconnect');
  assert.equal(await within(screens[2].closed), 'io server disconnect');
});

test('suspending a cafe closes all its screens and no other cafe’s', async () => {
  const closing = await makeCafe('Closing', { status: 'Active' });
  const staff = await Promise.all([makeUser('owner', closing.id), makeUser('kitchen', closing.id)]);
  const screens = await Promise.all(staff.map((user) => openScreen(user.token)));
  const elsewhere = await openScreen(owner.token);

  const res = await api(`/api/platform/cafes/${closing.id}/status`, {
    method: 'PATCH',
    token: superAdmin.token,
    body: { status: 'Suspended', reason: 'Safety test' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  for (const screen of screens) assert.equal(await within(screen.closed), 'io server disconnect');
  assert.equal(elsewhere.socket.connected, true);
});

// ── Error log and health check ───────────────────────────────────────────────
test('an unexpected error is logged with the code the person sees, without private data', async () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const { base } = await listen(
    createApp({
      nodeEnv: 'production',
      configureRoutes: (app) => {
        app.post('/api/boom', () => {
          throw new Error(`Broken for asha@example.com with ${secret}`);
        });
        app.post('/api/boom-db', (_req, _res, next) =>
          prisma.user.create({ data: { email: 'asha@example.com', passwordHash: 'my-hash' } }).catch(next)
        );
        app.get('/api/refused', (_req, _res, next) => {
          const err = new Error('Not allowed.');
          err.statusCode = 403;
          next(err);
        });
      },
    })
  );
  const send = { method: 'POST', base, token: 'my-token', body: { password: 'my-password' } };

  let res;
  let log = await captureErrors(async () => {
    res = await api(`/api/boom?token=my-query`, send);
  });
  assert.equal(res.status, 500);
  assert.equal(res.body.error.message, 'Internal server error');
  assert.match(res.body.error.reference, /^[0-9A-F]{8}$/);
  assert.ok(log.includes(`ref=${res.body.error.reference}`));
  assert.match(log, /POST \/api\/boom /);
  assert.match(log, /safetyNet\.test\.js/, 'shows where it happened');
  for (const hidden of [secret, 'asha@example.com', 'my-query', 'my-token', 'my-password']) {
    assert.ok(!log.includes(hidden), `${hidden} is not in the log`);
  }

  log = await captureErrors(async () => {
    res = await api('/api/boom-db', send);
  });
  assert.equal(res.status, 500);
  assert.match(log, /PrismaClient/);
  assert.match(log, /prisma\.user\.create/);
  for (const hidden of ['asha@example.com', 'my-hash']) assert.ok(!log.includes(hidden), log);

  log = await captureErrors(async () => {
    res = await api('/api/refused', { base });
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.reference, undefined);
  assert.equal(log, '', 'a normal refusal is not an error');
});

test('log text hides database passwords, tokens and emails but keeps ids', () => {
  const id = crypto.randomUUID();
  const text = redact(`postgresql://cafe:pw123@db.host/x Bearer abc.def meera@cafe.in ${id}`);
  assert.equal(text, `postgresql://[hidden]@db.host/x Bearer [hidden] [email] ${id}`);
});

test('the health check fails when the database does not answer', async () => {
  const good = await api('/api/health');
  assert.equal(good.status, 200);
  assert.deepEqual([good.body.ok, good.body.dbState], [true, 'connected']);

  const original = prisma.$queryRaw;
  try {
    prisma.$queryRaw = () => Promise.reject(new Error('gone'));
    const down = await api('/api/health');
    assert.equal(down.status, 503);
    assert.deepEqual([down.body.ok, down.body.dbState], [false, 'disconnected']);

    prisma.$queryRaw = () => new Promise(() => {});
    assert.equal((await api('/api/health')).status, 503, 'a database that hangs counts as down');
  } finally {
    prisma.$queryRaw = original;
  }
  assert.equal((await api('/api/health')).status, 200);
});

// ── The cafe's day ───────────────────────────────────────────────────────────
test('kitchen “completed today” and dates follow the cafe’s clock', async () => {
  const kitchen = await makeUser('kitchen');
  const dayStart = Math.floor((Date.now() + IST) / DAY) * DAY - IST;
  const completeAt = async (time) => {
    const { body } = await placeOrder('pay_at_counter');
    await prisma.order.update({
      where: { cafeId_orderNumber: { cafeId: cafe.id, orderNumber: body.data.order.orderNumber } },
      data: { status: 'completed', completedAt: new Date(time), createdAt: new Date(time) },
    });
    return body.data.order.orderNumber;
  };
  const yesterday = await completeAt(dayStart - 1000);
  const today = await completeAt(dayStart);

  const stats = await api('/api/kitchen/stats', { token: kitchen.token });
  assert.equal(stats.status, 200, JSON.stringify(stats.body));
  assert.equal(stats.body.data.completedTodayCount, 1);

  const date = new Date(dayStart + IST).toISOString().slice(0, 10);
  const history = await api(`/api/kitchen/orders/history?date=${date}`, { token: kitchen.token });
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const numbers = JSON.stringify(history.body.data.orders.map((order) => order.orderNumber));
  assert.ok(numbers.includes(today) && !numbers.includes(yesterday), numbers);

  for (const bad of ['2026-02-30', 'today']) {
    const refused = await api(`/api/kitchen/orders/history?date=${bad}`, { token: kitchen.token });
    assert.equal(refused.status, 400);
  }
  const bounds = getDateBoundsInTimezone('Asia/Kolkata', '2026-12-27');
  assert.equal(bounds.start.toISOString(), '2026-12-26T18:30:00.000Z');
  assert.equal(bounds.end.toISOString(), '2026-12-27T18:29:59.999Z');
});

// ── Plans ────────────────────────────────────────────────────────────────────
test('features that do not exist are gone, also from plans saved with them', () => {
  const unbuilt = ['ai_automation', 'ai_insights', 'multi_branch'];
  const stored = [
    ...unbuilt.map((key) => ({ key, label: key, level: 'on' })),
    { key: 'sales_reports', label: 'Sales reports', level: 'advanced' },
    { key: 'free_setup', label: 'Free setup', level: 'on' },
  ];
  const shown = listEntitlements({ entitlements: stored });
  for (const list of [FEATURE_CATALOG, shown, normalizeEntitlements(stored)]) {
    assert.ok(!list.some((feature) => unbuilt.includes(feature.key)));
  }
  assert.equal(shown.find((f) => f.key === 'sales_reports').level, 'advanced');
  assert.ok(shown.some((f) => f.key === 'free_setup'), 'a platform’s own features stay');
});

// ── Online checkout switched off ─────────────────────────────────────────────
test('without the online checkout guests pay at the counter or to the cafe’s own UPI ID', async () => {
  const guestSettings = async (slug, table) => {
    const res = await api(`/api/public/${slug}/welcome`, { headers: { 'x-qr-token': table.qrToken } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.cafe.orderingPreferences;
  };

  // "Online only" without a UPI ID leaves no online way to pay, so ordering must still work
  const upi = { enabled: true, vpa: 'safety@okaxis', payeeName: 'Safety', qrUrl: '' };
  for (const [name, methods, upiSettings, offered] of [
    ['Onlineonly', 'online', undefined, 'counter'],
    ['Bothnoupi', 'both', undefined, 'counter'],
    ['Upionly', 'online', upi, 'online'],
  ]) {
    const other = await makeCafe(name, {
      preferences: { acceptOrdersOutsideHours: true, paymentMethods: methods, payBeforeCooking: true },
      ...(upiSettings ? { upi: upiSettings } : {}),
    });
    const item = await makeItem(other.id);
    const at = async (paymentMethod) =>
      placeOrder(paymentMethod, { slug: other.slug, table: await newTable(other.id), item });

    const settings = await guestSettings(other.slug, await newTable(other.id));
    assert.equal(settings.paymentMethods, offered, name);
    assert.equal(Boolean(settings.upi), Boolean(upiSettings), name);
    assert.ok((await at('razorpay')).status >= 400, `${name}: no online checkout`);
    assert.equal((await at(upiSettings ? 'upi' : 'pay_at_counter')).status, 201, name);
  }

  const settings = await api('/api/admin/settings', { token: owner.token });
  assert.equal(settings.body.data.settings.onlineCheckoutAvailable, false);
});

test('the online checkout is off unless it is switched on', () => {
  const read = (value) => {
    if (value === undefined) delete process.env.GUEST_ONLINE_PAYMENTS;
    else process.env.GUEST_ONLINE_PAYMENTS = value;
    return validateEnv().guestOnlinePayments;
  };
  try {
    assert.equal(read(undefined), false);
    assert.equal(read('on'), true);
    assert.throws(() => read('yes'), /GUEST_ONLINE_PAYMENTS/);
  } finally {
    process.env.GUEST_ONLINE_PAYMENTS = 'off';
  }
});
