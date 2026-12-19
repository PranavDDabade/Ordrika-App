import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { Cafe } from '../src/models/Cafe.js';
import { User } from '../src/models/User.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Table } from '../src/models/Table.js';
import { Order } from '../src/models/Order.js';
import { Payment } from '../src/models/Payment.js';
import { SubscriptionPlan } from '../src/models/SubscriptionPlan.js';
import { Subscription } from '../src/models/Subscription.js';
import { Invoice } from '../src/models/Invoice.js';
import { SecurityEvent } from '../src/models/SecurityEvent.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

let env;
let server;
let baseUrl;

let superAdminUser;
let supportAdminUser;
let superAdminToken;
let supportAdminToken;

let testCafe;
let testCafeOwner;
let testCafeOwnerToken;
let testCafeTableQr;

const createdCafeIds = [];
const createdUserIds = [];
const createdPlanIds = [];
const createdSubIds = [];
const createdInvoiceIds = [];

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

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
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  return res.data.data.token;
}

before(async () => {
  env = getEnv();
  await connectDB(env.mongodbUri);

  const ts = Date.now();
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);

  superAdminUser = await User.create({
    name: 'Test Super Admin',
    email: `super-test-${ts}@cafeflow.local`,
    passwordHash,
    role: 'super_admin',
    cafeId: null,
    status: 'Active',
  });
  supportAdminUser = await User.create({
    name: 'Test Support Admin',
    email: `support-test-${ts}@cafeflow.local`,
    passwordHash,
    role: 'support_admin',
    cafeId: null,
    status: 'Active',
  });
  createdUserIds.push(superAdminUser._id, supportAdminUser._id);

  testCafe = await Cafe.create({
    name: 'Platform Test Cafe',
    slug: `plat-test-cafe-${ts}`,
    contactEmail: `plat-cafe-${ts}@cafeflow.local`,
    status: 'Active',
  });
  createdCafeIds.push(testCafe._id);

  testCafeOwner = await User.create({
    name: 'Platform Cafe Owner',
    email: `plat-owner-${ts}@cafeflow.local`,
    passwordHash,
    role: 'owner',
    cafeId: testCafe._id,
    status: 'Active',
  });
  createdUserIds.push(testCafeOwner._id);

  const cat = await Category.create({
    cafeId: testCafe._id,
    name: 'Coffee',
    slug: 'coffee',
    displayOrder: 1,
    visibility: 'Published',
  });
  const item = await MenuItem.create({
    cafeId: testCafe._id,
    categoryId: cat._id,
    slug: 'latte',
    name: 'Latte',
    pricePaise: 10000,
    availability: 'Available',
  });

  testCafeTableQr = crypto.randomBytes(24).toString('hex');
  const table = await Table.create({
    cafeId: testCafe._id,
    number: '01',
    seats: 2,
    area: 'Main floor',
    qrTokenHash: Table.hashQrToken(testCafeTableQr),
  });

  const makeOrder = async (orderNumber, totalPaise, paymentStatus) => {
    const { tokenHash } = Order.generateTrackingTokenPair();
    return Order.create({
      cafeId: testCafe._id,
      orderNumber,
      tableId: table._id,
      tableNumber: '01',
      items: [
        {
          menuItemId: item._id,
          nameSnapshot: 'Latte',
          unitPricePaise: totalPaise,
          quantity: 1,
          lineTotalPaise: totalPaise,
        },
      ],
      subtotalPaise: totalPaise,
      taxPaise: 0,
      totalPaise,
      paymentMethod: 'razorpay',
      paymentStatus,
      status: 'completed',
      trackingTokenHash: tokenHash,
      idempotencyKey: `plat-ord-${ts}-${orderNumber}`,
    });
  };

  // Order 8001: captured (10000) + an earlier failed Payment attempt -> counts ONCE as 10000
  const o1 = await makeOrder(8001, 10000, 'Paid');
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o1._id,
    orderNumber: 8001,
    providerOrderId: `rzp_fail_first_${ts}`,
    amountPaise: 10000,
    currency: 'INR',
    status: 'failed',
  });
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o1._id,
    orderNumber: 8001,
    providerOrderId: `rzp_cap_ok_${ts}`,
    providerPaymentId: `pay_cap_ok_${ts}`,
    amountPaise: 10000,
    currency: 'INR',
    status: 'captured',
    signatureVerified: true,
    capturedAt: new Date(),
  });

  // Order 8002: partially refunded (gross 10000, refunded 3000 -> net 7000)
  const o2 = await makeOrder(8002, 10000, 'Partially refunded');
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o2._id,
    orderNumber: 8002,
    providerOrderId: `rzp_part_ref_${ts}`,
    providerPaymentId: `pay_part_ref_${ts}`,
    amountPaise: 10000,
    currency: 'INR',
    status: 'partially_refunded',
    refundStatus: 'partial',
    refundedAmountPaise: 3000,
    signatureVerified: true,
    capturedAt: new Date(),
  });

  // Order 8003: fully refunded (gross 8000, refunded 8000 -> net 0)
  const o3 = await makeOrder(8003, 8000, 'Refunded');
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o3._id,
    orderNumber: 8003,
    providerOrderId: `rzp_full_ref_${ts}`,
    providerPaymentId: `pay_full_ref_${ts}`,
    amountPaise: 8000,
    currency: 'INR',
    status: 'refunded',
    refundStatus: 'full',
    refundedAmountPaise: 8000,
    signatureVerified: true,
    capturedAt: new Date(),
  });

  // Order 8004, 8005, 8006: pending, authorized, failed (MUST be excluded from captured totals!)
  const o4 = await makeOrder(8004, 5000, 'Pending');
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o4._id,
    orderNumber: 8004,
    providerOrderId: `rzp_pend_${ts}`,
    amountPaise: 5000,
    currency: 'INR',
    status: 'pending',
  });
  const o5 = await makeOrder(8005, 6000, 'Pending');
  await Payment.create({
    cafeId: testCafe._id,
    orderId: o5._id,
    orderNumber: 8005,
    providerOrderId: `rzp_auth_${ts}`,
    providerPaymentId: `pay_auth_${ts}`,
    amountPaise: 6000,
    currency: 'INR',
    status: 'authorized',
  });

  const app = createApp({ corsOrigins: env.corsOrigins, nodeEnv: 'test' });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  superAdminToken = await loginAs(superAdminUser.email);
  supportAdminToken = await loginAs(supportAdminUser.email);
  testCafeOwnerToken = await loginAs(testCafeOwner.email);
});

after(async () => {
  if (createdCafeIds.length > 0) {
    await Promise.all([
      SecurityEvent.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Invoice.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Subscription.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Payment.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Order.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Table.deleteMany({ cafeId: { $in: createdCafeIds } }),
      MenuItem.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Category.deleteMany({ cafeId: { $in: createdCafeIds } }),
      Cafe.deleteMany({ _id: { $in: createdCafeIds } }),
    ]);
  }
  if (createdPlanIds.length > 0) {
    await SubscriptionPlan.deleteMany({ _id: { $in: createdPlanIds } });
  }
  if (createdSubIds.length > 0) {
    await Subscription.deleteMany({ _id: { $in: createdSubIds } });
  }
  if (createdInvoiceIds.length > 0) {
    await Invoice.deleteMany({ _id: { $in: createdInvoiceIds } });
  }
  if (createdUserIds.length > 0) {
    await SecurityEvent.deleteMany({ userId: { $in: createdUserIds } });
    await User.deleteMany({ _id: { $in: createdUserIds } });
  }
  await User.deleteMany({ email: /plat-invite-.*@cafeflow\.local/ });
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1. Authorization: super_admin allowed, support_admin restricted, cafe roles & bad JWT denied', async () => {
  assert.equal((await apiRequest('/api/platform/overview')).status, 401);
  assert.equal((await apiRequest('/api/platform/overview', { token: 'bad.jwt' })).status, 401);

  assert.equal((await apiRequest('/api/platform/overview', { token: testCafeOwnerToken })).status, 403);

  const managerToken = await loginAs('manager@willow-demo.local');
  const kitchenToken = await loginAs('kitchen@willow-demo.local');
  const waiterToken = await loginAs('waiter@willow-demo.local');
  assert.equal((await apiRequest('/api/platform/overview', { token: managerToken })).status, 403);
  assert.equal((await apiRequest('/api/platform/overview', { token: kitchenToken })).status, 403);
  assert.equal((await apiRequest('/api/platform/overview', { token: waiterToken })).status, 403);

  // super_admin gets full overview with financial metrics
  const superOv = await apiRequest('/api/platform/overview', { token: superAdminToken });
  assert.equal(superOv.status, 200);
  assert.equal(superOv.data.data.financialAccess, true);
  assert.ok(superOv.data.data.totalCapturedVolume);
  assert.equal(superOv.data.data.totalCapturedVolume.grossCapturedPaise, 28000); // 10000 + 10000 + 8000
  assert.equal(superOv.data.data.totalCapturedVolume.verifiedRefundedPaise, 11000); // 3000 + 8000
  assert.equal(superOv.data.data.totalCapturedVolume.netCapturedPaise, 17000);

  // support_admin gets restricted overview without captured volume & cannot access /revenue/*
  const supportOv = await apiRequest('/api/platform/overview', { token: supportAdminToken });
  assert.equal(supportOv.status, 200);
  assert.equal(supportOv.data.data.financialAccess, false);
  assert.equal(supportOv.data.data.totalCapturedVolume, undefined);
  assert.equal(
    (await apiRequest('/api/platform/revenue/overview', { token: supportAdminToken })).status,
    403
  );
});

test('2. Cafe management: list/search/details, suspension requires reason, locks staff & customer access, activation restores access', async () => {
  const listRes = await apiRequest(`/api/platform/cafes?search=${testCafe.slug}`, {
    token: supportAdminToken,
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.data.cafes.length, 1);

  const detailRes = await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}`, {
    token: supportAdminToken,
  });
  assert.equal(detailRes.status, 200);
  assert.equal(JSON.stringify(detailRes.data).includes('qrTokenHash'), false);

  // support_admin cannot change cafe status (403)
  assert.equal(
    (
      await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/status`, {
        method: 'PATCH',
        token: supportAdminToken,
        body: { status: 'Suspended', reason: 'Not allowed' },
      })
    ).status,
    403
  );

  // Suspending without reason fails (400)
  assert.equal(
    (
      await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/status`, {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'Suspended' },
      })
    ).status,
    400
  );

  // Suspend testCafe -> immediately blocks testCafeOwner JWT, testCafeOwner login, AND public QR access, keeping data intact!
  const suspendRes = await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Suspended', reason: 'Compliance review' },
  });
  assert.equal(suspendRes.status, 200);
  assert.equal(suspendRes.data.data.cafe.status, 'Suspended');
  assert.equal(suspendRes.data.data.cafe.suspensionReason, 'Compliance review');

  assert.equal((await apiRequest('/api/admin/dashboard', { token: testCafeOwnerToken })).status, 403);
  assert.equal(
    (
      await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email: testCafeOwner.email, password: DEMO_PASSWORD },
      })
    ).status,
    403
  );
  assert.equal(
    (await apiRequest(`/api/public/${testCafe.slug}/welcome?token=${testCafeTableQr}`)).status,
    403
  );

  // Activate testCafe -> restores login & public access
  const activateRes = await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Active' },
  });
  assert.equal(activateRes.status, 200);
  assert.equal(activateRes.data.data.cafe.status, 'Active');
  testCafeOwnerToken = await loginAs(testCafeOwner.email);
  assert.equal((await apiRequest('/api/admin/dashboard', { token: testCafeOwnerToken })).status, 200);
  assert.equal(
    (await apiRequest(`/api/public/${testCafe.slug}/welcome?token=${testCafeTableQr}`)).status,
    200
  );
});

test('3. Subscription plans & cafe subscriptions: CRUD, archival, assignment with Pending invoice, duplicate guard, extend, lifecycle rules', async () => {
  const listPlans = await apiRequest('/api/platform/subscription-plans', {
    token: supportAdminToken,
  });
  assert.equal(listPlans.status, 200);
  assert.ok(listPlans.data.data.plans.length >= 3);

  // support_admin cannot mutate plans or subscriptions (403)
  assert.equal(
    (
      await apiRequest('/api/platform/subscription-plans', {
        method: 'POST',
        token: supportAdminToken,
        body: { name: 'Forbidden', monthlyPricePaise: 1000 },
      })
    ).status,
    403
  );

  // Invalid pricing rejected (400)
  assert.equal(
    (
      await apiRequest('/api/platform/subscription-plans', {
        method: 'POST',
        token: superAdminToken,
        body: { name: 'Bad Price Plan', monthlyPricePaise: -5 },
      })
    ).status,
    400
  );

  // Create custom plan, update it, assign to testCafe
  const ts = Date.now();
  const planRes = await apiRequest('/api/platform/subscription-plans', {
    method: 'POST',
    token: superAdminToken,
    body: {
      name: `Enterprise ${ts}`,
      monthlyPricePaise: 19900,
      billingIntervalDays: 30,
      features: ['Unlimited tables', 'Priority SLA'],
      limits: { maxTables: 100, maxStaff: 50 },
    },
  });
  assert.equal(planRes.status, 201);
  const planId = planRes.data.data.plan.id;
  createdPlanIds.push(planId);

  const assignRes = await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/subscription`, {
    method: 'POST',
    token: superAdminToken,
    body: { planId, status: 'Active' },
  });
  assert.equal(assignRes.status, 201);
  const subId = assignRes.data.data.subscription.id;
  createdSubIds.push(subId);
  assert.equal(assignRes.data.data.subscription.status, 'Active');
  // Never fabricates a Paid invoice on plan assignment!
  assert.equal(assignRes.data.data.invoice.status, 'Pending');
  assert.equal(assignRes.data.data.invoice.amountPaise, 19900);
  createdInvoiceIds.push(assignRes.data.data.invoice.id);

  // Duplicate active subscription rejected (409)
  assert.equal(
    (
      await apiRequest(`/api/platform/cafes/${testCafe._id.toString()}/subscription`, {
        method: 'POST',
        token: superAdminToken,
        body: { planId, status: 'Active' },
      })
    ).status,
    409
  );

  // Extend subscription
  const prevRenewal = new Date(assignRes.data.data.subscription.renewalDate).getTime();
  const extRes = await apiRequest(`/api/platform/subscriptions/${subId}`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { extendDays: 15 },
  });
  assert.equal(extRes.status, 200);
  assert.ok(new Date(extRes.data.data.subscription.renewalDate).getTime() > prevRenewal);

  // Valid lifecycle transition Active -> Past due -> Cancelled; invalid Cancelled -> Active rejected (409)
  const pastDueRes = await apiRequest(`/api/platform/subscriptions/${subId}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Past due' },
  });
  assert.equal(pastDueRes.status, 200);
  assert.equal(pastDueRes.data.data.subscription.status, 'Past due');

  const cancelRes = await apiRequest(`/api/platform/subscriptions/${subId}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Cancelled' },
  });
  assert.equal(cancelRes.status, 200);

  assert.equal(
    (
      await apiRequest(`/api/platform/subscriptions/${subId}/status`, {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'Active' },
      })
    ).status,
    409
  );

  // Deactivate plan
  const deactivatePlan = await apiRequest(`/api/platform/subscription-plans/${planId}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { isActive: false },
  });
  assert.equal(deactivatePlan.status, 200);
  assert.equal(deactivatePlan.data.data.plan.isActive, false);
});

test('4. Platform users: directory isolation, invitation validation, session revocation on suspension', async () => {
  // support_admin cannot list or view super_admin accounts, nor invite/suspend
  const supportUsers = await apiRequest('/api/platform/users', { token: supportAdminToken });
  assert.equal(supportUsers.status, 200);
  assert.equal(
    supportUsers.data.data.users.some((u) => u.role === 'super_admin'),
    false
  );
  assert.equal(
    (
      await apiRequest(`/api/platform/users/${superAdminUser._id.toString()}`, {
        token: supportAdminToken,
      })
    ).status,
    403
  );

  // super_admin cannot assign cafe roles or super_admin via platform invite; cannot suspend self or super_admin
  assert.equal(
    (
      await apiRequest('/api/platform/users/invitations', {
        method: 'POST',
        token: superAdminToken,
        body: { name: 'Bad', email: 'bad@cafeflow.local', role: 'owner' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest('/api/platform/users/invitations', {
        method: 'POST',
        token: superAdminToken,
        body: { name: 'Bad', email: 'bad@cafeflow.local', role: 'super_admin' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest(`/api/platform/users/${superAdminUser._id.toString()}/status`, {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'Suspended' },
      })
    ).status,
    403
  );

  // super_admin invites support_admin -> returns inviteToken once, hidden in GET /users
  const invEmail = `plat-invite-${Date.now()}@cafeflow.local`;
  const invRes = await apiRequest('/api/platform/users/invitations', {
    method: 'POST',
    token: superAdminToken,
    body: { name: 'Invited Support', email: invEmail, role: 'support_admin' },
  });
  assert.equal(invRes.status, 201);
  assert.ok(invRes.data.data.inviteToken);

  const listAll = await apiRequest('/api/platform/users', { token: superAdminToken });
  const serialized = JSON.stringify(listAll.data);
  assert.equal(serialized.includes(invRes.data.data.inviteToken), false);
  assert.equal(serialized.includes('passwordHash'), false);

  // Suspend supportAdminUser -> immediately revokes supportAdminToken
  const suspRes = await apiRequest(`/api/platform/users/${supportAdminUser._id.toString()}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Suspended' },
  });
  assert.equal(suspRes.status, 200);
  assert.equal((await apiRequest('/api/platform/overview', { token: supportAdminToken })).status, 403);

  // Reactivate supportAdminUser for remaining audit log restriction checks
  await apiRequest(`/api/platform/users/${supportAdminUser._id.toString()}/status`, {
    method: 'PATCH',
    token: superAdminToken,
    body: { status: 'Active' },
  });
  supportAdminToken = await loginAs(supportAdminUser.email);
});

test('5. Revenue separation (customerPaymentVolume vs subscriptionIncome) & Audit Log restrictions', async () => {
  const revOv = await apiRequest('/api/platform/revenue/overview', { token: superAdminToken });
  assert.equal(revOv.status, 200);
  const { customerPaymentVolume, platformSubscriptionIncome } = revOv.data.data;

  // Captured: 10000 (#8001) + 10000 (#8002) + 8000 (#8003) = 28000 gross
  // Refunds: 3000 (#8002) + 8000 (#8003) = 11000 refunded -> 17000 net
  // Failed (#8001 failed attempt), pending (#8004), authorized (#8005) excluded from captured!
  assert.equal(customerPaymentVolume.grossCapturedPaise, 28000);
  assert.equal(customerPaymentVolume.verifiedRefundedPaise, 11000);
  assert.equal(customerPaymentVolume.netCapturedPaise, 17000);
  assert.equal(customerPaymentVolume.capturedCount, 3);
  assert.equal(customerPaymentVolume.failedCount, 1);
  assert.equal(customerPaymentVolume.pendingCount, 1);
  assert.equal(customerPaymentVolume.authorizedCount, 1);

  // Subscription income is strictly separate from customer payment volume
  assert.equal(platformSubscriptionIncome.pendingInvoicesPaise >= 19900, true);
  assert.equal(platformSubscriptionIncome.paidSubscriptionIncomePaise !== 17000, true);

  const byCafe = await apiRequest('/api/platform/revenue/by-cafe', { token: superAdminToken });
  assert.equal(byCafe.status, 200);
  const testCafeRow = byCafe.data.data.cafes.find((c) => c.cafeId === testCafe._id.toString());
  assert.equal(testCafeRow.netCapturedPaise, 17000);

  const paymentsList = await apiRequest(`/api/platform/revenue/payments?cafeId=${testCafe._id.toString()}`, {
    token: superAdminToken,
  });
  assert.equal(paymentsList.status, 200);
  assert.equal(paymentsList.data.data.payments.length, 6);

  // Audit logs: super_admin sees sensitive platform events; support_admin is blocked from them
  const superLogs = await apiRequest('/api/platform/audit-logs?action=platform.cafe.status_updated', {
    token: superAdminToken,
  });
  assert.equal(superLogs.status, 200);
  assert.ok(superLogs.data.data.logs.length >= 1);
  const sensitiveEventId = superLogs.data.data.logs[0].id;

  assert.equal(
    (
      await apiRequest('/api/platform/audit-logs?action=platform.cafe.status_updated', {
        token: supportAdminToken,
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiRequest(`/api/platform/audit-logs/${sensitiveEventId}`, {
        token: supportAdminToken,
      })
    ).status,
    403
  );
});
