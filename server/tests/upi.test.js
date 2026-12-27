// Direct UPI payments: the guest pays the cafe's own UPI ID, gives the UPI reference, and staff
// confirm or reject it. Runs against the seeded demo cafe (npm run seed first) on its own tables.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { setSocketEmitterOverride } from '../src/socket/socketEvents.js';
import {
  getAdminRoom,
  getCustomerMenuRoom,
  getOrderRoom,
  getTableRoom,
  getWaiterRoom,
} from '../src/socket/socketRooms.js';

const PASSWORD = 'CafeFlowDev!2026';
const SLUG = 'willow-and-oak';
const RUN = Date.now().toString().slice(-6);
const ref = (n) => `${RUN}${String(n).padStart(6, '0')}`; // 12 digits, unique per run

let server;
let baseUrl;
let cafe;
let originalCafe;
let item;
const tables = {};
const tokens = {};
const emitted = [];

async function api(path, { method = 'GET', body, token, qrToken } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(qrToken ? { 'x-qr-token': qrToken } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(email) {
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

async function newTable(number) {
  await prisma.table.deleteMany({ where: { cafeId: cafe.id, number } });
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number,
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { table, qrToken };
}

async function place(tableKey, paymentMethod) {
  const { table, qrToken } = tables[tableKey];
  return api(`/api/public/${SLUG}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      tableNumber: table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod,
      items: [{ menuItemId: String(item.id), quantity: 1 }],
    },
  });
}

async function setPreferences(body) {
  const res = await api('/api/admin/settings/preferences', { method: 'PATCH', token: tokens.owner, body });
  return res;
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await prisma.cafe.findUnique({ where: { slug: SLUG } });
  assert.ok(cafe, 'run npm run seed first');
  originalCafe = { preferences: { ...(cafe.preferences || {}) }, upi: { ...(cafe.upi || {}) } };
  item = await prisma.menuItem.findFirst({ where: { cafeId: cafe.id, availability: { not: 'Sold out' } } });

  server = http.createServer(createApp({ nodeEnv: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  tokens.owner = await login('owner@willow-demo.local');
  tokens.waiter = await login('waiter@willow-demo.local');

  tables.advance = await newTable(`8${RUN.slice(-1)}`);
  tables.end = await newTable(`9${RUN.slice(-1)}`);
  tables.other = await newTable(`7${RUN.slice(-1)}`);

  setSocketEmitterOverride((room, event, payload) => emitted.push({ room, event, payload }));
});

after(async () => {
  setSocketEmitterOverride(null);
  const tableIds = Object.values(tables).map((t) => t.table.id);
  await prisma.$transaction([
    prisma.order.deleteMany({ where: { cafeId: cafe.id, tableId: { in: tableIds } } }),
    prisma.upiPayment.deleteMany({ where: { cafeId: cafe.id, tableId: { in: tableIds } } }),
    prisma.table.deleteMany({ where: { id: { in: tableIds } } }),
    prisma.cafe.update({ where: { id: cafe.id }, data: originalCafe }),
  ]);
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. Owner sets the cafe UPI ID; guests see it only when online payment is allowed', async () => {
  assert.equal((await setPreferences({ upi: { enabled: true, vpa: '' } })).status, 400);
  assert.equal((await setPreferences({ upi: { vpa: 'not a upi id' } })).status, 400);

  const saved = await setPreferences({
    paymentMethods: 'both',
    upi: { enabled: true, vpa: ' WillowCafe@OKAXIS ', payeeName: 'Willow & Oak' },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.data.settings.upi, {
    enabled: true,
    vpa: 'willowcafe@okaxis',
    payeeName: 'Willow & Oak',
    qrUrl: '',
  });

  const welcome = await api(`/api/public/${SLUG}/welcome`, { qrToken: tables.advance.qrToken });
  assert.deepEqual(welcome.body.data.cafe.orderingPreferences.upi, {
    vpa: 'willowcafe@okaxis',
    payeeName: 'Willow & Oak',
    qrUrl: '',
  });

  await setPreferences({ paymentMethods: 'counter' });
  const counterOnly = await api(`/api/public/${SLUG}/welcome`, { qrToken: tables.advance.qrToken });
  assert.equal(counterOnly.body.data.cafe.orderingPreferences.upi, null);
  assert.equal((await place('advance', 'upi')).status, 409);
});

test('2. Pay in advance by UPI: order goes to the kitchen, staff confirm the payment', async () => {
  await setPreferences({ payBeforeCooking: true, paymentMethods: 'online' });

  const placed = await place('advance', 'upi');
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const { order, trackingToken } = placed.body.data;
  assert.equal(order.paymentMethod, 'pay_at_counter');
  assert.equal(order.paymentStatus, 'Pending');
  assert.equal(order.upi.status, 'none');

  const claimPath = `/api/public/${SLUG}/orders/${order.orderNumber}/upi`;
  assert.equal((await api(claimPath, { method: 'POST', body: { reference: '12345' }, token: trackingToken })).status, 400);
  assert.equal((await api(claimPath, { method: 'POST', body: { reference: ref(1) } })).status, 401);

  emitted.length = 0;
  const claim = await api(claimPath, { method: 'POST', body: { reference: ref(1) }, token: trackingToken });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  assert.equal(claim.body.data.order.upi.status, 'claimed');
  assert.equal(claim.body.data.upiPayment.amountPaise, order.totalPaise);
  assert.equal(claim.body.data.upiPayment.vpa, 'willowcafe@okaxis');
  assert.ok(emitted.some((e) => e.event === 'upi:claimed' && e.room === getAdminRoom(cafe.id)));
  await new Promise((r) => setTimeout(r, 100)); // waiter routing looks up the table first
  assert.ok(emitted.some((e) => e.event === 'upi:claimed' && e.room === getWaiterRoom(cafe.id)));

  // One open claim at a time
  const again = await api(claimPath, { method: 'POST', body: { reference: ref(2) }, token: trackingToken });
  assert.equal(again.status, 409);

  const list = await api('/api/waiter/upi-payments', { token: tokens.waiter });
  assert.equal(list.status, 200);
  const pending = list.body.data.upiPayments.find((p) => p.reference === ref(1));
  assert.ok(pending, 'waiter sees the payment to check');
  assert.deepEqual(pending.orderNumbers, [order.orderNumber]);

  emitted.length = 0;
  const confirmed = await api(`/api/waiter/upi-payments/${pending.id}/confirm`, { method: 'POST', token: tokens.waiter });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.data.upiPayment.status, 'confirmed');
  assert.ok(confirmed.body.data.upiPayment.decidedByName);

  const fresh = order.id
    ? await prisma.order.findUnique({ where: { id: order.id } })
    : await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: order.orderNumber } });
  assert.equal(fresh.paymentStatus, 'Paid');
  assert.ok(fresh.paidAt);
  assert.equal(fresh.upi.status, 'confirmed');
  assert.ok(
    emitted.some((e) => e.event === 'payment:captured' && e.room === getOrderRoom(cafe.id, order.orderNumber))
  );

  const twice = await api(`/api/waiter/upi-payments/${pending.id}/confirm`, { method: 'POST', token: tokens.waiter });
  assert.equal(twice.status, 409);
});

test('3. Pay the table bill by UPI; a rejected payment can be corrected; a reference pays once', async () => {
  await setPreferences({ payBeforeCooking: false, paymentMethods: 'both' });
  const { qrToken, table } = tables.end;
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await place('end', 'pay_at_counter')).status, 201);
  }

  const bill = await api(`/api/public/${SLUG}/bill`, { qrToken });
  assert.equal(bill.body.data.bill.orders.length, 2);
  assert.equal(bill.body.data.bill.upiPayment, null);
  const total = bill.body.data.bill.totalPaise;

  // The reference already used in test 2 cannot pay again
  const reused = await api(`/api/public/${SLUG}/bill/upi`, { method: 'POST', qrToken, body: { reference: ref(1) } });
  assert.equal(reused.status, 409);

  emitted.length = 0;
  const claim = await api(`/api/public/${SLUG}/bill/upi`, { method: 'POST', qrToken, body: { reference: ref(3) } });
  assert.equal(claim.status, 201, JSON.stringify(claim.body));
  assert.equal(claim.body.data.upiPayment.amountPaise, total);
  assert.equal(claim.body.data.upiPayment.scope, 'bill');
  assert.equal(claim.body.data.bill.upiPayment.status, 'claimed');
  assert.ok(emitted.some((e) => e.event === 'upi:updated' && e.room === getTableRoom(cafe.id, table.number)));

  const id = claim.body.data.upiPayment.id;
  const rejected = await api(`/api/admin/upi-payments/${id}/reject`, {
    method: 'POST',
    token: tokens.owner,
    body: { reason: 'Not in our account' },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  const afterReject = await api(`/api/public/${SLUG}/bill`, { qrToken });
  assert.equal(afterReject.body.data.bill.orders.length, 2, 'orders stay unpaid');
  assert.equal(afterReject.body.data.bill.upiPayment.status, 'rejected');
  assert.equal(afterReject.body.data.bill.upiPayment.rejectReason, 'Not in our account');

  // The guest fixes a typo: the same reference may be sent again after a rejection
  const retry = await api(`/api/public/${SLUG}/bill/upi`, { method: 'POST', qrToken, body: { reference: ref(3) } });
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
  const confirmed = await api(`/api/admin/upi-payments/${retry.body.data.upiPayment.id}/confirm`, {
    method: 'POST',
    token: tokens.owner,
  });
  assert.equal(confirmed.status, 200);

  const paid = await api(`/api/public/${SLUG}/bill`, { qrToken });
  assert.equal(paid.body.data.bill.orders.length, 0);
  const orders = await prisma.order.findMany({ where: { cafeId: cafe.id, tableId: table.id } });
  assert.ok(orders.every((o) => o.paymentStatus === 'Paid' && o.upi.status === 'confirmed'));

  const history = await api('/api/admin/upi-payments?status=confirmed', { token: tokens.owner });
  assert.ok(history.body.data.upiPayments.some((p) => p.id === retry.body.data.upiPayment.id));
});

test('4. Waiters only check payments for their own or unassigned tables', async () => {
  const { qrToken, table } = tables.other;
  assert.equal((await place('other', 'pay_at_counter')).status, 201);
  const claim = await api(`/api/public/${SLUG}/bill/upi`, { method: 'POST', qrToken, body: { reference: ref(4) } });
  assert.equal(claim.status, 201);

  const manager = await prisma.user.findFirst({ where: { email: 'manager@willow-demo.local' } });
  await prisma.table.update({ where: { id: table.id }, data: { assignedWaiterId: manager.id } });

  const list = await api('/api/waiter/upi-payments', { token: tokens.waiter });
  assert.ok(!list.body.data.upiPayments.some((p) => p.id === claim.body.data.upiPayment.id));
  const confirm = await api(`/api/waiter/upi-payments/${claim.body.data.upiPayment.id}/confirm`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(confirm.status, 404);

  // The owner still sees it
  const adminList = await api('/api/admin/upi-payments', { token: tokens.owner });
  assert.ok(adminList.body.data.upiPayments.some((p) => p.id === claim.body.data.upiPayment.id));
});

test('5. UPI turned off: no new claims', async () => {
  await setPreferences({ upi: { enabled: false } });
  const { qrToken } = tables.other;
  await prisma.upiPayment.updateMany({
    where: { cafeId: cafe.id, tableId: tables.other.table.id },
    data: { status: 'rejected', activeReference: null },
  });
  for (const o of await prisma.order.findMany({ where: { tableId: tables.other.table.id } })) {
    await prisma.order.update({ where: { id: o.id }, data: { upi: { ...(o.upi || {}), status: 'rejected' } } });
  }
  const claim = await api(`/api/public/${SLUG}/bill/upi`, { method: 'POST', qrToken, body: { reference: ref(5) } });
  assert.equal(claim.status, 409);
});

test('6. Open guest pages hear about new payment settings; UPI replaces the card checkout', async () => {
  emitted.length = 0;
  const saved = await setPreferences({
    payBeforeCooking: true,
    paymentMethods: 'both',
    upi: { enabled: true, vpa: 'willowcafe@okaxis', payeeName: 'Willow & Oak' },
  });
  assert.equal(saved.status, 200);
  assert.ok(
    emitted.some((e) => e.event === 'cafe:settings_updated' && e.room === getCustomerMenuRoom(cafe.id)),
    'guest pages are told to reload the settings'
  );

  // A page opened before UPI was switched on still offers the card checkout: refused, with a hint
  const card = await place('advance', 'razorpay');
  assert.equal(card.status, 409);
  assert.match(JSON.stringify(card.body), /UPI/);
  const billCard = await api(`/api/public/${SLUG}/bill/payment`, { method: 'POST', qrToken: tables.end.qrToken });
  assert.equal(billCard.status, 409);

  // "Counter or online" keeps both choices: UPI and the counter
  const upiOrder = await place('advance', 'upi');
  const counterOrder = await place('advance', 'pay_at_counter');
  assert.equal(upiOrder.status, 201);
  assert.equal(counterOrder.status, 201);
  // Both are cafe-collected, but only the UPI one shows the guest the UPI panel
  const [upiDoc, counterDoc] = await Promise.all([
    prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: upiOrder.body.data.order.orderNumber } }),
    prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: counterOrder.body.data.order.orderNumber } }),
  ]);
  assert.equal(upiDoc.paymentMethod, 'pay_at_counter');
  assert.equal(upiDoc.upi.chosen, true);
  assert.equal(counterDoc.upi.chosen, false);
});

test('7. The owner can upload the payment QR from their own UPI app; guests get it to scan', async () => {
  // 1x1 PNG
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const upload = await fetch(`${baseUrl}/api/admin/assets?kind=upi_qr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.owner}`, 'Content-Type': 'image/png' },
    body: png,
  });
  assert.equal(upload.status, 201);
  const { asset } = (await upload.json()).data;

  const logo = await prisma.asset.create({
    data: {
      cafeId: cafe.id,
      kind: 'logo',
      contentType: 'image/png',
      size: png.length,
      sha256: crypto.randomBytes(32).toString('hex'),
      data: png,
    },
  });
  assert.equal((await setPreferences({ upi: { qrAssetId: String(logo.id) } })).status, 400, 'only UPI QR images');

  const saved = await setPreferences({ paymentMethods: 'both', upi: { enabled: true, qrAssetId: asset.id } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.settings.upi.qrUrl, `/api/assets/${asset.id}`);
  const welcome = await api(`/api/public/${SLUG}/welcome`, { qrToken: tables.advance.qrToken });
  assert.equal(welcome.body.data.cafe.orderingPreferences.upi.qrUrl, `/api/assets/${asset.id}`);

  const cleared = await setPreferences({ upi: { qrAssetId: null } });
  assert.equal(cleared.body.data.settings.upi.qrUrl, '');
  await prisma.asset.deleteMany({ where: { id: { in: [logo.id, asset.id] } } });
});

test('8. The UPI reference is optional: staff match by amount and time instead', async () => {
  await setPreferences({ payBeforeCooking: true, paymentMethods: 'both', upi: { enabled: true, vpa: 'willowcafe@okaxis' } });
  const claimOne = async () => {
    const placed = await place('advance', 'upi');
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const { order, trackingToken } = placed.body.data;
    const claim = await api(`/api/public/${SLUG}/orders/${order.orderNumber}/upi`, {
      method: 'POST',
      body: {},
      token: trackingToken,
    });
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    return { order, claim: claim.body.data.upiPayment };
  };
  // Two claims without a reference do not clash with each other
  const first = await claimOne();
  const second = await claimOne();
  assert.equal(first.claim.reference, '');
  assert.equal(second.claim.status, 'claimed');

  const list = await api('/api/admin/upi-payments', { token: tokens.owner });
  assert.ok(list.body.data.upiPayments.some((p) => p.id === first.claim.id && p.reference === ''));

  const confirmed = await api(`/api/admin/upi-payments/${first.claim.id}/confirm`, { method: 'POST', token: tokens.owner, body: {} });
  assert.equal(confirmed.status, 200);
  const paid = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: first.order.orderNumber } });
  assert.equal(paid.paymentStatus, 'Paid');
});
