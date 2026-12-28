// Group access codes, invitations and isolation between groups at one table.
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
import { initSocketServer } from '../src/socket/socketServer.js';

const PASSWORD = 'CafeFlowDev!2026';
const SLUG = 'willow-and-oak';
const RUN = Date.now().toString().slice(-4);
const HOURS = 60 * 60 * 1000;

let httpServer;
let io;
let baseUrl;
let cafe;
let item;
const tables = [];
const sockets = [];
const tokens = {};

async function api(path, { method = 'GET', body, token, entry, guest } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(entry ? { 'x-qr-token': entry.qrToken } : {}),
      ...(guest ? { 'x-table-participant': guest.token } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const guestApi = (entry, guest, path, body) =>
  api(`/api/public/${SLUG}${path}`, { method: body ? 'POST' : 'GET', body, entry, guest });

async function newTable() {
  const number = `G${tables.length + 1}${RUN}`;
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
  const entry = { table, qrToken };
  tables.push(entry);
  return entry;
}

const asGuest = (res) => ({
  token: res.body.data.participantToken,
  party: res.body.data.session.billingParty,
});
async function scan(entry, body = {}) {
  const res = await guestApi(entry, null, '/table-session/join', body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return asGuest(res);
}
const recover = (entry, accessCode) => guestApi(entry, null, '/table-session/recover', { accessCode });
const invite = (entry, guest, body = {}) => guestApi(entry, guest, '/table-session/invite', body);
const placeOrder = (entry, guest, quantity = 1) =>
  guestApi(entry, guest, '/orders', {
    tableNumber: entry.table.number,
    idempotencyKey: crypto.randomUUID(),
    paymentMethod: 'pay_at_counter',
    customerName: 'Group A Person',
    items: [{ menuItemId: String(item.id), quantity }],
  });
async function order(entry, guest, quantity) {
  const res = await placeOrder(entry, guest, quantity);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body.data.order, trackingToken: res.body.data.trackingToken };
}
const billNumbers = async (entry, guest) => {
  const res = await guestApi(entry, guest, '/bill');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.bill.orders.map((o) => o.orderNumber);
};
async function assertRefused(res, message) {
  assert.equal(res.status, 404, message);
  assert.equal(res.body.error.code, 'INVALID_JOIN_CODE', message);
  return res.body.error.message;
}
/** A well-formed code that no group has. */
const wrongCode = (code) => (code[0] === 'Z' ? 'Y' : 'Z') + code.slice(1);

function connectSocket() {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}
const joinRooms = (socket, entry, token) =>
  new Promise((resolve) =>
    socket.emit(
      'customer:join_table_session',
      { cafeSlug: SLUG, qrToken: entry.qrToken, participantToken: token },
      resolve
    )
  );
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  await connectDB(getEnv().databaseUrl);
  cafe = await prisma.cafe.findUnique({ where: { slug: SLUG } });
  await prisma.cafe.update({
    where: { id: cafe.id },
    data: {
      preferences: {
        ...(cafe.preferences || {}),
        paymentMethods: 'both',
        payBeforeCooking: false,
        acceptNewOrders: true,
        acceptOrdersOutsideHours: true,
      },
      upi: { enabled: true, vpa: 'cafe@upi', payeeName: 'Cafe' },
    },
  });
  item = await prisma.menuItem.findFirst({
    where: { cafeId: cafe.id, availability: { not: 'Sold out' }, stockQuantity: null },
    orderBy: { name: 'asc' },
  });
  httpServer = http.createServer(createApp({ nodeEnv: 'test' }));
  io = initSocketServer(httpServer, {});
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'waiter@willow-demo.local', password: PASSWORD },
  });
  tokens.waiter = login.body.data.token;
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  const tableId = { in: tables.map((entry) => entry.table.id) };
  try {
    await prisma.upiPayment.deleteMany({ where: { tableId } });
    await prisma.order.deleteMany({ where: { tableId } });
    await prisma.billingParty.deleteMany({ where: { tableId } });
    await prisma.tableSession.deleteMany({ where: { tableId } });
    await prisma.table.deleteMany({ where: { id: tableId } });
    await prisma.cafe.update({
      where: { id: cafe.id },
      data: { preferences: cafe.preferences || {}, upi: cafe.upi || {} },
    });
  } finally {
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await disconnectDB();
  }
});

test('Tests 1, 2 and 3: every new scan is its own empty group and leaves the others alone', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  const placed = await order(entry, a);
  // A second phone, or the same phone after "Start a New Group": neither sends a credential
  const b = await scan(entry);
  assert.notEqual(b.party.id, a.party.id);
  assert.notEqual(b.party.joinCode, a.party.joinCode);
  assert.notEqual(b.token, a.token);
  assert.match(b.party.joinCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual(await billNumbers(entry, b), []);
  const view = await guestApi(entry, b, '/table-session');
  assert.deepEqual(view.body.data.orders, []);
  assert.deepEqual(await billNumbers(entry, a), [placed.orderNumber]);
});

test('Tests 4 and 5: a wrong code opens nothing, the right one opens only that group', async () => {
  const entry = await newTable();
  const other = await newTable();
  const a = await scan(entry);
  const b = await scan(entry);
  const placed = await order(entry, a);
  await order(entry, b);
  await scan(other);

  const wrong = await assertRefused(await recover(entry, wrongCode(a.party.joinCode)));
  const elsewhere = await assertRefused(await recover(other, a.party.joinCode), 'other table');
  const malformed = await assertRefused(await recover(entry, 'x'));
  await assertRefused(await recover(entry, { contains: '' }), 'not a text');
  // The answer never tells whether the group exists
  assert.equal(wrong, elsewhere);
  assert.equal(wrong, malformed);
  assert.ok(!(await recover(entry, a.party.id)).body.data, 'a group id is not a code');

  const spaced = `${a.party.joinCode.slice(0, 4)}-${a.party.joinCode.slice(4)}`.toLowerCase();
  const res = await recover(entry, spaced);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const back = asGuest(res);
  assert.equal(back.party.id, a.party.id);
  assert.match(back.token, /^[a-f0-9]{64}$/);
  assert.notEqual(back.token, a.token, 'a fresh credential');
  assert.deepEqual(await billNumbers(entry, back), [placed.orderNumber]);
  const view = await guestApi(entry, back, '/table-session');
  assert.deepEqual(view.body.data.orders.map((o) => o.order.orderNumber), [placed.orderNumber]);
  assert.ok(view.body.data.orders[0].trackingToken);
});

test('Test 6: an invitation joins its group, and expired, replaced or foreign ones do not', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  const placed = await order(entry, a);
  assert.equal((await invite(entry, null)).status, 401, 'only a member can invite');

  const made = await invite(entry, a);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { inviteToken, expiresAt } = made.body.data;
  assert.ok(!inviteToken.toUpperCase().includes(a.party.joinCode));
  const lifetime = new Date(expiresAt).getTime() - Date.now();
  assert.ok(lifetime > 1.9 * HOURS && lifetime <= 2 * HOURS);
  const stored = await prisma.billingPartyInvite.findMany({ where: { billingPartyId: a.party.id } });
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0].tokenHash, inviteToken);

  // Phone C has no group yet; phone D was in one that never ordered; phone E's group has an order
  const c = await scan(entry, { inviteToken });
  assert.equal(c.party.id, a.party.id);
  assert.deepEqual(await billNumbers(entry, c), [placed.orderNumber]);
  const d = await scan(entry);
  const e = await scan(entry);
  const eOrder = await order(entry, e);
  for (const guest of [d, e]) {
    const res = await guestApi(entry, guest, '/table-session/join', { inviteToken });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(asGuest(res).party.id, a.party.id);
    assert.ok(asGuest(res).token);
  }
  assert.equal(await prisma.billingParty.count({ where: { id: d.party.id } }), 0, 'unused group is gone');
  assert.deepEqual(await billNumbers(entry, e), [eOrder.orderNumber], "the other group's order stays on its bill");
  // Someone already in the group just stays in it
  const again = await guestApi(entry, a, '/table-session/join', { inviteToken });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.participantToken, undefined);

  const refused = async (token, where = entry) => {
    const res = await guestApi(where, null, '/table-session/join', { inviteToken: token });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'INVITE_INVALID');
  };
  await refused(a.party.joinCode); // a code is not an invitation
  await assertRefused(await recover(entry, inviteToken), 'an invitation is not a code');
  const other = await newTable();
  await refused(inviteToken, other);
  assert.equal(await prisma.tableSession.count({ where: { tableId: other.table.id } }), 0);

  const replaced = await invite(entry, a, { replace: true });
  await refused(inviteToken);
  const fresh = replaced.body.data.inviteToken;
  assert.equal((await scan(entry, { inviteToken: fresh })).party.id, a.party.id);
  await prisma.billingPartyInvite.updateMany({
    where: { billingPartyId: a.party.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await refused(fresh);
});

test("Test 7: changed requests never reach another group's order, bill or payment", async () => {
  const entry = await newTable();
  const a = await scan(entry);
  const b = await scan(entry);
  const placed = await order(entry, a);

  const tries = [
    await guestApi(entry, b, `/bill?billingPartyId=${a.party.id}&partyId=${a.party.id}`),
    await guestApi(entry, b, '/table-session'),
    await guestApi(entry, null, `/bill?billingPartyId=${a.party.id}`),
    await guestApi(entry, b, '/table-session/join', { billingPartyId: a.party.id, groupId: a.party.id }),
  ];
  for (const res of tries) {
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes('Group A Person') && !text.includes(a.party.joinCode), text);
    assert.ok(!text.includes(a.party.id), text);
  }
  assert.deepEqual(tries[0].body.data.bill.orders, []);

  // Group B's own order token does not open Group A's order
  const own = await order(entry, b);
  for (const path of ['', '/cancel', '/upi', '/payment/counter']) {
    const res = await api(`/api/public/${SLUG}/orders/${placed.orderNumber}${path}`, {
      method: path ? 'POST' : 'GET',
      ...(path ? { body: { billingPartyId: a.party.id } } : {}),
      token: own.trackingToken,
      guest: b,
      entry,
    });
    assert.equal(res.status, 401, path || 'view');
  }
  const paid = await guestApi(entry, b, '/bill/upi', { billingPartyId: a.party.id });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  assert.deepEqual(paid.body.data.upiPayment.orderNumbers, [own.orderNumber]);
  assert.deepEqual(await billNumbers(entry, a), [placed.orderNumber]);
});

test('Tests 8 and 9: payment news and rooms belong to the group that holds the credential', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  const b = await scan(entry);
  await order(entry, a);

  const heard = { a: [], b: [], stranger: [] };
  const socketsBy = { a: await connectSocket(), b: await connectSocket(), stranger: await connectSocket() };
  for (const [name, socket] of Object.entries(socketsBy)) {
    socket.onAny((event, payload) => heard[name].push({ event, payload }));
  }
  assert.equal((await joinRooms(socketsBy.a, entry, a.token)).ok, true);
  assert.equal((await joinRooms(socketsBy.b, entry, b.token)).ok, true);
  for (const bad of ['', 'f'.repeat(64), a.party.id, a.party.joinCode]) {
    assert.equal((await joinRooms(socketsBy.stranger, entry, bad)).ok, false);
  }
  for (const room of [`group:${a.party.id}`, `billingparty:${cafe.id}:x:${a.party.id}`]) {
    const ack = await new Promise((resolve) => socketsBy.stranger.emit('join_room', { room }, resolve));
    assert.equal(ack.ok, false);
  }

  const claim = await guestApi(entry, a, '/bill/upi', {});
  assert.equal(claim.status, 201, JSON.stringify(claim.body));
  const confirm = await api(`/api/waiter/upi-payments/${claim.body.data.upiPayment.id}/confirm`, {
    method: 'POST',
    token: tokens.waiter,
    body: {},
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  // A friend with a name joins Group B: Group A hears that someone came, but not who
  await scan(entry, { displayName: 'Secret Friend', joinCode: b.party.joinCode });
  await pause(300);

  const upi = (name) => heard[name].filter((e) => e.event === 'upi:updated').map((e) => e.payload.status);
  assert.deepEqual(upi('a'), ['claimed', 'confirmed']);
  assert.deepEqual(upi('b'), []);
  assert.deepEqual(heard.stranger, []);
  assert.ok(!JSON.stringify(heard.b).includes(a.party.id));
  assert.ok(heard.a.some((e) => e.event === 'table:participant_joined'));
  assert.ok(!JSON.stringify(heard.a).includes('Secret Friend'));
});

test('Test 10: a code lives as long as its group: paid yes, closed or unused for 12 hours no', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  await scan(entry); // keeps the table open after Group A has paid
  const code = a.party.joinCode;
  const placed = await order(entry, a);
  const made = await invite(entry, a);
  await prisma.billingParty.update({ where: { id: a.party.id }, data: { paymentStatus: 'partial' } });
  assert.equal((await recover(entry, code)).status, 201, 'partly paid');

  const pay = await api(`/api/waiter/tables/${entry.table.id}/parties/${a.party.id}/pay`, {
    method: 'POST',
    token: tokens.waiter,
  });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  const res = await recover(entry, code);
  assert.equal(res.status, 201, 'paid, table still open');
  const back = asGuest(res);
  assert.equal(back.party.isPaidLocked, true);
  const view = await guestApi(entry, back, '/table-session');
  assert.deepEqual(view.body.data.orders.map((o) => o.order.orderNumber), [placed.orderNumber]);
  assert.equal((await placeOrder(entry, back)).body.error.code, 'BILLING_PARTY_PAID');
  assert.equal((await invite(entry, back)).status, 409);
  const late = await guestApi(entry, null, '/table-session/join', { inviteToken: made.body.data.inviteToken });
  assert.equal(late.status, 404, 'nobody joins a paid bill');
  await assertRefused(await guestApi(entry, null, '/table-session/join', { joinCode: code }), 'nor by code');

  const session = { tableId: entry.table.id, isOpen: true };
  await prisma.table.update({ where: { id: entry.table.id }, data: { activeOrderId: null } });
  await prisma.tableSession.updateMany({
    where: session,
    data: { lastActivityAt: new Date(Date.now() - 13 * HOURS) },
  });
  const expired = await assertRefused(await recover(entry, code), 'expired');
  assert.equal((await guestApi(entry, back, '/table-session')).status, 401, 'the credential ends too');

  await scan(entry); // the next guests: the old session closes and a new one opens
  const closed = await assertRefused(await recover(entry, code), 'closed');
  assert.equal(expired, closed);
  assert.equal(await prisma.billingPartyInvite.count({ where: { billingPartyId: a.party.id } }), 0);
});

test('Test 11: groups that scan and order at the same moment stay apart', async () => {
  const entry = await newTable();
  const guests = await Promise.all([1, 2, 3, 4].map(() => scan(entry)));
  assert.equal(new Set(guests.map((g) => g.party.id)).size, 4);
  assert.equal(new Set(guests.map((g) => g.party.joinCode)).size, 4);
  const orders = await Promise.all(guests.map((g, i) => order(entry, g, i + 1)));
  for (const [i, guest] of guests.entries()) {
    const { bill } = (await guestApi(entry, guest, '/bill')).body.data;
    assert.deepEqual(bill.orders.map((o) => o.orderNumber), [orders[i].orderNumber]);
    assert.equal(bill.totalPaise, orders[i].totalPaise);
  }
});

test('Test 12: a refresh or restart comes back as the same group, with no new one made', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  await scan(entry);
  for (let i = 0; i < 3; i += 1) {
    const res = await guestApi(entry, a, '/table-session/join', {});
    assert.equal(res.status, 200);
    assert.equal(res.body.data.session.billingParty.id, a.party.id);
  }
  assert.equal(await prisma.billingParty.count({ where: { tableId: entry.table.id } }), 2);
});

test("The waiter's table popup gets the guest's allergy note with the order", async () => {
  const entry = await newTable();
  const a = await scan(entry);
  const placed = await guestApi(entry, a, '/orders', {
    tableNumber: entry.table.number,
    idempotencyKey: crypto.randomUUID(),
    paymentMethod: 'pay_at_counter',
    noteText: 'Allergic to peanuts',
    items: [{ menuItemId: String(item.id), quantity: 1 }],
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const res = await api(`/api/waiter/tables/${entry.table.id}/session`, { token: tokens.waiter });
  const [shown] = res.body.data.session.billingParties[0].orders;
  assert.equal(shown.noteText, 'Allergic to peanuts');
  assert.equal(shown.noteTag, 'ALLERGY');
});

test('Guessing codes stops after ten wrong ones at a table; right ones and other tables are unaffected', async () => {
  const entry = await newTable();
  const a = await scan(entry);
  for (let i = 0; i < 12; i += 1) {
    assert.equal((await recover(entry, a.party.joinCode)).status, 201, 'right codes do not count');
  }
  const guesses = await Promise.all(
    Array.from({ length: 14 }, () => recover(entry, wrongCode(a.party.joinCode)))
  );
  assert.equal(guesses.filter((r) => r.status === 404).length, 10);
  assert.equal(guesses.filter((r) => r.status === 429).length, 4);
  // The three ways to send a code share one limit
  assert.equal((await guestApi(entry, null, '/table-session/join', { joinCode: a.party.joinCode })).status, 429);
  assert.equal((await scan(entry)).party.partyNumber, 2, 'new groups can still start');
  const other = await newTable();
  const b = await scan(other);
  assert.equal((await recover(other, b.party.joinCode)).status, 201);
});

test('Group codes, credentials and invitations are never written to the log', async () => {
  const entry = await newTable();
  const lines = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const key of Object.keys(original)) console[key] = (...args) => lines.push(args.join(' '));
  let secrets;
  try {
    const a = await scan(entry);
    const made = await invite(entry, a);
    await recover(entry, a.party.joinCode);
    await recover(entry, wrongCode(a.party.joinCode));
    secrets = [a.token, a.party.joinCode, wrongCode(a.party.joinCode), made.body.data.inviteToken];
  } finally {
    Object.assign(console, original);
  }
  for (const secret of secrets) assert.ok(!lines.join('\n').includes(secret));
});
