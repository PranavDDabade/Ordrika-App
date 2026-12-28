// Passwords, amounts, broken input, headers and who may use the platform's own routes.
import crypto from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { createApp } from '../src/app.js';
import { currentPolicyVersions } from '../src/utils/policies.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User, generateRandomToken } from '../src/models/User.js';

dotenv.config();

const PASSWORD = 'security-Lantern-42';
const stamp = crypto.randomBytes(4).toString('hex');
const tokens = {};
let server;
let baseUrl;
let cafe;
let category;

async function api(path, { method = 'GET', token, body, raw } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data: json.data, message: json.message || json.error?.message || '' };
}

before(async () => {
  await connectDB(getEnv().databaseUrl);
  const roomy = { max: 1000 };
  server = http.createServer(
    createApp({ corsOrigins: [], nodeEnv: 'test', rateLimitOverrides: { auth: { loginNetwork: roomy, loginEmail: roomy } } })
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cafe = await prisma.cafe.create({
    data: { name: 'Security Cafe', slug: `security-${stamp}`, contactEmail: 'a@security.local', timezone: 'Asia/Kolkata' },
  });
  category = await prisma.category.create({ data: { cafeId: cafe.id, name: 'Drinks', slug: 'drinks', visibility: 'Published' } });
  const passwordHash = await User.hashPassword(PASSWORD);
  for (const role of ['owner', 'manager', 'kitchen', 'waiter', 'support_admin', 'super_admin']) {
    const email = `${role}-${stamp}@security.local`;
    const cafeId = role.endsWith('_admin') ? null : cafe.id;
    await prisma.user.create({ data: { name: role, email, passwordHash, role, cafeId, status: 'Active' } });
    tokens[role] = (await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).data.token;
  }
});

after(async () => {
  await prisma.cafe.delete({ where: { id: cafe.id } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${stamp}@security.local` } } });
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
});

test('signup, invitation and reset refuse easy passwords and wrong types', async () => {
  const signup = (password) =>
    api('/api/auth/register', {
      method: 'POST',
      body: { ownerName: 'Meera Nair', email: `new-${stamp}@security.local`, password, cafeName: 'Quiet Cafe', cafeSlug: `quiet-${stamp}`, acceptedPolicies: currentPolicyVersions() },
    });
  for (const password of ['12345678', 'password123', 'Password123!', 'MeeraNair2026', 'quietcafe12', 1234567890, ['a'], { a: 1 }, null, undefined]) {
    const res = await signup(password);
    assert.equal(res.status, 400, String(password));
    assert.match(res.message, /[Pp]assword/);
  }
  assert.equal(await prisma.user.count({ where: { email: `new-${stamp}@security.local` } }), 0);

  const invite = generateRandomToken();
  const reset = generateRandomToken();
  const soon = new Date(Date.now() + 3600_000);
  const base = { role: 'waiter', cafeId: cafe.id, name: 'New Waiter' };
  await prisma.user.create({
    data: { ...base, email: `invited-${stamp}@security.local`, passwordHash: 'x', status: 'Invite pending', inviteTokenHash: invite.tokenHash, inviteExpiresAt: soon },
  });
  await prisma.user.create({
    data: { ...base, email: `reset-${stamp}@security.local`, passwordHash: 'x', status: 'Active', resetTokenHash: reset.tokenHash, resetExpiresAt: soon },
  });
  for (const [path, token] of [['accept-invite', invite.rawToken], ['reset-password', reset.rawToken]]) {
    const send = (password) => api(`/api/auth/${path}`, { method: 'POST', body: { token, password } });
    for (const password of ['welcome123', 'NewWaiter2026', 12345678901, null, { length: 20 }]) {
      assert.equal((await send(password)).status, 400, `${path} ${password}`);
    }
    const good = await send('lantern river tuesday');
    assert.equal(good.status, 200, `the link still works after a refused password: ${good.message}`);
    assert.equal((await send('another river tuesday')).status, 400, 'and works once');
  }
});

test('the answer time does not show whether an email has an account', async () => {
  const time = async (email) => {
    const started = performance.now();
    const res = await api('/api/auth/login', { method: 'POST', body: { email, password: 'wrong-password-here' } });
    assert.equal(res.status, 401);
    assert.equal(res.message, 'Invalid email or password.');
    return performance.now() - started;
  };
  const known = [];
  const unknown = [];
  for (let i = 0; i < 8; i += 1) {
    known.push(await time(`owner-${stamp}@security.local`));
    unknown.push(await time(`nobody${i}-${stamp}@security.local`));
  }
  const middle = (list) => list.sort((a, b) => a - b)[4];
  assert.ok(middle(unknown) > middle(known) * 0.6, `known ${middle(known)} ms, unknown ${middle(unknown)} ms`);
});

test('prices, coupons and tax outside the limits are refused with a readable message', async () => {
  const token = tokens.owner;
  const send = (path, method, body) => api(`/api/admin${path}`, { method, token, body });
  const dish = (extra) => send('/menu', 'POST', { name: 'Tea', categoryId: category.id, pricePaise: 1000, ...extra });
  for (const pricePaise of [-1, 1.5, '100', null, undefined, true, 1_00_000_01, 99999999999, 1e300]) {
    const res = await dish({ pricePaise });
    assert.equal(res.status, 400, String(pricePaise));
    assert.match(res.message, /The price/);
    assert.equal((await dish({ addOns: [{ label: 'Milk', pricePaise }] })).status, 400, `add-on ${pricePaise}`);
  }
  const made = await dish({ pricePaise: 1_00_000_00 });
  assert.equal(made.status, 201, made.message);
  const id = (await prisma.menuItem.findFirst({ where: { cafeId: cafe.id } })).id;
  assert.equal((await send(`/menu/${id}`, 'PATCH', { pricePaise: 1_00_000_01 })).status, 400);

  const coupon = (body) => send('/coupons', 'POST', { code: 'TEST10', type: 'flat', value: 1000, ...body });
  for (const body of [
    { value: 0 }, { value: -5 }, { value: '10' }, { value: 1.5 }, { value: 99999999999 }, { type: 'percent', value: 10001 },
    { maxDiscountPaise: 99999999999 }, { maxDiscountPaise: -1 }, { minOrderPaise: 99999999999 }, { minOrderPaise: '5' },
    { usageLimit: 99999999999 }, { usageLimit: -1 }, { usageLimit: 1.2 }, { code: 'a\u0000b' },
  ]) {
    assert.equal((await coupon(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await coupon({ value: 20000 })).status, 201);
  const saved = await prisma.coupon.findFirst({ where: { cafeId: cafe.id } });
  assert.equal((await send(`/coupons/${saved.id}`, 'PATCH', { type: 'percent' })).status, 400, '₹200 off must not become 200%');
  for (const taxRateBps of [-1, 5001, 1.5, 'x']) {
    assert.equal((await send('/settings/tax', 'PATCH', { taxRateBps })).status, 400, String(taxRateBps));
  }
});

test('broken order numbers and null characters get a 400, never a server error', async () => {
  const token = tokens.owner;
  for (const value of ['abc', '-1', '0', '1.5', '1e3', '99999999999', '2147483648', '9'.repeat(400), '%00', '1%00']) {
    for (const [path, who] of [['/api/admin/orders', 'owner'], ['/api/kitchen/orders', 'kitchen'], ['/api/waiter/orders', 'waiter']]) {
      assert.equal((await api(`${path}/${value}`, { token: tokens[who] })).status, 400, `${path}/${value}`);
    }
    assert.equal((await api(`/api/public/${cafe.slug}/orders/${value}`, { token: 'x' })).status, 400, `public ${value}`);
  }
  assert.equal((await api('/api/admin/orders/2147483647', { token })).status, 404);
  for (const path of [
    '/api/admin/menu?search=%00', '/api/admin/orders?search=a%00', `/api/public/${cafe.slug}/menu/%00`, `/api/public/%00/menu`,
  ]) {
    assert.equal((await api(path, { token })).status, 400, path);
  }
  for (const body of [{ email: 'a\u0000@b.co', password: 'x' }, { email: { a: ['\u0000'] } }, { 'a\u0000': 1 }]) {
    assert.equal((await api('/api/auth/login', { method: 'POST', body })).status, 400);
  }
  const deep = '['.repeat(5000) + ']'.repeat(5000);
  assert.equal((await api('/api/auth/login', { method: 'POST', raw: deep })).status, 400);
});

test('only platform administrators reach the platform routes', async () => {
  const routes = ['/api/platform/overview', '/api/platform/cafes', '/api/platform/subscriptions/overview', '/api/platform/subscriptions/payments'];
  for (const path of routes) {
    assert.equal((await api(path)).status, 401, path);
    assert.equal((await api(path, { token: 'not-a-token' })).status, 401);
    for (const role of ['owner', 'manager', 'waiter', 'kitchen']) {
      assert.equal((await api(path, { token: tokens[role] })).status, 403, `${role} ${path}`);
    }
    assert.equal((await api(path, { token: tokens.super_admin })).status, 200, path);
  }
  assert.equal((await api(routes[3], { token: tokens.support_admin })).status, 403, 'support sees no payments');
  const role = await api('/api/auth/register', {
    method: 'POST',
    body: { ownerName: 'X Y', email: `role-${stamp}@security.local`, password: 'short', role: 'super_admin' },
  });
  assert.equal(role.status, 400);
  // An owner can't raise anyone, themselves included, to a platform role
  const invited = await api('/api/admin/staff/invite', {
    method: 'POST', token: tokens.owner, body: { name: 'Evil', email: `evil-${stamp}@security.local`, role: 'super_admin' },
  });
  assert.ok(invited.status >= 400 && invited.status < 500, String(invited.status));
});

test('answers can not be framed and carry no hints about the server', async () => {
  const { headers } = await api('/api/health');
  assert.match(headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-powered-by'), null);
  assert.ok(headers.get('strict-transport-security'));
});
