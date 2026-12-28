// Multi-Group Table Sessions with Independent Billing end-to-end test suite.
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
  keyId: 'rzp_test_mg_key',
  keySecret: 'mock_mg_key_secret_not_real',
  webhookSecret: 'mock_mg_webhook_secret_not_real',
  currency: 'INR',
});

const gatewayPayments = new Map();
let rzpSeq = 0;
const razorpayGateway = {
  async createOrder({ amount, currency, receipt, notes }) {
    rzpSeq += 1;
    return { id: `order_mg_${RUN}_${rzpSeq}`, amount, currency, receipt, notes };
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
let originalPreferences;
let items = [];
let mainTable;
let secondTable;
const extraTables = [];
const tokens = {};
const sockets = [];

const state = {
  sessionId: null,
  g1: {},
  g1Friend: {},
  g2: {},
};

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

async function makeTable(number) {
  await prisma.table.deleteMany({ where: { cafeId: cafe.id, number } });
  const qrToken = crypto.randomBytes(24).toString('hex');
  const table = await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number,
      seats: 6,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });
  return { table, qrToken };
}

async function makeExtraTable(prefix) {
  const entry = await makeTable(`${prefix}G${RUN.slice(-2)}`);
  extraTables.push(entry);
  return entry;
}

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

function placeOrder(tableEntry, participant, lines, extra = {}) {
  return api(`/api/public/${SLUG}/orders`, {
    method: 'POST',
    qrToken: tableEntry.qrToken,
    participant,
    body: {
      tableNumber: tableEntry.table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      items: lines.map(([item, quantity]) => ({ menuItemId: String(item.id), quantity })),
      ...extra,
    },
  });
}

async function finishOrderInKitchenAndServe(orderNumber) {
  for (const status of ['accepted', 'preparing', 'ready']) {
    const r = await api(`/api/kitchen/orders/${orderNumber}/status`, {
      method: 'PATCH',
      token: tokens.kitchen,
      body: { status },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const s = await api(`/api/waiter/orders/${orderNumber}/serve`, {
    method: 'PATCH',
    token: tokens.waiter,
  });
  assert.equal(s.status, 200, JSON.stringify(s.body));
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
      upi: { ...(cafe.upi || {}), enabled: false },
    },
  });

  items = await prisma.menuItem.findMany({
    where: { cafeId: cafe.id, availability: { not: 'Sold out' }, stockQuantity: null },
    orderBy: { name: 'asc' },
    take: 3,
  });
  assert.equal(items.length, 3);

  const app = createApp({ nodeEnv: 'test', razorpayGateway, razorpayConfig: RZP });
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer, {});
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  tokens.owner = await login('owner@willow-demo.local');
  tokens.kitchen = await login('kitchen@willow-demo.local');
  tokens.waiter = await login('waiter@willow-demo.local');

  const suffix = RUN.slice(-2);
  mainTable = await makeTable(`M${suffix}`);
  secondTable = await makeTable(`N${suffix}`);
});

after(async () => {
  for (const s of sockets) s.disconnect();
  const tableIds = [mainTable, secondTable, ...extraTables].map((entry) => entry.table.id);
  try {
    const orders = await prisma.order.findMany({ where: { tableId: { in: tableIds } }, select: { id: true } });
    await prisma.billPayment.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.upiPayment.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.payment.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
    await prisma.order.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.billingParty.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.tableSession.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.assistanceRequest.deleteMany({ where: { tableId: { in: tableIds } } });
    await prisma.table.deleteMany({ where: { id: { in: tableIds } } });
    await prisma.cafe.update({ where: { id: cafe.id }, data: { preferences: originalPreferences, upi: cafe.upi || {} } });
  } finally {
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await disconnectDB();
  }
});

test('1. Single active session hosts multiple independent billing parties with secure join codes', async () => {
  // First customer starts session + Group 1 ("College Friends")
  const r1 = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { displayName: 'Aarav', kind: 'group', partyName: 'College Friends' },
  });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  state.g1.token = r1.body.data.participantToken;
  state.g1.party = r1.body.data.session.billingParty;
  assert.equal(state.g1.party.name, 'College Friends');
  assert.equal(state.g1.party.kind, 'group');
  assert.match(state.g1.party.joinCode, /^[A-Z2-9]{8}$/);

  // Second customer scans QR without joinCode -> joins SAME session, gets own BillingParty #2
  const r2 = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { displayName: 'Riya', kind: 'individual', partyName: 'Riya Solo' },
  });
  assert.equal(r2.status, 201, JSON.stringify(r2.body));
  state.g2.token = r2.body.data.participantToken;
  state.g2.party = r2.body.data.session.billingParty;
  assert.equal(r2.body.data.session.number, r1.body.data.session.number);
  assert.notEqual(state.g2.party.id, state.g1.party.id);
  assert.notEqual(state.g2.party.joinCode, state.g1.party.joinCode);

  // Third customer joins Group 1 via its joining code
  const r3 = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { displayName: 'Kabir', joinCode: state.g1.party.joinCode },
  });
  assert.equal(r3.status, 201, JSON.stringify(r3.body));
  state.g1Friend.token = r3.body.data.participantToken;
  assert.equal(r3.body.data.session.billingParty.id, state.g1.party.id);
  assert.equal(r3.body.data.session.billingParty.participantCount, 2);

  // Only 1 active TableSession exists, with 2 BillingParties; hash does not leak raw joinCode
  const activeSessions = await prisma.tableSession.findMany({
    where: { tableId: mainTable.table.id, isOpen: true },
    include: { billingParties: true },
  });
  assert.equal(activeSessions.length, 1);
  assert.equal(activeSessions[0].billingParties.length, 2);
  state.sessionId = activeSessions[0].id;
  for (const bp of activeSessions[0].billingParties) {
    assert.notEqual(bp.joinCodeHash, state.g1.party.joinCode);
    assert.equal(bp.joinCodeHash, TableSession.hashJoinCode({
      cafeId: cafe.id,
      sessionId: activeSessions[0].id,
      joinCode: bp.partyNumber === 1 ? state.g1.party.joinCode : state.g2.party.joinCode,
    }));
  }

  // Wrong code & cross-table code usage are rejected
  const badCode = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { joinCode: 'ZZZZ9999' },
  });
  assert.equal(badCode.status, 404);
  const crossTable = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: secondTable.qrToken,
    body: { joinCode: state.g1.party.joinCode },
  });
  assert.equal(crossTable.status, 404);
});

test('2. Multiple orders per group stay isolated by billingPartyId and reach Kitchen & Waiter separately', async () => {
  const kitchenSocket = await connectSocket({ token: tokens.kitchen });
  const kitchenEvents = [];
  kitchenSocket.on('kitchen:order_created', (p) => kitchenEvents.push(p));

  const [itemA, itemB, itemC] = items;
  // Group 1 places 2 separate orders (from Aarav and Kabir)
  const o1 = await placeOrder(mainTable, state.g1.token, [[itemA, 1]]);
  const o2 = await placeOrder(mainTable, state.g1Friend.token, [[itemB, 2]]);
  // Group 2 places 1 order (from Riya)
  const o3 = await placeOrder(mainTable, state.g2.token, [[itemC, 1]]);
  assert.equal(o1.status, 201);
  assert.equal(o2.status, 201);
  assert.equal(o3.status, 201);

  state.g1.orderNumbers = [o1.body.data.order.orderNumber, o2.body.data.order.orderNumber];
  state.g1.totalPaise = o1.body.data.order.totalPaise + o2.body.data.order.totalPaise;
  state.g2.orderNumber = o3.body.data.order.orderNumber;
  state.g2.totalPaise = o3.body.data.order.totalPaise;
  assert.equal(new Set([...state.g1.orderNumbers, state.g2.orderNumber]).size, 3);

  // Verify Group 1 sees ONLY Group 1 orders/bill, and Group 2 sees ONLY Group 2 orders/bill
  const g1View = await api(`/api/public/${SLUG}/table-session`, {
    qrToken: mainTable.qrToken,
    participant: state.g1.token,
  });
  assert.deepEqual(
    g1View.body.data.orders.map((o) => o.order.orderNumber).sort((a, b) => a - b),
    [...state.g1.orderNumbers].sort((a, b) => a - b)
  );
  const g1Bill = await api(`/api/public/${SLUG}/bill`, {
    qrToken: mainTable.qrToken,
    participant: state.g1.token,
  });
  assert.equal(g1Bill.status, 200);
  assert.equal(g1Bill.body.data.bill.orders.length, 2);
  assert.equal(g1Bill.body.data.bill.totalPaise, state.g1.totalPaise);

  const g2Bill = await api(`/api/public/${SLUG}/bill`, {
    qrToken: mainTable.qrToken,
    participant: state.g2.token,
  });
  assert.equal(g2Bill.status, 200);
  assert.equal(g2Bill.body.data.bill.orders.length, 1);
  assert.equal(g2Bill.body.data.bill.totalPaise, state.g2.totalPaise);
  assert.equal(g2Bill.body.data.bill.orders[0].orderNumber, state.g2.orderNumber);

  // Kitchen received all 3 separate orders with billingPartyLabel
  await new Promise((r) => setTimeout(r, 150));
  for (const num of [...state.g1.orderNumbers, state.g2.orderNumber]) {
    assert.ok(kitchenEvents.some((e) => e.orderNumber === num && e.billingPartyLabel));
  }

  // Waiter session endpoint groups orders under billingParties with independent bill endpoint
  const waiterSess = await api(`/api/waiter/tables/${mainTable.table.id}/session`, {
    token: tokens.waiter,
  });
  assert.equal(waiterSess.status, 200);
  assert.equal(waiterSess.body.data.session.billingParties.length, 2);
  const waiterG1Bill = await api(
    `/api/waiter/tables/${mainTable.table.id}/parties/${state.g1.party.id}/bill`,
    { token: tokens.waiter }
  );
  assert.equal(waiterG1Bill.status, 200);
  assert.equal(waiterG1Bill.body.data.bill.totalPaise, state.g1.totalPaise);
  assert.equal(waiterG1Bill.body.data.bill.orders.length, 2);
});

test('3. Paying one billing party does not pay others, keeps table occupied, and locks paid bill against new orders', async () => {
  // Serve all 3 orders so kitchen flow is clear, leaving bills unpaid
  for (const num of [...state.g1.orderNumbers, state.g2.orderNumber]) {
    await finishOrderInKitchenAndServe(num);
  }

  // Group 1 pays its bill via Razorpay
  const start = await api(`/api/public/${SLUG}/bill/payment`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    participant: state.g1.token,
  });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const rzpOrderId = start.body.data.razorpayOrderId;
  const rzpPaymentId = `pay_mg_${RUN}`;
  gatewayPayments.set(rzpPaymentId, {
    id: rzpPaymentId,
    order_id: rzpOrderId,
    amount: state.g1.totalPaise,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });

  const verify = await api(`/api/public/${SLUG}/bill/payment/verify`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    participant: state.g1.token,
    body: {
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: rzpPaymentId,
      razorpay_signature: sign(rzpOrderId, rzpPaymentId),
    },
  });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.data.bill.billingParty.isPaidLocked, true);
  assert.equal(verify.body.data.bill.orders.length, 0);

  // Group 2 is completely unaffected & still unpaid; table stays Occupied
  const g2Bill = await api(`/api/public/${SLUG}/bill`, {
    qrToken: mainTable.qrToken,
    participant: state.g2.token,
  });
  assert.equal(g2Bill.body.data.bill.orders.length, 1);
  assert.equal(g2Bill.body.data.bill.totalPaise, state.g2.totalPaise);
  assert.equal(g2Bill.body.data.bill.billingParty.isPaidLocked, false);

  const tbl = await prisma.table.findUnique({ where: { id: mainTable.table.id } });
  assert.equal(tbl.status, 'Occupied');

  // Group 1 cannot add new orders to their paid bill
  const blocked = await placeOrder(mainTable, state.g1Friend.token, [[items[0], 1]]);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'BILLING_PARTY_PAID');

  // Joining Group 1's code after payment is also blocked
  const joinPaid = await api(`/api/public/${SLUG}/table-session/party`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { joinCode: state.g1.party.joinCode },
  });
  // The answer is the same as for a wrong code
  assert.equal(joinPaid.status, 404);
  assert.equal(joinPaid.body.error.code, 'INVALID_JOIN_CODE');

  // Starting a NEW billing party inside the same active session succeeds and allows new orders
  const newParty = await api(`/api/public/${SLUG}/table-session/party`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    participant: state.g1.token,
    body: { mode: 'new_bill', kind: 'individual', partyName: 'Dessert Bill' },
  });
  assert.equal(newParty.status, 200, JSON.stringify(newParty.body));
  state.g3PartyId = newParty.body.data.session.billingParty.id;
  assert.notEqual(state.g3PartyId, state.g1.party.id);

  const dessertOrder = await placeOrder(mainTable, state.g1.token, [[items[2], 1]]);
  assert.equal(dessertOrder.status, 201);
  state.g3OrderNumber = dessertOrder.body.data.order.orderNumber;
  await finishOrderInKitchenAndServe(state.g3OrderNumber);
});

test('4. Session closure blocked until ALL billing parties are paid/resolved, then join codes & tokens expire', async () => {
  // Blocked because Group 2 & Dessert Bill are unpaid and served orders are not completed
  const blockedClose = await api(`/api/waiter/tables/${mainTable.table.id}/session/close`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(blockedClose.status, 409);
  assert.equal(blockedClose.body.error.code, 'TABLE_SESSION_HAS_BLOCKERS');

  // Settle Group 2 and Dessert Bill via waiter independent party settle endpoint
  const payG2 = await api(
    `/api/waiter/tables/${mainTable.table.id}/parties/${state.g2.party.id}/pay`,
    { method: 'POST', token: tokens.waiter }
  );
  assert.equal(payG2.status, 200, JSON.stringify(payG2.body));

  const payG3 = await api(
    `/api/waiter/tables/${mainTable.table.id}/parties/${state.g3PartyId}/pay`,
    { method: 'POST', token: tokens.waiter }
  );
  assert.equal(payG3.status, 200, JSON.stringify(payG3.body));

  // Complete remaining served orders for Group 1
  for (const num of state.g1.orderNumbers) {
    const complete = await api(`/api/waiter/orders/${num}/complete`, {
      method: 'PATCH',
      token: tokens.waiter,
      body: { paymentCollected: true },
    });
    assert.equal(complete.status, 200, JSON.stringify(complete.body));
  }

  // Waiter can close the session cleanly if not auto-closed; ensure closed and table is Available
  const openNow = await prisma.tableSession.findFirst({ where: { id: state.sessionId, isOpen: true } });
  if (openNow) {
    const closed = await api(`/api/waiter/tables/${mainTable.table.id}/session/close`, {
      method: 'POST',
      token: tokens.waiter,
    });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
  }

  const tblAfter = await prisma.table.findUnique({ where: { id: mainTable.table.id } });
  assert.equal(tblAfter.status, 'Available');

  // Old participant token is rejected; next QR scan creates a brand-new session with new code
  const staleBill = await api(`/api/public/${SLUG}/bill`, {
    qrToken: mainTable.qrToken,
    participant: state.g2.token,
  });
  assert.equal(staleBill.status, 401);

  const nextScan = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: mainTable.qrToken,
    body: { displayName: 'New Guest' },
  });
  assert.equal(nextScan.status, 201);
  assert.notEqual(nextScan.body.data.session.billingParty.joinCode, state.g1.party.joinCode);
});

// ── Paid state, privacy and switching bills ──────────────────────────────────

async function joinAs(entry, body = {}) {
  const res = await api(`/api/public/${SLUG}/table-session/join`, {
    method: 'POST',
    qrToken: entry.qrToken,
    body,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.data.participantToken, party: res.body.data.session.billingParty };
}

async function orderFor(entry, guest, extra) {
  const res = await placeOrder(entry, guest.token, [[items[0], 1]], extra);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body.data.order, trackingToken: res.body.data.trackingToken };
}

const guestPost = (entry, guest, path, body = {}) =>
  api(`/api/public/${SLUG}${path}`, {
    method: 'POST',
    qrToken: entry.qrToken,
    participant: guest?.token,
    body,
  });

const guestBill = async (entry, guest) =>
  (await api(`/api/public/${SLUG}/bill`, { qrToken: entry.qrToken, participant: guest?.token })).body.data.bill;

const payParty = (entry, party) =>
  api(`/api/waiter/tables/${entry.table.id}/parties/${party.id}/pay`, { method: 'POST', token: tokens.waiter });

const decideUpi = (id, decision) =>
  api(`/api/waiter/upi-payments/${id}/${decision}`, {
    method: 'POST',
    token: tokens.waiter,
    body: { reason: 'Not received' },
  });

async function staffParty(entry, party) {
  const res = await api(`/api/waiter/tables/${entry.table.id}/session`, { token: tokens.waiter });
  return res.body.data.session.billingParties.find((p) => p.id === party.id);
}

/** Tells the mock gateway a Razorpay order was paid; returns the checkout response body. */
function gatewayPaid(razorpayOrderId, amount) {
  rzpSeq += 1;
  const id = `pay_mg_${RUN}_${rzpSeq}`;
  gatewayPayments.set(id, {
    id,
    order_id: razorpayOrderId,
    amount,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });
  return {
    razorpay_order_id: razorpayOrderId,
    razorpay_payment_id: id,
    razorpay_signature: sign(razorpayOrderId, id),
  };
}

const setUpi = (enabled) =>
  prisma.cafe.update({
    where: { id: cafe.id },
    data: { upi: enabled ? { enabled: true, vpa: 'cafe@upi', payeeName: 'Cafe' } : { enabled: false } },
  });

test('5. An order placed while the bill is being paid online keeps the bill open and collectable', async () => {
  const entry = await makeExtraTable('A');
  const host = await joinAs(entry, { displayName: 'Host' });
  const friend = await joinAs(entry, { joinCode: host.party.joinCode });
  await orderFor(entry, host);

  const start = await guestPost(entry, host, '/bill/payment');
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const late = await orderFor(entry, friend);
  const { razorpayOrderId, amount } = start.body.data;
  const verify = await guestPost(entry, host, '/bill/payment/verify', gatewayPaid(razorpayOrderId, amount));
  assert.equal(verify.status, 200, JSON.stringify(verify.body));

  const seen = await staffParty(entry, host.party);
  assert.equal(seen.isPaidLocked, false);
  assert.equal(seen.paymentStatus, 'partial');
  assert.equal(seen.totals.outstandingPaise, late.totalPaise);

  // Staff can still collect the rest, which then locks the bill
  assert.equal((await payParty(entry, host.party)).status, 200);
  const settled = await staffParty(entry, host.party);
  assert.equal(settled.isPaidLocked, true);
  assert.equal(settled.totals.outstandingPaise, 0);
  assert.equal((await payParty(entry, host.party)).body.error.code, 'NOTHING_TO_COLLECT');
});

test('6. UPI: a late order keeps the bill open, and an unchecked claim must be decided before settling', async () => {
  await setUpi(true);
  try {
    const entry = await makeExtraTable('B');
    const host = await joinAs(entry);
    const friend = await joinAs(entry, { joinCode: host.party.joinCode });
    await orderFor(entry, host);
    const claim = await guestPost(entry, host, '/bill/upi');
    assert.equal(claim.status, 201, JSON.stringify(claim.body));
    const late = await orderFor(entry, friend);

    const early = await payParty(entry, host.party);
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'UPI_CHECK_PENDING');
    // The guest cannot walk away from a bill whose payment is still being checked
    const leave = await guestPost(entry, host, '/table-session/party', { mode: 'new_bill' });
    assert.equal(leave.body.error.code, 'UPI_CHECK_PENDING');

    assert.equal((await decideUpi(claim.body.data.upiPayment.id, 'confirm')).status, 200);
    const seen = await staffParty(entry, host.party);
    assert.equal(seen.isPaidLocked, false);
    assert.equal(seen.totals.outstandingPaise, late.totalPaise);
    assert.equal((await payParty(entry, host.party)).status, 200);
  } finally {
    await setUpi(false);
  }
});

test('7. Paying for a single order never locks the group; checkout and webhook both update its status', async () => {
  const entry = await makeExtraTable('C');
  const host = await joinAs(entry);
  const friend = await joinAs(entry, { joinCode: host.party.joinCode });
  const partyRow = () => prisma.billingParty.findUnique({ where: { id: host.party.id } });

  const start = async (guest) => {
    const order = await orderFor(entry, guest, { paymentMethod: 'razorpay' });
    const res = await api(`/api/public/${SLUG}/orders/${order.orderNumber}/payment/razorpay`, {
      method: 'POST',
      token: order.trackingToken,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const payment = await prisma.payment.findFirst({
      where: { orderNumber: order.orderNumber, cafeId: cafe.id },
    });
    return { order, payment };
  };

  const first = await start(host);
  const verify = await api(`/api/public/${SLUG}/orders/${first.order.orderNumber}/payment/verify`, {
    method: 'POST',
    token: first.order.trackingToken,
    body: gatewayPaid(first.payment.providerOrderId, first.payment.amountPaise),
  });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal((await partyRow()).paymentStatus, 'paid');
  assert.equal((await partyRow()).isPaidLocked, false);

  // The friend can still order on the same bill, and pays through the webhook this time
  const counter = await orderFor(entry, friend);
  assert.equal((await partyRow()).paymentStatus, 'partial');
  await prisma.order.updateMany({
    where: { cafeId: cafe.id, orderNumber: counter.orderNumber },
    data: { status: 'cancelled' },
  });
  await prisma.billingParty.update({ where: { id: host.party.id }, data: { paymentStatus: 'unpaid' } });
  const second = await start(friend);
  const paid = gatewayPaid(second.payment.providerOrderId, second.payment.amountPaise);
  const raw = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: gatewayPayments.get(paid.razorpay_payment_id) } },
  });
  const hook = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-event-id': `evt_mg_${RUN}`,
      'x-razorpay-signature': crypto.createHmac('sha256', RZP.webhookSecret).update(raw).digest('hex'),
    },
    body: raw,
  });
  assert.equal(hook.status, 200, await hook.text());
  assert.equal((await partyRow()).paymentStatus, 'paid');
  assert.equal((await partyRow()).isPaidLocked, false);
});

test('8. Without a guest credential the bill never shows or charges another group', async () => {
  const entry = await makeExtraTable('D');
  const guest = await joinAs(entry, { displayName: 'Private' });
  await orderFor(entry, guest, { customerName: 'Private Person' });

  const bill = await guestBill(entry, null);
  assert.equal(bill.orders.length, 0);
  assert.equal(bill.totalPaise, 0);
  assert.ok(!JSON.stringify(bill).includes('Private'));
  assert.equal((await guestPost(entry, null, '/bill/payment')).status, 409);
  assert.equal((await guestBill(entry, guest)).orders[0].customerName, 'Private Person');
});

test('9. Settling the last bill frees the table and ends the session', async () => {
  const entry = await makeExtraTable('E');
  const one = await joinAs(entry);
  const two = await joinAs(entry);
  for (const guest of [one, two]) {
    await finishOrderInKitchenAndServe((await orderFor(entry, guest)).orderNumber);
  }
  const tableNow = () => prisma.table.findUnique({ where: { id: entry.table.id } });

  assert.equal((await payParty(entry, two.party)).status, 200);
  assert.equal((await tableNow()).status, 'Occupied');
  const last = await payParty(entry, one.party);
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.equal(last.body.data.session, null);
  const freed = await tableNow();
  assert.equal(freed.status, 'Available');
  assert.equal(freed.activeOrderId, null);
});

test('10. Switching bills takes the guest\'s own unpaid orders along, and only those', async () => {
  const entry = await makeExtraTable('F');
  const host = await joinAs(entry);
  const guest = await joinAs(entry);
  const friend = await joinAs(entry, { joinCode: guest.party.joinCode });
  const hostOrder = await orderFor(entry, host);
  const moved = await orderFor(entry, guest);
  const stays = await orderFor(entry, friend);

  const res = await guestPost(entry, guest, '/table-session/party', { joinCode: host.party.joinCode });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const numbers = (bill) => bill.orders.map((o) => o.orderNumber).sort((a, b) => a - b);
  assert.deepEqual(numbers(await guestBill(entry, guest)), [hostOrder.orderNumber, moved.orderNumber]);
  assert.deepEqual(numbers(await guestBill(entry, friend)), [stays.orderNumber]);
});

test('11. Settling and ordering at the same moment never leaves an unpaid order on a locked bill', async () => {
  const entry = await makeExtraTable('G');
  for (let round = 0; round < 6; round += 1) {
    const guest = await joinAs(entry);
    await orderFor(entry, guest);
    const [settle, order] = await Promise.all([
      payParty(entry, guest.party),
      placeOrder(entry, guest.token, [[items[0], 1]]),
    ]);
    assert.equal(settle.status, 200, JSON.stringify(settle.body));
    assert.ok([201, 409].includes(order.status), JSON.stringify(order.body));
    const party = await staffParty(entry, guest.party);
    if (party.isPaidLocked) assert.equal(party.totals.outstandingPaise, 0);
  }
});

test('12. A waiter call is answered only to the group that called, and never blocks another group', async () => {
  const entry = await makeExtraTable('H');
  const caller = await joinAs(entry);
  const friend = await joinAs(entry, { joinCode: caller.party.joinCode });
  const other = await joinAs(entry);
  const mover = await joinAs(entry);

  const seen = {};
  const listen = async (name, guest) => {
    const socket = await connectSocket();
    const join = () =>
      emitWithAck(socket, 'customer:join_table_session', {
        cafeSlug: SLUG,
        qrToken: entry.qrToken,
        participantToken: guest.token,
      });
    assert.equal((await join()).ok, true);
    seen[name] = [];
    for (const step of ['acknowledged', 'resolved']) {
      socket.on(`waiter:assistance_${step}`, (p) => seen[name].push(`${p.requestType} ${step}`));
    }
    return join;
  };
  await listen('caller', caller);
  await listen('friend', friend);
  await listen('other', other);
  const rejoin = await listen('mover', mover);

  // This guest moves to the caller's bill, so the caller's calls are theirs too
  const moved = await guestPost(entry, mover, '/table-session/party', { joinCode: caller.party.joinCode });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  await rejoin();

  const call = (guest) =>
    guestPost(entry, guest, '/assistance', { requestType: 'water', tableNumber: entry.table.number });
  const first = await call(caller);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal((await call(friend)).status, 409, 'the same group already called');
  const second = await call(other);
  assert.equal(second.status, 201, 'another group can call at the same time');

  const list = await api('/api/waiter/assistance?limit=100', { token: tokens.waiter });
  const billOf = (res) =>
    list.body.data.requests.find((r) => r.id === res.body.data.request.id)?.billName;
  assert.equal(billOf(first), caller.party.name);
  assert.equal(billOf(second), other.party.name);

  const answer = async (res, step) => {
    const done = await api(`/api/waiter/assistance/${res.body.data.request.id}/${step}`, {
      method: 'PATCH',
      token: tokens.waiter,
      body: {},
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    await new Promise((resolve) => setTimeout(resolve, 200));
  };
  await answer(first, 'acknowledge');
  await answer(first, 'resolve');
  const both = ['water acknowledged', 'water resolved'];
  assert.deepEqual(seen, { caller: both, friend: both, mover: both, other: [] });

  await answer(second, 'acknowledge');
  assert.deepEqual(seen.other, ['water acknowledged']);
  assert.deepEqual(seen.caller, both);

  // A phone whose session has ended can still reach the waiter
  assert.equal((await call({ token: 'a'.repeat(64) })).status, 201);
});

test('13. Every guest on a bill gives their own feedback, once per order', async () => {
  const entry = await makeExtraTable('I');
  const host = await joinAs(entry);
  const friend = await joinAs(entry, { joinCode: host.party.joinCode });
  const late = await joinAs(entry, { joinCode: host.party.joinCode });
  const order = await orderFor(entry, host);

  const rate = (guest, rating, comment = '') =>
    api(`/api/public/${SLUG}/orders/${order.orderNumber}/feedback`, {
      method: 'POST',
      token: order.trackingToken,
      participant: guest?.token,
      body: { rating, comment },
    });
  const hasRated = async (guest) =>
    (await api(`/api/public/${SLUG}/orders/${order.orderNumber}`, {
      token: order.trackingToken,
      participant: guest?.token,
    })).body.data.order.feedbackSubmitted;

  assert.equal((await rate(host, 5)).status, 409, 'not before the order is served');
  await finishOrderInKitchenAndServe(order.orderNumber);

  assert.equal((await rate(host, 5, 'Host liked it')).status, 200);
  assert.equal(await hasRated(host), true);
  assert.equal(await hasRated(friend), false, 'the host does not answer for a friend');
  assert.equal((await rate(host, 1)).status, 409);
  assert.equal((await rate(friend, 2, 'Too cold for me')).status, 200);

  // Paying closes the session; a guest who has not answered yet still can, and stays themselves
  assert.equal((await payParty(entry, host.party)).status, 200);
  assert.equal(await prisma.tableSession.count({ where: { tableId: entry.table.id, isOpen: true } }), 0);
  assert.equal(await hasRated(friend), true);
  assert.equal(await hasRated(late), false);
  assert.equal((await rate(late, 4)).status, 200);
  assert.equal((await rate(friend, 5)).status, 409);

  const saved = await prisma.feedback.findMany({ where: { cafeId: cafe.id, orderNumber: order.orderNumber } });
  assert.deepEqual(saved.map((f) => f.rating).sort(), [2, 4, 5]);
  assert.equal(new Set(saved.map((f) => f.participantId)).size, 3);

  const summary = await api('/api/admin/feedback', { token: await login('owner@willow-demo.local') });
  const listed = summary.body.data.recent.filter((f) => f.orderNumber === order.orderNumber);
  assert.deepEqual(listed.map((f) => f.comment).sort(), ['', 'Host liked it', 'Too cold for me']);
});

test('14. Admin gets one combined bill per group, also after the table is closed', async () => {
  const entry = await makeExtraTable('J');
  const first = await joinAs(entry);
  const second = await joinAs(entry);
  const a = await orderFor(entry, first);
  const b = await orderFor(entry, first);
  const other = await orderFor(entry, second);
  const numbers = (bill) => bill.orders.map((o) => o.orderNumber);
  const billOf = (partyId, token = tokens.owner) => api(`/api/admin/bills/${partyId}`, { token });

  const open = await billOf(first.party.id);
  assert.equal(open.status, 200, JSON.stringify(open.body));
  const { bill } = open.body.data;
  assert.deepEqual(numbers(bill), [a.orderNumber, b.orderNumber]);
  assert.equal(bill.totalPaise, a.totalPaise + b.totalPaise);
  assert.equal(bill.outstandingPaise, bill.totalPaise);
  assert.equal(bill.isOpen, true);
  assert.equal(bill.tableId, String(entry.table.id));
  assert.equal(bill.joinCode, undefined);
  assert.deepEqual(numbers((await billOf(second.party.id)).body.data.bill), [other.orderNumber]);

  // One order is finished first: the bill in the order list still counts it
  await finishOrderInKitchenAndServe(a.orderNumber);
  const done = await api(`/api/admin/orders/${a.orderNumber}/status`, {
    method: 'PATCH',
    token: tokens.owner,
    body: { status: 'completed', paymentCollected: true, paymentMethod: 'cash' },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const list = await api(`/api/admin/orders?status=active&tableNumber=${entry.table.number}`, { token: tokens.owner });
  const listed = new Map(list.body.data.orders.map((o) => [o.orderNumber, o]));
  assert.deepEqual([...listed.keys()].sort(), [b.orderNumber, other.orderNumber].sort());
  assert.equal(listed.get(b.orderNumber).billingPartyId, first.party.id);
  assert.deepEqual(listed.get(b.orderNumber).groupBill, {
    orderCount: 2,
    totalPaise: a.totalPaise + b.totalPaise,
    paidPaise: a.totalPaise,
    outstandingPaise: b.totalPaise,
  });
  assert.equal(listed.get(other.orderNumber).groupBill.totalPaise, other.totalPaise);

  for (const order of [b, other]) await finishOrderInKitchenAndServe(order.orderNumber);
  assert.equal((await payParty(entry, first.party)).status, 200);
  assert.equal((await payParty(entry, second.party)).status, 200);
  assert.equal(await prisma.tableSession.count({ where: { tableId: entry.table.id, isOpen: true } }), 0);
  const closed = (await billOf(first.party.id)).body.data.bill;
  assert.equal(closed.isOpen, false);
  assert.equal(closed.paymentStatus, 'paid');
  assert.equal(closed.outstandingPaise, 0);
  assert.deepEqual(numbers(closed), [a.orderNumber, b.orderNumber]);
  assert.ok(closed.paidWith.includes('cash'));

  assert.equal((await billOf(first.party.id, tokens.waiter)).status, 403);
  assert.equal((await billOf(crypto.randomUUID())).status, 404);
  assert.equal((await billOf('not-an-id')).status, 400);
});

test('15. A second group that scans the same table sees nothing of the first, and guests get no staff sign-in', async () => {
  await setUpi(true);
  try {
    const entry = await makeExtraTable('S');
    const a = await joinAs(entry);
    const placed = await orderFor(entry, a, { customerName: 'Group A Person' });
    const b = await joinAs(entry);
    assert.notEqual(b.party.id, a.party.id);

    const view = await api(`/api/public/${SLUG}/table-session`, { qrToken: entry.qrToken, participant: b.token });
    assert.deepEqual(view.body.data.orders, []);
    assert.deepEqual((await guestBill(entry, b)).orders, []);
    const scan = await api(`/api/public/${SLUG}/welcome`, { qrToken: entry.qrToken });
    for (const seen of [view.body, scan.body]) {
      const text = JSON.stringify(seen);
      assert.ok(!text.includes('Group A Person') && !text.includes(a.party.joinCode) && !text.includes(a.party.id));
    }

    // Live news of a UPI payment, with its amount and reference, goes to the paying group only
    const heard = { a: [], b: [] };
    for (const [key, guest] of Object.entries({ a, b })) {
      const socket = await connectSocket();
      socket.on('upi:updated', (payload) => heard[key].push(payload));
      const joined = await emitWithAck(socket, 'customer:join_table_session', {
        cafeSlug: SLUG,
        qrToken: entry.qrToken,
        participantToken: guest.token,
      });
      assert.equal(joined.ok, true, JSON.stringify(joined));
    }
    const claim = await guestPost(entry, a, '/bill/upi');
    assert.equal(claim.status, 201, JSON.stringify(claim.body));
    assert.equal((await decideUpi(claim.body.data.upiPayment.id, 'confirm')).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(heard.a.map((p) => p.status), ['claimed', 'confirmed']);
    assert.deepEqual(heard.b, []);

    // The one-day sign-in is for staff: what a guest holds opens no staff page
    for (const token of [a.token, placed.trackingToken]) {
      for (const path of ['/api/auth/me', '/api/admin/orders', '/api/waiter/tables']) {
        assert.equal((await api(path, { token })).status, 401, path);
      }
    }
  } finally {
    await setUpi(false);
  }
});
