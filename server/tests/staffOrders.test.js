// Orders a waiter takes: same prices and stock as a guest's order, always on a bill, with a record
// of who placed them. Uses its own cafes, so it needs no seed data.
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
import { MAX_UNSERVED_ORDERS_PER_TABLE } from '../src/services/orderService.js';

const PASSWORD = 'StaffOrders!2026';
const RUN = `${Date.now()}`;

let server;
let io;
let baseUrl;
let cafe;
let otherCafe;
let category;
let tea;
let cake;
const users = {};
const tokens = {};
const sockets = [];
let tableCount = 0;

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

async function makeCafe(name) {
  return prisma.cafe.create({
    data: {
      name,
      slug: `${name.toLowerCase()}-${RUN}`,
      contactEmail: `${name.toLowerCase()}@staff.test`,
      taxRateBps: 500,
      preferences: { acceptOrdersOutsideHours: true, paymentMethods: 'both' },
      upi: { enabled: true, vpa: 'stafforders@okaxis', payeeName: name, qrUrl: '' },
    },
  });
}

async function makeStaff(key, cafeId, role) {
  const email = `${key.toLowerCase()}-${RUN}@staff.test`;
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

async function newTable(data = {}) {
  tableCount += 1;
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: `S${tableCount}`,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
      ...data,
    },
  });
  return { ...table, qrToken };
}

async function join(table, body = { displayName: 'Asha', kind: 'individual' }) {
  const res = await api(`/api/public/${cafe.slug}/table-session/join`, {
    method: 'POST',
    qrToken: table.qrToken,
    body,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return {
    participant: res.body.data.participantToken,
    partyId: res.body.data.session.billingParty.id,
  };
}

const line = (item, quantity = 1, extra = {}) => ({ menuItemId: item.id, quantity, ...extra });

const staffOrder = (table, body = {}, token = tokens.waiter) =>
  api(`/api/waiter/tables/${table.id}/orders`, {
    method: 'POST',
    token,
    body: { idempotencyKey: crypto.randomUUID(), items: [line(tea)], ...body },
  });

async function placed(table, body) {
  const res = await staffOrder(table, body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.order;
}

const guestOrder = (table, participant, body = {}) =>
  api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    qrToken: table.qrToken,
    participant,
    body: {
      tableNumber: table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      items: [line(tea)],
      ...body,
    },
  });

const cancel = (number, token = tokens.waiter, body = {}) =>
  api(`/api/waiter/orders/${number}/cancel`, { method: 'PATCH', token, body });

const payParty = (table, partyId) =>
  api(`/api/waiter/tables/${table.id}/parties/${partyId}/pay`, {
    method: 'POST',
    token: tokens.waiter,
    body: { paymentMethod: 'cash' },
  });

const kitchenStatus = (number, status) =>
  api(`/api/kitchen/orders/${number}/status`, {
    method: 'PATCH',
    token: tokens.kitchen,
    body: { status },
  });

const orderRow = (orderNumber) =>
  prisma.order.findUnique({ where: { cafeId_orderNumber: { cafeId: cafe.id, orderNumber } } });
const stockOf = async (item) =>
  (await prisma.menuItem.findUnique({ where: { id: item.id } })).stockQuantity;
const billsAt = (table) => prisma.billingParty.findMany({ where: { tableId: table.id } });
const ordersAt = (table) => prisma.order.findMany({ where: { tableId: table.id } });

const setPreferences = (preferences) =>
  prisma.cafe.update({ where: { id: cafe.id }, data: { preferences } });

function connect(auth) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, { transports: ['websocket'], reconnection: false, forceNew: true, auth });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await makeCafe('Staffcafe');
  otherCafe = await makeCafe('Othercafe');
  category = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'Drinks', slug: 'drinks', visibility: 'Published' },
  });
  tea = await makeItem('Tea');
  cake = await makeItem('Cake', {
    pricePaise: 15050,
    addOns: [{ id: 'cream', label: 'Cream', pricePaise: 2500 }],
  });
  await prisma.coupon.create({
    data: { cafeId: cafe.id, code: 'STAFF10', type: 'percent', value: 1000, active: true },
  });

  server = http.createServer(createApp({ nodeEnv: 'test' }));
  io = initSocketServer(server, {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await makeStaff('waiter', cafe.id, 'waiter');
  await makeStaff('waiter2', cafe.id, 'waiter');
  await makeStaff('kitchen', cafe.id, 'kitchen');
  await makeStaff('owner', cafe.id, 'owner');
  await makeStaff('otherWaiter', otherCafe.id, 'waiter');
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  const cafeId = { in: [cafe?.id, otherCafe?.id].filter(Boolean) };
  await prisma.securityEvent.deleteMany({ where: { cafeId } });
  await prisma.upiPayment.deleteMany({ where: { cafeId } });
  await prisma.order.deleteMany({ where: { cafeId } });
  await prisma.cafe.deleteMany({ where: { id: cafeId } });
  io.close();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. The waiter menu matches the guest menu and hides unpublished items', async () => {
  const hidden = await prisma.category.create({
    data: { cafeId: cafe.id, name: 'Secret', slug: 'secret', visibility: 'Hidden' },
  });
  const secret = await makeItem('Secret', { categoryId: hidden.id });
  const staff = await api('/api/waiter/menu', { token: tokens.waiter });
  const guest = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(staff.status, 200, JSON.stringify(staff.body));
  assert.deepEqual(staff.body.data.items, guest.body.data.items);
  assert.deepEqual(staff.body.data.categories, guest.body.data.categories);
  assert.equal(staff.body.data.taxRateBps, 500);
  assert.ok(!staff.body.data.items.some((i) => i.id === secret.id));
  assert.equal((await staffOrder(await newTable(), { items: [line(secret)] })).status, 400);
  assert.equal((await api('/api/waiter/menu')).status, 401);
  assert.equal((await api('/api/waiter/menu', { token: tokens.kitchen })).status, 403);
});

test('2. The same items cost the same from a guest or a waiter, and the server sets the price', async () => {
  const table = await newTable();
  const guest = await join(table);
  const body = {
    items: [line(cake, 3, { selectedAddOns: ['cream'], unitPricePaise: 1 }), line(tea, 2)],
    couponCode: 'staff10',
    totalPaise: 1,
  };
  const byGuest = await guestOrder(table, guest.participant, body);
  assert.equal(byGuest.status, 201, JSON.stringify(byGuest.body));
  const byStaff = await placed(table, { ...body, billingPartyId: guest.partyId });
  for (const field of ['subtotalPaise', 'discountPaise', 'taxPaise', 'totalPaise']) {
    assert.equal(byStaff[field], byGuest.body.data.order[field], field);
  }
  // 3 × (150.50 + 25.00) + 2 × 100.00 = 726.50, less 10%, plus 5% tax
  assert.equal(byStaff.subtotalPaise, 72650);
  assert.equal(byStaff.totalPaise, 65385 + Math.round(65385 * 0.05));
});

test('3. Sending an order twice, even at the same moment, places it once', async () => {
  const table = await newTable();
  const item = await makeItem('Counted', { stockQuantity: 10 });
  const body = { idempotencyKey: crypto.randomUUID(), items: [line(item, 2)] };
  const results = await Promise.all([1, 2, 3, 4].map(() => staffOrder(table, body)));
  for (const r of results) assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(new Set(results.map((r) => r.body.data.order.orderNumber)).size, 1);
  const again = await staffOrder(table, body);
  assert.equal(again.status, 200);
  assert.equal(again.body.idempotentReplay, true);
  assert.equal(await stockOf(item), 8);
  assert.equal((await ordersAt(table)).length, 1);
  assert.equal((await billsAt(table)).length, 1);

  // Also when the first of the two takes the last one in stock, for guests as well
  for (let round = 0; round < 4; round += 1) {
    const last = await makeItem('Only', { stockQuantity: 1 });
    const spot = await newTable();
    const { participant, partyId } = await join(spot);
    const twice = { idempotencyKey: crypto.randomUUID(), items: [line(last)] };
    const send = () =>
      round % 2
        ? guestOrder(spot, participant, twice)
        : staffOrder(spot, { ...twice, billingPartyId: partyId });
    const taps = await Promise.all([send(), send(), send()]);
    assert.deepEqual(taps.map((r) => r.status).sort(), [200, 200, 201], JSON.stringify(taps));
    assert.equal(await stockOf(last), 0);
  }

  // Nobody can fetch another person's order by sending its key
  const guest = await join(table);
  assert.equal((await guestOrder(table, guest.participant, body)).status, 409);
  assert.equal((await staffOrder(await newTable(), body)).status, 409);
});

test('4. A guest and a waiter cannot both get the last one', async () => {
  for (let round = 0; round < 5; round += 1) {
    const item = await makeItem('Last', { stockQuantity: 1 });
    const table = await newTable();
    const guest = await join(table);
    const results = await Promise.all([
      guestOrder(table, guest.participant, { items: [line(item)] }),
      staffOrder(table, { items: [line(item)], billingPartyId: guest.partyId }),
    ]);
    assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results));
    // Refused as out of stock, or as already sold out when the other order finished first
    assert.ok(results.some((r) => [400, 409].includes(r.status)));
    assert.equal(await stockOf(item), 0);
    assert.equal((await ordersAt(table)).length, 1);
  }
});

test('4b. Orders holding the same items in a different order do not block each other', async () => {
  const items = await Promise.all(
    ['A', 'B', 'C', 'D'].map((n) => makeItem(`Stock${n}`, { stockQuantity: 100 }))
  );
  const tables = await Promise.all(Array.from({ length: 8 }, () => newTable()));
  for (let round = 0; round < 4; round += 1) {
    const results = await Promise.all(
      tables.map((table, i) =>
        staffOrder(table, {
          newBill: true,
          items: (i % 2 ? [...items].reverse() : items).map((item) => line(item)),
        })
      )
    );
    assert.deepEqual([...new Set(results.map((r) => r.status))], [201], JSON.stringify(results.map((r) => r.body.message)));
  }
  for (const item of items) assert.equal(await stockOf(item), 100 - 32);
});

test('5. Every staff order is on a bill: automatic, chosen or new, never guessed', async () => {
  const table = await newTable();
  const first = await placed(table);
  assert.ok(first.billingPartyId);
  assert.equal(first.billingPartyLabel, 'Bill 1');
  assert.equal(first.source, 'staff');
  assert.equal(first.placedByName, 'Test waiter');

  const asked = await staffOrder(table);
  assert.equal(asked.status, 409);
  assert.equal(asked.body.error.code, 'BILL_CHOICE_REQUIRED');
  assert.deepEqual(asked.body.error.details.bills, [{ id: first.billingPartyId, name: 'Bill 1' }]);

  const same = await placed(table, { billingPartyId: first.billingPartyId });
  assert.equal(same.billingPartyId, first.billingPartyId);
  const other = await placed(table, { newBill: { name: 'Window seats' } });
  assert.notEqual(other.billingPartyId, first.billingPartyId);
  assert.equal(other.billingPartyLabel, 'Window seats');
  assert.equal((await billsAt(table)).length, 2, 'the refused order left no empty bill');

  const elsewhere = await placed(await newTable());
  const wrong = await staffOrder(table, { billingPartyId: elsewhere.billingPartyId });
  assert.equal(wrong.status, 404);
  assert.equal(
    (await staffOrder(table, { billingPartyId: first.billingPartyId, newBill: true })).status,
    400
  );
  assert.equal((await staffOrder(table, { billingPartyId: 'unassigned' })).status, 400);

  // A paid bill takes no more orders; with no open bill left, the next order starts a new one
  const solo = await newTable();
  const paidOrder = await placed(solo);
  assert.equal((await payParty(solo, paidOrder.billingPartyId)).status, 200);
  const late = await staffOrder(solo, { billingPartyId: paidOrder.billingPartyId });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'BILLING_PARTY_PAID');
  assert.notEqual((await placed(solo)).billingPartyId, paidOrder.billingPartyId);
});

test('6. Paying a bill while a waiter adds to it never hides an unpaid order', async () => {
  for (let round = 0; round < 8; round += 1) {
    const table = await newTable();
    const { billingPartyId } = await placed(table);
    const [paid, added] = await Promise.all([
      payParty(table, billingPartyId),
      staffOrder(table, { billingPartyId }),
    ]);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.ok([201, 409].includes(added.status), JSON.stringify(added.body));
    const party = await prisma.billingParty.findUnique({ where: { id: billingPartyId } });
    const unpaid = (await ordersAt(table)).filter((o) => o.paymentStatus === 'Pending');
    if (unpaid.length > 0) {
      assert.equal(party.isPaidLocked, false);
      assert.notEqual(party.paymentStatus, 'paid');
    }
  }
});

test('7. Two waiters starting a table together, and guests joining meanwhile, all work', async () => {
  for (let round = 0; round < 5; round += 1) {
    const table = await newTable();
    const both = await Promise.all([staffOrder(table), staffOrder(table, {}, tokens.waiter2)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], JSON.stringify(both.map((r) => r.body)));
    assert.equal(both.find((r) => r.status === 409).body.error.code, 'BILL_CHOICE_REQUIRED');
    assert.equal((await billsAt(table)).length, 1);

    const [a, b, ordered] = await Promise.all([
      join(table),
      join(table, { displayName: 'Ravi' }),
      staffOrder(table, { newBill: true }),
    ]);
    assert.equal(ordered.status, 201, JSON.stringify(ordered.body));
    assert.notEqual(a.partyId, b.partyId);
    const numbers = (await billsAt(table)).map((p) => p.partyNumber).sort();
    assert.deepEqual(numbers, [1, 2, 3, 4]);
    assert.equal(await prisma.tableSession.count({ where: { tableId: table.id } }), 1);
  }
});

test('8. Only waiters of this cafe, at their own or unassigned tables, can order', async () => {
  const mine = await newTable({ assignedWaiterId: users.waiter.id });
  const order = await placed(mine);
  assert.equal((await staffOrder(mine, { newBill: true }, tokens.waiter2)).status, 403);
  assert.equal((await cancel(order.orderNumber, tokens.waiter2)).status, 403);
  assert.equal((await staffOrder(mine, { newBill: true }, tokens.otherWaiter)).status, 404);
  assert.equal((await cancel(order.orderNumber, tokens.otherWaiter)).status, 404);
  for (const role of ['kitchen', 'owner']) {
    assert.equal((await staffOrder(mine, { newBill: true }, tokens[role])).status, 403);
    assert.equal((await cancel(order.orderNumber, tokens[role])).status, 403);
  }
  assert.equal((await staffOrder(mine, { newBill: true }, null)).status, 401);
  assert.equal((await staffOrder({ id: 'nope' })).status, 400);
  const retired = await newTable({ retiredAt: new Date() });
  assert.equal((await staffOrder(retired)).status, 404);

  const foreign = await prisma.menuItem.create({
    data: {
      cafeId: otherCafe.id,
      categoryId: (
        await prisma.category.create({
          data: { cafeId: otherCafe.id, name: 'X', slug: 'x', visibility: 'Published' },
        })
      ).id,
      slug: 'foreign',
      name: 'Foreign',
      pricePaise: 1,
    },
  });
  assert.equal((await staffOrder(await newTable(), { items: [line(foreign)] })).status, 400);
  assert.equal((await ordersAt(mine)).length, 1);
});

test('9. Bad orders are refused and leave nothing behind', async () => {
  const table = await newTable();
  const soldOut = await makeItem('Gone', { availability: 'Sold out' });
  for (const body of [
    { idempotencyKey: 'short' },
    { idempotencyKey: undefined },
    { items: [] },
    { items: [line(tea, 0)] },
    { items: [line(tea, 1.5)] },
    { items: [line(soldOut)] },
    { items: [line(cake, 1, { selectedAddOns: ['gold'] })] },
    { couponCode: 'NOPE' },
  ]) {
    const res = await staffOrder(table, body);
    assert.ok([400, 404, 409].includes(res.status), `${JSON.stringify(body)}: ${res.status}`);
  }
  assert.equal((await ordersAt(table)).length, 0);
  assert.equal((await prisma.table.findUnique({ where: { id: table.id } })).status, 'Available');
});

test('10. Guest-only limits do not stop staff, but a table being closed does', async () => {
  const table = await newTable();
  const guest = await join(table);
  await setPreferences({
    acceptNewOrders: false,
    acceptOrdersOutsideHours: false,
    requireCustomerDetails: true,
    payBeforeCooking: true,
    paymentMethods: 'online',
  });
  try {
    assert.equal((await guestOrder(table, guest.participant)).status, 403);
    const order = await placed(table, { billingPartyId: guest.partyId });
    assert.equal(order.paymentMethod, 'pay_at_counter');
    const queue = await api('/api/kitchen/orders?limit=100', { token: tokens.kitchen });
    const ticket = queue.body.data.orders.find((o) => o.orderNumber === order.orderNumber);
    assert.equal(ticket.placedByName, 'Test waiter');
  } finally {
    await setPreferences(cafe.preferences);
  }

  const busy = await newTable();
  const { billingPartyId } = await placed(busy);
  for (let i = 0; i < MAX_UNSERVED_ORDERS_PER_TABLE; i += 1) await placed(busy, { billingPartyId });
  const phone = await join(busy);
  assert.equal((await guestOrder(busy, phone.participant)).status, 409);

  const closing = await api(`/api/waiter/tables/${table.id}/session/closing`, {
    method: 'POST',
    token: tokens.waiter,
    body: { closing: true },
  });
  assert.equal(closing.status, 200, JSON.stringify(closing.body));
  const refused = await staffOrder(table, { billingPartyId: guest.partyId });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'TABLE_SESSION_CLOSING');
});

test('11. The kitchen and the guests on that bill see the order live; guests can pay, not cancel', async () => {
  const table = await newTable();
  const guest = await join(table);
  const stranger = await join(table, { displayName: 'Ravi' });
  const kitchen = await connect({ token: tokens.kitchen });
  const kitchenEvent = new Promise((resolve) => kitchen.once('kitchen:order_created', resolve));
  const order = await placed(table, {
    billingPartyId: guest.partyId,
    hasAllergy: true,
    noteText: 'No nuts',
  });
  const event = await kitchenEvent;
  assert.equal(event.orderNumber, order.orderNumber);
  assert.equal(event.source, 'staff');
  assert.equal(event.placedByName, 'Test waiter');
  assert.equal((await orderRow(order.orderNumber)).noteTag, 'ALLERGY');

  const view = (who) =>
    api(`/api/public/${cafe.slug}/table-session`, { qrToken: table.qrToken, participant: who.participant });
  const seen = (await view(guest)).body.data.orders;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].order.source, 'staff');
  assert.ok(!JSON.stringify(seen).includes('Test waiter'), 'guests do not get the staff name');
  assert.equal((await view(stranger)).body.data.orders.length, 0);

  const guestCancel = await api(`/api/public/${cafe.slug}/orders/${order.orderNumber}/cancel`, {
    method: 'POST',
    token: seen[0].trackingToken,
  });
  assert.equal(guestCancel.status, 409, JSON.stringify(guestCancel.body));
  assert.match(guestCancel.body.error.message, /staff member placed this order/);

  const claim = await api(`/api/public/${cafe.slug}/bill/upi`, {
    method: 'POST',
    qrToken: table.qrToken,
    participant: guest.participant,
    body: { reference: '123456789012' },
  });
  assert.ok([200, 201].includes(claim.status), JSON.stringify(claim.body));
  assert.equal((await cancel(order.orderNumber)).status, 409, 'a UPI payment is being checked');
  assert.equal((await orderRow(order.orderNumber)).status, 'new');
});

test('11b. Waiters hear at once when the kitchen accepts or rejects, and when the menu changes', async () => {
  const mine = await connect({ token: tokens.waiter });
  const other = await connect({ token: tokens.waiter2 });
  const heard = { mine: [], other: [] };
  mine.on('order:status_updated', (p) => heard.mine.push(p));
  other.on('order:status_updated', (p) => heard.other.push(p));
  const menuNews = Promise.all(
    [mine, other].map((s) => new Promise((resolve) => s.once('menu:updated', resolve)))
  );
  const item = await makeItem('Crumble');
  const table = await newTable({ assignedWaiterId: users.waiter.id });
  const order = await placed(table, { items: [line(item)] });
  const next = await placed(table, { billingPartyId: order.billingPartyId });
  assert.equal((await kitchenStatus(next.orderNumber, 'accepted')).status, 200);
  const rejected = await api(`/api/kitchen/orders/${order.orderNumber}/reject`, {
    method: 'PATCH',
    token: tokens.kitchen,
    body: { reason: 'out_of_stock', outOfStockItemIds: [item.id] },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal((await menuNews)[0].availability, 'Sold out');
  for (let i = 0; i < 40 && heard.mine.length < 2; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(heard.mine.map((p) => [p.orderNumber, p.status]).sort(), [
    [order.orderNumber, 'rejected'],
    [next.orderNumber, 'accepted'],
  ]);
  assert.equal(heard.other.length, 0, 'only the waiter of that table is told');

  // A waiter whose connection dropped meanwhile can still look up why
  const details = await api(`/api/waiter/orders/${order.orderNumber}`, { token: tokens.waiter });
  assert.equal(details.body.data.order.status, 'rejected');
  assert.match(details.body.data.order.statusReason, /stock/i);
});

test('12. A waiter can take back a staff order until the kitchen accepts it', async () => {
  const item = await makeItem('Fragile', { stockQuantity: 2 });
  const table = await newTable();
  const order = await placed(table, { items: [line(item, 2)], couponCode: 'STAFF10' });
  const uses = async () =>
    (await prisma.coupon.findFirst({ where: { cafeId: cafe.id, code: 'STAFF10' } })).usedCount;
  const usedBefore = await uses();
  assert.equal(await stockOf(item), 0);
  const cancelled = await cancel(order.orderNumber, tokens.waiter, { reason: 'Wrong table' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.order.status, 'cancelled');
  assert.equal((await orderRow(order.orderNumber)).statusReason, 'Wrong table');
  assert.equal(await stockOf(item), 2);
  assert.equal(await uses(), usedBefore - 1);
  assert.equal((await cancel(order.orderNumber)).status, 200, 'a second tap is harmless');
  assert.equal(await stockOf(item), 2);
  assert.equal((await prisma.table.findUnique({ where: { id: table.id } })).status, 'Available');

  const accepted = await placed(await newTable());
  assert.equal((await kitchenStatus(accepted.orderNumber, 'accepted')).status, 200);
  assert.equal((await cancel(accepted.orderNumber)).status, 409);

  const paidTable = await newTable();
  const paid = await placed(paidTable);
  assert.equal((await payParty(paidTable, paid.billingPartyId)).status, 200);
  assert.equal((await cancel(paid.orderNumber)).status, 409);

  const guestTable = await newTable();
  const guest = await join(guestTable);
  const own = await guestOrder(guestTable, guest.participant);
  assert.equal((await cancel(own.body.data.order.orderNumber)).status, 409);
  assert.equal((await cancel(999999)).status, 404);

  // The kitchen accepting and the waiter cancelling at once: exactly one of them wins
  for (let round = 0; round < 5; round += 1) {
    const race = await placed(await newTable());
    const [accept, take] = await Promise.all([
      kitchenStatus(race.orderNumber, 'accepted'),
      cancel(race.orderNumber),
    ]);
    assert.deepEqual([accept.status, take.status].sort(), [200, 409]);
    const { status } = await orderRow(race.orderNumber);
    assert.equal(status, accept.status === 200 ? 'accepted' : 'cancelled');
  }
});

test('13. A staff order goes from kitchen to payment, and who placed it stays on record', async () => {
  const table = await newTable();
  const order = await placed(table, { customerName: 'Meera' });
  for (const status of ['accepted', 'preparing', 'ready']) {
    assert.equal((await kitchenStatus(order.orderNumber, status)).status, 200);
  }
  const served = await api(`/api/waiter/orders/${order.orderNumber}/serve`, {
    method: 'PATCH',
    token: tokens.waiter,
    body: {},
  });
  assert.equal(served.status, 200, JSON.stringify(served.body));
  const session = await api(`/api/waiter/tables/${table.id}/session`, { token: tokens.waiter });
  const [bill] = session.body.data.session.billingParties;
  assert.equal(bill.orders[0].placedByName, 'Test waiter');
  assert.equal(bill.orders[0].customerName, 'Meera');
  assert.equal(bill.totals.outstandingPaise, order.totalPaise);
  assert.equal((await payParty(table, order.billingPartyId)).status, 200);
  assert.equal((await prisma.table.findUnique({ where: { id: table.id } })).status, 'Available');

  const admin = await api(`/api/admin/orders/${order.orderNumber}`, { token: tokens.owner });
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  assert.ok(JSON.stringify(admin.body).includes('"source":"staff"'));
  const log = await prisma.securityEvent.findFirst({
    where: { cafeId: cafe.id, action: 'staff.order.placed', orderNumber: order.orderNumber },
  });
  assert.equal(log.userId, users.waiter.id);

  // Deleting the account keeps the order and the name on it
  await makeStaff('leaver', cafe.id, 'waiter');
  const last = await staffOrder(await newTable(), {}, tokens.leaver);
  assert.equal(last.status, 201);
  await prisma.user.delete({ where: { id: users.leaver.id } });
  const kept = await orderRow(last.body.data.order.orderNumber);
  assert.equal(kept.placedById, null);
  assert.equal(kept.placedByName, 'Test leaver');

  await assert.rejects(
    prisma.order.update({ where: { id: kept.id }, data: { source: 'robot' } }),
    /orders_source_check/
  );
});
