import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateTaxPaise,
  formatPaise,
  formatTaxRateLabel,
} from '../client/src/utils/currency.js';
import { ApiError, apiClient, configureApiAuth } from '../client/src/services/apiClient.js';
import {
  createRazorpayOrder,
  verifyRazorpayPayment,
} from '../client/src/services/paymentService.js';
import {
  connectCustomerSocket,
  connectStaffSocket,
  disconnectCustomerSocket,
  disconnectSocket,
  getCustomerSocket,
  getSocket,
} from '../client/src/services/socketClient.js';
import { login, logout } from '../client/src/services/authService.js';

const DEMO_CAFE_SLUG = 'willow-and-oak';
const DEMO_QR_TOKEN_T09 = 'dev-qr-willow-and-oak-table-09';
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

test('1. INR currency & dynamic taxRateBps integer math', () => {
  assert.equal(formatPaise(0), '₹0.00');
  assert.equal(formatPaise(19900), '₹199.00');
  assert.equal(formatPaise(1250), '₹12.50');
  assert.equal(formatPaise(123456), '₹1,234.56');

  // Seeded default taxRateBps = 0
  assert.equal(calculateTaxPaise(1800, 0), 0);
  assert.equal(formatTaxRateLabel(0), '0%');

  // Configured 8% (800 bps)
  assert.equal(calculateTaxPaise(1800, 800), 144);
  assert.equal(formatTaxRateLabel(800), '8%');
  assert.equal(formatTaxRateLabel(550), '5.5%');
});

test('2. Live public QR welcome, missing/invalid/mismatch QR handling, menu, and single item', async () => {
  // Valid QR via x-qr-token header
  const welcome = await apiClient.get(`/public/${DEMO_CAFE_SLUG}/welcome`, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: { 'x-qr-token': DEMO_QR_TOKEN_T09 },
  });
  assert.equal(welcome.ok, true);
  assert.equal(welcome.data.cafe.slug, DEMO_CAFE_SLUG);
  assert.equal(welcome.data.table.number, '09');
  assert.equal(welcome.data.cafe.orderingPreferences.taxRateBps, 0);

  // Missing QR token -> 401
  await assert.rejects(
    () =>
      apiClient.get(`/public/${DEMO_CAFE_SLUG}/welcome`, {
        auth: false,
        skipUnauthorizedHandler: true,
      }),
    (err) => err instanceof ApiError && err.status === 401
  );

  // Invalid QR token -> 401
  await assert.rejects(
    () =>
      apiClient.get(`/public/${DEMO_CAFE_SLUG}/welcome`, {
        auth: false,
        skipUnauthorizedHandler: true,
        headers: { 'x-qr-token': 'invalid-qr-token-xyz' },
      }),
    (err) => err instanceof ApiError && err.status === 401
  );

  // Table mismatch -> 403
  await assert.rejects(
    () =>
      apiClient.get(`/public/${DEMO_CAFE_SLUG}/welcome?table=01`, {
        auth: false,
        skipUnauthorizedHandler: true,
        headers: { 'x-qr-token': DEMO_QR_TOKEN_T09 },
      }),
    (err) => err instanceof ApiError && err.status === 403
  );

  // Menu & single item details
  const menu = await apiClient.get(`/public/${DEMO_CAFE_SLUG}/menu`, {
    auth: false,
    skipUnauthorizedHandler: true,
  });
  assert.equal(menu.ok, true);
  assert.ok(Array.isArray(menu.data.categories) && menu.data.categories.length >= 3);
  assert.ok(Array.isArray(menu.data.items) && menu.data.items.length >= 3);

  const firstItem = menu.data.items[0];
  assert.ok(firstItem.id);
  assert.ok(Number.isInteger(firstItem.pricePaise));

  const itemDetail = await apiClient.get(
    `/public/${DEMO_CAFE_SLUG}/menu/${encodeURIComponent(firstItem.id)}`,
    { auth: false, skipUnauthorizedHandler: true }
  );
  assert.equal(itemDetail.data.item.id, firstItem.id);
});

test('3. Invalid tracking token 401 does NOT clear staff authentication', async () => {
  let staffUnauthorizedFired = 0;
  const staffLogin = await login({ email: 'waiter@willow-demo.local', password: DEMO_PASSWORD });
  let staffToken = staffLogin.token;

  configureApiAuth({
    getToken: () => staffToken,
    onUnauthorized: () => {
      staffUnauthorizedFired += 1;
      staffToken = null;
    },
  });

  await assert.rejects(
    () =>
      apiClient.get(`/public/${DEMO_CAFE_SLUG}/orders/1042`, {
        auth: true,
        token: 'invalid-customer-tracking-token',
        skipUnauthorizedHandler: true,
      }),
    (err) => err instanceof ApiError && err.status === 401
  );

  assert.equal(staffUnauthorizedFired, 0);
  assert.equal(staffToken, staffLogin.token);

  await logout(staffLogin.token);
  configureApiAuth({ getToken: () => null, onUnauthorized: null });
});

test('4. Customer Socket.IO connects via QR auth without query credentials and stays isolated from staff socket', async () => {
  const s1 = connectCustomerSocket({
    cafeSlug: DEMO_CAFE_SLUG,
    qrToken: DEMO_QR_TOKEN_T09,
  });
  const s2 = connectCustomerSocket({
    cafeSlug: DEMO_CAFE_SLUG,
    qrToken: DEMO_QR_TOKEN_T09,
  });
  assert.ok(s1);
  assert.equal(s1, s2);
  assert.equal(getSocket(), null);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Customer socket timeout')), 5000);
    if (s1.connected) {
      clearTimeout(timer);
      resolve();
    } else {
      s1.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      s1.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    }
  });

  assert.equal(s1.auth?.qrToken, DEMO_QR_TOKEN_T09);
  assert.equal(s1.io?.opts?.query, undefined);

  // Also ensure staff socket stays independent
  const { token } = await login({ email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD });
  const staffSock = connectStaffSocket(token);
  assert.notEqual(staffSock, getCustomerSocket());

  disconnectCustomerSocket();
  assert.equal(getCustomerSocket(), null);
  assert.equal(getSocket(), staffSock);

  disconnectSocket();
  await logout(token);
});

test('5. paymentService sends Bearer tracking token to Razorpay create & verify endpoints', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (String(url).endsWith('/payment/razorpay')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            keyId: 'rzp_test_mock',
            razorpayOrderId: 'order_mock_1',
            amount: 1250,
            currency: 'INR',
            cafeName: 'Willow & Oak',
            orderNumber: 1099,
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        alreadyVerified: false,
        data: { orderNumber: 1099, paymentStatus: 'Paid', verified: true },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    const rzpOrder = await createRazorpayOrder({
      cafeSlug: DEMO_CAFE_SLUG,
      orderNumber: 1099,
      trackingToken: 'trk_test_123',
    });
    assert.equal(rzpOrder.razorpayOrderId, 'order_mock_1');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer trk_test_123');

    const verified = await verifyRazorpayPayment({
      cafeSlug: DEMO_CAFE_SLUG,
      orderNumber: 1099,
      trackingToken: 'trk_test_123',
      razorpay_order_id: 'order_mock_1',
      razorpay_payment_id: 'pay_mock_1',
      razorpay_signature: 'sig_mock_1',
    });
    assert.equal(verified.data.paymentStatus, 'Paid');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer trk_test_123');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('6. Vite serves customer routes cleanly', async () => {
  for (const path of [
    '/',
    '/customer/welcome',
    '/customer/menu',
    '/customer/cart',
    '/customer/checkout',
    '/customer/order-confirmation',
    '/customer/order-tracking',
  ]) {
    const res = await fetch(`http://localhost:5173${path}`);
    assert.equal(res.status, 200);
  }
});
