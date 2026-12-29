import './setupTestEnv.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test, before, after, beforeEach } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { Table } from '../src/models/Table.js';
import { User } from '../src/models/User.js';
import { canMessageGuests, notifyOrderStatus, sendMessage } from '../src/services/notificationService.js';
import { cafeWhatsappReady } from '../src/services/whatsappConnectionService.js';
import { callGraph, setWhatsappEndpoint, WHATSAPP_TEMPLATES } from '../src/services/whatsappService.js';
import { decryptSecret } from '../src/utils/tokenCrypto.js';

const PASSWORD = 'WhatsAppTest!2026';
const KEYS = Object.keys(WHATSAPP_TEMPLATES);

/** A pretend Meta: each access token opens one business account with its own numbers and texts. */
const accounts = {};
let sentMessages = [];
let nextReplies = [];
let fake;

function resetAccounts() {
  const make = (id, phoneId, phone, name) => ({
    id,
    phones: [{ id: phoneId, display_phone_number: phone, verified_name: name, status: 'CONNECTED' }],
    templates: [],
    refuse: new Set(),
  });
  accounts['token-of-cafe-a-0000000000'] = make('100001', '200001', '+91 90000 00001', 'Cafe A');
  accounts['token-of-cafe-b-0000000000'] = make('100002', '200002', '+91 90000 00002', 'Cafe B');
  sentMessages = [];
  nextReplies = [];
}

function answer(req, body) {
  const fail = (status, code, message = 'problem') => ({ status, body: { error: { code, message: `(#${code}) ${message}` } } });
  const token = String(req.headers.authorization || '').replace('Bearer ', '');
  const account = accounts[token];
  if (!account || account.expired) return fail(401, 190, 'Error validating access token');
  const [, id, what] = new URL(req.url, 'http://x').pathname.split('/');
  if (what === 'messages') {
    const reply = nextReplies.shift();
    if (reply) return reply.code ? fail(400, reply.code) : reply;
    if (!account.phones.some((p) => p.id === id)) return fail(400, 100);
    sentMessages.push({ from: id, token, body });
    return { status: 200, body: { messages: [{ id: 'wamid.1' }] } };
  }
  if (what === 'register') {
    account.phones.find((p) => p.id === id).status = 'CONNECTED';
    account.pin = body.pin;
    return { status: 200, body: { success: true } };
  }
  if (id !== account.id) return fail(400, 100, 'Unsupported get request');
  if (what === 'phone_numbers') return { status: 200, body: { data: account.phones } };
  if (req.method === 'POST') {
    if (account.refuse.has(body.name)) return fail(400, 368, 'not allowed');
    account.templates.push({ name: body.name, language: body.language, status: 'PENDING', body });
    return { status: 200, body: { id: '1', status: 'PENDING' } };
  }
  return { status: 200, body: { data: account.templates } };
}

let server;
let baseUrl;
const cafes = {};

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const DETAILS = {
  a: { businessAccountId: '100001', phoneNumberId: '200001', accessToken: 'token-of-cafe-a-0000000000' },
  b: { businessAccountId: '100002', phoneNumberId: '200002', accessToken: 'token-of-cafe-b-0000000000' },
};
const PATH = '/api/admin/settings/whatsapp';
const connect = (key, body = DETAILS[key]) => api(PATH, { method: 'POST', token: cafes[key].owner, body });
const approve = (key) => accounts[DETAILS[key].accessToken].templates.forEach((t) => (t.status = 'APPROVED'));
async function connectApproved(key) {
  assert.equal((await connect(key)).status, 200);
  approve(key);
  const res = await api(`${PATH}/check`, { method: 'POST', token: cafes[key].owner });
  assert.equal(res.data.data.whatsapp.ready, true);
}
const order = (extra) => ({
  orderNumber: 1024,
  tableNumber: '07',
  status: 'new',
  notifyChannel: 'whatsapp',
  customerDetails: { phone: '98765 43210' },
  ...extra,
});

async function quietly(fn) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged.join('\n');
}

before(async () => {
  resetAccounts();
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const reply = answer(req, JSON.parse(raw || 'null'));
      if (reply.drop) return req.socket.destroy();
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  setWhatsappEndpoint(`http://127.0.0.1:${fake.address().port}`);

  const env = getEnv();
  await connectDB(env.databaseUrl);
  const app = createApp({ corsOrigins: env.corsOrigins, nodeEnv: 'test' });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const passwordHash = await User.hashPassword(PASSWORD);
  const run = crypto.randomBytes(3).toString('hex');
  for (const key of ['a', 'b']) {
    const cafe = await prisma.cafe.create({
      data: {
        name: `Cafe ${key.toUpperCase()}`,
        slug: `wa-${key}-${run}`,
        contactEmail: `${key}-${run}@wa.local`,
        notifications: { whatsappEnabled: true, smsEnabled: false },
        preferences: { acceptOrdersOutsideHours: true },
      },
    });
    const login = async (role) => {
      const email = `${role}-${key}-${run}@wa.local`;
      await prisma.user.create({ data: { name: role, email, passwordHash, role, cafeId: cafe.id, status: 'Active' } });
      return (await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).data.data.token;
    };
    cafes[key] = { cafe, owner: await login('owner'), manager: await login('manager'), kitchen: await login('kitchen') };
  }
});

beforeEach(async () => {
  resetAccounts();
  await prisma.whatsappConnection.deleteMany({ where: { cafeId: { in: [cafes.a.cafe.id, cafes.b.cafe.id] } } });
});

after(async () => {
  setWhatsappEndpoint(null);
  const ids = Object.values(cafes).map((c) => c.cafe.id);
  const where = { cafeId: { in: ids } };
  await prisma.order.deleteMany({ where });
  await prisma.menuItem.deleteMany({ where });
  await prisma.category.deleteMany({ where });
  await prisma.table.deleteMany({ where });
  await prisma.securityEvent.deleteMany({ where });
  await prisma.user.deleteMany({ where });
  await prisma.cafe.deleteMany({ where: { id: { in: ids } } });
  await new Promise((r) => server.close(r));
  await new Promise((r) => fake.close(r));
  await disconnectDB();
});

test('1. An owner connects their number: checked with WhatsApp, texts submitted, token kept secret', async () => {
  assert.deepEqual((await api(PATH, { token: cafes.a.owner })).data.data.whatsapp, { connected: false });
  const res = await connect('a');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { whatsapp } = res.data.data;
  assert.equal(whatsapp.displayPhone, '+91 90000 00001');
  assert.equal(whatsapp.verifiedName, 'Cafe A');
  assert.equal(whatsapp.ready, false, 'the texts still wait for approval');
  assert.deepEqual(whatsapp.templates, KEYS.map((key) => ({ key, status: 'PENDING' })));
  assert.equal(accounts[DETAILS.a.accessToken].templates.length, KEYS.length);

  const row = await prisma.whatsappConnection.findUnique({ where: { cafeId: cafes.a.cafe.id } });
  assert.doesNotMatch(JSON.stringify(row), /token-of-cafe-a/);
  assert.equal(decryptSecret(row.accessTokenEncrypted, `whatsapp:${cafes.a.cafe.id}`), DETAILS.a.accessToken);
  assert.throws(() => decryptSecret(row.accessTokenEncrypted, `whatsapp:${cafes.b.cafe.id}`));
  for (const path of [PATH, '/api/admin/settings']) {
    const seen = JSON.stringify((await api(path, { token: cafes.a.owner })).data);
    assert.doesNotMatch(seen, /token-of-cafe-a|accessToken|v1:/);
  }
  const events = await prisma.securityEvent.findMany({ where: { cafeId: cafes.a.cafe.id } });
  assert.ok(events.some((e) => e.action === 'admin.settings.whatsapp_connected'));
  assert.doesNotMatch(JSON.stringify(events), /token-of-cafe-a/);

  // A second check submits nothing twice
  await api(`${PATH}/check`, { method: 'POST', token: cafes.a.owner });
  assert.equal(accounts[DETAILS.a.accessToken].templates.length, KEYS.length);
});

test('2. Only the owner can change it, and wrong details are explained', async () => {
  for (const token of [cafes.a.manager, cafes.a.kitchen]) {
    assert.equal((await api(PATH, { method: 'POST', token, body: DETAILS.a })).status, 403);
    assert.equal((await api(PATH, { method: 'DELETE', token })).status, 403);
  }
  assert.equal((await api(PATH, { method: 'POST', body: DETAILS.a })).status, 401);
  const cases = [
    [{ ...DETAILS.a, businessAccountId: '12/../34' }, /digits only/],
    [{ ...DETAILS.a, phoneNumberId: '+91 90000' }, /not the phone number itself/],
    [{ ...DETAILS.a, accessToken: 'short' }, /whole access token/],
    [{ ...DETAILS.a, accessToken: 'an-unknown-token-000000000' }, /did not accept the access token/],
    [{ ...DETAILS.a, phoneNumberId: '200002' }, /does not belong/],
    [{ ...DETAILS.a, businessAccountId: '100002' }, /could not find that account/],
  ];
  for (const [body, expected] of cases) {
    const res = await connect('a', body);
    assert.equal(res.status, 400);
    assert.match(res.data.error?.message || res.data.message, expected);
  }
  assert.equal(await prisma.whatsappConnection.count({ where: { cafeId: cafes.a.cafe.id } }), 0);
});

test('3. A number that is not switched on yet asks for its PIN', async () => {
  accounts[DETAILS.a.accessToken].phones[0].status = 'PENDING';
  const first = await connect('a');
  assert.equal(first.status, 400);
  assert.equal(first.data.error.code, 'WHATSAPP_PIN_REQUIRED');
  assert.equal((await connect('a', { ...DETAILS.a, pin: '12' })).status, 400);
  assert.equal((await connect('a', { ...DETAILS.a, pin: '123456' })).status, 200);
  assert.equal(accounts[DETAILS.a.accessToken].pin, '123456');
});

test('4. Each cafe sends from its own number only', async () => {
  await connectApproved('a');
  await connectApproved('b');
  for (const key of ['a', 'b']) {
    sentMessages = [];
    assert.deepEqual(await notifyOrderStatus({ cafe: cafes[key].cafe, order: order() }), { sent: true });
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].from, DETAILS[key].phoneNumberId);
    assert.equal(sentMessages[0].token, DETAILS[key].accessToken);
    assert.deepEqual(sentMessages[0].body, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'ordrika_order_received',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [cafes[key].cafe.name, '1024', '07'].map((text) => ({ type: 'text', text })) },
        ],
      },
    });
  }
  // One cafe disconnecting leaves the other alone
  assert.equal((await api(PATH, { method: 'DELETE', token: cafes.a.owner })).status, 200);
  assert.equal((await notifyOrderStatus({ cafe: cafes.a.cafe, order: order() })).sent, false);
  assert.equal((await notifyOrderStatus({ cafe: cafes.b.cafe, order: order() })).sent, true);
});

test('5. A real guest order sends a message, and ordering works when WhatsApp fails', async () => {
  await connectApproved('a');
  const { cafe, kitchen } = cafes.a;
  const category = await prisma.category.create({ data: { cafeId: cafe.id, name: 'All', slug: 'all', displayOrder: 1, visibility: 'Published' } });
  const item = await prisma.menuItem.create({ data: { cafeId: cafe.id, categoryId: category.id, slug: 'tea', name: 'Tea', pricePaise: 2000 } });
  const qrToken = crypto.randomBytes(24).toString('hex');
  await prisma.table.create({ data: { cafeId: cafe.id, number: '01', seats: 4, area: 'Main', status: 'Available', qrTokenHash: Table.hashQrToken(qrToken) } });
  const place = () =>
    api(`/api/public/${cafe.slug}/orders`, {
      method: 'POST',
      body: {
        qrToken,
        tableNumber: '01',
        idempotencyKey: crypto.randomUUID(),
        paymentMethod: 'pay_at_counter',
        items: [{ menuItemId: item.id, quantity: 1 }],
        customerPhone: '9876543210',
        notifyChannel: 'whatsapp',
      },
    });
  const names = () => sentMessages.map((m) => m.body.template.name);
  const waitFor = async (name) => {
    for (let i = 0; i < 80 && !names().includes(name); i += 1) await new Promise((r) => setTimeout(r, 25));
    assert.ok(names().includes(name), `${name} was sent`);
  };

  const placed = await place();
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  await waitFor('ordrika_order_received');
  for (const status of ['accepted', 'preparing', 'ready']) {
    await api(`/api/kitchen/orders/${placed.data.data.order.orderNumber}/status`, { method: 'PATCH', token: kitchen, body: { status } });
  }
  await waitFor('ordrika_order_ready');
  assert.equal(sentMessages.length, 2);

  await quietly(async () => {
    accounts[DETAILS.a.accessToken].expired = true;
    assert.equal((await place()).status, 201);
    await new Promise((r) => setTimeout(r, 300));
  });
});

test('6. Every message fills exactly the gaps its approved text has', async () => {
  await connectApproved('a');
  const count = (text) => new Set(text.match(/\{\{\d+\}\}/g)).size;
  const cases = { new: 'order_received', ready: 'order_ready', rejected: 'order_rejected', cancelled: 'order_cancelled' };
  for (const [status, key] of Object.entries(cases)) {
    sentMessages = [];
    const extra = { status, statusReason: 'Oven\nis    broken\t today ' };
    assert.equal((await notifyOrderStatus({ cafe: cafes.a.cafe, order: order(extra) })).sent, true);
    const template = WHATSAPP_TEMPLATES[key];
    const { name, components } = sentMessages[0].body.template;
    assert.equal(name, template.name);
    assert.equal(components[0].parameters.length, count(template.text));
    assert.equal(template.example.length, count(template.text));
    assert.doesNotMatch(template.text, /^\{\{|\}\}$/, 'WhatsApp refuses a variable at either end');
    if (status === 'rejected') assert.equal(components[0].parameters[2].text, 'Oven is broken today');
  }
  sentMessages = [];
  const whatsapp = { template: 'loyalty_code', values: ['123456'] };
  await sendMessage({ cafeId: cafes.a.cafe.id, channel: 'whatsapp', to: '9876543210', body: 'code', whatsapp });
  assert.deepEqual(sentMessages[0].body.template.components, [
    { type: 'body', parameters: [{ type: 'text', text: '123456' }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] },
  ]);
});

test('7. Nothing is offered or sent before approval; waiting texts are looked up by themselves', async () => {
  const { cafe } = cafes.a;
  assert.equal(await cafeWhatsappReady(cafe.id), null);
  accounts[DETAILS.a.accessToken].refuse.add('ordrika_loyalty_code');
  await quietly(async () => assert.equal((await connect('a')).status, 200, 'one refused text does not stop the rest'));
  assert.deepEqual(await notifyOrderStatus({ cafe, order: order() }), { sent: false, reason: 'not_ready' });
  assert.equal(await canMessageGuests({ cafeId: cafe.id, channel: 'whatsapp' }), false);
  assert.equal(sentMessages.length, 0);

  approve('a');
  await prisma.whatsappConnection.update({ where: { cafeId: cafe.id }, data: { checkedAt: new Date(Date.now() - 3600_000) } });
  let ready = false;
  for (let i = 0; i < 80 && !ready; i += 1) {
    ready = await cafeWhatsappReady(cafe.id);
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(ready, true);
  assert.equal(await canMessageGuests({ cafeId: cafe.id, channel: 'whatsapp', template: 'loyalty_code' }), false);
});

test('8. A busy WhatsApp is tried again; a refusal or a lost answer is not; an expired token is shown', async () => {
  await connectApproved('a');
  const { cafe, owner } = cafes.a;
  nextReplies = [{ code: 130429 }];
  assert.equal((await notifyOrderStatus({ cafe, order: order() })).sent, true);

  const logged = await quietly(async () => {
    for (const reply of [{ code: 131026 }, { drop: true }]) {
      sentMessages = [];
      nextReplies = [reply];
      assert.deepEqual(await notifyOrderStatus({ cafe, order: order() }), { sent: false, reason: 'error' });
      assert.equal(sentMessages.length, 0, 'not sent a second time');
    }
    accounts[DETAILS.a.accessToken].expired = true;
    assert.equal((await notifyOrderStatus({ cafe, order: order() })).sent, false);
  });
  assert.match(logged, /131026/);
  assert.doesNotMatch(logged, /token-of-cafe-a|9876543210/);
  const seen = (await api(PATH, { token: owner })).data.data.whatsapp;
  assert.equal(seen.problem, 'token');
  assert.equal(seen.ready, false);
});

test('9. A test run never reaches the real WhatsApp', async () => {
  setWhatsappEndpoint(null);
  try {
    await assert.rejects(callGraph('any', '1/messages'), /switched off in tests/);
  } finally {
    setWhatsappEndpoint(`http://127.0.0.1:${fake.address().port}`);
  }
});

test('10. Switched off: shown as coming soon, never offered and never sent', async () => {
  await connectApproved('a');
  const { cafe, owner } = cafes.a;
  const env = getEnv();
  const settings = (method, body) => api('/api/admin/settings/notifications', { method, token: owner, body });
  const offered = async () => (await api(`/api/public/${cafe.slug}/menu`)).data.data.cafe.messaging;
  assert.equal((await offered()).whatsapp, true);
  env.whatsappMessages = false;
  try {
    assert.equal((await offered()).whatsapp, false);
    assert.equal((await connect('a')).status, 409);
    assert.equal((await api(`${PATH}/check`, { method: 'POST', token: owner })).status, 409);
    const refused = await settings('PATCH', { whatsappEnabled: true });
    assert.equal(refused.status, 409);
    assert.match(JSON.stringify(refused.data), /coming soon/);
    const res = await api('/api/admin/settings', { token: owner });
    assert.equal(res.data.data.settings.notifications.whatsappAvailable, false);
    sentMessages = [];
    assert.deepEqual(await notifyOrderStatus({ cafe, order: order() }), { sent: false, reason: 'coming_soon' });
    assert.equal(await canMessageGuests({ cafeId: cafe.id, channel: 'whatsapp' }), false);
    assert.equal(sentMessages.length, 0);
  } finally {
    env.whatsappMessages = true;
  }
  // The saved connection is untouched, so switching it back on is enough
  assert.equal((await notifyOrderStatus({ cafe, order: order() })).sent, true);
});
