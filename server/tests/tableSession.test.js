// Multi-phone ordering at one table: several guests scan the same table QR code, each joins the
// table session with their own credential, orders, tracks and pays on their own, and staff see
// the table's orders together and close the session safely.
// Runs against the seeded demo cafe (npm run seed first) on tables created for this run.
import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Table } from '../src/models/Table.js';
import { TableSession } from '../src/models/TableSession.js';
import { initSocketServer } from '../src/socket/socketServer.js';

const PASSWORD = 'CafeFlowDev!2026';
const SLUG = 'willow-and-oak';
const RUN = Date.now().toString().slice(-6);
const RZP = Object.freeze({
  keyId: 'rzp_test_session_key',
  keySecret: 'mock_session_key_secret_not_real',
  webhookSecret: 'mock_session_webhook_secret_not_real',
  currency: 'INR',
});

const gatewayPayments = new Map();
let rzpSeq = 0;
const razorpayGateway = {
  async createOrder({ amount, currency, receipt, notes }) {
    rzpSeq += 1;
    return { id: `order_sess_${RUN}_${rzpSeq}`, amount, currency, receipt, notes };
  },
  async fetchPayment(id) {
    return gatewayPayments.get(id);
  },
};
const sign = (orderId, paymentId) =>
  crypto.createHmac('sha256', RZP.keySecret).update(`${orderId}|${paymentId}`).digest('hex');

let httpServer;
let io;
let baseUrl;
let cafe;
let otherCafe;
let originalPreferences;
let items = [];
const tables = {};
const tokens = {};
const sockets = [];

// Guests at the main table: each phone keeps its own participant token and tracking tokens
const guests = { A: {}, B: {}, C: {} };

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

async function login(email) {
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

async function newTable(targetCafe, number) {
  await prisma.table.deleteMany({ where: { cafeId: targetCafe.id, number } });
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: targetCafe.id,
      number,
      seats: 4,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { table, qrToken };
}

const join = (tableKey, participant, body = {}) =>
  api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: tables[tableKey].qrToken,
    participant,
    body,
  });

function orderBody(tableKey, lines, extra = {}) {
  return {
    tableNumber: tables[tableKey].table.number,
    idempotencyKey: crypto.randomUUID(),
    paymentMethod: 'pay_at_counter',
    items: lines.map(([item, quantity]) => ({ menuItemId: String(item.id), quantity })),
    ...extra,
  };
}

const placeOrder = (tableKey, participant, body) =>
  api(`/api/public/${SLUG}/orders`, {
    method: 'POST',
    qrToken: tables[tableKey].qrToken,
    participant,
    body,
  });

function connectSocket(auth = {}) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      sockets.push(socket);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

const emitWithAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

function waitFor(socket, event, predicate = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

/** Collects every event of a name a socket receives, to check nothing arrives (or arrives twice). */
function record(socket, event) {
  const seen = [];
  socket.on(event, (payload) => seen.push(payload));
  return seen;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function joinSessionSocket(guest, tableKey = 'main') {
  const socket = await connectSocket();
  const ack = await emitWithAck(socket, 'customer:join_table_session', {
    cafeSlug: SLUG,
    qrToken: tables[tableKey].qrToken,
    participantToken: guest.participantToken,
  });
  return { socket, ack };
}

async function moveThroughKitchen(orderNumber, statuses) {
  for (const status of statuses) {
    const res = await api(`/api/kitchen/orders/${orderNumber}/status`, {
      method: 'PATCH',
      token: tokens.kitchen,
      body: { status },
    });
    assert.equal(res.status, 200, `${orderNumber} -> ${status}: ${JSON.stringify(res.body)}`);
  }
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await prisma.cafe.findUnique({ where: { slug: SLUG } });
  assert.ok(cafe, 'run npm run seed first');
  originalPreferences = { ...(cafe.preferences || {}) };
  await prisma.cafe.update({
    where: { id: cafe.id },
    data: {
      preferences: {
        ...originalPreferences,
        paymentMethods: 'both',
        payBeforeCooking: false,
        acceptNewOrders: true,
        acceptOrdersOutsideHours: true,
      },
      upi: {
        ...(cafe.upi || {}),
        enabled: false,
      },
    },
  });
  items = await prisma.menuItem.findMany({
    where: {
      cafeId: cafe.id,
      availability: { not: 'Sold out' },
      stockQuantity: null,
    },
    orderBy: { name: 'asc' },
    take: 3,
  });
  assert.equal(items.length, 3, 'need three menu items without stock tracking');

  otherCafe = await prisma.cafe.upsert({
    where: { slug: `other-cafe-${RUN}` },
    update: {},
    create: {
      name: `Other Cafe ${RUN}`,
      slug: `other-cafe-${RUN}`,
      contactEmail: `owner-${RUN}@other-cafe.local`,
    },
  });

  const app = createApp({ nodeEnv: 'test', razorpayGateway, razorpayConfig: RZP });
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer, {});
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  tokens.owner = await login('owner@willow-demo.local');
  tokens.kitchen = await login('kitchen@willow-demo.local');
  tokens.waiter = await login('waiter@willow-demo.local');

  const suffix = RUN.slice(-2);
  tables.main = await newTable(cafe, `S${suffix}`);
  tables.rush = await newTable(cafe, `R${suffix}`);
  tables.blocked = await newTable(cafe, `B${suffix}`);
  tables.foreign = await newTable(otherCafe, `F${suffix}`);
});

after(async () => {
  for (const s of sockets) s.disconnect();
  try {
    const tableIds = Object.values(tables).map((t) => t.table.id);
    const orders = await prisma.order.findMany({ where: { tableId: { in: tableIds } }, select: { id: true } });
    await prisma.$transaction([
      prisma.payment.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } }),
      prisma.order.deleteMany({ where: { tableId: { in: tableIds } } }),
      prisma.tableSession.deleteMany({ where: { tableId: { in: tableIds } } }),
      prisma.assistanceRequest.deleteMany({ where: { tableId: { in: tableIds } } }),
      prisma.securityEvent.deleteMany({
        where: {
          cafeId: cafe.id,
          event: 'table_session',
          tableNumber: { in: Object.values(tables).map((t) => t.table.number) },
        },
      }),
      prisma.table.deleteMany({ where: { id: { in: tableIds } } }),
      prisma.cafe.delete({ where: { id: otherCafe.id } }),
      prisma.cafe.update({ where: { id: cafe.id }, data: { preferences: originalPreferences } }),
    ]);
  } finally {
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await disconnectDB();
  }
});

test('1. The first guest to scan an unused table QR code starts a session', async () => {
  const res = await join('main', undefined, { displayName: 'Asha <b>' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { session, participantToken } = res.body.data;
  assert.match(participantToken, /^[a-f0-9]{64}$/);
  assert.equal(session.status, 'active');
  assert.equal(session.tableNumber, tables.main.table.number);
  assert.equal(session.participantCount, 1);
  assert.equal(session.participant.displayName, 'Asha b', 'markup is stripped from names');
  assert.equal(session.participant.label, 'Asha b');
  assert.ok(Number.isInteger(session.number));
  Object.assign(guests.A, { participantToken, participantId: session.participant.participantId });
  guests.sessionNumber = session.number;

  // Only the hash of the credential is stored
  const stored = await prisma.tableSession.findFirst({
    where: { tableId: tables.main.table.id, isOpen: true },
    include: { participants: true },
  });
  assert.equal(stored.participants.length, 1);
  assert.notEqual(stored.participants[0].tokenHash, participantToken);
  assert.equal(stored.participants[0].tokenHash, TableSession.hashParticipantToken(participantToken));
  assert.equal(JSON.stringify(res.body).includes(stored.participants[0].tokenHash), false);
});

test('2 & 3. A second and third phone join the same session; a phone that rejoins keeps its identity', async () => {
  const sockA = await joinSessionSocket(guests.A);
  assert.equal(sockA.ack.ok, true, JSON.stringify(sockA.ack));
  guests.A.socket = sockA.socket;
  const joinedSeen = waitFor(sockA.socket, 'table:participant_joined', (p) => p.participantCount === 2);

  const resB = await join('main');
  assert.equal(resB.status, 201);
  assert.equal(resB.body.data.session.number, guests.sessionNumber);
  assert.equal(resB.body.data.session.participantCount, 2);
  assert.equal(resB.body.data.session.participant.label, 'Guest 2');
  Object.assign(guests.B, {
    participantToken: resB.body.data.participantToken,
    participantId: resB.body.data.session.participant.participantId,
  });
  const joined = await joinedSeen;
  assert.equal(joined.label, undefined, 'other groups do not get the name');
  assert.equal(JSON.stringify(joined).includes('participantId'), false, 'guests never see ids of others');

  const resC = await join('main');
  assert.equal(resC.status, 201);
  assert.equal(resC.body.data.session.number, guests.sessionNumber);
  assert.equal(resC.body.data.session.participantCount, 3);
  Object.assign(guests.C, {
    participantToken: resC.body.data.participantToken,
    participantId: resC.body.data.session.participant.participantId,
  });
  assert.equal(new Set([guests.A, guests.B, guests.C].map((g) => g.participantId)).size, 3);

  const again = await join('main', guests.A.participantToken);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.rejoined, true);
  assert.equal(again.body.data.participantToken, undefined, 'the credential is never sent twice');
  assert.equal(again.body.data.session.participant.participantId, guests.A.participantId);
  assert.equal(again.body.data.session.participantCount, 3);

  assert.equal(
    await prisma.tableSession.count({ where: { tableId: tables.main.table.id, isOpen: true } }),
    1
  );
});

test('4, 5, 6 & 11. Each guest orders on their own; all orders join the session and reach the kitchen', async () => {
  const kitchenSocket = await connectSocket({ token: tokens.kitchen });
  const kitchenSeen = record(kitchenSocket, 'kitchen:order_created');

  const [iPizza, iCoffee, iSandwich] = items;
  const plans = { A: [[iPizza, 1]], B: [[iCoffee, 2]], C: [[iSandwich, 1]] };
  for (const key of ['A', 'B', 'C']) {
    const res = await placeOrder('main', guests[key].participantToken, orderBody('main', plans[key]));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    guests[key].orderNumber = res.body.data.order.orderNumber;
    guests[key].trackingToken = res.body.data.trackingToken;
    guests[key].totalPaise = res.body.data.order.totalPaise;
  }
  assert.equal(new Set(['A', 'B', 'C'].map((k) => guests[k].orderNumber)).size, 3);
  assert.equal(new Set(['A', 'B', 'C'].map((k) => guests[k].trackingToken)).size, 3);

  const orders = await prisma.order.findMany({
    where: {
      orderNumber: { in: ['A', 'B', 'C'].map((k) => guests[k].orderNumber) },
      cafeId: cafe.id,
    },
  });
  const session = await prisma.tableSession.findFirst({ where: { tableId: tables.main.table.id, isOpen: true } });
  assert.equal(session.orderCount, 3);
  for (const key of ['A', 'B', 'C']) {
    const order = orders.find((o) => o.orderNumber === guests[key].orderNumber);
    assert.equal(String(order.tableSessionId), String(session.id), 'same session');
    assert.equal(String(order.tableId), String(tables.main.table.id));
    assert.equal(String(order.cafeId), String(cafe.id));
    assert.equal(order.participantId, guests[key].participantId);
    // 6. Each order holds only that guest's dishes, priced by the server
    assert.deepEqual(
      order.items.map((i) => [String(i.menuItemId), i.quantity]),
      plans[key].map(([item, qty]) => [String(item.id), qty])
    );
  }
  assert.deepEqual(
    orders.map((o) => o.participantLabel).sort(),
    ['Asha b', 'Guest 2', 'Guest 3']
  );

  // 6. Each phone's own view lists only its own orders
  for (const key of ['A', 'B', 'C']) {
    const view = await api(`/api/public/${SLUG}/table-session`, {
      qrToken: tables.main.qrToken,
      participant: guests[key].participantToken,
    });
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.deepEqual(
      view.body.data.orders.map((o) => o.order.orderNumber),
      [guests[key].orderNumber]
    );
    assert.equal(view.body.data.orders[0].trackingToken, guests[key].trackingToken);
  }

  // 11. Kitchen: live events and the order list, with who ordered
  await delay(150);
  const liveNumbers = kitchenSeen.map((p) => p.orderNumber);
  for (const key of ['A', 'B', 'C']) assert.ok(liveNumbers.includes(guests[key].orderNumber));
  assert.equal(liveNumbers.filter((n) => n === guests.B.orderNumber).length, 1, 'sent once');
  const list = await api('/api/kitchen/orders?limit=100', { token: tokens.kitchen });
  assert.equal(list.status, 200);
  const listed = list.body.data.orders.filter((o) => o.tableNumber === tables.main.table.number);
  assert.equal(listed.length, 3);
  assert.ok(listed.every((o) => o.participantLabel && o.tableSessionId === String(session.id)));
});

test('7 & 8. A guest cannot see or change another guest\'s order', async () => {
  const peek = await api(`/api/public/${SLUG}/orders/${guests.B.orderNumber}`, {
    token: guests.A.trackingToken,
  });
  assert.ok([401, 403, 404].includes(peek.status), `got ${peek.status}`);
  assert.equal(JSON.stringify(peek.body).includes('Guest 2'), false);

  const cancel = await api(`/api/public/${SLUG}/orders/${guests.B.orderNumber}/cancel`, {
    method: 'POST',
    token: guests.A.trackingToken,
  });
  assert.ok([401, 403, 404].includes(cancel.status), `got ${cancel.status}`);
  const stillB = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: guests.B.orderNumber } });
  assert.equal(stillB.status, 'new');

  // A participant credential does not unlock another guest's orders either
  const view = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: tables.main.qrToken,
    participant: guests.A.participantToken,
  });
  assert.equal(JSON.stringify(view.body).includes(guests.B.trackingToken), false);
});

test('9. Many phones scanning at the same moment share one session', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => join('rush')));
  for (const r of results) assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(new Set(results.map((r) => r.body.data.session.number)).size, 1);
  const open = await prisma.tableSession.findMany({
    where: { tableId: tables.rush.table.id, isOpen: true },
    include: { participants: true },
  });
  assert.equal(open.length, 1);
  assert.equal(open[0].participants.length, 12);
  assert.equal(new Set(open[0].participants.map((p) => p.participantId)).size, 12);
});

test('10. Sending the same order twice creates it once', async () => {
  const body = orderBody('main', [[items[0], 1]]);
  const [first, second] = await Promise.all([
    placeOrder('main', guests.C.participantToken, body),
    placeOrder('main', guests.C.participantToken, body),
  ]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [200, 201], JSON.stringify([first.body, second.body]));
  assert.equal(first.body.data.order.orderNumber, second.body.data.order.orderNumber);
  assert.equal(await prisma.order.count({ where: { cafeId: cafe.id, idempotencyKey: body.idempotencyKey } }), 1);
  guests.C.secondOrderNumber = first.body.data.order.orderNumber;
  // Cancel it so the rest of the table flow stays simple
  const res = await api(`/api/public/${SLUG}/orders/${guests.C.secondOrderNumber}/cancel`, {
    method: 'POST',
    token: first.body.data.trackingToken,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

test('12. The waiter sees every order at the table, who placed it, and the money', async () => {
  const tablesRes = await api('/api/waiter/tables?limit=100', { token: tokens.waiter });
  assert.equal(tablesRes.status, 200);
  const card = tablesRes.body.data.tables.find((t) => t.number === tables.main.table.number);
  assert.ok(card.session, 'table card carries the session');
  assert.equal(card.session.participantCount, 3);
  assert.equal(card.session.counts.pending, 3);
  const expectedTotal = guests.A.totalPaise + guests.B.totalPaise + guests.C.totalPaise;
  assert.equal(card.session.totals.totalPaise, expectedTotal);
  assert.equal(card.session.totals.outstandingPaise, expectedTotal);
  assert.equal(card.session.paymentStatus, 'unpaid');

  const detail = await api(`/api/waiter/tables/${tables.main.table.id}/session`, {
    token: tokens.waiter,
  });
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  const { session } = detail.body.data;
  assert.equal(session.number, guests.sessionNumber);
  const byNumber = Object.fromEntries(session.orders.map((o) => [o.orderNumber, o]));
  assert.equal(byNumber[guests.A.orderNumber].participantLabel, 'Asha b');
  assert.equal(byNumber[guests.B.orderNumber].participantLabel, 'Guest 2');
  assert.equal(byNumber[guests.C.orderNumber].participantLabel, 'Guest 3');
  assert.equal(byNumber[guests.C.secondOrderNumber].status, 'cancelled');
  assert.equal(session.canClose, false);
  assert.equal(JSON.stringify(detail.body).includes('tokenHash'), false);
});

test('13 & 14. Status changes reach only the guest who ordered, also after reconnecting', async () => {
  const sockB = await joinSessionSocket(guests.B);
  assert.equal(sockB.ack.ok, true);
  assert.deepEqual(sockB.ack.orderNumbers, [guests.B.orderNumber]);
  const bSeen = record(sockB.socket, 'order:status_updated');

  const aUpdate = waitFor(
    guests.A.socket,
    'order:status_updated',
    (p) => p.orderNumber === guests.A.orderNumber && p.status === 'accepted'
  );
  await moveThroughKitchen(guests.A.orderNumber, ['accepted']);
  await aUpdate;
  await delay(150);
  assert.equal(bSeen.filter((p) => p.orderNumber === guests.A.orderNumber).length, 0);

  // 14. A loses connection, comes back on a new socket with the same credentials
  guests.A.socket.disconnect();
  const back = await joinSessionSocket(guests.A);
  assert.equal(back.ack.ok, true);
  assert.equal(back.ack.session.participant.participantId, guests.A.participantId);
  assert.ok(back.ack.orderNumbers.includes(guests.A.orderNumber));
  guests.A.socket = back.socket;
  const aSeen = record(back.socket, 'order:status_updated');
  await moveThroughKitchen(guests.A.orderNumber, ['preparing']);
  await delay(200);
  assert.equal(aSeen.filter((p) => p.status === 'preparing').length, 1, 'once, not duplicated');

  // A phone that lost its stored orders gets them (and their tracking) back from the session
  const view = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: tables.main.qrToken,
    participant: guests.A.participantToken,
  });
  assert.equal(view.body.data.orders[0].trackingToken, guests.A.trackingToken);

  const extra = await placeOrder('main', guests.A.participantToken, orderBody('main', [[items[1], 1]], { paymentMethod: 'razorpay' }));
  assert.equal(extra.status, 201, JSON.stringify(extra.body));
  guests.A.onlineOrderNumber = extra.body.data.order.orderNumber;
  guests.A.onlineTrackingToken = extra.body.data.trackingToken;
  guests.A.onlineTotalPaise = extra.body.data.order.totalPaise;
  sockB.socket.disconnect();
});

test('15 & 16. One guest paying online does not pay for or close anyone else', async () => {
  const start = await api(`/api/public/${SLUG}/orders/${guests.A.onlineOrderNumber}/payment/razorpay`, {
    method: 'POST',
    token: guests.A.onlineTrackingToken,
  });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const rzpOrderId = start.body.data.razorpayOrderId;
  const paymentId = `pay_sess_${RUN}`;
  gatewayPayments.set(paymentId, {
    id: paymentId,
    order_id: rzpOrderId,
    amount: guests.A.onlineTotalPaise,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });
  const verify = await api(`/api/public/${SLUG}/orders/${guests.A.onlineOrderNumber}/payment/verify`, {
    method: 'POST',
    token: guests.A.onlineTrackingToken,
    body: { razorpay_order_id: rzpOrderId, razorpay_payment_id: paymentId, razorpay_signature: sign(rzpOrderId, paymentId) },
  });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.data.paymentStatus, 'Paid');

  const again = await api(`/api/public/${SLUG}/orders/${guests.A.onlineOrderNumber}/payment/verify`, {
    method: 'POST',
    token: guests.A.onlineTrackingToken,
    body: { razorpay_order_id: rzpOrderId, razorpay_payment_id: paymentId, razorpay_signature: sign(rzpOrderId, paymentId) },
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadyVerified, true, 'verifying twice does not pay twice');

  const paidOrder = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: guests.A.onlineOrderNumber } });
  const payments = await prisma.payment.findMany({ where: { orderId: paidOrder.id } });
  assert.equal(payments.length, 1);
  assert.equal(String(payments[0].tableSessionId), String(paidOrder.tableSessionId));

  for (const key of ['A', 'B', 'C']) {
    const other = await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: guests[key].orderNumber } });
    assert.equal(other.paymentStatus, 'Pending', `${key}'s order is untouched`);
  }
  assert.equal(await prisma.payment.count({ where: { tableSessionId: paidOrder.tableSessionId } }), 1);

  // 16. Still the same open session
  const session = await prisma.tableSession.findFirst({ where: { tableId: tables.main.table.id, isOpen: true } });
  assert.equal(session.status, 'active');
  assert.equal(session.number, guests.sessionNumber);
});

test('17. The session cannot close while orders, payments or waiter calls are open', async () => {
  const call = await api(`/api/public/${SLUG}/assistance`, {
    method: 'POST',
    qrToken: tables.main.qrToken,
    body: { tableNumber: tables.main.table.number, requestType: 'waiter_assistance' },
  });
  assert.equal(call.status, 201, JSON.stringify(call.body));

  const close = await api(`/api/waiter/tables/${tables.main.table.id}/session/close`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(close.status, 409);
  assert.equal(close.body.error.code, 'TABLE_SESSION_HAS_BLOCKERS');
  const types = new Set(close.body.error.details.blockers.map((b) => b.type));
  assert.ok(types.has('order_open'));
  assert.ok(types.has('assistance_open'));

  // A waiter cannot force it closed
  const forced = await api(`/api/waiter/tables/${tables.main.table.id}/session/close`, {
    method: 'POST',
    token: tokens.waiter,
    body: { override: true, reason: 'They left' },
  });
  assert.equal(forced.status, 403);
  assert.ok(await prisma.tableSession.findFirst({ where: { tableId: tables.main.table.id, isOpen: true }, select: { id: true } }));

  await prisma.assistanceRequest.updateMany({
    where: { tableId: tables.main.table.id },
    data: { status: 'resolved', resolvedAt: new Date() },
  });
});

test('18 & 19. Staff finish the orders; the session closes and old credentials stop working', async () => {
  // Serving and completing four orders takes a few seconds
  const closedSeen = waitFor(guests.A.socket, 'table:session_closed', () => true, 30000);
  closedSeen.catch(() => {});

  const online = guests.A.onlineOrderNumber;
  // The order A placed after reconnecting is followed on A's open socket without subscribing again
  const aUpdates = record(guests.A.socket, 'order:status_updated');
  await moveThroughKitchen(guests.A.orderNumber, ['ready']);
  await moveThroughKitchen(guests.B.orderNumber, ['accepted', 'preparing', 'ready']);
  await moveThroughKitchen(guests.C.orderNumber, ['accepted', 'preparing', 'ready']);
  await moveThroughKitchen(online, ['accepted', 'preparing', 'ready']);
  await delay(150);
  assert.deepEqual(
    aUpdates.filter((p) => p.orderNumber === online).map((p) => p.status),
    ['accepted', 'preparing', 'ready'],
    'each update arrives once'
  );
  assert.equal(aUpdates.filter((p) => p.orderNumber === guests.B.orderNumber).length, 0);
  for (const n of [guests.A.orderNumber, guests.B.orderNumber, guests.C.orderNumber, online]) {
    const served = await api(`/api/waiter/orders/${n}/serve`, { method: 'PATCH', token: tokens.waiter });
    assert.equal(served.status, 200, JSON.stringify(served.body));
  }
  // Paying one order at the counter and completing it does not end the visit for the others
  const first = await api(`/api/waiter/orders/${guests.B.orderNumber}/complete`, {
    method: 'PATCH',
    token: tokens.waiter,
    body: { paymentCollected: true },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(await prisma.tableSession.findFirst({ where: { tableId: tables.main.table.id, isOpen: true }, select: { id: true } }));

  for (const n of [guests.A.orderNumber, guests.C.orderNumber, online]) {
    const done = await api(`/api/waiter/orders/${n}/complete`, {
      method: 'PATCH',
      token: tokens.waiter,
      body: { paymentCollected: true },
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  }

  const closed = await closedSeen;
  assert.equal(closed.number, guests.sessionNumber);
  const closedRecord = await prisma.tableSession.findFirst({
    where: { tableId: tables.main.table.id, number: guests.sessionNumber },
  });
  assert.equal(closedRecord.status, 'closed');
  assert.equal(closedRecord.closeReason, 'completed');
  assert.equal(closedRecord.isOpen, null);

  // 19. Old credentials: no session view, no orders, no socket rooms
  const view = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: tables.main.qrToken,
    participant: guests.B.participantToken,
  });
  assert.equal(view.status, 401);
  assert.equal(view.body.error.code, 'TABLE_SESSION_ENDED');
  const late = await placeOrder('main', guests.B.participantToken, orderBody('main', [[items[0], 1]]));
  assert.equal(late.status, 401);
  assert.equal(late.body.error.code, 'TABLE_SESSION_ENDED');
  const sock = await joinSessionSocket(guests.C);
  assert.equal(sock.ack.ok, false);
  assert.equal(sock.ack.code, 'TABLE_SESSION_ENDED');

  // Staff still see the history
  const history = await prisma.order.count({ where: { tableSessionId: closedRecord.id } });
  assert.equal(history, 5);
});

test('18. Staff close a session with nothing open; owners can override with an audited reason', async () => {
  const rushClose = await api(`/api/waiter/tables/${tables.rush.table.id}/session/close`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(rushClose.status, 200, JSON.stringify(rushClose.body));
  assert.equal(rushClose.body.data.closeReason, 'staff');

  const joined = await join('blocked');
  assert.equal(joined.status, 201);
  const order = await placeOrder('blocked', joined.body.data.participantToken, orderBody('blocked', [[items[0], 1]]));
  assert.equal(order.status, 201);

  // Last orders: new orders and new phones are refused, the guest's phone is told
  const closing = await api(`/api/waiter/tables/${tables.blocked.table.id}/session/closing`, {
    method: 'POST',
    token: tokens.waiter,
    body: { closing: true },
  });
  assert.equal(closing.status, 200);
  assert.equal(closing.body.data.session.status, 'closing');
  const refused = await placeOrder('blocked', joined.body.data.participantToken, orderBody('blocked', [[items[0], 1]]));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'TABLE_SESSION_CLOSING');
  assert.equal((await join('blocked')).status, 409);

  const noReason = await api(`/api/admin/tables/${tables.blocked.table.id}/session/close`, {
    method: 'POST',
    token: tokens.owner,
    body: { override: true },
  });
  assert.equal(noReason.status, 400);

  const overridden = await api(`/api/admin/tables/${tables.blocked.table.id}/session/close`, {
    method: 'POST',
    token: tokens.owner,
    body: { override: true, reason: 'Guests walked out after an argument' },
  });
  assert.equal(overridden.status, 200, JSON.stringify(overridden.body));
  assert.equal(overridden.body.data.closeReason, 'override');
  const audit = await prisma.securityEvent.findFirst({
    where: {
      cafeId: cafe.id,
      action: 'table.session.override_closed',
      tableNumber: tables.blocked.table.number,
    },
  });
  assert.ok(audit, 'override is in the audit log');
  assert.match(audit.reason, /walked out/);
  // The open order is still there for staff to finish
  const kept = await prisma.order.findFirst({
    where: { cafeId: cafe.id, orderNumber: order.body.data.order.orderNumber },
  });
  assert.equal(kept.status, 'new');
});

test('20. The next guests at the same table start a fresh session', async () => {
  const fresh = await join('main', guests.A.participantToken);
  assert.equal(fresh.status, 201, 'an old credential does not reopen the old session');
  assert.notEqual(fresh.body.data.session.number, guests.sessionNumber);
  assert.equal(fresh.body.data.session.participantCount, 1);
  assert.notEqual(fresh.body.data.participantToken, guests.A.participantToken);

  const view = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: tables.main.qrToken,
    participant: fresh.body.data.participantToken,
  });
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.data.orders, [], 'no orders from the previous group');
});

test('21. Guests of another cafe cannot reach this session', async () => {
  const wrongCafe = await api(`/api/public/${otherCafe.slug}/table-session/join`, {
    method: 'POST',
    qrToken: tables.main.qrToken,
  });
  assert.equal(wrongCafe.status, 401);

  const foreignQr = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: tables.foreign.qrToken,
  });
  assert.equal(foreignQr.status, 401);

  // A valid credential of this table used with another table's QR finds nothing
  const current = await join('main');
  const crossTable = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: tables.rush.qrToken,
    participant: current.body.data.participantToken,
  });
  assert.equal(crossTable.status, 401);
});

test('22. Socket subscriptions without valid credentials are refused', async () => {
  const guest = await connectSocket();
  const noToken = await emitWithAck(guest, 'customer:join_table_session', {
    cafeSlug: SLUG,
    qrToken: tables.main.qrToken,
  });
  assert.equal(noToken.ok, false);

  const fake = await emitWithAck(guest, 'customer:join_table_session', {
    cafeSlug: SLUG,
    qrToken: tables.main.qrToken,
    participantToken: 'f'.repeat(64),
  });
  assert.equal(fake.ok, false);

  const current = await join('main');
  const otherTable = await emitWithAck(guest, 'customer:join_table_session', {
    cafeSlug: SLUG,
    qrToken: tables.rush.qrToken,
    participantToken: current.body.data.participantToken,
  });
  assert.equal(otherTable.ok, false);

  const otherCafeAck = await emitWithAck(guest, 'customer:join_table_session', {
    cafeSlug: otherCafe.slug,
    qrToken: tables.main.qrToken,
    participantToken: current.body.data.participantToken,
  });
  assert.equal(otherCafeAck.ok, false);

  const arbitrary = await emitWithAck(guest, 'join_room', { room: `tablesession:${cafe.id}:x` });
  assert.equal(arbitrary?.ok, false);
  const spoof = await emitWithAck(guest, 'table:session_closed', {});
  assert.equal(spoof?.ok, false);

  const staff = await connectSocket({ token: tokens.waiter });
  const staffAck = await emitWithAck(staff, 'customer:join_table_session', {
    cafeSlug: SLUG,
    qrToken: tables.main.qrToken,
    participantToken: current.body.data.participantToken,
  });
  assert.equal(staffAck.ok, false);

  // The guest's socket is in no session room, so it hears nothing when another phone joins
  const heard = record(guest, 'table:participant_joined');
  await join('main');
  await delay(200);
  assert.equal(heard.length, 0);
});
