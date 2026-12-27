import './onlinePaymentsOn.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { Table } from '../src/models/Table.js';

const MOCK_RZP_CONFIG = Object.freeze({
  keyId: 'rzp_test_mock_key_id_001',
  keySecret: 'mock_test_key_secret_not_real_12345',
  webhookSecret: 'mock_test_webhook_secret_not_real_67890',
  currency: 'INR',
});

let env;
let server;
let baseUrl;
let cafeA;
let cafeB;
let cafeAItem;
let cafeBItem;

const createdCafeIds = [];
const mockGatewayPayments = new Map();
let orderSeqCounter = 1;
const createdGatewayOrders = [];

const mockRazorpayGateway = {
  async createOrder({ amount, currency, receipt, notes }) {
    const id = `order_mock_${Date.now()}_${orderSeqCounter++}`;
    const record = { id, amount, currency, receipt, notes, status: 'created' };
    createdGatewayOrders.push(record);
    return record;
  },
  async fetchPayment(paymentId) {
    const record = mockGatewayPayments.get(paymentId);
    if (!record) {
      throw new Error(`Mock Razorpay payment ${paymentId} not configured`);
    }
    return record;
  },
};

function signCheckout(razorpayOrderId, razorpayPaymentId) {
  return crypto
    .createHmac('sha256', MOCK_RZP_CONFIG.keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
}

function signWebhook(rawBodyString) {
  return crypto
    .createHmac('sha256', MOCK_RZP_CONFIG.webhookSecret)
    .update(Buffer.from(rawBodyString, 'utf8'))
    .digest('hex');
}

async function apiRequest(path, { method = 'GET', body, token, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const rawBody =
    body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: rawBody,
  });

  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function createIsolatedTableAndOrder({
  cafe,
  item,
  tableNumber,
  paymentMethod = 'razorpay',
}) {
  const qrToken = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({
    data: {
      cafeId: cafe.id,
      number: tableNumber,
      seats: 2,
      area: 'Main floor',
      status: 'Available',
      qrTokenHash: Table.hashQrToken(qrToken),
    },
  });

  const orderRes = await apiRequest(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken,
      idempotencyKey: `pay-test-${cafe.slug}-${tableNumber}-${Date.now()}-${Math.random()}`,
      paymentMethod,
      items: [{ menuItemId: item.id, quantity: 1 }],
    },
  });

  assert.equal(orderRes.status, 201, `Order setup failed: ${JSON.stringify(orderRes.data)}`);
  return {
    qrToken,
    orderNumber: orderRes.data.data.order.orderNumber,
    trackingToken: orderRes.data.data.trackingToken,
    order: orderRes.data.data.order,
  };
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  const ts = Date.now();
  cafeA = await prisma.cafe.create({
    data: {
      name: 'Payment Test Cafe A',
      slug: `pay-cafe-a-${ts}`,
      contactEmail: `pay-a-${ts}@cafeflow.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
      taxRateBps: 0,
    },
  });
  createdCafeIds.push(cafeA.id);

  cafeB = await prisma.cafe.create({
    data: {
      name: 'Payment Test Cafe B',
      slug: `pay-cafe-b-${ts}`,
      contactEmail: `pay-b-${ts}@cafeflow.local`,
      businessHours: { weekday: '12:00 am – 11:59 pm', weekend: '12:00 am – 11:59 pm' },
      taxRateBps: 0,
    },
  });
  createdCafeIds.push(cafeB.id);

  const catA = await prisma.category.create({
    data: {
      cafeId: cafeA.id,
      name: 'All Day',
      slug: 'all-day',
      displayOrder: 1,
      visibility: 'Published',
    },
  });
  const catB = await prisma.category.create({
    data: {
      cafeId: cafeB.id,
      name: 'All Day',
      slug: 'all-day',
      displayOrder: 1,
      visibility: 'Published',
    },
  });

  // ₹290.00 = 29000 paise
  cafeAItem = await prisma.menuItem.create({
    data: {
      cafeId: cafeA.id,
      categoryId: catA.id,
      slug: 'signature-platter',
      name: 'Signature platter',
      pricePaise: 29000,
      availability: 'Available',
    },
  });

  cafeBItem = await prisma.menuItem.create({
    data: {
      cafeId: cafeB.id,
      categoryId: catB.id,
      slug: 'cafe-b-bowl',
      name: 'Cafe B bowl',
      pricePaise: 15000,
      availability: 'Available',
    },
  });

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    razorpayGateway: mockRazorpayGateway,
    razorpayConfig: MOCK_RZP_CONFIG,
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (createdCafeIds.length > 0) {
    await prisma.$transaction([
      prisma.payment.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.order.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.counter.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.table.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.menuItem.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.category.deleteMany({ where: { cafeId: { in: createdCafeIds } } }),
      prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } }),
    ]);
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1, 5, 6, 7 & 24. Creates Razorpay order using persisted totalPaise (INR paise), ignores client amount manipulation, and never leaks secrets', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '01',
    paymentMethod: 'razorpay',
  });

  const res = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    {
      method: 'POST',
      token: trackingToken,
      // Client attempts to tamper amount
      body: { amount: 100, totalPaise: 100, currency: 'USD' },
    }
  );

  assert.equal(res.status, 201);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.data.keyId, MOCK_RZP_CONFIG.keyId);
  assert.equal(res.data.data.amount, 29000); // ₹290.00 = 29000 paise
  assert.equal(res.data.data.currency, 'INR');
  assert.equal(res.data.data.cafeName, cafeA.name);
  assert.equal(res.data.data.orderNumber, orderNumber);
  assert.ok(res.data.data.razorpayOrderId);

  // Never expose Key Secret or webhook secret
  const serialized = JSON.stringify(res.data);
  assert.equal(serialized.includes(MOCK_RZP_CONFIG.keySecret), false);
  assert.equal(serialized.includes(MOCK_RZP_CONFIG.webhookSecret), false);

  // Re-calling create returns the same usable Razorpay order rather than creating a duplicate
  const reuseRes = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  assert.equal(reuseRes.status, 200);
  assert.equal(reuseRes.data.data.razorpayOrderId, res.data.data.razorpayOrderId);
});

test('2. Rejects counter-payment order (pay_at_counter)', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '02',
    paymentMethod: 'pay_at_counter',
  });

  const res = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /razorpay/i);
});

test('3 & 4. Rejects invalid tracking token and cross-cafe payment access', async () => {
  const orderA = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '03',
    paymentMethod: 'razorpay',
  });

  const missingToken = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderA.orderNumber}/payment/razorpay`,
    { method: 'POST' }
  );
  assert.equal(missingToken.status, 401);

  const invalidToken = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderA.orderNumber}/payment/razorpay`,
    { method: 'POST', token: 'invalid-tracking-token' }
  );
  assert.equal(invalidToken.status, 401);

  // Cross-cafe attempt: use cafeA's orderNumber & trackingToken against cafeB slug
  const crossCafe = await apiRequest(
    `/api/public/${cafeB.slug}/orders/${orderA.orderNumber}/payment/razorpay`,
    { method: 'POST', token: orderA.trackingToken }
  );
  assert.equal(crossCafe.status, 401);
});

test('8, 9, 10, 11, 12, 13 & 16. Verify checkout signature, reject bad sig/orderId/amount/currency, capture Paid, and handle duplicate verification', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '04',
    paymentMethod: 'razorpay',
  });

  const rzpRes = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  const rzpOrderId = rzpRes.data.data.razorpayOrderId;

  // 9. Reject invalid signature
  const badSig = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: 'pay_bad_sig',
        razorpay_signature: 'deadbeefinvalid',
      },
    }
  );
  assert.equal(badSig.status, 400);

  // 10. Reject mismatched Razorpay order ID
  const badOrderId = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: 'order_unknown_other',
        razorpay_payment_id: 'pay_bad_order',
        razorpay_signature: signCheckout('order_unknown_other', 'pay_bad_order'),
      },
    }
  );
  assert.equal(badOrderId.status, 404);

  // 11. Reject incorrect amount from gateway
  const wrongAmtPayId = 'pay_wrong_amt';
  mockGatewayPayments.set(wrongAmtPayId, {
    id: wrongAmtPayId,
    order_id: rzpOrderId,
    amount: 100, // Wrong amount!
    currency: 'INR',
    status: 'captured',
  });
  const badAmt = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: wrongAmtPayId,
        razorpay_signature: signCheckout(rzpOrderId, wrongAmtPayId),
      },
    }
  );
  assert.equal(badAmt.status, 400);
  assert.match(badAmt.data.error.message, /amount/i);

  // 12. Reject incorrect currency from gateway
  const wrongCurrPayId = 'pay_wrong_curr';
  mockGatewayPayments.set(wrongCurrPayId, {
    id: wrongCurrPayId,
    order_id: rzpOrderId,
    amount: 29000,
    currency: 'USD', // Wrong currency!
    status: 'captured',
  });
  const badCurr = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: wrongCurrPayId,
        razorpay_signature: signCheckout(rzpOrderId, wrongCurrPayId),
      },
    }
  );
  assert.equal(badCurr.status, 400);
  assert.match(badCurr.data.error.message, /currency/i);

  // 8 & 13. Valid captured payment marks order Paid
  const goodPayId = 'pay_captured_good_1';
  mockGatewayPayments.set(goodPayId, {
    id: goodPayId,
    order_id: rzpOrderId,
    amount: 29000,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });
  const okVerify = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: goodPayId,
        razorpay_signature: signCheckout(rzpOrderId, goodPayId),
      },
    }
  );
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.data.alreadyVerified, false);
  assert.equal(okVerify.data.data.paymentStatus, 'Paid');
  assert.equal(okVerify.data.data.paymentState, 'captured');
  assert.equal(okVerify.data.data.verified, true);

  // 16. Duplicate verification is idempotent and does not duplicate Payment records
  const dupVerify = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: goodPayId,
        razorpay_signature: signCheckout(rzpOrderId, goodPayId),
      },
    }
  );
  assert.equal(dupVerify.status, 200);
  assert.equal(dupVerify.data.alreadyVerified, true);
  assert.equal(dupVerify.data.data.paymentStatus, 'Paid');

  // 24. Confirm public tracking response does not leak private payment records
  const trackRes = await apiRequest(`/api/public/${cafeA.slug}/orders/${orderNumber}`, {
    token: trackingToken,
  });
  assert.equal(trackRes.status, 200);
  assert.equal(trackRes.data.data.order.paymentStatus, 'Paid');
  assert.equal(trackRes.data.data.order.latestPaymentId, undefined);
  assert.equal(trackRes.data.data.order.webhookEvents, undefined);
});

test('14 & 15. Authorized-only and failed payments do not mark CafeFlow order Paid (nor cancel order)', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '05',
    paymentMethod: 'razorpay',
  });

  const rzpRes = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  const rzpOrderId = rzpRes.data.data.razorpayOrderId;

  // 14. Authorized payment keeps order Pending
  const authPayId = 'pay_authorized_only_1';
  mockGatewayPayments.set(authPayId, {
    id: authPayId,
    order_id: rzpOrderId,
    amount: 29000,
    currency: 'INR',
    status: 'authorized',
    method: 'card',
  });
  const authVerify = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: authPayId,
        razorpay_signature: signCheckout(rzpOrderId, authPayId),
      },
    }
  );
  assert.equal(authVerify.status, 200);
  assert.equal(authVerify.data.data.paymentStatus, 'Pending');
  assert.equal(authVerify.data.data.paymentState, 'authorized');

  // 15. Failed payment on a separate order keeps order Pending and status 'new'
  const failedOrder = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '06',
    paymentMethod: 'razorpay',
  });
  const rzpFailInit = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${failedOrder.orderNumber}/payment/razorpay`,
    { method: 'POST', token: failedOrder.trackingToken }
  );
  const failRzpOrderId = rzpFailInit.data.data.razorpayOrderId;
  const failPayId = 'pay_failed_1';
  mockGatewayPayments.set(failPayId, {
    id: failPayId,
    order_id: failRzpOrderId,
    amount: 29000,
    currency: 'INR',
    status: 'failed',
    error_code: 'BAD_REQUEST_ERROR',
    error_description: 'Payment declined by bank',
  });
  const failVerify = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${failedOrder.orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: failedOrder.trackingToken,
      body: {
        razorpay_order_id: failRzpOrderId,
        razorpay_payment_id: failPayId,
        razorpay_signature: signCheckout(failRzpOrderId, failPayId),
      },
    }
  );
  assert.equal(failVerify.status, 200);
  assert.equal(failVerify.data.data.paymentStatus, 'Pending');
  assert.equal(failVerify.data.data.paymentState, 'failed');

  const dbFailedOrder = await prisma.order.findFirst({
    where: {
      cafeId: cafeA.id,
      orderNumber: failedOrder.orderNumber,
    },
  });
  assert.equal(dbFailedOrder.status, 'new'); // Not cancelled automatically
  assert.equal(dbFailedOrder.paymentStatus, 'Pending');
});

test('17, 18, 19 & 20. Webhook signature verification, duplicate webhook event dedupe, and out-of-order stale failure protection', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '07',
    paymentMethod: 'razorpay',
  });
  const rzpInit = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  const rzpOrderId = rzpInit.data.data.razorpayOrderId;

  const capturePayload = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_webhook_cap_1',
          order_id: rzpOrderId,
          amount: 29000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        },
      },
    },
  });

  // 18. Invalid webhook signature rejected with 401
  const badWebhook = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: capturePayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': 'invalid_webhook_sig',
      'x-razorpay-event-id': 'evt_bad_1',
    },
  });
  assert.equal(badWebhook.status, 401);

  // 17. Valid webhook signature marks order Paid
  const okWebhook = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: capturePayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(capturePayload),
      'x-razorpay-event-id': 'evt_cap_1',
    },
  });
  assert.equal(okWebhook.status, 200);
  assert.equal(okWebhook.data.paymentStatus, 'Paid');
  assert.equal(okWebhook.data.paymentState, 'captured');

  // 19. Duplicate webhook event ID ignored safely
  const dupWebhook = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: capturePayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(capturePayload),
      'x-razorpay-event-id': 'evt_cap_1',
    },
  });
  assert.equal(dupWebhook.status, 200);
  assert.equal(dupWebhook.data.duplicate, true);

  // 20. Out-of-order stale payment.failed must NOT overwrite captured payment or Paid order
  const staleFailPayload = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_webhook_cap_1',
          order_id: rzpOrderId,
          amount: 29000,
          currency: 'INR',
          status: 'failed',
          error_code: 'GATEWAY_ERROR',
          error_description: 'Late stale failure',
        },
      },
    },
  });
  const staleFailRes = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: staleFailPayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(staleFailPayload),
      'x-razorpay-event-id': 'evt_stale_fail_1',
    },
  });
  assert.equal(staleFailRes.status, 200);
  assert.equal(staleFailRes.data.ignoredStaleFailure, true);

  const dbOrder = await prisma.order.findFirst({ where: { cafeId: cafeA.id, orderNumber } });
  const dbPayment = await prisma.payment.findFirst({ where: { providerOrderId: rzpOrderId } });
  assert.equal(dbOrder.paymentStatus, 'Paid');
  assert.equal(dbPayment.status, 'captured');
});

test('21. Late successful capture after a failed attempt via order.paid webhook', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '08',
    paymentMethod: 'razorpay',
  });
  const rzpInit = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  const rzpOrderId = rzpInit.data.data.razorpayOrderId;

  const failPayload = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_late_cap_attempt',
          order_id: rzpOrderId,
          amount: 29000,
          currency: 'INR',
          status: 'failed',
          error_code: 'TIMEOUT',
          error_description: 'Temporary timeout',
        },
      },
    },
  });
  const failRes = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: failPayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(failPayload),
      'x-razorpay-event-id': 'evt_fail_before_cap_1',
    },
  });
  assert.equal(failRes.status, 200);
  assert.equal(failRes.data.paymentState, 'failed');
  assert.equal(failRes.data.paymentStatus, 'Pending');

  // Late successful capture arrives for same payment
  const latePaidPayload = JSON.stringify({
    event: 'order.paid',
    payload: {
      order: { entity: { id: rzpOrderId, amount: 29000, currency: 'INR' } },
      payment: {
        entity: {
          id: 'pay_late_cap_attempt',
          order_id: rzpOrderId,
          amount: 29000,
          currency: 'INR',
          status: 'captured',
          method: 'card',
        },
      },
    },
  });
  const latePaidRes = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: latePaidPayload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(latePaidPayload),
      'x-razorpay-event-id': 'evt_late_paid_1',
    },
  });
  assert.equal(latePaidRes.status, 200);
  assert.equal(latePaidRes.data.paymentStatus, 'Paid');
  assert.equal(latePaidRes.data.paymentState, 'captured');
});

test('22 & 23. Retry payment preserves full attempt history and blocks double-payment of the same order', async () => {
  const { orderNumber, trackingToken } = await createIsolatedTableAndOrder({
    cafe: cafeA,
    item: cafeAItem,
    tableNumber: '09',
    paymentMethod: 'razorpay',
  });

  // Attempt 1 -> fails
  const attempt1 = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  const rzpOrder1 = attempt1.data.data.razorpayOrderId;
  const fail1Payload = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_retry_fail_1',
          order_id: rzpOrder1,
          amount: 29000,
          currency: 'INR',
          status: 'failed',
          error_code: 'DECLINED',
        },
      },
    },
  });
  await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: fail1Payload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(fail1Payload),
      'x-razorpay-event-id': 'evt_retry_fail_1',
    },
  });

  // Attempt 2 -> created as a NEW Payment doc while preserving Attempt 1 history
  const attempt2 = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  assert.equal(attempt2.status, 201);
  const rzpOrder2 = attempt2.data.data.razorpayOrderId;
  assert.notEqual(rzpOrder2, rzpOrder1);

  const dbOrder = await prisma.order.findFirst({ where: { cafeId: cafeA.id, orderNumber } });
  const history = await prisma.payment.findMany({
    where: { orderId: dbOrder.id },
    orderBy: { createdAt: 'asc' },
  });
  assert.equal(history.length, 2);
  assert.equal(history[0].status, 'failed');
  assert.equal(history[1].status, 'created');

  // Capture Attempt 2
  const pay2Id = 'pay_retry_success_2';
  mockGatewayPayments.set(pay2Id, {
    id: pay2Id,
    order_id: rzpOrder2,
    amount: 29000,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });
  const verify2 = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/verify`,
    {
      method: 'POST',
      token: trackingToken,
      body: {
        razorpay_order_id: rzpOrder2,
        razorpay_payment_id: pay2Id,
        razorpay_signature: signCheckout(rzpOrder2, pay2Id),
      },
    }
  );
  assert.equal(verify2.status, 200);
  assert.equal(verify2.data.data.paymentStatus, 'Paid');

  // 23. Attempting to capture Attempt 1 after Attempt 2 already paid the order MUST be rejected (409)
  const capAttempt1Payload = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_double_attempt_1',
          order_id: rzpOrder1,
          amount: 29000,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  const doubleCapture = await apiRequest('/api/webhooks/razorpay', {
    method: 'POST',
    body: capAttempt1Payload,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(capAttempt1Payload),
      'x-razorpay-event-id': 'evt_double_cap_1',
    },
  });
  assert.equal(doubleCapture.status, 409);

  // Also confirm a third create-razorpay-order call is rejected once paid
  const postPaidCreate = await apiRequest(
    `/api/public/${cafeA.slug}/orders/${orderNumber}/payment/razorpay`,
    { method: 'POST', token: trackingToken }
  );
  assert.equal(postPaidCreate.status, 409);

  const capturedCount = await prisma.payment.count({
    where: {
      orderId: dbOrder.id,
      status: 'captured',
    },
  });
  assert.equal(capturedCount, 1);

  const finalOrder = await prisma.order.findUnique({ where: { id: dbOrder.id } });
  assert.equal(finalOrder.totalPaise, 29000);
  assert.equal(finalOrder.paymentStatus, 'Paid');
});
