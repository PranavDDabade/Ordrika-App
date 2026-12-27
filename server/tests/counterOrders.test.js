// Takeaway and counter orders: no table, paid now or later, handed over by an owner or manager.
// Uses its own cafes, so it needs no seed data.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';
import { initSocketServer } from '../src/socket/socketServer.js';

const PASSWORD = 'CounterOrders!2026';
const RUN = `${Date.now()}`;

let server;
let io;
let baseUrl;
let cafe;
let otherCafe;
let category;
let tea; // 100.00, so 105.00 with 5% tax
let cake;
const users = {};
const tokens = {};
const sockets = [];

async function api(path, { method = 'GET', body, token, qrToken, participant } = {}) {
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
  return { status: res.status, body: await res.json().catch(() => null) };
}

const makeCafe = (name) =>
  prisma.cafe.create({
    data: {
      name,
      slug: `${name.toLowerCase()}-${RUN}`,
      contactEmail: `${name.toLowerCase()}@counter.test`,
      taxRateBps: 500,
      preferences: { acceptOrdersOutsideHours: true, paymentMethods: 'both' },
    },
  });

async function makeStaff(key, cafeId, role) {
  const email = `${key.toLowerCase()}-${RUN}@counter.test`;
  users[key] = await prisma.user.create({
    data: {
      name: `Test ${key}`,
      email,
      passwordHash: await User.hashPassword(PASSWORD),
      role,
      cafeId,
      status: 'Active',
    },
  });
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  tokens[key] = res.body.data.token;
}

const makeItem = (name, data = {}) =>
  prisma.menuItem.create({
    data: {
      cafeId: cafe.id,
      categoryId: category.id,
      slug: `${name.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`,
      name,
      pricePaise: 10000,
      ...data,
    },
  });

const line = (item, quantity = 1, extra = {}) => ({ menuItemId: item.id, quantity, ...extra });
const post = (path, body, token = tokens.owner) => api(path, { method: 'POST', token, body });
const order = (body = {}, token) =>
  post(
    '/api/admin/counter/orders',
    { orderType: 'takeaway', idempotencyKey: crypto.randomUUID(), items: [line(tea)], ...body },
    token
  );
const paidNow = (method = 'cash', amountPaise = 10500) => ({
  paymentCollected: true,
  paymentMethod: method,
  amountPaise,
});

function ok(res, status = 200) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body.data.order;
}
const placed = async (body, token) => ok(await order(body, token), 201);

const pay = (n, method = 'cash', token) =>
  post(`/api/admin/counter/orders/${n}/pay`, { paymentMethod: method }, token);
const handOver = (n, body = {}, token) =>
  post(`/api/admin/counter/orders/${n}/hand-over`, body, token);
const kitchen = (n, status) =>
  api(`/api/kitchen/orders/${n}/status`, { method: 'PATCH', token: tokens.kitchen, body: { status } });
async function cook(n) {
  for (const status of ['accepted', 'preparing', 'ready']) ok(await kitchen(n, status));
}
const kitchenQueue = async () =>
  (await api('/api/kitchen/orders?limit=100', { token: tokens.kitchen })).body.data.orders;

const row = (orderNumber) =>
  prisma.order.findUnique({
    where: { cafeId_orderNumber: { cafeId: cafe.id, orderNumber } },
    include: { counterPayments: true },
  });
const stockOf = async (item) =>
  (await prisma.menuItem.findUnique({ where: { id: item.id } })).stockQuantity;
const orderCount = () => prisma.order.count({ where: { cafeId: cafe.id } });
const sales = async () => {
  const res = await api('/api/admin/reports/overview', { token: tokens.owner });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.summary.netSalesPaise;
};

async function listen(key) {
  const events = [];
  const socket = ioClient(baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth: { token: tokens[key] },
  });
  sockets.push(socket);
  socket.onAny((name, payload) => events.push({ name, orderNumber: payload?.orderNumber, payload }));
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  return events;
}
async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await makeCafe('Countercafe');
  otherCafe = await makeCafe('Elsewhere');
  category = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'Drinks', slug: 'drinks', visibility: 'Published' },
  });
  tea = await makeItem('Tea');
  cake = await makeItem('Cake', {
    pricePaise: 15050,
    addOns: [{ id: 'cream', label: 'Cream', pricePaise: 2500 }],
  });
  await prisma.coupon.create({
    data: { cafeId: cafe.id, code: 'COUNTER10', type: 'percent', value: 1000, active: true },
  });
  server = http.createServer(createApp({ nodeEnv: 'test' }));
  io = initSocketServer(server, {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  await makeStaff('owner', cafe.id, 'owner');
  await makeStaff('manager', cafe.id, 'manager');
  await makeStaff('waiter', cafe.id, 'waiter');
  await makeStaff('kitchen', cafe.id, 'kitchen');
  await makeStaff('otherOwner', otherCafe.id, 'owner');
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  const cafeId = { in: [cafe?.id, otherCafe?.id].filter(Boolean) };
  await prisma.securityEvent.deleteMany({ where: { cafeId } });
  await prisma.order.deleteMany({ where: { cafeId } });
  await prisma.cafe.deleteMany({ where: { id: cafeId } });
  io.close();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. A takeaway or counter order has no table, and the server sets the price', async () => {
  const menu = await api('/api/admin/counter/menu', { token: tokens.manager });
  assert.equal(menu.status, 200);
  assert.ok(menu.body.data.items.some((i) => i.id === tea.id));
  assert.equal(menu.body.data.taxRateBps, 500);

  const takeaway = await placed({
    items: [line(cake, 3, { selectedAddOns: ['cream'], unitPricePaise: 1 }), line(tea, 2)],
    couponCode: 'counter10',
    totalPaise: 1,
    customerName: 'Meera',
  });
  // 3 × (150.50 + 25.00) + 2 × 100.00 = 726.50, less 10%, plus 5% tax
  assert.equal(takeaway.subtotalPaise, 72650);
  assert.equal(takeaway.totalPaise, 65385 + Math.round(65385 * 0.05));
  assert.equal(takeaway.orderType, 'takeaway');
  assert.equal(takeaway.tableNumber, '');
  assert.equal(takeaway.customerDetails.name, 'Meera');
  assert.equal(takeaway.paymentStatus, 'Pending');

  const counter = await placed({ orderType: 'counter' }, tokens.manager);
  assert.equal(counter.orderType, 'counter');
  assert.equal(counter.orderNumber, takeaway.orderNumber + 1);
  const saved = await row(counter.orderNumber);
  assert.equal(saved.tableId, null);
  assert.equal(saved.tableSessionId, null);
  assert.equal(saved.source, 'staff');
  assert.equal(saved.placedById, users.manager.id);
  assert.equal(saved.trackingTokenEncrypted, null);

  const list = async (type) =>
    (await api(`/api/admin/orders?orderType=${type}`, { token: tokens.owner })).body.data.orders;
  assert.deepEqual((await list('counter')).map((o) => o.orderNumber), [counter.orderNumber]);
  assert.equal((await list('takeaway,counter')).length, 2);
  assert.equal((await list('dine_in')).length, 0);
  const bad = await api('/api/admin/orders?orderType=drone', { token: tokens.owner });
  assert.equal(bad.status, 400);
});

test('2. Paying while ordering saves the order and its payment together, or neither', async () => {
  for (const method of ['cash', 'card', 'upi']) {
    const paid = await placed(paidNow(method));
    assert.equal(paid.paymentStatus, 'Paid');
    assert.equal(paid.status, 'new');
    assert.ok(paid.paidAt);
    assert.deepEqual(
      paid.counterPayments.map((p) => [p.kind, p.method, p.amountPaise, p.recordedByName]),
      [['payment', method, 10500, 'Test owner']]
    );
  }

  const stocked = await makeItem('Stocked', { stockQuantity: 5 });
  const before = await orderCount();
  const refused = [
    [{ paymentCollected: true, amountPaise: 10500 }, 400],
    [{ paymentCollected: true, paymentMethod: 'cheque', amountPaise: 10500 }, 400],
    [{ paymentCollected: true, paymentMethod: 'cash' }, 400],
    [{ paymentMethod: 'cash' }, 400],
    [{ handedOver: true }, 400],
    [paidNow('cash', 10000), 409],
  ];
  for (const [body, status] of refused) {
    const res = await order({ items: [line(stocked)], ...body });
    assert.equal(res.status, status, JSON.stringify([body, res.body]));
  }
  assert.equal(await orderCount(), before);
  assert.equal(await stockOf(stocked), 5);

  // The price went up after the screen loaded: nothing is saved until the new total is taken
  const changed = await makeItem('Changed');
  await prisma.menuItem.update({ where: { id: changed.id }, data: { pricePaise: 12000 } });
  const body = { idempotencyKey: crypto.randomUUID(), items: [line(changed)] };
  const stale = await order({ ...body, ...paidNow() });
  assert.equal(stale.status, 409);
  assert.equal(await orderCount(), before);
  ok(await order({ ...body, ...paidNow('cash', 12600) }), 201);
});

test('2b. The total shown before paying is the total of the order, and saves nothing', async () => {
  const total = (body, token = tokens.owner) => post('/api/admin/counter/total', body, token);
  const stocked = await makeItem('Quoted', { stockQuantity: 2 });
  const before = await orderCount();
  const coupon = () => prisma.coupon.findFirst({ where: { cafeId: cafe.id, code: 'COUNTER10' } });
  const usedBefore = (await coupon()).usedCount;
  const baskets = [
    { items: [line(tea)] },
    { items: [line(cake, 3, { selectedAddOns: ['cream'] }), line(tea, 2)], couponCode: 'counter10' },
    { items: [line(cake, 7), line(stocked, 2)], couponCode: 'COUNTER10' },
  ];
  const quotes = [];
  for (const basket of baskets) {
    const res = await total(basket);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    quotes.push(res.body.data.total);
  }
  assert.equal(quotes[1].totalPaise, 65385 + Math.round(65385 * 0.05));
  assert.equal(quotes[1].couponCode, 'COUNTER10');
  assert.equal(await orderCount(), before);
  assert.equal(await stockOf(stocked), 2);
  assert.equal((await coupon()).usedCount, usedBefore);

  // The quoted amount is accepted as the payment for each basket
  for (const [i, basket] of baskets.entries()) {
    const paid = await placed({ ...basket, ...paidNow('cash', quotes[i].totalPaise) });
    for (const field of ['subtotalPaise', 'discountPaise', 'taxPaise', 'totalPaise']) {
      assert.equal(paid[field], quotes[i][field], field);
    }
  }

  assert.equal((await total({ items: [] })).status, 400);
  assert.equal((await total({ items: [line(stocked)] })).status, 400); // now sold out
  assert.equal((await total({ items: [line(tea)], couponCode: 'NOPE' })).status, 404);
  assert.equal((await total({ items: [line(tea)] }, tokens.waiter)).status, 403);
  assert.equal((await total({ items: [line(tea)] }, tokens.otherOwner)).status, 400);
});

test('3. Sending an order twice, even at the same moment, places and charges it once', async () => {
  for (let round = 0; round < 4; round += 1) {
    // Also when the first of them takes the last one in stock
    const last = await makeItem('Only', { stockQuantity: 1 });
    const body = { idempotencyKey: crypto.randomUUID(), items: [line(last)], ...paidNow() };
    const taps = await Promise.all([1, 2, 3, 4].map(() => order(body)));
    assert.deepEqual(taps.map((r) => r.status).sort(), [200, 200, 200, 201], JSON.stringify(taps));
    const numbers = new Set(taps.map((r) => r.body.data.order.orderNumber));
    assert.equal(numbers.size, 1);
    assert.equal((await row([...numbers][0])).counterPayments.length, 1);
    assert.equal(await stockOf(last), 0);
    const again = await order(body);
    assert.equal(again.body.idempotentReplay, true);
    assert.equal((await order({ ...body, orderType: 'counter' })).status, 409);
  }

  // Two different customers can't both get the last one
  const last = await makeItem('Contested', { stockQuantity: 1 });
  const both = await Promise.all([1, 2].map(() => order({ items: [line(last)] })));
  assert.equal(both.filter((r) => r.status === 201).length, 1);
  assert.equal(await stockOf(last), 0);
});

test('4. The kitchen gets the order live; waiters are not told about it', async () => {
  const [admin, cook1, waiter] = await Promise.all([listen('owner'), listen('kitchen'), listen('waiter')]);
  const { orderNumber } = await placed({ hasAllergy: true, customerName: 'Asha' });
  await until(() => cook1.some((e) => e.name === 'kitchen:order_created'), 'the kitchen');
  const live = cook1.find((e) => e.name === 'kitchen:order_created');
  assert.equal(live.orderNumber, orderNumber);
  assert.equal(live.payload.orderType, 'takeaway');
  const ticket = (await kitchenQueue()).find((o) => o.orderNumber === orderNumber);
  assert.equal(ticket.orderType, 'takeaway');
  assert.equal(ticket.noteTag, 'ALLERGY');
  assert.match(ticket.noteText, /Check with the customer/);
  assert.deepEqual([ticket.customerName, ticket.paymentStatus], ['Asha', 'Pending']);

  // Paid while it is being made: the kitchen hears about it
  cook1.length = 0;
  ok(await pay(orderNumber, 'card'));
  await until(() => cook1.some((e) => e.payload?.paymentStatus === 'Paid'), 'the payment in the kitchen');

  await cook(orderNumber);
  await until(() => admin.some((e) => e.payload?.status === 'ready'), 'the owner');
  ok(await handOver(orderNumber));
  await until(() => admin.some((e) => e.name === 'order:completed'), 'the end of the order');

  // A table order afterwards proves the waiter's connection works
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: 'L1',
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(crypto.randomUUID()),
    },
  });
  const atTable = ok(
    await post(`/api/admin/tables/${table.id}/orders`, {
      idempotencyKey: crypto.randomUUID(),
      items: [line(tea)],
    }),
    201
  );
  await cook(atTable.orderNumber);
  await until(() => waiter.some((e) => e.orderNumber === atTable.orderNumber), 'the waiter');
  assert.ok(!waiter.some((e) => e.orderNumber === orderNumber));

  const ready = await api('/api/waiter/ready-orders', { token: tokens.waiter });
  assert.deepEqual(ready.body.data.orders.map((o) => o.orderNumber), [atTable.orderNumber]);
});

test('5. A sale handed over on the spot is complete and never reaches the kitchen', async () => {
  const events = await listen('kitchen');
  const before = await sales();
  const quick = await placed({ orderType: 'counter', handedOver: true, ...paidNow('upi') });
  assert.equal(quick.status, 'completed');
  assert.equal(quick.paymentStatus, 'Paid');
  assert.ok(quick.timestampsByStatus.completedAt);
  assert.ok(!(await kitchenQueue()).some((o) => o.orderNumber === quick.orderNumber));
  const next = await placed();
  await until(() => events.some((e) => e.orderNumber === next.orderNumber), 'the next order');
  assert.ok(!events.some((e) => e.orderNumber === quick.orderNumber));
  assert.equal((await sales()) - before, 10500);
});

test('6. Paying later is recorded once, and unpaid orders do not count as sales', async () => {
  const before = await sales();
  const { orderNumber } = await placed();
  assert.equal(await sales(), before);
  assert.equal((await pay(orderNumber, '')).status, 400);

  const results = await Promise.all(['cash', 'card', 'cash'].map((m) => pay(orderNumber, m)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409], JSON.stringify(results));
  assert.equal((await row(orderNumber)).counterPayments.length, 1);
  assert.equal((await row(orderNumber)).status, 'new');
  assert.equal((await pay(orderNumber)).status, 409);
  assert.equal((await sales()) - before, 10500);
  assert.equal((await pay(999999)).status, 404);
});

test('7. Handing over closes a ready order and always settles the money', async () => {
  const { orderNumber } = await placed();
  const collect = { paymentCollected: true, paymentMethod: 'card' };
  assert.equal((await handOver(orderNumber, collect)).status, 409); // not ready
  await cook(orderNumber);
  assert.equal((await handOver(orderNumber)).status, 409); // not paid
  assert.equal((await handOver(orderNumber, { paymentCollected: true })).status, 400);
  assert.equal((await handOver(orderNumber, { notCollected: true })).status, 400); // no reason
  assert.equal((await row(orderNumber)).status, 'ready');

  const taps = await Promise.all([1, 2, 3].map(() => handOver(orderNumber, collect)));
  assert.deepEqual(taps.map((r) => r.status), [200, 200, 200], JSON.stringify(taps));
  const done = await row(orderNumber);
  assert.equal(done.status, 'completed');
  assert.equal(done.paymentStatus, 'Paid');
  assert.ok(done.servedAt && done.completedAt);
  assert.ok(done.timestampsByStatus.readyAt && done.timestampsByStatus.servedAt);
  assert.equal(done.counterPayments.length, 1);
  assert.equal((await handOver(orderNumber, { notCollected: true, reason: 'Left' })).status, 409);

  // Paid beforehand: no second payment is taken
  const early = await placed(paidNow());
  await cook(early.orderNumber);
  assert.equal((await handOver(early.orderNumber, collect)).status, 409);
  assert.equal(ok(await handOver(early.orderNumber)).status, 'completed');
  assert.equal((await row(early.orderNumber)).counterPayments.length, 1);

  // Never collected: closed with a reason, and not a sale
  const before = await sales();
  const left = await placed();
  await cook(left.orderNumber);
  const closed = ok(await handOver(left.orderNumber, { notCollected: true, reason: 'Customer left' }));
  assert.equal(closed.paymentStatus, 'Not collected');
  assert.equal(await sales(), before);
  assert.equal((await pay(left.orderNumber)).status, 409);
  const log = await prisma.securityEvent.findFirst({
    where: { cafeId: cafe.id, action: 'counter.order.handed_over', orderNumber: left.orderNumber },
  });
  assert.match(log.event, /Customer left/);
});

test('8. A rejected or cancelled order gives back stock, and money if it was paid', async () => {
  const item = await makeItem('Returned', { stockQuantity: 3 });
  const before = await sales();
  const paid = await placed({ items: [line(item, 2)], ...paidNow('cash', 21000) });
  assert.equal(await stockOf(item), 1);
  const rejected = await api(`/api/kitchen/orders/${paid.orderNumber}/reject`, {
    method: 'PATCH',
    token: tokens.kitchen,
    body: { reason: 'kitchen_busy' },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal(await stockOf(item), 3);
  assert.equal((await row(paid.orderNumber)).refundStatus, 'pending');
  assert.equal(await sales(), before);
  const refund = await post(`/api/admin/orders/${paid.orderNumber}/counter-refund`, {
    paymentMethod: 'cash',
  });
  assert.equal(ok(refund).paymentStatus, 'Refunded');
  assert.equal((await row(paid.orderNumber)).counterPayments.length, 2);
  assert.equal((await handOver(paid.orderNumber)).status, 409);

  const unpaid = await placed({ orderType: 'counter', items: [line(item)] });
  const cancelled = await api(`/api/admin/orders/${unpaid.orderNumber}/status`, {
    method: 'PATCH',
    token: tokens.manager,
    body: { status: 'cancelled', reason: 'Changed their mind' },
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(await stockOf(item), 3);
  assert.equal((await row(unpaid.orderNumber)).refundStatus, 'none');
  assert.equal((await pay(unpaid.orderNumber)).status, 409);
});

test('8b. Paying while the kitchen rejects never loses track of the money', async () => {
  for (let round = 0; round < 6; round += 1) {
    const { orderNumber } = await placed();
    const [paid, rejected] = await Promise.all([
      pay(orderNumber),
      api(`/api/kitchen/orders/${orderNumber}/reject`, {
        method: 'PATCH',
        token: tokens.kitchen,
        body: { reason: 'closing' },
      }),
    ]);
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    const after = await row(orderNumber);
    if (paid.status === 200) {
      assert.equal(after.refundStatus, 'pending');
      assert.equal(after.counterPayments.length, 1);
    } else {
      assert.equal(paid.status, 409);
      assert.equal(after.paymentStatus, 'Pending');
      assert.equal(after.counterPayments.length, 0);
    }
  }
});

test('9. Only owners and managers of this cafe can use the counter', async () => {
  const { orderNumber } = await placed();
  for (const key of ['waiter', 'kitchen']) {
    assert.equal((await order({}, tokens[key])).status, 403);
    assert.equal((await pay(orderNumber, 'cash', tokens[key])).status, 403);
    assert.equal((await handOver(orderNumber, {}, tokens[key])).status, 403);
  }
  assert.equal((await api('/api/admin/counter/menu')).status, 401);
  assert.equal((await order({}, tokens.otherOwner)).status, 400); // this cafe's dishes
  assert.equal((await pay(orderNumber, 'cash', tokens.otherOwner)).status, 404);
  assert.equal((await handOver(orderNumber, {}, tokens.otherOwner)).status, 404);
  for (const action of ['serve', 'complete', 'cancel']) {
    const res = await api(`/api/waiter/orders/${orderNumber}/${action}`, {
      method: 'PATCH',
      token: tokens.waiter,
      body: { paymentCollected: true },
    });
    assert.equal(res.status, 403, `${action}: ${JSON.stringify(res.body)}`);
  }
  const untouched = await row(orderNumber);
  assert.equal(untouched.status, 'new');
  assert.equal(untouched.paymentStatus, 'Pending');
});

test('10. Bad orders are refused and leave nothing behind', async () => {
  const before = await orderCount();
  const soldOut = await makeItem('Gone', { availability: 'Sold out' });
  for (const body of [
    { orderType: undefined },
    { orderType: 'dine_in' },
    { orderType: 'drone' },
    { idempotencyKey: 'short' },
    { items: [] },
    { items: [line(tea, 0)] },
    { items: [line(soldOut)] },
    { items: [line({ id: crypto.randomUUID() })] },
  ]) {
    assert.equal((await order(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(await orderCount(), before);
});

test('11. Owners and managers can order for a table; table orders stay out of the counter', async () => {
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: 'T1',
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  const byManager = ok(
    await post(
      `/api/admin/tables/${table.id}/orders`,
      { idempotencyKey: crypto.randomUUID(), items: [line(tea)] },
      tokens.manager
    ),
    201
  );
  assert.equal(byManager.tableNumber, 'T1');
  assert.ok(byManager.billingPartyId);
  assert.equal(byManager.placedByName, 'Test manager');
  assert.equal((await row(byManager.orderNumber)).orderType, 'dine_in');
  assert.equal((await pay(byManager.orderNumber)).status, 409);
  assert.equal((await handOver(byManager.orderNumber)).status, 409);

  // Counter orders come and go without touching the table
  const quick = await placed({ handedOver: true, ...paidNow() });
  assert.equal(quick.status, 'completed');
  const now = await prisma.table.findUnique({ where: { id: table.id } });
  assert.equal(now.status, 'Occupied');
  assert.equal(now.activeOrderId, (await row(byManager.orderNumber)).id);

  // A guest at the same table still orders as before
  const joined = await api(`/api/public/${cafe.slug}/table-session/join`, {
    method: 'POST',
    qrToken,
    body: { displayName: 'Asha', kind: 'individual' },
  });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const guest = await api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    qrToken,
    participant: joined.body.data.participantToken,
    body: {
      tableNumber: 'T1',
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      orderType: 'takeaway', // a guest can't choose this
      items: [line(tea)],
    },
  });
  assert.equal(guest.status, 201, JSON.stringify(guest.body));
  assert.equal((await row(guest.body.data.order.orderNumber)).orderType, 'dine_in');
});

test('12. The database refuses a table order without a table, and the reverse', async () => {
  const { orderNumber } = await placed();
  const { id } = await row(orderNumber);
  const table = await prisma.table.findFirst({ where: { cafeId: cafe.id } });
  const change = (data) => prisma.order.update({ where: { id }, data });
  await assert.rejects(change({ orderType: 'dine_in' }), /orders_type_table_check/);
  await assert.rejects(change({ tableId: table.id }), /orders_type_table_check/);
  await assert.rejects(change({ orderType: 'drone' }), /orders_order_type_check|orders_type_table/);
});

test('13. The full report includes orders without a table', async () => {
  const res = await fetch(`${baseUrl}/api/admin/reports/overview?format=xlsx`, {
    headers: { Authorization: `Bearer ${tokens.owner}` },
  });
  assert.equal(res.status, 200);
  assert.ok((await res.arrayBuffer()).byteLength > 1000);

  await prisma.order.updateMany({
    where: { cafeId: cafe.id, orderType: 'dine_in', status: 'ready' },
    data: { paymentStatus: 'Paid' },
  });
  const { summary, salesByOrderType } = (await api('/api/admin/reports/overview', { token: tokens.owner })).body.data;
  assert.deepEqual(salesByOrderType.map((entry) => entry.orderType), ['dine_in', 'takeaway', 'counter']);
  const add = (key) => salesByOrderType.reduce((sum, entry) => sum + entry[key], 0);
  assert.deepEqual([add('ordersCount'), add('netSalesPaise')], [summary.ordersCount, summary.netSalesPaise]);
  for (const entry of salesByOrderType) {
    const rows = await prisma.order.findMany({
      where: {
        cafeId: cafe.id,
        orderType: entry.orderType,
        paymentStatus: 'Paid',
        status: { notIn: ['cancelled', 'rejected'] },
      },
    });
    assert.ok(rows.length > 0, entry.orderType);
    assert.deepEqual([entry.ordersCount, entry.netSalesPaise], [rows.length, rows.reduce((n, o) => n + o.totalPaise, 0)]);
  }

  const stats = await api('/api/admin/dashboard', { token: tokens.owner });
  assert.equal(stats.status, 200, JSON.stringify(stats.body));
});

test('14. Order details carry what a printed bill needs, also after the tax rate changes', async () => {
  await prisma.cafe.update({
    where: { id: cafe.id },
    data: { gstin: '27AABCU9603R1ZM', address: '1 Test Road', phone: '5550100' },
  });
  const { orderNumber } = await placed(paidNow('upi'));
  const details = async () => ok(await api(`/api/admin/orders/${orderNumber}`, { token: tokens.owner }));
  const bill = await details();
  assert.deepEqual(
    [bill.cafeName, bill.cafeAddress, bill.cafePhone, bill.cafeGstin, bill.taxRateBps],
    ['Countercafe', '1 Test Road', '5550100', '27AABCU9603R1ZM', 500]
  );
  assert.deepEqual([bill.orderType, bill.counterPayments[0].method, bill.totalPaise], ['takeaway', 'upi', 10500]);

  await prisma.cafe.update({ where: { id: cafe.id }, data: { taxRateBps: 1800 } });
  assert.equal((await details()).taxRateBps, 0); // the bill then works the rate out from the amounts
  await prisma.cafe.update({ where: { id: cafe.id }, data: { taxRateBps: 500 } });
});
