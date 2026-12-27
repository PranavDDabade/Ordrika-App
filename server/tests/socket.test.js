import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import jwt from 'jsonwebtoken';
import { io as ioClient } from 'socket.io-client';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { initSocketServer } from '../src/socket/socketServer.js';
import { setSocketEmitterOverride } from '../src/socket/socketEvents.js';
import {
  PLATFORM_ADMIN_ROOM,
  getAdminRoom,
  getCustomerMenuRoom,
  getKitchenRoom,
  getOrderRoom,
  getWaiterRoom,
} from '../src/socket/socketRooms.js';
import { User } from '../src/models/User.js';
import { Table } from '../src/models/Table.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';
const MOCK_RZP_CONFIG = Object.freeze({
  keyId: 'rzp_test_socket_key_001',
  keySecret: 'mock_socket_key_secret_not_real_123',
  webhookSecret: 'mock_socket_webhook_secret_not_real_456',
  currency: 'INR',
});

let env;
let httpServer;
let io;
let baseUrl;

let cafeA;
let cafeB;
let kitchenA;
let waiterA;
let ownerA;
let managerA;
let ownerB;
let superAdmin;
let suspendedPlatform;

let kitchenAToken;
let waiterAToken;
let ownerAToken;
let managerAToken;
let ownerBToken;
let superAdminToken;

let catA;
let itemA;
let tableA1;
let tableA2;
let tableA3;
let tableA4;
let qrA1;
let qrA2;
let qrA3;
let qrA4;

const createdCafeIds = [];
const createdUserIds = [];
const openSockets = [];
const capturedPayloads = [];

const mockGatewayPayments = new Map();
let mockOrderSeq = 1;
const mockRazorpayGateway = {
  async createOrder({ amount, currency, receipt, notes }) {
    return { id: `order_sock_${Date.now()}_${mockOrderSeq++}`, amount, currency, receipt, notes };
  },
  async fetchPayment(paymentId) {
    return mockGatewayPayments.get(paymentId);
  },
};

function signCheckout(rzpOrderId, rzpPayId) {
  return crypto
    .createHmac('sha256', MOCK_RZP_CONFIG.keySecret)
    .update(`${rzpOrderId}|${rzpPayId}`)
    .digest('hex');
}

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function loginAs(email, password = DEMO_PASSWORD) {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.data.data.token;
}

function connectSocket(options = {}) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      ...options,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);

    socket.on('connect', () => {
      clearTimeout(timer);
      openSockets.push(socket);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for event "${eventName}"`)),
      timeoutMs
    );
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      capturedPayloads.push({ eventName, payload });
      resolve(payload);
    });
  });
}

function emitWithAck(socket, eventName, payload) {
  return new Promise((resolve) => {
    socket.emit(eventName, payload, (ack) => resolve(ack));
  });
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  const ts = Date.now();
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);

  cafeA = await prisma.cafe.create({
    data: {
      name: 'Socket Test Cafe A',
      slug: `sock-cafe-a-${ts}`,
      contactEmail: `sock-a-${ts}@cafeflow.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
      status: 'Active',
    },
  });
  cafeB = await prisma.cafe.create({
    data: {
      name: 'Socket Test Cafe B',
      slug: `sock-cafe-b-${ts}`,
      contactEmail: `sock-b-${ts}@cafeflow.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
      status: 'Active',
    },
  });
  createdCafeIds.push(cafeA.id, cafeB.id);

  kitchenA = await prisma.user.create({
    data: {
      name: 'Socket Kitchen A',
      email: `sock-kitchen-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'kitchen',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  waiterA = await prisma.user.create({
    data: {
      name: 'Socket Waiter A',
      email: `sock-waiter-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'waiter',
      cafeId: cafeA.id,
      status: 'On shift',
    },
  });
  ownerA = await prisma.user.create({
    data: {
      name: 'Socket Owner A',
      email: `sock-owner-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'owner',
      cafeId: cafeA.id,
      status: 'Active',
    },
  });
  managerA = await prisma.user.create({
    data: {
      name: 'Socket Manager A',
      email: `sock-manager-a-${ts}@cafeflow.local`,
      passwordHash,
      role: 'manager',
      cafeId: cafeA.id,
      status: 'Active',
    },
  });
  ownerB = await prisma.user.create({
    data: {
      name: 'Socket Owner B',
      email: `sock-owner-b-${ts}@cafeflow.local`,
      passwordHash,
      role: 'owner',
      cafeId: cafeB.id,
      status: 'Active',
    },
  });
  superAdmin = await prisma.user.create({
    data: {
      name: 'Socket Super Admin',
      email: `sock-super-${ts}@cafeflow.local`,
      passwordHash,
      role: 'super_admin',
      cafeId: null,
      status: 'Active',
    },
  });
  suspendedPlatform = await prisma.user.create({
    data: {
      name: 'Socket Suspended Platform',
      email: `sock-susp-plat-${ts}@cafeflow.local`,
      passwordHash,
      role: 'support_admin',
      cafeId: null,
      status: 'Active',
    },
  });
  createdUserIds.push(
    kitchenA.id,
    waiterA.id,
    ownerA.id,
    managerA.id,
    ownerB.id,
    superAdmin.id,
    suspendedPlatform.id
  );

  catA = await prisma.category.create({
    data: {
      cafeId: cafeA.id,
      name: 'Bowls',
      slug: 'bowls',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  itemA = await prisma.menuItem.create({
    data: {
      cafeId: cafeA.id,
      categoryId: catA.id,
      slug: 'harvest-bowl',
      name: 'Harvest bowl',
      pricePaise: 1400,
      availability: 'Available',
    },
  });

  qrA1 = crypto.randomBytes(24).toString('hex');
  qrA2 = crypto.randomBytes(24).toString('hex');
  qrA3 = crypto.randomBytes(24).toString('hex');
  qrA4 = crypto.randomBytes(24).toString('hex');

  [tableA1, tableA2, tableA3, tableA4] = await Promise.all([
    prisma.table.create({ data: { cafeId: cafeA.id, number: '01', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qrA1) } }),
    prisma.table.create({ data: { cafeId: cafeA.id, number: '02', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qrA2) } }),
    prisma.table.create({ data: { cafeId: cafeA.id, number: '03', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qrA3) } }),
    prisma.table.create({ data: { cafeId: cafeA.id, number: '04', seats: 2, area: 'Main floor', qrTokenHash: Table.hashQrToken(qrA4) } }),
  ]);

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    razorpayGateway: mockRazorpayGateway,
    razorpayConfig: MOCK_RZP_CONFIG,
  });
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer, { corsOrigins: env.corsOrigins });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  kitchenAToken = await loginAs(kitchenA.email);
  waiterAToken = await loginAs(waiterA.email);
  ownerAToken = await loginAs(ownerA.email);
  managerAToken = await loginAs(managerA.email);
  ownerBToken = await loginAs(ownerB.email);
  superAdminToken = await loginAs(superAdmin.email);
});

after(async () => {
  setSocketEmitterOverride(null);
  for (const s of openSockets) {
    try {
      s.disconnect();
    } catch {}
  }

  if (io) {
    await new Promise((resolve) => io.close(resolve));
  } else if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }

  if (createdCafeIds.length > 0) {
    await prisma.$transaction([
      prisma.securityEvent.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.assistanceRequest.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.payment.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.counter.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } }),
    ]);
  }
  if (createdUserIds.length > 0) {
    await prisma.securityEvent.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDB();
});

test('1–10. Socket authentication: valid staff/platform connect; invalid/expired/revoked/query-string/suspended rejected', async () => {
  const kSock = await connectSocket({ auth: { token: kitchenAToken } });
  const wSock = await connectSocket({ auth: { token: waiterAToken } });
  const oSock = await connectSocket({ auth: { token: ownerAToken } });
  const mSock = await connectSocket({ auth: { token: managerAToken } });
  const pSock = await connectSocket({ auth: { token: superAdminToken } });

  assert.ok(kSock.connected && wSock.connected && oSock.connected && mSock.connected && pSock.connected);

  // 6. Invalid JWT & query-string JWT rejected
  await assert.rejects(() => connectSocket({ auth: { token: 'invalid.jwt.value' } }));
  await assert.rejects(() => connectSocket({ query: { token: kitchenAToken } }));

  // 7. Expired JWT rejected
  const expiredJwt = jwt.sign(
    { userId: kitchenA.id, role: 'kitchen', sessionId: 'expired_sid' },
    env.jwtSecret,
    { expiresIn: -10 }
  );
  await assert.rejects(() => connectSocket({ auth: { token: expiredJwt } }), /expired/i);

  // 8. Revoked session rejected
  const tempWaiterJwt = await loginAs(waiterA.email);
  await apiRequest('/api/auth/logout', { method: 'POST', token: tempWaiterJwt });
  await assert.rejects(() => connectSocket({ auth: { token: tempWaiterJwt } }), /revoked|logged out/i);

  // 9. Suspended cafe staff rejected
  await prisma.cafe.update({ where: { id: cafeA.id }, data: { status: 'Suspended' } });
  await assert.rejects(() => connectSocket({ auth: { token: kitchenAToken } }), /suspended/i);
  await prisma.cafe.update({ where: { id: cafeA.id }, data: { status: 'Active' } });

  // 10. Suspended platform user rejected
  const suspPlatToken = await loginAs(suspendedPlatform.email);
  await prisma.user.update({ where: { id: suspendedPlatform.id }, data: { status: 'Suspended' } });
  await assert.rejects(() => connectSocket({ auth: { token: suspPlatToken } }), /suspended/i);
});

test('11–20. Room authorization: role-strict auto-join, blocked arbitrary joins, customer order/QR token verification', async () => {
  const kSock = await connectSocket({ auth: { token: kitchenAToken } });
  const wSock = await connectSocket({ auth: { token: waiterAToken } });
  const oSock = await connectSocket({ auth: { token: ownerAToken } });

  const srvKitchen = io.sockets.sockets.get(kSock.id);
  const srvWaiter = io.sockets.sockets.get(wSock.id);
  const srvOwner = io.sockets.sockets.get(oSock.id);

  assert.ok(srvKitchen.rooms.has(getKitchenRoom(cafeA.id)));
  assert.equal(srvKitchen.rooms.has(getAdminRoom(cafeA.id)), false);

  assert.ok(srvWaiter.rooms.has(getWaiterRoom(cafeA.id)));
  assert.equal(srvWaiter.rooms.has(getKitchenRoom(cafeA.id)), false);

  assert.ok(srvOwner.rooms.has(getAdminRoom(cafeA.id)));
  assert.equal(srvOwner.rooms.has(PLATFORM_ADMIN_ROOM), false);

  // 14 & 15. Cross-cafe room join & platform room join as cafe staff rejected
  const crossJoinAck = await emitWithAck(kSock, 'join_room', {
    room: getKitchenRoom(cafeB.id),
  });
  assert.equal(crossJoinAck.ok, false);

  const platJoinAck = await emitWithAck(oSock, 'room:join', {
    room: PLATFORM_ADMIN_ROOM,
  });
  assert.equal(platJoinAck.ok, false);
  assert.equal(srvOwner.rooms.has(PLATFORM_ADMIN_ROOM), false);

  // 16, 17, 18, 19, 20. Customer sockets & order room authorization
  const custGuest = await connectSocket();
  const srvCust = io.sockets.sockets.get(custGuest.id);

  const custStaffAttempt = await emitWithAck(custGuest, 'join_room', {
    room: getKitchenRoom(cafeA.id),
  });
  assert.equal(custStaffAttempt.ok, false);
  assert.equal(srvCust.rooms.has(getKitchenRoom(cafeA.id)), false);

  // Create real order on tableA1 to test order room subscription
  const orderRes = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: qrA1,
      idempotencyKey: `sock-ord-auth-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: itemA.id, quantity: 1 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const { order, trackingToken } = orderRes.data.data;

  // 17. Missing tracking token rejected
  const noTokAck = await emitWithAck(custGuest, 'customer:subscribe_order', {
    cafeSlug: cafeA.slug,
    orderNumber: order.orderNumber,
  });
  assert.equal(noTokAck.ok, false);

  // 18 & 20. Invalid tracking token & wrong order number rejected
  const badTokAck = await emitWithAck(custGuest, 'customer:subscribe_order', {
    cafeSlug: cafeA.slug,
    orderNumber: order.orderNumber,
    trackingToken: 'wrong-tracking-token',
  });
  assert.equal(badTokAck.ok, false);

  const wrongOrdAck = await emitWithAck(custGuest, 'customer:subscribe_order', {
    cafeSlug: cafeA.slug,
    orderNumber: order.orderNumber + 999,
    trackingToken,
  });
  assert.equal(wrongOrdAck.ok, false);

  // 19. Valid tracking token joins ONLY matching order room & customer menu room
  const okAck = await emitWithAck(custGuest, 'customer:subscribe_order', {
    cafeSlug: cafeA.slug,
    orderNumber: order.orderNumber,
    trackingToken,
  });
  assert.equal(okAck.ok, true);
  assert.ok(srvCust.rooms.has(getOrderRoom(cafeA.id, order.orderNumber)));
  assert.ok(srvCust.rooms.has(getCustomerMenuRoom(cafeA.id)));
});

test('21–32. Real-time event delivery across order lifecycle, Razorpay visibility, assistance, menu, platform, and cross-cafe isolation', async () => {
  const kSock = await connectSocket({ auth: { token: kitchenAToken } });
  const wSock = await connectSocket({ auth: { token: waiterAToken } });
  const oSock = await connectSocket({ auth: { token: ownerAToken } });
  const oBSock = await connectSocket({ auth: { token: ownerBToken } });
  const pSock = await connectSocket({ auth: { token: superAdminToken } });

  // Track any leakage into Cafe B
  let cafeBLeakCount = 0;
  for (const evt of ['order:created', 'order:status_updated', 'menu:updated', 'kitchen:order_created']) {
    oBSock.on(evt, () => {
      cafeBLeakCount += 1;
    });
  }

  // 21. New counter order on tableA2 reaches kitchen and admin
  const kCreatedP = waitForEvent(kSock, 'kitchen:order_created');
  const aCreatedP = waitForEvent(oSock, 'order:created');

  const counterRes = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: qrA2,
      idempotencyKey: `sock-counter-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: itemA.id, quantity: 2 }],
    },
  });
  assert.equal(counterRes.status, 201);
  const counterOrderNum = counterRes.data.data.order.orderNumber;
  const counterTrackingToken = counterRes.data.data.trackingToken;

  const [kCreated, aCreated] = await Promise.all([kCreatedP, aCreatedP]);
  assert.equal(kCreated.orderNumber, counterOrderNum);
  assert.equal(aCreated.orderNumber, counterOrderNum);

  // Connect customer tracking socket for counterOrderNum
  const custCounterSock = await connectSocket({
    auth: {
      cafeSlug: cafeA.slug,
      orderNumber: counterOrderNum,
      trackingToken: counterTrackingToken,
    },
  });

  // 24 & 25. Kitchen transitions: new -> accepted -> preparing -> ready
  const cStatus1P = waitForEvent(custCounterSock, 'order:status_updated');
  const aStatus1P = waitForEvent(oSock, 'order:status_updated');
  await apiRequest(`/api/kitchen/orders/${counterOrderNum}/status`, {
    method: 'PATCH',
    token: kitchenAToken,
    body: { status: 'accepted' },
  });
  assert.equal((await cStatus1P).status, 'accepted');
  assert.equal((await aStatus1P).status, 'accepted');

  await apiRequest(`/api/kitchen/orders/${counterOrderNum}/status`, {
    method: 'PATCH',
    token: kitchenAToken,
    body: { status: 'preparing' },
  });

  const wReadyP = waitForEvent(wSock, 'waiter:ready_order_created');
  await apiRequest(`/api/kitchen/orders/${counterOrderNum}/status`, {
    method: 'PATCH',
    token: kitchenAToken,
    body: { status: 'ready' },
  });
  assert.equal((await wReadyP).orderNumber, counterOrderNum);

  // 26. Waiter serves order -> admin & customer notified
  const cServedP = waitForEvent(custCounterSock, 'order:status_updated');
  const aServedP = waitForEvent(oSock, 'order:status_updated');
  await apiRequest(`/api/waiter/orders/${counterOrderNum}/serve`, {
    method: 'PATCH',
    token: waiterAToken,
  });
  assert.equal((await cServedP).status, 'served');
  assert.equal((await aServedP).status, 'served');

  // 29. Admin completes order -> customer, admin, kitchen receive order:completed
  const cDoneP = waitForEvent(custCounterSock, 'order:completed');
  const kDoneP = waitForEvent(kSock, 'order:completed');
  await apiRequest(`/api/admin/orders/${counterOrderNum}/status`, {
    method: 'PATCH',
    token: ownerAToken,
    body: { status: 'completed', paymentCollected: true, paymentMethod: 'cash' },
  });
  assert.equal((await cDoneP).status, 'completed');
  assert.equal((await kDoneP).status, 'completed');

  // 22 & 23. Pending Razorpay order NOT sent to kitchen; captured Razorpay reaches kitchen & customer
  let kitchenSawUnpaidRzp = false;
  const rzpKitchenCheck = (p) => {
    if (p.paymentMethod === 'razorpay' && p.paymentStatus !== 'Paid') {
      kitchenSawUnpaidRzp = true;
    }
  };
  kSock.on('kitchen:order_created', rzpKitchenCheck);

  const rzpOrdRes = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: qrA3,
      idempotencyKey: `sock-rzp-${Date.now()}`,
      paymentMethod: 'razorpay',
      items: [{ menuItemId: itemA.id, quantity: 1 }],
    },
  });
  assert.equal(rzpOrdRes.status, 201);
  const rzpOrdNum = rzpOrdRes.data.data.order.orderNumber;
  const rzpTrackTok = rzpOrdRes.data.data.trackingToken;
  await delay(150);
  assert.equal(kitchenSawUnpaidRzp, false);
  kSock.off('kitchen:order_created', rzpKitchenCheck);

  const custRzpSock = await connectSocket({
    auth: { cafeSlug: cafeA.slug, orderNumber: rzpOrdNum, trackingToken: rzpTrackTok },
  });
  const rzpInit = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${rzpOrdNum}/payment/razorpay`,
    { method: 'POST', token: rzpTrackTok }
  );
  const rzpOrderId = rzpInit.data.data.razorpayOrderId;
  const payId = `pay_sock_cap_${Date.now()}`;
  mockGatewayPayments.set(payId, {
    id: payId,
    order_id: rzpOrderId,
    amount: 1400,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });

  const custPaidP = waitForEvent(custRzpSock, 'payment:captured');
  const kitchenRzpP = waitForEvent(kSock, 'kitchen:order_created');
  await apiRequest(`/api/public/${cafeA.slug}/orders/${rzpOrdNum}/payment/verify`, {
    method: 'POST',
    token: rzpTrackTok,
    body: {
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: payId,
      razorpay_signature: signCheckout(rzpOrderId, payId),
    },
  });
  assert.equal((await custPaidP).orderNumber, rzpOrdNum);
  assert.equal((await kitchenRzpP).orderNumber, rzpOrdNum);

  // 27 & 28. Assistance creation reaches waiter; acknowledgement reaches admin
  const wAssistP = waitForEvent(wSock, 'waiter:assistance_created');
  const assistRes = await apiRequest(`/api/public/${cafeA.slug}/assistance`, {
    method: 'POST',
    body: { qrToken: qrA4 },
  });
  assert.equal(assistRes.status, 201);
  const wAssistEvt = await wAssistP;
  assert.equal(wAssistEvt.tableNumber, '04');

  const aAckP = waitForEvent(oSock, 'waiter:assistance_acknowledged');
  await apiRequest(`/api/waiter/assistance/${assistRes.data.data.request.id}/acknowledge`, {
    method: 'PATCH',
    token: waiterAToken,
  });
  assert.equal((await aAckP).status, 'acknowledged');

  // 30. Menu update reaches Cafe A admin and authorized customer menu subscriber
  const custMenuP = waitForEvent(custRzpSock, 'menu:updated');
  const adminMenuP = waitForEvent(oSock, 'menu:updated');
  await apiRequest(`/api/admin/menu/${itemA.id}/availability`, {
    method: 'PATCH',
    token: ownerAToken,
    body: { availability: 'Sold out' },
  });
  assert.equal((await custMenuP).availability, 'Sold out');
  assert.equal((await adminMenuP).availability, 'Sold out');

  // 31. Platform cafe status update reaches super_admin subscriber
  const platCafeP = waitForEvent(pSock, 'platform:cafe_status_updated');
  await apiRequest(`/api/platform/cafes/${cafeB.id}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Suspended', reason: 'Socket test suspension' },
  });
  assert.equal((await platCafeP).status, 'Suspended');
  await apiRequest(`/api/platform/cafes/${cafeB.id}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Active' },
  });

  // 32. Zero cross-cafe leaks into Cafe B
  await delay(100);
  assert.equal(cafeBLeakCount, 0);
});

test('33–41. Transaction safety (failed tx / lost race emit nothing; emit error does not rollback DB) & Payload security audit', async () => {
  const kSock = await connectSocket({ auth: { token: kitchenAToken } });
  let failedTxEvents = 0;
  kSock.on('kitchen:order_created', () => {
    failedTxEvents += 1;
  });

  // Make itemA available again before testing transaction rollback on occupied tableA3
  const availRes = await apiRequest(`/api/admin/menu/${itemA.id}/availability`, {
    method: 'PATCH',
    token: ownerAToken,
    body: { availability: 'Available' },
  });
  assert.equal(availRes.status, 200);

  // 33. A transaction that fails half-way rolls back the order number and emits 0 events
  const counterBefore = await prisma.counter.findUnique({
    where: { cafeId_name: { cafeId: cafeA.id, name: 'orderNumber' } },
  });
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION _test_abort_table_update() RETURNS trigger AS $$
    BEGIN
      IF NEW.id = '${tableA3.id}'::uuid THEN
        RAISE EXCEPTION 'Simulated failure inside the order transaction';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS _test_abort_table_update_trg ON tables;`);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER _test_abort_table_update_trg
      BEFORE UPDATE ON tables
      FOR EACH ROW
      EXECUTE FUNCTION _test_abort_table_update();
  `);
  let failRes;
  try {
    failRes = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: qrA3,
        idempotencyKey: `sock-fail-tx-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: itemA.id, quantity: 1 }],
      },
    });
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS _test_abort_table_update_trg ON tables;`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS _test_abort_table_update();`);
  }
  assert.equal(failRes.status, 500);
  await delay(150);
  assert.equal(failedTxEvents, 0);
  const counterAfter = await prisma.counter.findUnique({
    where: { cafeId_name: { cafeId: cafeA.id, name: 'orderNumber' } },
  });
  assert.equal(counterAfter.seq, counterBefore.seq);

  // 34. Lost concurrent status update emits exactly 1 event, not 2
  const oSock = await connectSocket({ auth: { token: ownerAToken } });
  let statusEvents = 0;
  oSock.on('order:status_updated', () => {
    statusEvents += 1;
  });

  const ordRes = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: qrA4,
      idempotencyKey: `sock-race-${Date.now()}`,
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: itemA.id, quantity: 1 }],
    },
  });
  assert.equal(ordRes.status, 201);
  const raceOrdNum = ordRes.data.data.order.orderNumber;
  await delay(100);
  statusEvents = 0;

  const [r1, r2] = await Promise.all([
    apiRequest(`/api/kitchen/orders/${raceOrdNum}/status`, {
      method: 'PATCH',
      token: kitchenAToken,
      body: { status: 'accepted' },
    }),
    apiRequest(`/api/kitchen/orders/${raceOrdNum}/status`, {
      method: 'PATCH',
      token: kitchenAToken,
      body: { status: 'accepted' },
    }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409]);
  await delay(150);
  assert.equal(statusEvents, 1);

  // 36. Event delivery failure does NOT roll back committed business operation
  setSocketEmitterOverride(() => {
    throw new Error('Simulated Redis/Socket adapter failure');
  });
  try {
    const commitDespiteEmitFail = await apiRequest(`/api/public/${cafeA.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken: qrA2,
        idempotencyKey: `sock-emit-err-${Date.now()}`,
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: itemA.id, quantity: 1 }],
      },
    });
    assert.equal(commitDespiteEmitFail.status, 201);
    const dbCheck = await prisma.order.findFirst({
      where: {
        cafeId: cafeA.id,
        orderNumber: commitDespiteEmitFail.data.data.order.orderNumber,
      },
    });
    assert.ok(dbCheck);
  } finally {
    setSocketEmitterOverride(null);
  }

  // 37–41. Audit every captured payload for forbidden secret/PII leakage
  const allSerialized = JSON.stringify(capturedPayloads);
  const forbiddenSubstrings = [
    'passwordHash',
    'activeSessions',
    'inviteTokenHash',
    'qrTokenHash',
    'trackingTokenHash',
    'trackingTokenEncrypted',
    'idempotencyKey',
    'razorpay_signature',
    MOCK_RZP_CONFIG.keySecret,
    MOCK_RZP_CONFIG.webhookSecret,
    kitchenAToken,
    ownerAToken,
    qrA1,
    qrA2,
  ];
  for (const secret of forbiddenSubstrings) {
    assert.equal(
      allSerialized.includes(secret),
      false,
      `Forbidden secret/field "${secret}" leaked in socket payload`
    );
  }
});
