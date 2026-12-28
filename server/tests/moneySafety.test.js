// Records and money: tables keep their history, unpaid bills cannot disappear, only paid orders are
// sales, and money given back is recorded. Uses its own cafes, so it needs no seed data.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';

const PASSWORD = 'MoneyCheck!2026';
const RUN = `${Date.now()}`;
const PRICE = 10000;

let server;
let baseUrl;
let cafe;
let otherCafe;
let tea;
const tokens = {};
let tableCount = 0;
let upiCount = 0;

async function api(path, { method = 'GET', body, token, qrToken, participant, raw = false } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(qrToken ? { 'x-qr-token': qrToken } : {}),
      ...(participant ? { 'x-table-participant': participant } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function makeCafe(name) {
  return prisma.cafe.create({
    data: {
      name,
      slug: `${name.toLowerCase()}-${RUN}`,
      contactEmail: `${name.toLowerCase()}@money.test`,
      preferences: { acceptOrdersOutsideHours: true, paymentMethods: 'both' },
      upi: { enabled: true, vpa: 'moneycheck@okaxis', payeeName: name, qrUrl: '' },
    },
  });
}

async function makeStaff(cafeId, role) {
  const email = `${role}-${cafeId.slice(0, 8)}@money.test`;
  await prisma.user.create({
    data: {
      name: `Test ${role}`,
      email,
      passwordHash: await User.hashPassword(PASSWORD),
      role,
      cafeId,
      status: 'Active',
    },
  });
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

async function newTable() {
  tableCount += 1;
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: `M${tableCount}`,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { ...table, qrToken };
}

/** A guest joins the table with their own bill; their orders then belong to that bill. */
async function joinTable(table) {
  const res = await api(`/api/public/${cafe.slug}/table-session/join`, {
    method: 'POST',
    qrToken: table.qrToken,
    body: { displayName: 'Guest', kind: 'individual' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return {
    ...table,
    participant: res.body.data.participantToken,
    partyId: res.body.data.session.billingParty.id,
  };
}

const payParty = (table, body) =>
  api(`/api/waiter/tables/${table.id}/parties/${table.partyId}/pay`, {
    method: 'POST',
    token: tokens.waiter,
    body,
  });

const placeRaw = (table, paymentMethod = 'pay_at_counter') =>
  api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    participant: table.participant,
    body: {
      qrToken: table.qrToken,
      tableNumber: table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod,
      items: [{ menuItemId: tea.id, quantity: 1 }],
    },
  });

async function place(table, paymentMethod) {
  const res = await placeRaw(table, paymentMethod);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { number: res.body.data.order.orderNumber, trackingToken: res.body.data.trackingToken };
}

async function serve(number) {
  for (const status of ['accepted', 'preparing', 'ready']) {
    const res = await api(`/api/kitchen/orders/${number}/status`, {
      method: 'PATCH',
      token: tokens.kitchen,
      body: { status },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  const served = await api(`/api/waiter/orders/${number}/serve`, {
    method: 'PATCH',
    token: tokens.waiter,
    body: {},
  });
  assert.equal(served.status, 200, JSON.stringify(served.body));
}

async function placeServed(table) {
  const { number } = await place(table);
  await serve(number);
  return number;
}

const waiterComplete = (number, body) =>
  api(`/api/waiter/orders/${number}/complete`, { method: 'PATCH', token: tokens.waiter, body });
const ownerStatus = (number, body, token = tokens.owner) =>
  api(`/api/admin/orders/${number}/status`, { method: 'PATCH', token, body });
const clear = (table, body = {}) =>
  api(`/api/waiter/tables/${table.id}/clear`, { method: 'POST', token: tokens.waiter, body });
const removeTable = (table, token = tokens.owner) =>
  api(`/api/admin/tables/${table.id}`, { method: 'DELETE', token });
const giveBack = (number, body, token = tokens.owner) =>
  api(`/api/admin/orders/${number}/counter-refund`, { method: 'POST', token, body });
const orderRow = (number) =>
  prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cafe.id, orderNumber: number } },
    include: { counterPayments: { orderBy: { createdAt: 'asc' } } },
  });
const tableRow = (table) => prisma.table.findUnique({ where: { id: table.id } });
const openSessions = (table) =>
  prisma.tableSession.count({ where: { tableId: table.id, isOpen: true } });

async function salesPaise() {
  const res = await api('/api/admin/dashboard', { token: tokens.owner });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body.data || res.body).todaysRevenuePaise;
}

async function claimUpi({ number, trackingToken }) {
  upiCount += 1;
  const res = await api(`/api/public/${cafe.slug}/orders/${number}/upi`, {
    method: 'POST',
    token: trackingToken,
    body: { reference: `${RUN.slice(-9)}${String(upiCount).padStart(3, '0')}` },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.upiPayment.id;
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  server = http.createServer(createApp({ nodeEnv: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cafe = await makeCafe('Money');
  otherCafe = await makeCafe('Other');
  const category = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'All', slug: 'all', displayOrder: 1, visibility: 'Published' },
  });
  tea = await prisma.menuItem.create({
    data: { cafeId: cafe.id, categoryId: category.id, slug: 'tea', name: 'Tea', pricePaise: PRICE },
  });
  for (const role of ['owner', 'manager', 'kitchen', 'waiter']) {
    tokens[role] = await makeStaff(cafe.id, role);
  }
  tokens.otherOwner = await makeStaff(otherCafe.id, 'owner');
});

after(async () => {
  const cafeId = { in: [cafe?.id, otherCafe?.id].filter(Boolean) };
  await prisma.securityEvent.deleteMany({ where: { cafeId } });
  await prisma.order.deleteMany({ where: { cafeId } });
  await prisma.cafe.deleteMany({ where: { id: cafeId } });
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. Removing a table keeps its orders, payments and sales, and frees its number', async () => {
  const table = await newTable();
  const number = await placeServed(table);
  assert.equal((await removeTable(table)).status, 409, 'an open order blocks removal');
  const paid = await waiterComplete(number, { paymentCollected: true, paymentMethod: 'cash' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const before = await salesPaise();

  assert.equal((await removeTable(table, tokens.waiter)).status, 403);
  assert.equal((await removeTable(table, tokens.otherOwner)).status, 404);
  const removed = await removeTable(table);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.deletedId, table.id);

  const order = await orderRow(number);
  assert.equal(order.tableNumber, table.number);
  assert.equal(order.counterPayments.length, 1);
  assert.equal(await salesPaise(), before);
  assert.ok((await tableRow(table)).retiredAt);
  assert.equal(await openSessions(table), 0);

  // Gone from the floor, and its printed QR code no longer works
  assert.equal((await removeTable(table)).status, 404);
  assert.equal((await placeRaw(table)).status >= 400, true);
  assert.equal((await clear(table)).status, 404);
  for (const [path, token] of [
    ['/api/admin/tables', tokens.owner],
    ['/api/waiter/tables', tokens.waiter],
  ]) {
    const list = await api(path, { token });
    assert.equal(list.status, 200);
    assert.ok(!list.body.data.tables.some((t) => t.id === table.id), path);
  }

  const reused = await api('/api/admin/tables', {
    method: 'POST',
    token: tokens.owner,
    body: { number: table.number, seats: 2, area: 'Main floor' },
  });
  assert.equal(reused.status, 201, JSON.stringify(reused.body));
});

test('2. The database itself refuses to delete a table that has orders', async () => {
  const table = await newTable();
  await place(table);
  await assert.rejects(prisma.table.delete({ where: { id: table.id } }));
  assert.ok(await tableRow(table));
});

test('3. An owner cannot complete an unpaid order without saying what happened to the money', async () => {
  const table = await newTable();
  const number = await placeServed(table);
  const before = await salesPaise();

  const plain = await ownerStatus(number, { status: 'completed', paymentStatus: 'Paid' });
  assert.equal(plain.status, 409);
  assert.equal(plain.body.error?.code, 'PAYMENT_NOT_CONFIRMED');
  assert.equal(
    (await ownerStatus(number, { status: 'completed', paymentCollected: true, paymentMethod: 'gold' })).status,
    400
  );
  assert.equal((await orderRow(number)).status, 'served');
  assert.equal(await salesPaise(), before);

  const paid = await ownerStatus(number, {
    status: 'completed',
    paymentCollected: true,
    paymentMethod: 'card',
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const order = await orderRow(number);
  assert.equal(order.paymentStatus, 'Paid');
  assert.ok(order.paidAt);
  const [entry] = order.counterPayments;
  assert.deepEqual(
    [entry.kind, entry.method, entry.amountPaise, entry.recordedByName],
    ['payment', 'card', order.totalPaise, 'Test owner']
  );
  assert.equal(await salesPaise(), before + order.totalPaise);
});

test('4. An order closed as not collected needs a reason and never counts as sales', async () => {
  const table = await newTable();
  const number = await placeServed(table);
  const before = await salesPaise();
  assert.equal((await ownerStatus(number, { status: 'completed', notCollected: true })).status, 400);

  const closed = await ownerStatus(number, {
    status: 'completed',
    notCollected: true,
    reason: 'Guests left without paying',
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const order = await orderRow(number);
  assert.deepEqual([order.status, order.paymentStatus], ['completed', 'Not collected']);
  assert.equal(order.counterPayments.length, 0);
  assert.equal(await salesPaise(), before);

  const audit = await prisma.securityEvent.findFirst({
    where: { cafeId: cafe.id, event: { contains: 'Guests left without paying' } },
  });
  assert.ok(audit, 'the reason is kept in the activity log');
  const list = await api('/api/admin/orders?paymentStatus=Not%20collected', { token: tokens.owner });
  assert.deepEqual(list.body.data.orders.map((o) => o.orderNumber), [number]);
  const cleared = await clear(table);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
});

test('5. A finished but unpaid order keeps its table until the money is confirmed', async () => {
  const table = await newTable();
  const number = await placeServed(table);
  // How older versions left such orders behind
  await prisma.order.updateMany({
    where: { cafeId: cafe.id, orderNumber: number },
    data: { status: 'completed', completedAt: new Date() },
  });
  await prisma.table.update({ where: { id: table.id }, data: { activeOrderId: null } });
  const before = await salesPaise();

  assert.equal((await clear(table)).status, 409);
  assert.equal((await removeTable(table)).status, 409);
  const freed = await api(`/api/admin/tables/${table.id}`, {
    method: 'PATCH',
    token: tokens.owner,
    body: { status: 'Available' },
  });
  assert.equal(freed.status, 409, JSON.stringify(freed.body));
  assert.equal(await openSessions(table), 1);
  assert.equal(await salesPaise(), before);

  const cleared = await clear(table, { paymentCollected: true, paymentMethod: 'upi' });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  const order = await orderRow(number);
  assert.equal(order.paymentStatus, 'Paid');
  assert.deepEqual(order.counterPayments.map((p) => p.method), ['upi']);
  assert.equal((await tableRow(table)).status, 'Available');
  assert.equal(await openSessions(table), 0);
  assert.equal(await salesPaise(), before + order.totalPaise);
});

test('5b. A manager closing the table anyway marks finished unpaid orders as not collected', async () => {
  const table = await joinTable(await newTable());
  const number = await placeServed(table);
  await prisma.order.updateMany({
    where: { cafeId: cafe.id, orderNumber: number },
    data: { status: 'completed', completedAt: new Date() },
  });
  await prisma.table.update({ where: { id: table.id }, data: { activeOrderId: null } });
  const before = await salesPaise();
  const closed = await api(`/api/admin/tables/${table.id}/session/close`, {
    method: 'POST',
    token: tokens.manager,
    body: { override: true, reason: 'Guests walked out' },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.equal((await orderRow(number)).paymentStatus, 'Not collected');
  assert.equal((await tableRow(table)).status, 'Available');
  assert.equal(await salesPaise(), before);
});

test('6. Two people collecting at once record the money once', async () => {
  const table = await newTable();
  const numbers = [await placeServed(table), await placeServed(table), await placeServed(table)];
  const money = { paymentCollected: true, paymentMethod: 'cash' };
  const results = await Promise.all([
    ...numbers.map((n) => waiterComplete(n, money)),
    ...numbers.map((n) => ownerStatus(n, { status: 'completed', ...money })),
    clear(table, money),
  ]);
  assert.ok(results.every((r) => [200, 409].includes(r.status)), JSON.stringify(results));
  for (const number of numbers) {
    const order = await orderRow(number);
    assert.deepEqual([order.status, order.paymentStatus], ['completed', 'Paid']);
    assert.equal(order.counterPayments.length, 1);
  }
});

test('7. Paying a whole bill records each order with its method', async () => {
  const table = await joinTable(await newTable());
  const numbers = [await placeServed(table), await placeServed(table)];
  assert.equal((await payParty(table, { paymentMethod: 'gold' })).status, 400);
  const paid = await payParty(table, { paymentMethod: 'card' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  for (const number of numbers) {
    const order = await orderRow(number);
    assert.equal(order.paymentStatus, 'Paid');
    assert.deepEqual(order.counterPayments.map((p) => p.method), ['card']);
  }
});

test('7b. A bill that changed after staff looked at it is not recorded as paid', async () => {
  const table = await joinTable(await newTable());
  const first = await placeServed(table);
  // The waiter's screen shows one tea; another is ordered before they tap Paid
  const { number: second } = await place(table);
  const stale = await payParty(table, { paymentMethod: 'cash', amountPaise: PRICE });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, 'BILL_CHANGED');
  assert.equal(stale.body.error.details.duePaise, 2 * PRICE);
  for (const number of [first, second]) {
    const order = await orderRow(number);
    assert.equal(order.paymentStatus, 'Pending');
    assert.equal(order.counterPayments.length, 0);
  }
  assert.equal((await payParty(table, { paymentMethod: 'cash', amountPaise: '100' })).status, 400);

  const right = { paymentMethod: 'cash', amountPaise: 2 * PRICE };
  assert.equal((await payParty(table, right)).status, 200);
  // The answer was lost and staff tap again: refused, and still recorded once
  assert.notEqual((await payParty(table, right)).status, 200);
  for (const number of [first, second]) {
    assert.equal((await orderRow(number)).counterPayments.length, 1);
  }
});

test('8. Cancelling a paid counter order leaves a refund to give, recorded once', async () => {
  const table = await joinTable(await newTable());
  const { number } = await place(table);
  const paid = await payParty(table, { paymentMethod: 'cash' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal((await giveBack(number, { paymentMethod: 'cash' })).status, 409, 'not cancelled yet');
  const before = await salesPaise();

  const cancelled = await ownerStatus(number, { status: 'cancelled', reason: 'Wrong dish' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.order.refundStatus, 'pending');
  const order = await orderRow(number);
  assert.deepEqual([order.paymentStatus, order.refundStatus], ['Paid', 'pending']);
  assert.equal(await salesPaise(), before - order.totalPaise);

  assert.equal((await giveBack(number, {})).status, 400);
  assert.equal((await giveBack(number, { paymentMethod: 'online' })).status, 400);
  assert.equal((await giveBack(number, { paymentMethod: 'cash' }, tokens.waiter)).status, 403);
  assert.equal((await giveBack(number, { paymentMethod: 'cash' }, tokens.otherOwner)).status, 404);

  const twice = await Promise.all([
    giveBack(number, { paymentMethod: 'cash' }, tokens.owner),
    giveBack(number, { paymentMethod: 'cash' }, tokens.manager),
  ]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  const refunded = await orderRow(number);
  assert.deepEqual([refunded.paymentStatus, refunded.refundStatus], ['Refunded', 'processed']);
  assert.deepEqual(refunded.counterPayments.map((p) => p.kind), ['payment', 'refund']);

  const details = await api(`/api/admin/orders/${number}`, { token: tokens.owner });
  assert.equal(details.body.data.order.counterPayments.length, 2);
});

test('8b. Rejecting a paid order from the kitchen screen also leaves a refund to give', async () => {
  const table = await joinTable(await newTable());
  const { number } = await place(table);
  assert.equal((await payParty(table, { paymentMethod: 'upi' })).status, 200);
  const rejected = await api(`/api/kitchen/orders/${number}/reject`, {
    method: 'PATCH',
    token: tokens.kitchen,
    body: { reason: 'other', note: 'Out of milk' },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  const order = await orderRow(number);
  assert.equal(order.refundStatus, 'pending');

  // Paid online with a whole group bill: that money goes back through the Razorpay dashboard
  await prisma.order.update({ where: { id: order.id }, data: { billPaymentId: crypto.randomUUID() } });
  const refunded = await giveBack(number, { paymentMethod: 'online' });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  assert.equal((await orderRow(number)).paymentStatus, 'Refunded');
});

test('9. A waiting UPI payment blocks taking cash; confirming it records UPI', async () => {
  const table = await newTable();
  const placed = await place(table, 'upi');
  await serve(placed.number);
  const paymentId = await claimUpi(placed);
  const money = { paymentCollected: true, paymentMethod: 'cash' };
  for (const res of [
    await waiterComplete(placed.number, money),
    await ownerStatus(placed.number, { status: 'completed', ...money }),
    await clear(table, money),
  ]) {
    assert.equal(res.status, 409);
    assert.equal(res.body.error?.code, 'UPI_CHECK_PENDING');
  }
  const confirmed = await api(`/api/waiter/upi-payments/${paymentId}/confirm`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const order = await orderRow(placed.number);
  assert.deepEqual(
    order.counterPayments.map((p) => [p.method, p.upiPaymentId]),
    [['upi', paymentId]]
  );
});

test('10. UPI money confirmed after the order was cancelled is shown as a refund to give', async () => {
  const table = await newTable();
  const placed = await place(table, 'upi');
  const paymentId = await claimUpi(placed);
  const cancelled = await ownerStatus(placed.number, { status: 'cancelled', reason: 'Out of stock' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal((await orderRow(placed.number)).refundStatus, 'none', 'no money received yet');
  const confirmed = await api(`/api/admin/upi-payments/${paymentId}/confirm`, {
    method: 'POST',
    token: tokens.owner,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const order = await orderRow(placed.number);
  assert.deepEqual([order.paymentStatus, order.refundStatus], ['Paid', 'pending']);
});

test('11. The Excel report shows real subtotals and how the money came in', async () => {
  const paid = await prisma.order.findMany({
    where: { cafeId: cafe.id, paymentStatus: 'Paid', status: { notIn: ['cancelled', 'rejected'] } },
    include: { counterPayments: true },
  });
  assert.ok(paid.length > 3);
  const res = await api('/api/admin/reports/overview?format=xlsx', { token: tokens.owner, raw: true });
  assert.equal(res.status, 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(res.buffer);
  const cells = [];
  workbook.worksheets[0].eachRow((row) => cells.push(row.values.filter((v) => v !== null && v !== undefined)));
  const amount = (label) => {
    const row = cells.find((values) => values.some((v) => String(v).startsWith(label)));
    assert.ok(row, `${label} is missing: ${JSON.stringify(cells)}`);
    return row;
  };
  const cash = paid.filter((o) => o.counterPayments[0]?.method === 'cash');
  assert.ok(amount('Cash').includes(cash.length), JSON.stringify(amount('Cash')));
  const subtotal = paid.reduce((sum, o) => sum + o.subtotalPaise, 0) / 100;
  assert.ok(cells.flat().includes(subtotal), `subtotal ${subtotal}: ${JSON.stringify(cells)}`);
});

test('12. Deleting a whole cafe still removes everything in it', async () => {
  const extra = await makeCafe(`Extra${RUN.slice(-4)}`);
  const table = await prisma.table.create({
    data: { cafeId: extra.id, number: '1', seats: 2, area: 'Main floor', status: 'Available' },
  });
  const sample = await prisma.order.findFirst({ where: { cafeId: cafe.id } });
  const order = await prisma.order.create({
    data: {
      ...sample,
      id: crypto.randomUUID(),
      cafeId: extra.id,
      tableId: table.id,
      tableSessionId: null,
      billingPartyId: null,
      participantId: null,
      trackingTokenHash: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(),
    },
  });
  await prisma.counterPayment.create({
    data: {
      cafeId: extra.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      tableNumber: '1',
      kind: 'payment',
      method: 'cash',
      amountPaise: order.totalPaise,
      recordedByName: 'Test owner',
    },
  });
  await prisma.cafe.delete({ where: { id: extra.id } });
  assert.equal(await prisma.counterPayment.count({ where: { cafeId: extra.id } }), 0);
});
