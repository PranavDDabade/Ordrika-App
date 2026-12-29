import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Table } from '../src/models/Table.js';
import { setNotificationTransport } from '../src/services/notificationService.js';

// Off by default; read when getEnv() is first called below
process.env.WHATSAPP_MESSAGES = 'on';

const PASSWORD = 'FeatureTest!2026';

let env;
let server;
let baseUrl;
let cafe;
let otherCafe;
let category;
let toast;
let latte;
let cookie;
let table;
let tableQr;
let ownerToken;
let managerToken;
let kitchenToken;
let waiterToken;
const sent = [];

async function api(path, { method = 'GET', body, token, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: h,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, data };
}

async function login(email) {
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.data.token;
}

function placeOrder(body) {
  return api(`/api/public/${cafe.slug}/orders`, {
    method: 'POST',
    body: {
      qrToken: tableQr,
      tableNumber: table.number,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: 'pay_at_counter',
      ...body,
    },
  });
}

async function closeOrder(orderNumber) {
  await api(`/api/admin/orders/${orderNumber}/status`, { method: 'PATCH', token: ownerToken, body: { status: 'cancelled', reason: 'test cleanup' } });
}

// 1×1 WebP (valid RIFF/WEBP header)
const TINY_WEBP = Buffer.from(
  'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=',
  'base64'
);

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);
  const ts = Date.now();

  cafe = await prisma.cafe.create({
    data: {
      name: 'Feature Cafe',
      slug: `feature-cafe-${ts}`,
      contactEmail: `f-${ts}@feature.local`,
      taxRateBps: 500,
      // Opening hours have their own tests; these must pass at any time of day
      preferences: { acceptOrdersOutsideHours: true },
    },
  });
  otherCafe = await prisma.cafe.create({ data: { name: 'Other', slug: `feature-other-${ts}`, contactEmail: `o-${ts}@feature.local` } });

  category = await prisma.category.create({ data: { cafeId: cafe.id, name: 'All day', slug: 'all-day', displayOrder: 1, visibility: 'Published' } });
  toast = await prisma.menuItem.create({ data: { cafeId: cafe.id, categoryId: category.id, slug: 'toast', name: 'Toast', pricePaise: 20000 } });
  latte = await prisma.menuItem.create({ data: { cafeId: cafe.id, categoryId: category.id, slug: 'latte', name: 'Latte', pricePaise: 10000 } });
  cookie = await prisma.menuItem.create({
    data: {
      cafeId: cafe.id,
      categoryId: category.id,
      slug: 'cookie',
      name: 'Cookie',
      pricePaise: 5000,
      stockQuantity: 3,
    },
  });

  tableQr = crypto.randomBytes(24).toString('hex');
  table = await prisma.table.create({
    data: { cafeId: cafe.id, number: '01', seats: 4, area: 'Main floor', status: 'Available', qrTokenHash: Table.hashQrToken(tableQr) },
  });

  const passwordHash = await User.hashPassword(PASSWORD);
  const mk = (role) =>
    prisma.user.create({ data: { name: `${role} F`, email: `${role}-f-${ts}@feature.local`, passwordHash, role, cafeId: cafe.id, status: 'Active' } });
  const [owner, manager, kitchen, waiter] = await Promise.all([mk('owner'), mk('manager'), mk('kitchen'), mk('waiter')]);

  setNotificationTransport(async (msg) => {
    sent.push(msg);
  });

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    rateLimitOverrides: { orders: { max: 1000 }, loyalty: { max: 1000 }, coupons: { max: 1000 } },
  });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  [ownerToken, managerToken, kitchenToken, waiterToken] = await Promise.all([
    login(owner.email),
    login(manager.email),
    login(kitchen.email),
    login(waiter.email),
  ]);
});

after(async () => {
  setNotificationTransport(null);
  const ids = [cafe?.id, otherCafe?.id].filter(Boolean);
  await prisma.$transaction([
    prisma.order.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.menuItem.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.category.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.table.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.asset.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.coupon.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.loyaltyAccount.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.securityEvent.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.user.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.cafe.deleteMany({ where: { id: { in: ids } } }),
  ]);
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
});

test('1. Image upload: owner uploads menu photo + logo, served publicly; bad files rejected', async () => {
  const up = await api('/api/admin/assets?kind=menu', { method: 'POST', token: managerToken, headers: { 'Content-Type': 'image/webp' }, raw: TINY_WEBP });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  const url = up.data.data.asset.url;
  assert.match(url, /^\/api\/assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

  const again = await api('/api/admin/assets?kind=menu', { method: 'POST', token: managerToken, headers: { 'Content-Type': 'image/webp' }, raw: TINY_WEBP });
  assert.equal(again.data.data.asset.url, url, 'identical upload is de-duplicated');

  const served = await api(url);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/webp');
  assert.equal(served.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.ok(Buffer.compare(served.data, TINY_WEBP) === 0);

  // A text file pretending to be an image
  const fake = await api('/api/admin/assets?kind=menu', { method: 'POST', token: managerToken, headers: { 'Content-Type': 'image/png' }, raw: Buffer.from('not an image at all') });
  assert.equal(fake.status, 415);
  const badKind = await api('/api/admin/assets?kind=avatar', { method: 'POST', token: managerToken, headers: { 'Content-Type': 'image/webp' }, raw: TINY_WEBP });
  assert.equal(badKind.status, 400);
  const tooBig = await api('/api/admin/assets?kind=menu', {
    method: 'POST',
    token: managerToken,
    headers: { 'Content-Type': 'image/webp' },
    raw: Buffer.concat([TINY_WEBP, Buffer.alloc(1200 * 1024)]),
  });
  assert.equal(tooBig.status, 413);
  assert.equal((await api('/api/admin/assets?kind=menu', { method: 'POST', token: kitchenToken, headers: { 'Content-Type': 'image/webp' }, raw: TINY_WEBP })).status, 403);
  assert.equal((await api('/api/assets/00000000-0000-4000-8000-000000000000')).status, 404);

  // Menu item uses the uploaded photo
  const patched = await api(`/api/admin/menu/${toast.id}`, { method: 'PATCH', token: managerToken, body: { imageUrl: url } });
  assert.equal(patched.status, 200);
  const menu = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(menu.data.data.items.find((i) => i.slug === 'toast').imageUrl, url);
});

test('2. Branding: owner sets theme, custom colours and logo; shown on public menu; validation', async () => {
  const logo = await api('/api/admin/assets?kind=logo', { method: 'POST', token: ownerToken, headers: { 'Content-Type': 'image/webp' }, raw: TINY_WEBP });
  const logoId = logo.data.data.asset.id;

  assert.equal((await api('/api/admin/settings/branding', { method: 'PATCH', token: managerToken, body: { themeId: 'matcha' } })).status, 403, 'manager cannot rebrand');
  assert.equal((await api('/api/admin/settings/branding', { method: 'PATCH', token: ownerToken, body: { themeId: 'neon' } })).status, 400);
  assert.equal((await api('/api/admin/settings/branding', { method: 'PATCH', token: ownerToken, body: { themeId: 'custom', customColors: { primary: 'red' } } })).status, 400);
  // A menu photo can't be used as the logo
  const menuAsset = await prisma.asset.findFirst({ where: { cafeId: cafe.id, kind: 'menu' } });
  assert.equal((await api('/api/admin/settings/branding', { method: 'PATCH', token: ownerToken, body: { logoAssetId: menuAsset.id } })).status, 400);

  const ok = await api('/api/admin/settings/branding', {
    method: 'PATCH',
    token: ownerToken,
    body: { themeId: 'custom', customColors: { primary: '#1f3a5f', accent: '#e0a458' }, logoAssetId: logoId, defaultLanguage: 'hi' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(ok.data.data.branding.customColors, { primary: '#1F3A5F', accent: '#E0A458' });

  const menu = await api(`/api/public/${cafe.slug}/menu`);
  const b = menu.data.data.cafe.branding;
  assert.equal(b.themeId, 'custom');
  assert.equal(b.logoUrl, `/api/assets/${logoId}`);
  assert.equal(b.defaultLanguage, 'hi');

  const settings = await api('/api/admin/settings', { token: managerToken });
  assert.equal(settings.data.data.settings.branding.themeId, 'custom');
});

test('3. Coupons: CRUD, public offers, validate preview, order discount, usage limit, release on cancel', async () => {
  assert.equal((await api('/api/admin/coupons', { method: 'POST', token: managerToken, body: { code: 'x', type: 'flat', value: 100 } })).status, 400);
  assert.equal((await api('/api/admin/coupons', { method: 'POST', token: managerToken, body: { code: 'BIG', type: 'percent', value: 20000 } })).status, 400);

  const created = await api('/api/admin/coupons', {
    method: 'POST',
    token: managerToken,
    body: { code: 'welcome10', type: 'percent', value: 1000, maxDiscountPaise: 3000, minOrderPaise: 15000, usageLimit: 1, showToGuests: true, description: 'First visit' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.data.coupon.code, 'WELCOME10');
  assert.equal((await api('/api/admin/coupons', { method: 'POST', token: managerToken, body: { code: 'WELCOME10', type: 'flat', value: 100 } })).status, 409);
  await api('/api/admin/coupons', { method: 'POST', token: managerToken, body: { code: 'SECRET50', type: 'flat', value: 5000 } });

  const menu = await api(`/api/public/${cafe.slug}/menu`);
  const offers = menu.data.data.offers;
  assert.equal(offers.length, 1, 'only coupons marked showToGuests are listed');
  assert.equal(offers[0].code, 'WELCOME10');
  assert.equal(offers[0].label, '10% off (up to ₹30)');

  const low = await api(`/api/public/${cafe.slug}/coupons/validate`, { method: 'POST', body: { code: 'welcome10', subtotalPaise: 10000 } });
  assert.equal(low.status, 409);
  assert.match(low.data.message, /Add ₹50.00 more/);
  assert.equal((await api(`/api/public/${cafe.slug}/coupons/validate`, { method: 'POST', body: { code: 'NOPE', subtotalPaise: 50000 } })).status, 404);
  const preview = await api(`/api/public/${cafe.slug}/coupons/validate`, { method: 'POST', body: { code: 'welcome10', subtotalPaise: 50000 } });
  assert.equal(preview.data.data.discountPaise, 3000, 'capped at ₹30');

  // Order: toast ₹200 → 10% = ₹20 off; tax 5% on ₹180 = ₹9 → ₹189
  const order = await placeOrder({ items: [{ menuItemId: toast.id, quantity: 1 }], couponCode: 'welcome10' });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  const o = order.data.data.order;
  assert.equal(o.subtotalPaise, 20000);
  assert.equal(o.discountPaise, 2000);
  assert.equal(o.taxPaise, 900);
  assert.equal(o.totalPaise, 18900);
  assert.equal(o.couponCode, 'WELCOME10');

  // Usage limit 1 is now used
  const second = await placeOrder({ items: [{ menuItemId: toast.id, quantity: 1 }], couponCode: 'WELCOME10' });
  assert.equal(second.status, 409);
  assert.equal((await api(`/api/public/${cafe.slug}/menu`)).data.data.offers.length, 0);

  // Cancelling gives the use back
  await closeOrder(o.orderNumber);
  const coupon = await prisma.coupon.findUnique({ where: { cafeId_code: { cafeId: cafe.id, code: 'WELCOME10' } } });
  assert.equal(coupon.usedCount, 0);

  const list = await api('/api/admin/coupons', { token: managerToken });
  assert.equal(list.data.data.coupons.length, 2);
  const del = await api(`/api/admin/coupons/${coupon.id}`, { method: 'DELETE', token: managerToken });
  assert.equal(del.status, 200);
  assert.equal((await api(`/api/admin/coupons/${coupon.id}`, { method: 'DELETE', token: managerToken })).status, 404);
});

test('4. Stock: orders take stock, last unit auto-sells-out, over-ordering is refused, low-stock hint shown', async () => {
  let menu = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(menu.data.data.items.find((i) => i.slug === 'cookie').lowStock, 3);

  const tooMany = await placeOrder({ items: [{ menuItemId: cookie.id, quantity: 4 }] });
  assert.equal(tooMany.status, 409);
  assert.match(tooMany.data.message, /Only 3/);

  const first = await placeOrder({ items: [{ menuItemId: cookie.id, quantity: 2 }] });
  assert.equal(first.status, 201);
  const second = await placeOrder({ items: [{ menuItemId: cookie.id, quantity: 1 }] });
  assert.equal(second.status, 201);

  const after = await prisma.menuItem.findUnique({ where: { id: cookie.id } });
  assert.equal(after.stockQuantity, 0);
  assert.equal(after.availability, 'Sold out');

  const none = await placeOrder({ items: [{ menuItemId: cookie.id, quantity: 1 }] });
  assert.equal(none.status, 400, 'sold-out item refused');

  // Cancelling an order puts its units back and the item returns to the menu
  await closeOrder(second.data.data.order.orderNumber);
  const restored = await prisma.menuItem.findUnique({ where: { id: cookie.id } });
  assert.equal(restored.stockQuantity, 1);
  assert.equal(restored.availability, 'Available');
  await closeOrder(first.data.data.order.orderNumber);
  assert.equal((await prisma.menuItem.findUnique({ where: { id: cookie.id } })).stockQuantity, 3);
  menu = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(menu.data.data.items.find((i) => i.slug === 'cookie').availability, 'Available');
});

test('5. Kitchen: stock screen, mark items out of stock, reject order for out-of-stock items', async () => {
  const kmenu = await api('/api/kitchen/menu', { token: kitchenToken });
  assert.equal(kmenu.status, 200);
  assert.equal(kmenu.data.data.items.length, 3);
  assert.equal(kmenu.data.data.items.find((i) => i.name === 'Cookie').stockQuantity, 3);
  assert.equal((await api('/api/kitchen/menu', { token: waiterToken })).status, 403);

  // Set latte count, then switch it off and on
  const setCount = await api(`/api/kitchen/menu/${latte.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { stockQuantity: 10 } });
  assert.equal(setCount.status, 200);
  assert.equal(setCount.data.data.item.stockQuantity, 10);
  const off = await api(`/api/kitchen/menu/${latte.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { availability: 'Sold out' } });
  assert.equal(off.data.data.item.availability, 'Sold out');
  assert.equal(off.data.data.item.soldOutReason, 'Marked out of stock by kitchen');
  const on = await api(`/api/kitchen/menu/${latte.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { availability: 'Available', stockQuantity: null } });
  assert.equal(on.data.data.item.availability, 'Available');
  assert.equal(on.data.data.item.stockQuantity, null);
  assert.equal((await api(`/api/kitchen/menu/${latte.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { stockQuantity: -1 } })).status, 400);
  // Another cafe's item is invisible
  const foreign = await prisma.menuItem.create({ data: { cafeId: otherCafe.id, categoryId: category.id, slug: 'x', name: 'X', pricePaise: 100 } });
  assert.equal((await api(`/api/kitchen/menu/${foreign.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { availability: 'Sold out' } })).status, 404);

  // Order toast + 2 cookies; kitchen accepts, then finds toast is finished
  const placed = await placeOrder({
    items: [
      { menuItemId: toast.id, quantity: 1 },
      { menuItemId: cookie.id, quantity: 2 },
    ],
  });
  const num = placed.data.data.order.orderNumber;
  assert.equal((await prisma.menuItem.findUnique({ where: { id: cookie.id } })).stockQuantity, 1);
  await api(`/api/kitchen/orders/${num}/status`, { method: 'PATCH', token: kitchenToken, body: { status: 'accepted' } });

  assert.equal((await api(`/api/kitchen/orders/${num}/reject`, { method: 'PATCH', token: kitchenToken, body: { reason: 'nope' } })).status, 400);
  assert.equal((await api(`/api/kitchen/orders/${num}/reject`, { method: 'PATCH', token: kitchenToken, body: { reason: 'out_of_stock', outOfStockItemIds: [latte.id] } })).status, 400, 'item must be in this order');

  const rejected = await api(`/api/kitchen/orders/${num}/reject`, {
    method: 'PATCH',
    token: kitchenToken,
    body: { reason: 'out_of_stock', outOfStockItemIds: [toast.id] },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
  assert.equal(rejected.data.data.order.status, 'rejected');
  assert.equal(rejected.data.data.order.statusReason, 'Out of stock: Toast');
  assert.deepEqual(rejected.data.data.order.rejection.outOfStockItemIds, [toast.id]);
  assert.deepEqual(rejected.data.data.order.rejection.outOfStockItems, [toast.name], 'guests see dish names, not ids');

  assert.equal((await prisma.menuItem.findUnique({ where: { id: toast.id } })).availability, 'Sold out', 'reported item taken off the menu');
  assert.equal((await prisma.menuItem.findUnique({ where: { id: cookie.id } })).stockQuantity, 3, 'other items get their stock back');
  const t = await prisma.table.findUnique({ where: { id: table.id } });
  assert.equal(t.status, 'Available', 'table released');

  // Guest sees the reason on tracking
  const tracked = await api(`/api/public/${cafe.slug}/orders/${num}`, {
    headers: { Authorization: `Bearer ${placed.data.data.trackingToken}` },
  });
  assert.equal(tracked.data.data.order.status, 'rejected');
  assert.equal(tracked.data.data.order.rejection.reason, 'out_of_stock');

  // Rejecting twice is a conflict; ready orders can't be rejected
  assert.equal((await api(`/api/kitchen/orders/${num}/reject`, { method: 'PATCH', token: kitchenToken, body: { reason: 'other' } })).status, 409);
  await api(`/api/kitchen/menu/${toast.id}/stock`, { method: 'PATCH', token: kitchenToken, body: { availability: 'Available' } });
});

test('6. Loyalty + messages: earn on serve, OTP to redeem, points discount, refund on reject, WhatsApp updates', async () => {
  await api('/api/admin/settings/loyalty', { method: 'PATCH', token: ownerToken, body: { enabled: true, pointsPer100Rupees: 10, minRedeemPoints: 5, maxRedeemPercent: 50 } });
  await api('/api/admin/settings/notifications', { method: 'PATCH', token: ownerToken, body: { whatsappEnabled: true } });
  assert.equal((await api('/api/admin/settings/loyalty', { method: 'PATCH', token: ownerToken, body: { maxRedeemPercent: 0 } })).status, 400);

  const welcome = await api(`/api/public/${cafe.slug}/menu`);
  assert.equal(welcome.data.data.cafe.loyalty.enabled, true);
  assert.equal(welcome.data.data.cafe.messaging.whatsapp, true);
  assert.equal(welcome.data.data.cafe.messaging.sms, false);

  assert.equal((await placeOrder({ items: [{ menuItemId: toast.id, quantity: 1 }], customerPhone: '12' })).status, 400);
  assert.equal((await placeOrder({ items: [{ menuItemId: toast.id, quantity: 1 }], notifyChannel: 'whatsapp' })).status, 400, 'needs a phone');

  sent.length = 0;
  const placed = await placeOrder({
    items: [{ menuItemId: toast.id, quantity: 2 }],
    customerName: 'Asha',
    customerPhone: '98765 43210',
    notifyChannel: 'whatsapp',
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const num = placed.data.data.order.orderNumber;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, 'whatsapp');
  assert.equal(sent[0].to, '919876543210');
  assert.match(sent[0].body, new RegExp(`order #${num}`));

  for (const status of ['accepted', 'preparing', 'ready']) {
    await api(`/api/kitchen/orders/${num}/status`, { method: 'PATCH', token: kitchenToken, body: { status } });
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(sent.some((m) => /is ready/.test(m.body)), 'ready message sent');

  const serve = await api(`/api/waiter/orders/${num}/serve`, { method: 'PATCH', token: waiterToken });
  assert.equal(serve.status, 200, JSON.stringify(serve.data));
  // ₹400 + 5% tax = ₹420 → 10 pts per ₹100 = 42 points
  let account = await prisma.loyaltyAccount.findUnique({ where: { cafeId_phone: { cafeId: cafe.id, phone: '919876543210' } } });
  assert.equal(account.pointsBalance, 42);
  assert.equal(account.name, 'Asha');
  assert.equal((await prisma.order.findFirst({ where: { cafeId: cafe.id, orderNumber: num } })).loyaltyPointsEarned, 42);
  // Serving can't credit twice
  await api(`/api/admin/orders/${num}/status`, { method: 'PATCH', token: ownerToken, body: { status: 'completed', paymentCollected: true, paymentMethod: 'cash' } });
  account = await prisma.loyaltyAccount.findUnique({ where: { cafeId_phone: { cafeId: cafe.id, phone: '919876543210' } } });
  assert.equal(account.pointsBalance, 42);

  // Unknown number: same reply, no code
  const stranger = await api(`/api/public/${cafe.slug}/loyalty/request-code`, { method: 'POST', body: { phone: '9000000000' } });
  assert.equal(stranger.status, 200);
  assert.equal(stranger.data.data.devCode, undefined);

  const req = await api(`/api/public/${cafe.slug}/loyalty/request-code`, { method: 'POST', body: { phone: '+91 98765 43210', channel: 'whatsapp' } });
  assert.equal(req.status, 200);
  const code = req.data.data.devCode;
  assert.match(code, /^\d{6}$/);
  assert.ok(sent.some((m) => m.body.includes(code)), 'code sent by message');

  assert.equal((await api(`/api/public/${cafe.slug}/loyalty/verify`, { method: 'POST', body: { phone: '9876543210', code: code === '111111' ? '222222' : '111111' } })).status, 401);
  const verified = await api(`/api/public/${cafe.slug}/loyalty/verify`, { method: 'POST', body: { phone: '9876543210', code, payablePaise: 20000 } });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.data.pointsBalance, 42);
  assert.equal(verified.data.data.maxPointsForThisBill, 42);
  const loyaltyToken = verified.data.data.loyaltyToken;
  // Code is single-use
  assert.equal((await api(`/api/public/${cafe.slug}/loyalty/verify`, { method: 'POST', body: { phone: '9876543210', code } })).status, 401);

  // Spending more than allowed (50% of ₹100 = 50 pts, balance 42) / without token
  assert.equal((await placeOrder({ items: [{ menuItemId: latte.id, quantity: 1 }], loyaltyPoints: 42, loyaltyToken: 'bad' })).status, 401);
  assert.equal((await placeOrder({ items: [{ menuItemId: latte.id, quantity: 1 }], loyaltyPoints: 43, loyaltyToken })).status, 400);

  // Latte ₹100 − 40 pts (₹40) = ₹60 + 5% = ₹63
  const redeem = await placeOrder({ items: [{ menuItemId: latte.id, quantity: 1 }], loyaltyPoints: 40, loyaltyToken });
  assert.equal(redeem.status, 201, JSON.stringify(redeem.data));
  const r = redeem.data.data.order;
  assert.equal(r.loyaltyDiscountPaise, 4000);
  assert.equal(r.taxPaise, 300);
  assert.equal(r.totalPaise, 6300);
  account = await prisma.loyaltyAccount.findUnique({ where: { cafeId_phone: { cafeId: cafe.id, phone: '919876543210' } } });
  assert.equal(account.pointsBalance, 2);

  // Kitchen rejects → points come back
  await api(`/api/kitchen/orders/${r.orderNumber}/reject`, { method: 'PATCH', token: kitchenToken, body: { reason: 'kitchen_busy' } });
  account = await prisma.loyaltyAccount.findUnique({ where: { cafeId_phone: { cafeId: cafe.id, phone: '919876543210' } } });
  assert.equal(account.pointsBalance, 42);

  const members = await api('/api/admin/loyalty/members', { token: managerToken });
  assert.equal(members.data.data.members[0].phoneMasked, '•••• 3210');
  assert.equal(members.data.data.members[0].pointsBalance, 42);
});
