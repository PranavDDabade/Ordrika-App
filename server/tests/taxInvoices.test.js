import crypto from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { financialYear, sweepTaxInvoices } from '../src/services/taxInvoiceService.js';
import { POLICIES, currentPolicyVersions } from '../src/utils/policies.js';

dotenv.config();

const PASSWORD = 'invoice-Lantern-42';
const GSTIN = '27AABCU9603R1ZM';
const stamp = crypto.randomBytes(4).toString('hex');
const cafeIds = [];
let server;
let baseUrl;
let nextNumber = 3000;

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* a CSV file */
  }
  return { status: res.status, data: json.data, text, message: json.message || json.error?.message || '', code: json.error?.code };
}

async function makeCafe(name, data = {}) {
  const cafe = await prisma.cafe.create({
    data: {
      name, slug: `inv-${name}-${stamp}`, contactEmail: `${name}@invoice.local`, timezone: 'Asia/Kolkata',
      gstin: GSTIN, address: '1 First Street', taxRateBps: 500, ...data,
    },
  });
  cafeIds.push(cafe.id);
  const passwordHash = await User.hashPassword(PASSWORD);
  const tokens = {};
  for (const role of ['owner', 'manager', 'waiter']) {
    const email = `${name}-${role}-${stamp}@invoice.local`;
    await prisma.user.create({ data: { name: role, email, passwordHash, role, cafeId: cafe.id, status: 'Active' } });
    tokens[role] = (await api('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).data.token;
  }
  return { cafe, tokens };
}

const setMode = (at, mode, extra = { accountantConfirmed: true }, role = 'owner') =>
  api('/api/admin/settings/invoices', { method: 'PATCH', token: at.tokens[role], body: { mode, ...extra } });

/** ₹200 of food and ₹10 tax. */
async function makeOrder(at, data = {}) {
  nextNumber += 1;
  return prisma.order.create({
    data: {
      cafeId: at.cafe.id, orderNumber: nextNumber, orderType: 'takeaway',
      items: [{ nameSnapshot: 'Latte', quantity: 2, unitPricePaise: 10000, lineTotalPaise: 20000, selectedAddOns: [] }],
      customerDetails: { name: 'Asha Private', phone: '919812345678' },
      subtotalPaise: 20000, taxPaise: 1000, totalPaise: 21000,
      status: 'completed', completedAt: new Date(), paymentStatus: 'Paid', paidAt: new Date(),
      trackingTokenHash: crypto.randomBytes(32).toString('hex'), idempotencyKey: crypto.randomUUID(), ...data,
    },
  });
}
const documentsOf = (order) => prisma.taxInvoice.findMany({ where: { orderId: order.id }, orderBy: { issuedAt: 'asc' } });
const details = async (at, order) => (await api(`/api/admin/orders/${order.orderNumber}`, { token: at.tokens.owner })).data.order;
const refund = (at, order, amountPaise) =>
  api(`/api/admin/orders/${order.orderNumber}/refunds`, {
    method: 'POST', token: at.tokens.owner,
    body: { amountPaise, method: 'cash', reason: 'Cold coffee', idempotencyKey: crypto.randomUUID() },
  });

before(async () => {
  await connectDB();
  server = http.createServer(createApp(getEnv()));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.user.deleteMany({ where: { cafeId: { in: cafeIds } } });
  await prisma.cafe.deleteMany({ where: { id: { in: cafeIds } } });
  await disconnectDB();
});

test('the financial year runs from April to March in the cafe’s own timezone', () => {
  assert.equal(financialYear(new Date('2026-12-28T00:00:00Z'), 'Asia/Kolkata'), '26-27');
  assert.equal(financialYear(new Date('2027-03-31T18:00:00Z'), 'Asia/Kolkata'), '26-27');
  assert.equal(financialYear(new Date('2027-03-31T19:00:00Z'), 'Asia/Kolkata'), '27-28', 'already 1 April in India');
  assert.equal(financialYear(new Date('2099-06-01T00:00:00Z'), 'Asia/Kolkata'), '99-00');
});

test('nothing is invoiced until the owner turns it on with a GSTIN and the accountant’s OK', async () => {
  const at = await makeCafe('off');
  const old = await makeOrder(at);
  await sweepTaxInvoices();
  assert.equal((await details(at, old)).invoiceNumber, '');
  assert.equal((await documentsOf(old)).length, 0);

  assert.equal((await setMode(at, 'on_payment', {}, 'manager')).status, 403);
  assert.equal((await setMode(at, 'on_payment', {}, 'waiter')).status, 403);
  assert.equal((await setMode(at, 'on_payment', {})).status, 400);
  assert.equal((await setMode(at, 'sometimes')).status, 400);
  await prisma.cafe.update({ where: { id: at.cafe.id }, data: { gstin: '' } });
  assert.equal((await setMode(at, 'on_payment')).status, 409);
  await prisma.cafe.update({ where: { id: at.cafe.id }, data: { gstin: GSTIN } });

  const on = await setMode(at, 'on_payment');
  assert.equal(on.data.settings.invoiceMode, 'on_payment');
  await sweepTaxInvoices();
  assert.equal((await documentsOf(old)).length, 0, 'orders from before stay without one');
  const profile = await api('/api/admin/settings/profile', { method: 'PATCH', token: at.tokens.owner, body: { gstin: '' } });
  assert.equal(profile.status, 409, 'the GSTIN stays while invoices are on');
});

test('each paid order gets exactly one invoice, numbered without gaps', async () => {
  const at = await makeCafe('numbers');
  await setMode(at, 'on_payment');
  const orders = [];
  for (let i = 0; i < 12; i += 1) orders.push(await makeOrder(at));
  const unpaid = await makeOrder(at, { status: 'served', paymentStatus: 'Pending', paidAt: null });
  const cancelled = await makeOrder(at, { status: 'cancelled' });

  // The sweep, twice, while people are opening the same orders
  await Promise.all([sweepTaxInvoices(), sweepTaxInvoices(), ...orders.map((o) => details(at, o)), ...orders.map((o) => details(at, o))]);
  await sweepTaxInvoices();

  const all = await prisma.taxInvoice.findMany({ where: { cafeId: at.cafe.id }, orderBy: { sequence: 'asc' } });
  assert.deepEqual(all.map((d) => d.sequence), orders.map((_, i) => i + 1));
  const year = financialYear(new Date(), 'Asia/Kolkata');
  assert.equal(all[0].number, `INV/${year}/00001`);
  assert.ok(all.every((d) => d.number.length <= 16));
  assert.equal(new Set(all.map((d) => d.orderId)).size, 12);
  for (const order of [unpaid, cancelled]) assert.equal((await documentsOf(order)).length, 0);

  // Another cafe has its own numbers
  const other = await makeCafe('others');
  await setMode(other, 'on_payment');
  assert.equal((await details(other, await makeOrder(other))).invoiceNumber, `INV/${year}/00001`);
});

test('an issued invoice keeps the cafe’s details of that day and no guest details', async () => {
  const at = await makeCafe('snapshot');
  await setMode(at, 'on_payment');
  const order = await makeOrder(at);
  await details(at, order);
  await prisma.cafe.update({ where: { id: at.cafe.id }, data: { address: '99 New Road', taxRateBps: 1800 } });
  const shown = await details(at, order);
  assert.equal(shown.cafeAddress, '1 First Street');
  assert.ok(shown.invoicedAt);
  const [invoice] = await documentsOf(order);
  assert.deepEqual(
    [invoice.snapshot.taxablePaise, invoice.snapshot.cgstPaise, invoice.snapshot.sgstPaise, invoice.snapshot.totalPaise, invoice.snapshot.taxRateBps],
    [20000, 500, 500, 21000, 500]
  );
  assert.doesNotMatch(JSON.stringify(invoice), /Asha|9812345678/);
});

test('refunds and cancellations add credit notes that never exceed the invoice', async () => {
  const at = await makeCafe('credit');
  await setMode(at, 'on_payment');
  const order = await makeOrder(at);
  await details(at, order);
  assert.equal((await refund(at, order, 3333)).status, 200);
  await Promise.all([sweepTaxInvoices(), sweepTaxInvoices()]);
  assert.equal((await refund(at, order, 17667)).status, 200);
  await sweepTaxInvoices();

  const [invoice, ...notes] = await documentsOf(order);
  assert.equal(invoice.kind, 'invoice');
  assert.equal(invoice.amountPaise, 21000, 'the invoice itself is untouched');
  assert.deepEqual(notes.map((n) => [n.kind, n.amountPaise, n.sequence]), [['credit_note', 3333, 1], ['credit_note', 17667, 2]]);
  assert.equal(notes.reduce((t, n) => t + n.taxPaise, 0), 1000);
  assert.ok(notes.every((n) => n.originalInvoiceId === invoice.id && n.snapshot.originalInvoiceNumber === invoice.number));
  assert.equal((await details(at, order)).creditNotes.length, 2);

  const cooking = await makeOrder(at, { status: 'preparing', completedAt: null });
  await details(at, cooking);
  await prisma.order.update({ where: { id: cooking.id }, data: { status: 'cancelled' } });
  // Also when invoices were turned off in the meantime
  await setMode(at, 'off');
  await sweepTaxInvoices();
  await sweepTaxInvoices();
  const cancelled = await documentsOf(cooking);
  assert.deepEqual(cancelled.map((d) => [d.kind, d.amountPaise, d.taxPaise]), [['invoice', 21000, 1000], ['credit_note', 21000, 1000]]);
});

test('on completion: a paid order waits until it is completed', async () => {
  const at = await makeCafe('completion');
  await setMode(at, 'on_completion');
  const order = await makeOrder(at, { status: 'ready', completedAt: null });
  assert.equal((await details(at, order)).invoiceNumber, '');
  await prisma.order.update({ where: { id: order.id }, data: { status: 'completed', completedAt: new Date() } });
  await sweepTaxInvoices();
  assert.match((await details(at, order)).invoiceNumber, /^INV\//);
});

test('the invoice list is for this cafe’s managers only and adds up', async () => {
  const at = await makeCafe('register');
  await setMode(at, 'on_payment');
  const order = await makeOrder(at);
  await details(at, order);
  await refund(at, order, 5000);
  await sweepTaxInvoices();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const path = `/api/admin/invoices?startDate=${day}&endDate=${day}`;

  const list = (await api(path, { token: at.tokens.manager })).data.invoices;
  assert.deepEqual(list.map((d) => [d.kind, d.amountPaise]), [['invoice', 21000], ['credit_note', 5000]]);
  const csv = (await api(`${path}&format=csv`, { token: at.tokens.owner })).text.split('\r\n');
  assert.match(csv[1], /Tax invoice,INV\/.*,200\.?0*,5,5,210$/);
  assert.match(csv[2], /Credit note,CN\/.*,-47\.62,-1\.19,-1\.19,-50$/);

  assert.equal((await api(path)).status, 401);
  assert.equal((await api(path, { token: at.tokens.waiter })).status, 403);
  const stranger = await makeCafe('stranger');
  assert.equal((await api(path, { token: stranger.tokens.owner })).data.invoices.length, 0);
  for (const query of ['', '?startDate=x&endDate=y', `?startDate=${day}&endDate=2020-01-01`, '?startDate=2020-01-01&endDate=2026-01-01']) {
    assert.equal((await api(`/api/admin/invoices${query}`, { token: at.tokens.owner })).status, 400, query);
  }
});

test('signing up needs an agreement to the current policies, and it is recorded once', async () => {
  const body = {
    ownerName: 'Meera Nair', email: `policy-${stamp}@invoice.local`, password: 'lantern river tuesday',
    cafeName: 'Policy Cafe', cafeSlug: `inv-policy-${stamp}`,
  };
  const register = (acceptedPolicies) => api('/api/auth/register', { method: 'POST', body: { ...body, acceptedPolicies } });
  for (const value of [undefined, true, 'yes', {}, { terms: 'draft-2' }]) assert.equal((await register(value)).status, 400);
  assert.equal((await register({ ...currentPolicyVersions(), terms: 'older' })).status, 409);
  assert.equal(await prisma.cafe.count({ where: { slug: body.cafeSlug } }), 0);

  const created = await register(currentPolicyVersions());
  assert.equal(created.status, 201);
  const user = await prisma.user.findFirst({ where: { email: body.email } });
  cafeIds.push(user.cafeId);
  const rows = await prisma.policyAcceptance.findMany({ where: { userId: user.id } });
  assert.deepEqual(rows.map((r) => r.document).sort(), POLICIES.map((p) => p.id).sort());
  assert.ok(rows.every((r) => r.context === 'signup' && r.cafeId === user.cafeId && r.acceptedAt));
  const token = created.data.token;
  assert.deepEqual((await api('/api/auth/policies', { token })).data.pending, []);

  // A changed policy is asked for again, and only that one
  await prisma.policyAcceptance.updateMany({ where: { userId: user.id, document: 'terms' }, data: { version: 'older' } });
  assert.deepEqual((await api('/api/auth/policies', { token })).data.pending.map((p) => p.id), ['terms']);
  const accept = (acceptedPolicies) => api('/api/auth/policies', { method: 'POST', token, body: { acceptedPolicies } });
  assert.equal((await accept({})).status, 400);
  assert.equal((await accept(currentPolicyVersions())).status, 200);
  assert.equal((await accept(currentPolicyVersions())).status, 200);
  const terms = await prisma.policyAcceptance.findMany({ where: { userId: user.id, document: 'terms' }, orderBy: { acceptedAt: 'asc' } });
  assert.deepEqual(terms.map((r) => [r.version, r.context]), [['older', 'signup'], ['draft-2', 'update']]);
});

test('owners from before the policies are asked, and staff never are', async () => {
  const at = await makeCafe('existing');
  assert.equal((await api('/api/auth/policies', { token: at.tokens.owner })).data.pending.length, POLICIES.length);
  assert.deepEqual((await api('/api/auth/policies', { token: at.tokens.waiter })).data.pending, []);
  const byWaiter = await api('/api/auth/policies', { method: 'POST', token: at.tokens.waiter, body: { acceptedPolicies: currentPolicyVersions() } });
  assert.equal(byWaiter.status, 403);
  assert.equal(await prisma.policyAcceptance.count({ where: { cafeId: at.cafe.id } }), 0);
});
