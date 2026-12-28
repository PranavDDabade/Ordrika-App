import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Table } from '../src/models/Table.js';
import { OFFER_CONSENT_WORDING } from '../src/services/privacyService.js';
import { STRINGS } from '../../client/src/i18n/strings.js';

const PASSWORD = 'PrivacyTest!2026';
const PHONE = '9876543210';
const STORED_PHONE = '919876543210';

let server;
let baseUrl;
let cafe;
let otherCafe;
let latte;
let otherLatte;
let tables;
const tokens = {};

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
}

const owner = (path, body, method = 'POST') => api(`/api/admin${path}`, { method, token: tokens.owner, body });
const find = async (phone = PHONE) => (await owner('/privacy/guests/find', { phone })).body.data.guest;

function sendOrder(at, body = {}, participantToken = '') {
  return api(`/api/public/${at.cafe.slug}/orders`, {
    method: 'POST',
    headers: participantToken ? { 'x-table-participant': participantToken } : {},
    body: {
      qrToken: at.qrToken,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      items: [{ menuItemId: at.itemId, quantity: 1 }],
      ...body,
    },
  });
}

async function placed(at, body) {
  const res = await sendOrder(at, body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.order.orderNumber;
}

const getOrder = (orderNumber, cafeId = cafe.id) =>
  prisma.order.findFirst({ where: { cafeId, orderNumber } });

/** Pays and completes an order, as the kitchen, waiter and counter would. */
async function finish(orderNumber) {
  for (const status of ['accepted', 'preparing', 'ready', 'served']) {
    const res = await owner(`/orders/${orderNumber}/status`, { status }, 'PATCH');
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  const done = await owner(
    `/orders/${orderNumber}/status`,
    { status: 'completed', paymentCollected: true, paymentMethod: 'cash' },
    'PATCH'
  );
  assert.equal(done.status, 200, JSON.stringify(done.body));
}

before(async () => {
  const env = getEnv();
  await connectDB(env.databaseUrl);
  const ts = Date.now();
  const passwordHash = await User.hashPassword(PASSWORD);

  const makeCafe = async (slug) => {
    const created = await prisma.cafe.create({
      data: {
        name: slug,
        slug: `${slug}-${ts}`,
        contactEmail: `${slug}-${ts}@privacy.local`,
        taxRateBps: 500,
        loyalty: { enabled: true, pointsPer100Rupees: 10, minRedeemPoints: 1, maxRedeemPercent: 50 },
        preferences: { acceptOrdersOutsideHours: true },
      },
    });
    const category = await prisma.category.create({
      data: { cafeId: created.id, name: 'All day', slug: 'all-day', displayOrder: 1, visibility: 'Published' },
    });
    const item = await prisma.menuItem.create({
      data: { cafeId: created.id, categoryId: category.id, slug: 'latte', name: 'Latte', pricePaise: 10000 },
    });
    return { created, item };
  };
  const makeTable = async (cafeRow, itemId, number) => {
    const qrToken = crypto.randomBytes(24).toString('hex');
    await prisma.table.create({
      data: { cafeId: cafeRow.id, number, seats: 4, area: 'Main floor', status: 'Available', qrTokenHash: Table.hashQrToken(qrToken) },
    });
    return { cafe: cafeRow, itemId, qrToken };
  };

  ({ created: cafe, item: latte } = await makeCafe('privacy'));
  ({ created: otherCafe, item: otherLatte } = await makeCafe('privacy-other'));
  tables = {
    one: await makeTable(cafe, latte.id, '01'),
    two: await makeTable(cafe, latte.id, '02'),
    other: await makeTable(otherCafe, otherLatte.id, '01'),
  };

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    rateLimitOverrides: { orders: { max: 1000 }, sessionJoin: { max: 1000 } },
  });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  for (const role of ['owner', 'manager', 'waiter', 'kitchen']) {
    const email = `${role}-${ts}@privacy.local`;
    await prisma.user.create({
      data: { name: `Test ${role}`, email, passwordHash, role, cafeId: cafe.id, status: 'Active' },
    });
    const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[role] = res.body.data.token;
  }
});

after(async () => {
  const cafeId = { in: [cafe?.id, otherCafe?.id].filter(Boolean) };
  await prisma.$transaction([
    prisma.order.deleteMany({ where: { cafeId } }),
    prisma.table.deleteMany({ where: { cafeId } }),
    prisma.menuItem.deleteMany({ where: { cafeId } }),
    prisma.category.deleteMany({ where: { cafeId } }),
    prisma.securityEvent.deleteMany({ where: { cafeId } }),
    prisma.user.deleteMany({ where: { cafeId } }),
    prisma.cafe.deleteMany({ where: { id: cafeId } }),
  ]);
  if (server) await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('1. Orders never need an email address and never keep one', async () => {
  const setRequired = (requireCustomerDetails) =>
    prisma.cafe.update({
      where: { id: cafe.id },
      data: { preferences: { acceptOrdersOutsideHours: true, requireCustomerDetails } },
    });
  await setRequired(true);
  try {
    assert.equal((await sendOrder(tables.two)).status, 400, 'the name is still required');
    const named = await placed(tables.two, { customerName: 'Asha' });
    assert.deepEqual((await getOrder(named)).customerDetails, { name: 'Asha', email: '', phone: '' });
    await finish(named);
  } finally {
    await setRequired(false);
  }

  // A page loaded before the update may still send one, even a mistyped one
  const old = await placed(tables.two, { customerName: 'Ravi', customerEmail: 'not an email' });
  assert.equal((await getOrder(old)).customerDetails.email, '');
  await finish(old);
});

test('2. Offer consent is saved only when the box was ticked', async () => {
  const consents = () => prisma.offerConsent.findMany({ where: { cafeId: cafe.id } });
  const numbers = [
    await placed(tables.two, { customerPhone: PHONE }),
    await placed(tables.two, { customerPhone: PHONE, offerConsent: false }),
    await placed(tables.two, { customerPhone: PHONE, offerConsent: 'true' }),
    await placed(tables.two, { offerConsent: true }),
  ];
  assert.equal((await consents()).length, 0);

  const agreed = await placed(tables.two, { customerPhone: PHONE, offerConsent: true, offerConsentLanguage: 'hi' });
  let [consent] = await consents();
  assert.equal(consent.phone, STORED_PHONE);
  assert.equal(consent.wording, OFFER_CONSENT_WORDING.hi);
  assert.equal(consent.orderNumber, agreed);
  assert.equal(consent.withdrawnAt, null);

  // Leaving the box empty later is not a withdrawal
  numbers.push(agreed, await placed(tables.two, { customerPhone: PHONE }));
  assert.equal((await find()).offers.agreed, true);

  const stopped = await owner('/privacy/guests/stop-offers', { phone: PHONE });
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.equal(stopped.body.data.guest.offers.agreed, false);

  numbers.push(await placed(tables.two, { customerPhone: PHONE, offerConsent: true, offerConsentLanguage: 'xx' }));
  [consent] = await consents();
  assert.equal(consent.withdrawnAt, null, 'the guest can agree again');
  assert.equal(consent.wording, OFFER_CONSENT_WORDING.en);

  for (const number of numbers) await finish(number);
});

test('3. The saved wording is what the checkout page shows', () => {
  const [en, hi, mr] = STRINGS['checkout.offers'];
  assert.deepEqual({ en, hi, mr }, OFFER_CONSENT_WORDING);
});

test('4. Only the owner can look up, stop offers or delete', async () => {
  const calls = [
    ['POST', '/api/admin/privacy/guests/find'],
    ['POST', '/api/admin/privacy/guests/stop-offers'],
    ['POST', '/api/admin/privacy/guests/delete'],
    ['DELETE', '/api/admin/privacy/orders/1001'],
  ];
  for (const [method, path] of calls) {
    for (const role of ['manager', 'waiter', 'kitchen']) {
      assert.equal((await api(path, { method, token: tokens[role], body: { phone: PHONE } })).status, 403, `${role} ${path}`);
    }
    assert.equal((await api(path, { method, body: { phone: PHONE } })).status, 401);
  }
  assert.equal((await owner('/privacy/guests/find', { phone: '12' })).status, 400);
  assert.equal((await owner('/privacy/guests/delete', { phone: '9000000001' })).status, 404);
  assert.equal((await owner('/privacy/orders/999999', undefined, 'DELETE')).status, 404);
});

test('5. Deleting a guest removes every detail and changes no amount', async () => {
  const other = await placed(tables.other, { customerPhone: PHONE, customerName: 'Asha', offerConsent: true });

  // A nickname at the table, which also names the guest's bill
  const joined = await api(`/api/public/${cafe.slug}/table-session/join`, {
    method: 'POST',
    body: { qrToken: tables.one.qrToken, displayName: 'Ashu', mode: 'new_bill' },
  });
  assert.ok([200, 201].includes(joined.status), JSON.stringify(joined.body));
  const participantToken = joined.body.data.participantToken;
  assert.ok(participantToken);

  const details = {
    customerName: 'Asha Rao',
    customerPhone: `+91 ${PHONE}`,
    offerConsent: true,
    hasAllergy: true,
    noteText: 'Severe peanut allergy',
    items: [{ menuItemId: latte.id, quantity: 2, specialInstructions: 'Write Asha on the cup' }],
  };
  const sent = await sendOrder(tables.one, details, participantToken);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const number = sent.body.data.order.orderNumber;
  const saved = await getOrder(number);
  assert.equal(saved.participantLabel, 'Ashu');
  assert.equal(saved.billingPartyLabel, 'Ashu');

  // Not while the kitchen is working on it
  const early = await owner('/privacy/guests/delete', { phone: PHONE });
  assert.equal(early.status, 409);
  assert.match(early.body.error?.message || early.body.message || '', new RegExp(`#${number}`));
  assert.equal((await getOrder(number)).customerDetails.name, 'Asha Rao', 'a refused deletion changes nothing');
  await finish(number);

  const feedback = await api(`/api/public/${cafe.slug}/orders/${number}/feedback`, {
    method: 'POST',
    token: sent.body.data.trackingToken,
    body: { rating: 4, comment: 'Call Asha back' },
  });
  assert.ok([200, 201].includes(feedback.status), JSON.stringify(feedback.body));

  // Asha also wrote about a friend's order at the same table
  const friendsOrder = await sendOrder(tables.one, { items: [{ menuItemId: latte.id, quantity: 1 }] });
  assert.equal(friendsOrder.status, 201, JSON.stringify(friendsOrder.body));
  const friendsNumber = friendsOrder.body.data.order.orderNumber;
  const { tableSessionId } = await getOrder(number);
  await prisma.order.updateMany({ where: { cafeId: cafe.id, orderNumber: friendsNumber }, data: { tableSessionId } });
  await finish(friendsNumber);
  const onFriends = await api(`/api/public/${cafe.slug}/orders/${friendsNumber}/feedback`, {
    method: 'POST',
    token: friendsOrder.body.data.trackingToken,
    headers: { 'x-table-participant': participantToken },
    body: { rating: 4, comment: 'Asha tried this too' },
  });
  assert.ok([200, 201].includes(onFriends.status), JSON.stringify(onFriends.body));
  assert.equal(await prisma.feedback.count({ where: { cafeId: cafe.id, participantId: { not: '' } } }), 1);

  const guest = await find();
  assert.ok(guest.names.includes('Asha Rao'));
  assert.ok(guest.loyalty.pointsBalance > 0);
  assert.equal(guest.offers.agreed, true);
  assert.deepEqual(guest.openOrderNumbers, []);

  const MONEY = {
    orderNumber: true, status: true, subtotalPaise: true, discountPaise: true, loyaltyPointsRedeemed: true,
    loyaltyDiscountPaise: true, taxPaise: true, totalPaise: true, paymentMethod: true, paymentStatus: true, paidAt: true,
  };
  const books = async () => ({
    orders: await prisma.order.findMany({ where: { cafeId: cafe.id }, orderBy: { orderNumber: 'asc' }, select: MONEY }),
    dishes: (await prisma.order.findMany({ where: { cafeId: cafe.id }, orderBy: { orderNumber: 'asc' }, select: { items: true } }))
      .map((o) => o.items.map(({ specialInstructions, ...dish }) => dish)),
    payments: await prisma.counterPayment.findMany({ where: { cafeId: cafe.id }, orderBy: { orderNumber: 'asc' } }),
    report: (await owner('/reports/overview', undefined, 'GET')).body.data,
  });
  const before = await books();
  assert.ok(before.payments.length > 0);

  const deleted = await owner('/privacy/guests/delete', { phone: PHONE });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.data.ordersCleared, guest.ordersCount);
  assert.deepEqual(await books(), before);

  // Nothing personal is left anywhere in this cafe's records
  const where = { cafeId: cafe.id };
  const everything = JSON.stringify([
    await prisma.order.findMany({ where: { ...where, orderNumber: { gte: number } } }),
    await prisma.loyaltyAccount.findMany({ where }),
    await prisma.offerConsent.findMany({ where }),
    await prisma.feedback.findMany({ where }),
    await prisma.billingParty.findMany({ where }),
    await prisma.tableSessionParticipant.findMany({ where }),
    await prisma.securityEvent.findMany({ where }),
  ]);
  for (const trace of [PHONE, 'Asha', 'Ashu', 'peanut']) {
    assert.ok(!everything.includes(trace), `"${trace}" is still saved`);
  }
  assert.equal((await prisma.feedback.findFirst({ where })).rating, 4);
  assert.equal((await find()).found, false);

  const event = await prisma.securityEvent.findFirst({ where: { ...where, action: 'admin.privacy.guest_deleted' } });
  assert.equal(event.userName, 'Test owner');

  // The same number at another cafe is another cafe's record
  assert.equal((await getOrder(other, otherCafe.id)).customerDetails.phone, STORED_PHONE);
  assert.equal(await prisma.offerConsent.count({ where: { cafeId: otherCafe.id } }), 1);
});

test('6. One order without a mobile number can be cleared by its order number', async () => {
  const number = await placed(tables.two, { customerName: 'Meera', noteText: 'Birthday table' });
  const neighbour = await placed(tables.two, { customerName: 'Kabir' });

  const early = await owner(`/privacy/orders/${number}`, undefined, 'DELETE');
  assert.equal(early.status, 409);
  await finish(number);
  const total = (await getOrder(number)).totalPaise;

  const done = await owner(`/privacy/orders/${number}`, undefined, 'DELETE');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const cleared = await getOrder(number);
  assert.equal(cleared.customerDetails.name, 'Guest');
  assert.equal(cleared.noteText, '');
  assert.equal(cleared.totalPaise, total);
  assert.equal((await getOrder(neighbour)).customerDetails.name, 'Kabir', 'other orders are untouched');
});
